package io.memoryos.usage;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.zaxxer.hikari.HikariDataSource;
import io.memoryos.TestDatabase;
import io.memoryos.audit.AuditAction;
import io.memoryos.audit.AuditRecord;
import io.memoryos.audit.AuditTrail;
import io.memoryos.iam.Authority;
import io.memoryos.iam.IamAccess;
import io.memoryos.iam.IamAuthorization;
import io.memoryos.shared.ActorId;
import io.memoryos.shared.TenantId;
import io.memoryos.usage.persistence.AiUsageLimitRepository;
import io.memoryos.usage.persistence.AiUsageRepository;
import java.math.BigDecimal;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Map;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.ArgumentMatchers;
import org.springframework.jdbc.core.simple.JdbcClient;

/**
 * What a Tenant, a Group and a person may spend, weighed against the settled ledger (MEM-123) from when each limit
 * was set, in periods that start again at 0 (owner decision 2026-12-01).
 */
@SuppressWarnings({"SqlResolve", "SqlNoDataSourceInspection"})
class AiUsageLimitServiceTest {
    private static final Instant NOW = Instant.parse("2026-09-21T12:00:00Z");
    private AuditTrail audit;

    private HikariDataSource dataSource;
    private JdbcClient jdbc;
    private AiUsageRecorder recorder;
    private AiUsageLimitService limits;
    private AiUsageLimitRepository repository;
    private UUID tenant;
    private UUID actor;
    private UUID other;
    private UUID group;

    @BeforeEach void setup() throws Exception {
        dataSource = TestDatabase.freshPostgres();
        jdbc = JdbcClient.create(dataSource);
        recorder = new AiUsageRecorder(new AiUsageRepository(jdbc));
        repository = new AiUsageLimitRepository(jdbc);
        tenant = UUID.randomUUID();
        jdbc.sql("INSERT INTO tenants(id, slug, display_name, status, bootstrap_reference) VALUES (:id, :slug, 'Limits', 'ACTIVE', 'test')")
                .param("id", tenant).param("slug", tenant.toString()).update();
        actor = person();
        other = person();
        group = UUID.randomUUID();
        jdbc.sql("INSERT INTO iam_groups(tenant_id, id, name) VALUES (:tenant, :id, 'Pháp chế')")
                .param("tenant", tenant).param("id", group).update();
        member(actor);
        member(other);
        audit = TestDatabase.noAudit();
        limits = new AiUsageLimitService(authorization(), repository, audit,
                Clock.fixed(NOW, ZoneOffset.UTC));
    }

    @AfterEach void close() { if (dataSource != null) dataSource.close(); }

    @Test void aPersonIsRefusedOnceTheirOwnBudgetIsSpentAndNotBefore() {
        limit(AiUsageLimitScope.PERSON, null, 1_000L, null, 7, NOW);
        spend(actor, 600, 300, 0.5, NOW);
        assertTrue(limits.check(new ActorId(actor)).isEmpty());
        spend(actor, 100, 0, 0.1, NOW);
        var breach = limits.check(new ActorId(actor)).orElseThrow();
        assertEquals(AiUsageLimitScope.PERSON, breach.scope());
        assertEquals(AiUsageLimitService.Breach.Budget.TOKENS, breach.budget());
        // Another person has their own budget of the same size.
        assertTrue(limits.check(new ActorId(other)).isEmpty());
    }

    @Test void aServiceAccountIsBoundByTheTenantsBudgetAndByNoPersons() {
        UUID bot = person();
        jdbc.sql("UPDATE actors SET account_type = 'SERVICE' WHERE id = :id").param("id", bot).update();
        limit(AiUsageLimitScope.PERSON, null, 1_000L, null, 7, NOW);
        // Every group turn of a channel is its bot's: a budget meant for each person would stop it at once.
        spend(bot, 5_000, 0, 0.5, NOW);
        assertTrue(limits.check(new ActorId(bot)).isEmpty());
        // A person is still held to their own.
        spend(actor, 1_000, 0, 0.1, NOW);
        assertEquals(AiUsageLimitScope.PERSON, limits.check(new ActorId(actor)).orElseThrow().scope());
        // What the bot spent counts in the Tenant's budget, which binds it like anyone. That budget was set yesterday,
        // so today's spend is after its anchor.
        limit(AiUsageLimitScope.TENANT, null, 5_500L, null, 7, NOW.minus(Duration.ofDays(1)));
        assertEquals(AiUsageLimitScope.TENANT, limits.check(new ActorId(bot)).orElseThrow().scope());
    }

    @Test void systemWorkIsNeitherCountedNorRefused() {
        limit(AiUsageLimitScope.TENANT, null, 1_000L, null, 7, NOW);
        // Indexing a Source carries no person; it must not exhaust the Tenant's budget.
        recorder.record(AiUsage.tokens(tenant, null, AiUsageFlow.EMBEDDING_INDEXING, "OpenAI", "text-embedding-3", null,
                null, "INTERNAL", 900_000, 0, 0, 12.0, NOW));
        assertTrue(limits.check(new ActorId(actor)).isEmpty());
    }

    @Test void aGroupBudgetCountsEveryMemberAndBindsEveryMember() {
        limit(AiUsageLimitScope.GROUP, group, 1_000L, null, 7, NOW);
        spend(actor, 600, 0, 0.1, NOW);
        spend(other, 500, 0, 0.1, NOW);
        // Neither person spent the budget alone; together they did, so both are refused.
        assertEquals(AiUsageLimitScope.GROUP, limits.check(new ActorId(actor)).orElseThrow().scope());
        assertEquals("Pháp chế", limits.check(new ActorId(other)).orElseThrow().groupName());
    }

    @Test void aGroupLimitDoesNotBindSomeoneOutsideThatGroup() {
        UUID outsider = person();
        limit(AiUsageLimitScope.GROUP, group, 10L, null, 7, NOW);
        spend(actor, 600, 0, 0.1, NOW);
        assertTrue(limits.check(new ActorId(outsider)).isEmpty());
    }

    @Test void aLimitCountsOnlyWhatIsSpentFromTheMomentItIsSet() {
        // Earlier days and earlier the same UTC day are both before the anchor.
        spend(actor, 5_000, 0, 1.0, NOW.minus(Duration.ofDays(2)));
        spend(actor, 900, 0, 0.1, NOW.minus(Duration.ofHours(3)));
        limits.create(new ActorId(other), new AiUsageLimit(UUID.randomUUID(), AiUsageLimitScope.PERSON, null, null,
                1_000L, null, 3, true));
        assertTrue(limits.check(new ActorId(actor)).isEmpty(), "spend before the anchor must not count");
        spend(actor, 600, 0, 0.1, NOW);
        assertEquals(600L, limits.standing(new ActorId(actor)).orElseThrow().tokensUsed());
        spend(actor, 400, 0, 0.1, NOW);
        var breach = limits.check(new ActorId(actor)).orElseThrow();
        // Three whole UTC days from the anchor's day: the period ends at midnight after 2026-09-23.
        assertEquals(Instant.parse("2026-09-24T00:00:00Z"), breach.resetsAt());
        assertEquals(NOW, limits.standing(new ActorId(actor)).orElseThrow().periodStart());
    }

    @Test void theCountStartsAgainAtZeroWhenThePeriodEnds() {
        limit(AiUsageLimitScope.PERSON, null, 1_000L, null, 3, NOW);
        spend(actor, 1_500, 0, 0.1, NOW);
        assertTrue(limits.check(new ActorId(actor)).isPresent());
        Instant nextPeriod = Instant.parse("2026-09-24T00:00:00Z");
        limits = at(nextPeriod.plus(Duration.ofHours(5)));
        assertTrue(limits.check(new ActorId(actor)).isEmpty(), "a new period starts at 0");
        var standing = limits.standing(new ActorId(actor)).orElseThrow();
        assertEquals(0L, standing.tokensUsed());
        assertEquals(nextPeriod, standing.periodStart(), "the next period starts at the boundary, not at now");
        assertEquals(Instant.parse("2026-09-27T00:00:00Z"), standing.resetsAt());
        spend(actor, 1_000, 0, 0.1, nextPeriod.plus(Duration.ofHours(5)));
        assertEquals(Instant.parse("2026-09-27T00:00:00Z"), limits.check(new ActorId(actor)).orElseThrow().resetsAt());
    }

    @Test void aCostBudgetBindsOnPriceAndAnUnpricedCallOnlyAddsTokens() {
        limit(AiUsageLimitScope.TENANT, null, null, new BigDecimal("1.00"), 7, NOW);
        recorder.record(AiUsage.unknown(tenant, actor, AiUsageFlow.CHAT, "vLLM", "qwen3", null, null, "INTERNAL", NOW));
        assertTrue(limits.check(new ActorId(actor)).isEmpty(), "an unpriced call carries no cost to weigh");
        spend(actor, 10, 10, 1.20, NOW);
        assertEquals(AiUsageLimitService.Breach.Budget.COST, limits.check(new ActorId(actor)).orElseThrow().budget());
    }

    @Test void aDisabledLimitKeepsItsBudgetButRefusesNothing() {
        UUID id = limit(AiUsageLimitScope.PERSON, null, 10L, null, 7, NOW);
        spend(actor, 600, 0, 0.1, NOW);
        assertFalse(limits.check(new ActorId(actor)).isEmpty());
        var stored = repository.find(tenant, id).orElseThrow();
        repository.update(tenant, new AiUsageLimit(id, stored.limit().scope(), stored.limit().groupId(), stored.limit().groupName(),
                stored.limit().tokenBudget(), stored.limit().costBudgetUsd(), stored.limit().periodDays(), false));
        // The cache would otherwise hold the previous answer for a minute.
        limits = at(NOW);
        assertTrue(limits.check(new ActorId(actor)).isEmpty());
    }

    @Test void theTightestBudgetIsTheOneAPersonSees() {
        limit(AiUsageLimitScope.TENANT, null, 10_000L, null, 7, NOW);
        limit(AiUsageLimitScope.PERSON, null, 1_000L, null, 7, NOW);
        spend(actor, 800, 0, 0.1, NOW);
        var standing = limits.standing(new ActorId(actor)).orElseThrow();
        assertEquals(AiUsageLimitScope.PERSON, standing.scope());
        assertEquals(800L, standing.tokensUsed());
        assertEquals(1_000L, standing.tokenBudget());
    }

    @Test void nothingIsWeighedWhenTheTenantSetsNoLimit() {
        spend(actor, 10_000_000, 0, 500.0, NOW);
        assertTrue(limits.check(new ActorId(actor)).isEmpty());
        assertTrue(limits.standing(new ActorId(actor)).isEmpty());
    }

    private IamAuthorization authorization() {
        var authorization = mock(IamAuthorization.class);
        when(authorization.require(any(), any(), ArgumentMatchers.anyBoolean()))
                .thenReturn(new IamAccess(new TenantId(tenant), Authority.GLOBAL));
        return authorization;
    }

    private UUID person() {
        UUID id = UUID.randomUUID();
        jdbc.sql("INSERT INTO actors(id) VALUES (:id)").param("id", id).update();
        jdbc.sql("INSERT INTO tenant_memberships(tenant_id, actor_id, role, status) VALUES (:tenant, :actor, 'MEMBER', 'ACTIVE')")
                .param("tenant", tenant).param("actor", id).update();
        return id;
    }

    private void member(UUID who) {
        jdbc.sql("INSERT INTO iam_group_memberships(tenant_id, group_id, actor_id) VALUES (:tenant, :group, :actor)")
                .param("tenant", tenant).param("group", group).param("actor", who).update();
    }

    @Test void aNewBudgetKeepsThePeriodAndWhatWasUsed() {
        Instant anchoredAt = NOW.minus(Duration.ofDays(2));
        UUID id = limit(AiUsageLimitScope.PERSON, null, 1_000L, null, 7, anchoredAt);
        spend(actor, 1_200, 0, 0.1, NOW);
        assertTrue(limits.check(new ActorId(actor)).isPresent());
        var raised = limits.update(new ActorId(other), id, changed(id, 2_000L, 7, true));
        assertEquals(1_200L, raised.tokensUsed(), "a new budget keeps what was used");
        assertEquals(anchoredAt, raised.periodStart(), "a new budget keeps the period");
        assertTrue(limits.check(new ActorId(actor)).isEmpty(), "raising the budget lifts the refusal at once");
    }

    @Test void aNewPeriodLengthCountsAgainFromNowAtZero() {
        UUID id = limit(AiUsageLimitScope.PERSON, null, 1_000L, null, 7, NOW.minus(Duration.ofDays(2)));
        spend(actor, 1_200, 0, 0.1, NOW);
        var changed = limits.update(new ActorId(other), id, changed(id, 1_000L, 14, true));
        assertEquals(0L, changed.tokensUsed());
        assertEquals(NOW, changed.periodStart());
        assertEquals(Instant.parse("2026-10-05T00:00:00Z"), changed.resetsAt());
        assertTrue(limits.check(new ActorId(actor)).isEmpty());
    }

    @Test void switchingALimitBackOnCountsAgainFromNowAtZero() {
        UUID id = limit(AiUsageLimitScope.PERSON, null, 1_000L, null, 7, NOW.minus(Duration.ofDays(2)));
        spend(actor, 1_200, 0, 0.1, NOW.minus(Duration.ofDays(1)));
        var off = limits.update(new ActorId(other), id, changed(id, 1_000L, 7, false));
        assertEquals(1_200L, off.tokensUsed(), "switching off keeps the count");
        var on = limits.update(new ActorId(other), id, changed(id, 1_000L, 7, true));
        assertEquals(0L, on.tokensUsed());
        assertEquals(NOW, on.periodStart());
        assertTrue(limits.check(new ActorId(actor)).isEmpty());
    }

    @Test void recalculatingCountsAgainFromNowAtZeroAndIsAudited() {
        UUID id = limit(AiUsageLimitScope.PERSON, null, 1_000L, null, 7, NOW.minus(Duration.ofDays(2)));
        spend(actor, 1_200, 0, 0.5, NOW);
        assertTrue(limits.check(new ActorId(actor)).isPresent());
        var after = limits.recalculate(new ActorId(other), id);
        assertEquals(0L, after.tokensUsed());
        assertEquals(NOW, after.periodStart());
        assertTrue(limits.check(new ActorId(actor)).isEmpty(), "what was spent before now no longer counts");
        spend(actor, 300, 0, 0.1, NOW);
        assertEquals(300L, limits.standing(new ActorId(actor)).orElseThrow().tokensUsed());
        var recorded = ArgumentCaptor.forClass(AuditRecord.class);
        verify(audit).record(recorded.capture());
        assertEquals(AuditAction.AI_LIMIT_RECALCULATE, recorded.getValue().action());
        @SuppressWarnings("unchecked")
        var before = (Map<String, Object>) recorded.getValue().details().get("before");
        assertEquals(1_200L, before.get("tokensUsed"));
        assertEquals(NOW.minus(Duration.ofDays(2)).toString(), before.get("periodStart"));
    }

    @Test void aRefusedTurnIsNotAudited() {
        limit(AiUsageLimitScope.PERSON, null, 10L, null, 7, NOW);
        spend(actor, 600, 0, 0.1, NOW);
        assertThrows(AiUsageLimitException.class, () -> limits.enforce(new ActorId(actor)));
        verify(audit, never()).record(any());
    }

    private AiUsageLimitService at(Instant now) {
        return new AiUsageLimitService(authorization(), repository, audit, Clock.fixed(now, ZoneOffset.UTC));
    }

    private static AiUsageLimit changed(UUID id, long tokens, int days, boolean enabled) {
        return new AiUsageLimit(id, AiUsageLimitScope.PERSON, null, null, tokens, null, days, enabled);
    }

    private UUID limit(AiUsageLimitScope scope, @Nullable UUID groupId, @Nullable Long tokens,
                       @Nullable BigDecimal cost, int days, Instant anchoredAt) {
        UUID id = UUID.randomUUID();
        repository.insert(tenant, new AiUsageLimit(id, scope, groupId, null, tokens, cost, days, true), anchoredAt);
        return id;
    }

    private void spend(UUID who, long input, long output, double cost, Instant at) {
        recorder.record(AiUsage.tokens(tenant, who, AiUsageFlow.CHAT, "OpenAI", "gpt-5.1", null, null, "EXTERNAL",
                input, output, 0, cost, at));
    }
}
