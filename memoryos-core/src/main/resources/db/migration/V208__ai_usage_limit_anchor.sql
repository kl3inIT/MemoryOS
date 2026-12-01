-- A spending limit counts from the moment it is set, in periods of period_days whole UTC days, instead of a trailing
-- window (owner decision 2026-12-01). Every existing limit starts again from 0 at this migration.

-- The instant the current count started. Existing rows take the migration's time; the default also keeps an insert
-- of the previous release valid, so that release still runs against this schema.
ALTER TABLE ai_usage_limit ADD COLUMN anchored_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- ai_usage is a daily rollup, so the anchor's own day may already hold spend from before the anchor. What each actor
-- had spent on that UTC day when the limit was anchored is kept here and subtracted while the first period runs.
CREATE TABLE ai_usage_limit_baseline (
    limit_id UUID NOT NULL REFERENCES ai_usage_limit(id) ON DELETE CASCADE,
    tenant_id UUID NOT NULL,
    -- No foreign key, as on ai_usage: the ledger keeps a deleted person's spend.
    actor_id UUID NOT NULL,
    tokens BIGINT NOT NULL CHECK (tokens >= 0),
    cost_usd NUMERIC(18, 8) NOT NULL CHECK (cost_usd >= 0),
    PRIMARY KEY (limit_id, actor_id)
);

-- The reset at deployment must not count what was spent earlier today.
INSERT INTO ai_usage_limit_baseline(limit_id, tenant_id, actor_id, tokens, cost_usd)
SELECT l.id, l.tenant_id, u.actor_id, SUM(u.input_tokens + u.output_tokens), SUM(u.cost_usd)
FROM ai_usage_limit l
JOIN ai_usage u ON u.tenant_id = l.tenant_id
WHERE u.actor_id IS NOT NULL AND u.day = CAST(l.anchored_at AT TIME ZONE 'UTC' AS DATE)
GROUP BY l.id, l.tenant_id, u.actor_id;
