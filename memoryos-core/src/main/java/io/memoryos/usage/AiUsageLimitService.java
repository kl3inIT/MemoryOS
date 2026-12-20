package io.memoryos.usage;

import io.memoryos.audit.AuditAction;
import io.memoryos.audit.AuditRecord;
import io.memoryos.audit.AuditTrail;
import io.memoryos.iam.IamAuthorization;
import io.memoryos.iam.IamCapability;
import io.memoryos.shared.ActorId;
import io.memoryos.shared.TenantId;
import io.memoryos.usage.persistence.AiUsageLimitRepository;
import io.memoryos.usage.persistence.AiUsageLimitRepository.Spend;
import io.memoryos.usage.persistence.AiUsageLimitRepository.Stored;
import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.format.DateTimeFormatter;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.jspecify.annotations.Nullable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * What a Tenant, a Group and a person may spend on AI (MEM-123), and the check a chat turn runs before its provider is
 * called. A limit counts the spend settled since it was set, in periods of {@code period_days} whole UTC days that
 * start again at 0 when they end ({@link AiUsagePeriod}, owner decision 2026-12-01). The check reads spend that has
 * settled: turns still running are invisible to it, as in Onyx, so turns started at the same moment can overshoot the
 * cap together. The next turn is refused.
 */
@Service
public class AiUsageLimitService {
    /** As in Onyx, a Tenant with no limit must not pay for a query on every turn. */
    private static final long CACHE_MILLIS = 60_000;

    private final IamAuthorization authorization;
    private final AiUsageLimitRepository limits;
    private final AuditTrail audit;
    private final Clock clock;
    private final Map<UUID, Cached> configured = new ConcurrentHashMap<>();

    @Autowired
    public AiUsageLimitService(IamAuthorization authorization, AiUsageLimitRepository limits, AuditTrail audit) {
        this(authorization, limits, audit, Clock.systemUTC());
    }

    AiUsageLimitService(IamAuthorization authorization, AiUsageLimitRepository limits, AuditTrail audit, Clock clock) {
        this.authorization = authorization;
        this.limits = limits;
        this.audit = audit;
        this.clock = clock;
    }

    private record Cached(boolean any, long readAt) {}

    /** The limit a turn would exceed: which budget bound it, and when its period ends and the count starts again. */
    public record Breach(AiUsageLimitScope scope, @Nullable String groupName, Budget budget, Instant resetsAt) {
        public enum Budget { TOKENS, COST }
    }

    /** What a person has spent against the limit that binds them in its current period, for their own usage page. */
    public record Standing(AiUsageLimitScope scope, @Nullable String groupName, @Nullable Long tokenBudget,
                           long tokensUsed, @Nullable BigDecimal costBudgetUsd, BigDecimal costUsed,
                           int periodDays, Instant periodStart, Instant resetsAt) {}

    /**
     * The check a chat turn runs. Returns the binding limit when the turn must be refused, and nothing when the turn
     * is within every budget.
     */
    @Transactional(readOnly = true)
    public Optional<Breach> check(ActorId actor) {
        return breach(actor);
    }

    /**
     * The check with its refusal: what a chat turn calls, so every caller refuses the same way. The refusal leaves a
     * caller's transaction usable, since a caller may catch it and carry on.
     */
    @Transactional(readOnly = true, noRollbackFor = AiUsageLimitException.class)
    public void enforce(ActorId actor) {
        breach(actor).ifPresent(breach -> { throw new AiUsageLimitException(breach, message(breach)); });
    }

    private Optional<Breach> breach(ActorId actor) {
        TenantId tenant = member(actor);
        if (!anyConfigured(tenant.value())) return Optional.empty();
        for (Weighed weighed : weigh(tenant.value(), actor.value())) {
            if (weighed.breach() != null) return Optional.of(weighed.breach());
        }
        return Optional.empty();
    }

    private static String message(Breach breach) {
        String whose = switch (breach.scope()) {
            case TENANT -> "your organization";
            case GROUP -> breach.groupName() == null ? "your Group" : "the Group " + breach.groupName();
            case PERSON -> "you";
        };
        return "The AI budget for " + whose + " is spent. It resets on "
                + DateTimeFormatter.ISO_INSTANT.format(breach.resetsAt()) + ".";
    }

    /** The budget that binds this person, for the banner on their own usage page; the tightest one is shown. */
    @Transactional(readOnly = true)
    public Optional<Standing> standing(ActorId actor) {
        TenantId tenant = member(actor);
        if (!anyConfigured(tenant.value())) return Optional.empty();
        return weigh(tenant.value(), actor.value()).stream()
                .min((left, right) -> Double.compare(right.share(), left.share()))
                .map(Weighed::standing);
    }

    private boolean anyConfigured(UUID tenant) {
        long now = clock.millis();
        Cached cached = configured.get(tenant);
        if (cached != null && now - cached.readAt() < CACHE_MILLIS) return cached.any();
        boolean any = limits.anyEnabled(tenant);
        configured.put(tenant, new Cached(any, now));
        return any;
    }

    private void forget(UUID tenant) {
        configured.remove(tenant);
    }

    private record Weighed(AiUsageLimit limit, AiUsagePeriod period, Spend spend, @Nullable Breach breach,
                           double share) {
        Standing standing() {
            return new Standing(limit.scope(), limit.groupName(), limit.tokenBudget(), spend.tokens(),
                    limit.costBudgetUsd(), spend.cost(), limit.periodDays(), period.start(), period.end());
        }
    }

    /**
     * Every limit that applies to this person, with what has been spent against it in its current period. A Group
     * limit applies only to the Groups the person belongs to, and the tightest of them binds. Onyx lets a person
     * escape a strict Group's cap when any other Group of theirs is under budget; MemoryOS does not, because a
     * person's spend already counts in every Group they belong to.
     */
    private List<Weighed> weigh(UUID tenant, UUID actor) {
        List<Stored> configuredLimits = limits.enabled(tenant);
        if (configuredLimits.isEmpty()) return List.of();
        List<UUID> groups = configuredLimits.stream().anyMatch(stored -> stored.limit().scope() == AiUsageLimitScope.GROUP)
                ? limits.groupsOf(tenant, actor) : List.of();
        Instant now = now();
        List<Weighed> weighed = new ArrayList<>();
        for (Stored stored : configuredLimits) {
            AiUsageLimit limit = stored.limit();
            UUID subject = switch (limit.scope()) {
                case TENANT -> null;
                case PERSON -> actor;
                case GROUP -> limit.groupId();
            };
            if (limit.scope() == AiUsageLimitScope.GROUP && !groups.contains(limit.groupId())) continue;
            AiUsagePeriod period = AiUsagePeriod.of(stored.anchoredAt(), limit.periodDays(), now);
            Spend spend = limits.spend(tenant, period.fromDay(), limit.scope(), subject, baselineOf(stored, period));
            weighed.add(measure(limit, period, spend));
        }
        return weighed;
    }

    private static Weighed measure(AiUsageLimit limit, AiUsagePeriod period, Spend spend) {
        boolean overTokens = limit.tokenBudget() != null && spend.tokens() >= limit.tokenBudget();
        boolean overCost = limit.costBudgetUsd() != null && spend.cost().compareTo(limit.costBudgetUsd()) >= 0;
        // Nothing frees before the period ends: the count only grows until then, and then it starts again at 0.
        Breach breach = overTokens || overCost
                ? new Breach(limit.scope(), limit.groupName(), overTokens ? Breach.Budget.TOKENS : Breach.Budget.COST,
                        period.end())
                : null;
        return new Weighed(limit, period, spend, breach, share(limit, spend));
    }

    private static double share(AiUsageLimit limit, Spend spend) {
        double byTokens = limit.tokenBudget() == null ? 0 : (double) spend.tokens() / limit.tokenBudget();
        double byCost = limit.costBudgetUsd() == null || limit.costBudgetUsd().signum() == 0 ? 0
                : spend.cost().doubleValue() / limit.costBudgetUsd().doubleValue();
        return Math.max(byTokens, byCost);
    }

    /** The anchor's day is counted from the anchor on only in the period that started there. */
    private static @Nullable UUID baselineOf(Stored stored, AiUsagePeriod period) {
        return period.startsAtAnchor() ? stored.limit().id() : null;
    }

    /** The database keeps microseconds, so an anchor is taken at that precision and reads back unchanged. */
    private Instant now() {
        return clock.instant().truncatedTo(ChronoUnit.MICROS);
    }

    // Administration. Every limit is a model manager's decision about spending, and every change is recorded.

    /**
     * A limit with what has been spent against it in its current period and when that period started and ends, so
     * the screen shows all of it on one row.
     */
    public record Configured(AiUsageLimit limit, long tokensUsed, BigDecimal costUsed, Instant periodStart,
                             Instant resetsAt) {}

    @Transactional(readOnly = true)
    public List<Configured> list(ActorId manager) {
        UUID tenant = manage(manager).value();
        Instant now = now();
        return limits.list(tenant).stream().map(stored -> configured(tenant, stored, now)).toList();
    }

    private Configured configured(UUID tenant, Stored stored, Instant now) {
        AiUsageLimit limit = stored.limit();
        AiUsagePeriod period = AiUsagePeriod.of(stored.anchoredAt(), limit.periodDays(), now);
        // A per-person budget has no single total; the busiest person is the one closest to it.
        Spend spend = limit.scope() == AiUsageLimitScope.PERSON
                ? limits.busiestPerson(tenant, period.fromDay(), baselineOf(stored, period))
                : limits.spend(tenant, period.fromDay(), limit.scope(), limit.groupId(), baselineOf(stored, period));
        return new Configured(limit, spend.tokens(), spend.cost(), period.start(), period.end());
    }

    /** A new limit counts from now. */
    @Transactional
    public Configured create(ActorId manager, AiUsageLimit limit) {
        TenantId tenant = manage(manager);
        AiUsageLimit created = new AiUsageLimit(UUID.randomUUID(), limit.scope(), limit.groupId(), limit.groupName(),
                limit.tokenBudget(), limit.costBudgetUsd(), limit.periodDays(), limit.enabled());
        Instant now = now();
        limits.insert(tenant.value(), created, now);
        forget(tenant.value());
        audit.record(record(AuditAction.AI_LIMIT_CREATE, tenant, manager, created)
                .detail("after", budget(created, now)).build());
        return reread(tenant, created.id(), now);
    }

    /**
     * A new budget, a new period length, or switching a disabled limit back on starts the count again from now at 0:
     * a limit counts from the moment it is set, so spend before the change never uses up the new budget. Switching a
     * limit off keeps its count.
     */
    @Transactional
    public Configured update(ActorId manager, UUID id, AiUsageLimit changes) {
        TenantId tenant = manage(manager);
        Stored before = limits.find(tenant.value(), id).orElseThrow(AiCostException::limitNotFound);
        AiUsageLimit previous = before.limit();
        if (changes.scope() != previous.scope() || !Objects.equals(changes.groupId(), previous.groupId()))
            throw AiCostException.invalid("A limit keeps who it applies to; remove it and set a new one instead.");
        AiUsageLimit after = new AiUsageLimit(id, previous.scope(), previous.groupId(), previous.groupName(),
                changes.tokenBudget(), changes.costBudgetUsd(), changes.periodDays(), changes.enabled());
        limits.update(tenant.value(), after);
        Instant now = now();
        Instant anchoredAt = before.anchoredAt();
        boolean budgetChanged = !Objects.equals(after.tokenBudget(), previous.tokenBudget())
                || !Objects.equals(after.costBudgetUsd(), previous.costBudgetUsd());
        if (budgetChanged || after.periodDays() != previous.periodDays() || after.enabled() && !previous.enabled()) {
            anchoredAt = now;
            limits.anchor(tenant.value(), id, anchoredAt);
        }
        forget(tenant.value());
        audit.record(record(AuditAction.AI_LIMIT_UPDATE, tenant, manager, after)
                .detail("before", budget(previous, before.anchoredAt())).detail("after", budget(after, anchoredAt))
                .build());
        return reread(tenant, id, now);
    }

    /**
     * Starts a limit's count again from now at 0, whatever its period, and records what was set aside: a manager's
     * deliberate decision, so it is evidence where a refused turn is not.
     */
    @Transactional
    public Configured recalculate(ActorId manager, UUID id) {
        TenantId tenant = manage(manager);
        Stored before = limits.find(tenant.value(), id).orElseThrow(AiCostException::limitNotFound);
        Instant now = now();
        Configured discarded = configured(tenant.value(), before, now);
        limits.anchor(tenant.value(), id, now);
        Map<String, Object> was = new LinkedHashMap<>();
        was.put("periodStart", discarded.periodStart().toString());
        was.put("tokensUsed", discarded.tokensUsed());
        was.put("costUsed", discarded.costUsed());
        audit.record(record(AuditAction.AI_LIMIT_RECALCULATE, tenant, manager, before.limit())
                .detail("before", was).detail("after", Map.of("periodStart", now.toString())).build());
        return reread(tenant, id, now);
    }

    @Transactional
    public void delete(ActorId manager, UUID id) {
        TenantId tenant = manage(manager);
        Stored before = limits.find(tenant.value(), id).orElseThrow(AiCostException::limitNotFound);
        limits.delete(tenant.value(), id);
        forget(tenant.value());
        audit.record(record(AuditAction.AI_LIMIT_DELETE, tenant, manager, before.limit())
                .detail("before", budget(before.limit(), before.anchoredAt())).build());
    }

    private Configured reread(TenantId tenant, UUID id, Instant now) {
        return configured(tenant.value(), limits.find(tenant.value(), id).orElseThrow(), now);
    }

    private AuditRecord.Builder record(AuditAction action, TenantId tenant, ActorId manager, AiUsageLimit limit) {
        return AuditRecord.of(action, tenant).actor(manager)
                .resource("AI_LIMIT", limit.id(), limit.groupName() == null ? limit.scope().name() : limit.groupName())
                .detail("scope", limit.scope().name()).detail("group", limit.groupName());
    }

    private static Map<String, Object> budget(AiUsageLimit limit, Instant anchoredAt) {
        Map<String, Object> fields = new LinkedHashMap<>();
        fields.put("tokenBudget", limit.tokenBudget());
        fields.put("costBudgetUsd", limit.costBudgetUsd());
        fields.put("periodDays", limit.periodDays());
        fields.put("enabled", limit.enabled());
        fields.put("anchoredAt", anchoredAt.toString());
        return fields;
    }

    /** Any member may be capped, so the check needs their Tenant, not an administrative capability. */
    private TenantId member(ActorId actor) {
        return authorization.require(actor, IamCapability.SYSTEM_BASIC, false).tenantId();
    }

    private TenantId manage(ActorId manager) {
        return authorization.require(manager, IamCapability.MODELS_MANAGE, false).tenantId();
    }
}
