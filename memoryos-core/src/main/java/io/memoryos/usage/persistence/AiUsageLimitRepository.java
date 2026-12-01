package io.memoryos.usage.persistence;

import io.memoryos.usage.AiUsageLimit;
import io.memoryos.usage.AiUsageLimitScope;
import java.math.BigDecimal;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Types;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/**
 * The configured spending limits, the instant each one's count started, and the spend each one is measured against
 * since then.
 */
@Repository
@SuppressWarnings({"SqlResolve", "SqlNoDataSourceInspection"})
public class AiUsageLimitRepository {
    private final JdbcClient jdbc;

    public AiUsageLimitRepository(JdbcClient jdbc) { this.jdbc = jdbc; }

    /** A limit as stored, with the instant its current count started. */
    public record Stored(AiUsageLimit limit, Instant anchoredAt) {}

    /** Spend counted against a limit. Tokens exclude cache reads, as Onyx's token budget does. */
    public record Spend(long tokens, BigDecimal cost) {}

    private static final String SELECT = """
            SELECT l.id, l.scope, l.group_id, g.name AS group_name, l.token_budget, l.cost_budget_usd,
                   l.period_days, l.enabled, l.anchored_at
            FROM ai_usage_limit l
            LEFT JOIN iam_groups g ON g.tenant_id = l.tenant_id AND g.id = l.group_id
            WHERE l.tenant_id = :tenant
            """;

    public List<Stored> list(UUID tenant) {
        return jdbc.sql(SELECT + " ORDER BY l.scope, g.name NULLS FIRST").param("tenant", tenant)
                .query(AiUsageLimitRepository::stored).list();
    }

    public Optional<Stored> find(UUID tenant, UUID id) {
        return jdbc.sql(SELECT + " AND l.id = :id").param("tenant", tenant).param("id", id)
                .query(AiUsageLimitRepository::stored).optional();
    }

    /** Only the limits that are switched on; a limit kept but disabled never refuses a turn. */
    public List<Stored> enabled(UUID tenant) {
        return jdbc.sql(SELECT + " AND l.enabled ORDER BY l.scope").param("tenant", tenant)
                .query(AiUsageLimitRepository::stored).list();
    }

    /** The short circuit every chat turn runs: a Tenant with no limit never reads the ledger. */
    public boolean anyEnabled(UUID tenant) {
        return jdbc.sql("SELECT 1 FROM ai_usage_limit WHERE tenant_id = :tenant AND enabled LIMIT 1")
                .param("tenant", tenant).query(Integer.class).optional().isPresent();
    }

    /** A new limit, counting from {@code anchoredAt}. */
    public void insert(UUID tenant, AiUsageLimit limit, Instant anchoredAt) {
        jdbc.sql("""
                        INSERT INTO ai_usage_limit(id, tenant_id, scope, group_id, token_budget, cost_budget_usd,
                                                   period_days, enabled, anchored_at)
                        VALUES (:id, :tenant, :scope, :group, :tokens, :cost, :days, :enabled, :anchoredAt)
                        """)
                .param("id", limit.id()).param("tenant", tenant).param("scope", limit.scope().name())
                .param("group", limit.groupId(), Types.OTHER).param("tokens", limit.tokenBudget(), Types.BIGINT)
                .param("cost", limit.costBudgetUsd(), Types.NUMERIC).param("days", limit.periodDays())
                .param("enabled", limit.enabled()).param("anchoredAt", anchoredAt.atOffset(ZoneOffset.UTC)).update();
        setAside(tenant, limit.id(), anchoredAt);
    }

    /** The budgets, the period and the switch; when the count started is changed only by {@link #anchor}. */
    public void update(UUID tenant, AiUsageLimit limit) {
        jdbc.sql("""
                        UPDATE ai_usage_limit SET token_budget = :tokens, cost_budget_usd = :cost, period_days = :days,
                               enabled = :enabled, updated_at = CURRENT_TIMESTAMP
                        WHERE tenant_id = :tenant AND id = :id
                        """)
                .param("tenant", tenant).param("id", limit.id()).param("tokens", limit.tokenBudget(), Types.BIGINT)
                .param("cost", limit.costBudgetUsd(), Types.NUMERIC).param("days", limit.periodDays())
                .param("enabled", limit.enabled()).update();
    }

    /** Starts a limit's count again from {@code anchoredAt}, at 0. */
    public void anchor(UUID tenant, UUID id, Instant anchoredAt) {
        jdbc.sql("""
                        UPDATE ai_usage_limit SET anchored_at = :anchoredAt, updated_at = CURRENT_TIMESTAMP
                        WHERE tenant_id = :tenant AND id = :id
                        """)
                .param("tenant", tenant).param("id", id).param("anchoredAt", anchoredAt.atOffset(ZoneOffset.UTC))
                .update();
        setAside(tenant, id, anchoredAt);
    }

    /**
     * The ledger is a daily rollup, so the anchor's day may already hold spend from before the anchor. What each actor
     * has spent that UTC day so far is kept as the limit's baseline and subtracted while its first period runs.
     */
    private void setAside(UUID tenant, UUID id, Instant anchoredAt) {
        jdbc.sql("DELETE FROM ai_usage_limit_baseline WHERE limit_id = :id").param("id", id).update();
        jdbc.sql("""
                        INSERT INTO ai_usage_limit_baseline(limit_id, tenant_id, actor_id, tokens, cost_usd)
                        SELECT :id, u.tenant_id, u.actor_id, SUM(u.input_tokens + u.output_tokens), SUM(u.cost_usd)
                        FROM ai_usage u
                        WHERE u.tenant_id = :tenant AND u.day = :day AND u.actor_id IS NOT NULL
                        GROUP BY u.tenant_id, u.actor_id
                        """)
                .param("id", id).param("tenant", tenant)
                .param("day", anchoredAt.atOffset(ZoneOffset.UTC).toLocalDate()).update();
    }

    public boolean delete(UUID tenant, UUID id) {
        return jdbc.sql("DELETE FROM ai_usage_limit WHERE tenant_id = :tenant AND id = :id")
                .param("tenant", tenant).param("id", id).update() > 0;
    }

    /** The Groups this person belongs to, so only their Group limits are weighed. */
    public List<UUID> groupsOf(UUID tenant, UUID actor) {
        return jdbc.sql("SELECT group_id FROM iam_group_memberships WHERE tenant_id = :tenant AND actor_id = :actor")
                .param("tenant", tenant).param("actor", actor).query(UUID.class).list();
    }

    /** Only a person: a budget for each person is not one for a service account (MEM-246). */
    private static final String STANDARD =
            "EXISTS (SELECT 1 FROM actors a WHERE a.id = u.actor_id AND a.account_type = 'STANDARD')";

    /**
     * Whose rows a scope counts, read the same way from the ledger and from a baseline. System work carries no actor
     * and is excluded everywhere: indexing a Source must never exhaust anyone's budget. A service account's spend
     * counts in the Tenant's budget and in its Groups', and in no person's.
     */
    private static String whose(AiUsageLimitScope scope) {
        return switch (scope) {
            case TENANT -> "u.actor_id IS NOT NULL";
            case PERSON -> "u.actor_id = :subject AND " + STANDARD;
            case GROUP -> """
                    EXISTS (SELECT 1 FROM iam_group_memberships m
                            WHERE m.tenant_id = u.tenant_id AND m.actor_id = u.actor_id AND m.group_id = :subject)""";
        };
    }

    /**
     * Spend since the UTC day {@code from}, for the whole Tenant, one person or one Group, less the baseline of
     * {@code baselineOf} when the period is the one that started at that limit's anchor.
     */
    public Spend spend(UUID tenant, LocalDate from, AiUsageLimitScope scope, @Nullable UUID subject,
                       @Nullable UUID baselineOf) {
        String filter = whose(scope);
        return jdbc.sql("""
                        SELECT COALESCE(SUM(s.tokens), 0) AS tokens, COALESCE(SUM(s.cost), 0) AS cost FROM (
                            SELECT u.input_tokens + u.output_tokens AS tokens, u.cost_usd AS cost
                            FROM ai_usage u
                            WHERE u.tenant_id = :tenant AND u.day >= :from AND %1$s
                            UNION ALL
                            SELECT -u.tokens, -u.cost_usd
                            FROM ai_usage_limit_baseline u
                            WHERE u.tenant_id = :tenant AND u.limit_id = :baseline AND %1$s
                        ) s
                        """.formatted(filter))
                .param("tenant", tenant).param("from", from).param("subject", subject, Types.OTHER)
                .param("baseline", baselineOf, Types.OTHER)
                .query((r, ignored) -> new Spend(r.getLong("tokens"), r.getBigDecimal("cost"))).single();
    }

    /** The busiest person's spend since {@code from}: what a per-person budget is measured against on the screen. */
    public Spend busiestPerson(UUID tenant, LocalDate from, @Nullable UUID baselineOf) {
        return jdbc.sql("""
                        SELECT SUM(s.tokens) AS tokens, SUM(s.cost) AS cost FROM (
                            SELECT u.actor_id, u.input_tokens + u.output_tokens AS tokens, u.cost_usd AS cost
                            FROM ai_usage u
                            WHERE u.tenant_id = :tenant AND u.day >= :from AND %1$s
                            UNION ALL
                            SELECT u.actor_id, -u.tokens, -u.cost_usd
                            FROM ai_usage_limit_baseline u
                            WHERE u.tenant_id = :tenant AND u.limit_id = :baseline AND %1$s
                        ) s
                        GROUP BY s.actor_id ORDER BY tokens DESC LIMIT 1
                        """.formatted(STANDARD))
                .param("tenant", tenant).param("from", from).param("baseline", baselineOf, Types.OTHER)
                .query((r, ignored) -> new Spend(r.getLong("tokens"), r.getBigDecimal("cost")))
                .optional().orElse(new Spend(0, BigDecimal.ZERO));
    }

    private static Stored stored(ResultSet r, int ignored) throws SQLException {
        Long tokens = r.getObject("token_budget", Long.class);
        AiUsageLimit limit = new AiUsageLimit(r.getObject("id", UUID.class),
                AiUsageLimitScope.valueOf(r.getString("scope")), r.getObject("group_id", UUID.class),
                r.getString("group_name"), tokens, r.getBigDecimal("cost_budget_usd"), r.getInt("period_days"),
                r.getBoolean("enabled"));
        return new Stored(limit, r.getObject("anchored_at", OffsetDateTime.class).toInstant());
    }
}
