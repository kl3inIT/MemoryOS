# AI limits count from when they are set — design

[MEM-123](../../completed/mem-123-ai-usage-limits/design.md) weighs each spending limit against a trailing window:
the last `period_days` UTC days, today included, sliding forward every day. A limit set today therefore counts
yesterday's spend, a refused person frees a little at a time as old days leave the window, and nothing a manager
does starts the count again.

The owner decided on 2026-12-01 that a limit counts from the moment it is set, in fixed periods, and that a manager
can start the count again on purpose. This increment replaces the trailing window with that anchored period. What
counts, where a turn is refused and who may change a limit stay as MEM-123 delivered them.

## Owner decision (2026-12-01)

1. A limit counts only the spend settled from the moment it was set (its anchor) and adds it up through a period of
   `period_days` whole UTC days. When the period ends, what was used goes back to 0 and the next period starts at
   that boundary.
2. Changing a budget starts the count again from now at 0, as a new period length does: spend before the change never uses up the new budget (owner decision 2026-12-20).
3. Changing the period's length, or switching a disabled limit back on, starts the count again from now at 0.
4. A **Recalculate from now** action starts the count again from now at 0 and is recorded in the audit stream.
5. Every limit that exists when this ships starts again from 0 at deployment.
6. `resetsAt` is the end of the current period, not the moment the oldest day leaves a window.

Kept from MEM-123: cache reads are not in the token budget; system work (no actor) fills no budget; `PERSON` is one
budget for each person and never binds a service account; a person in a capped Group is bound by the tighter budget;
an unpriced model adds tokens but no cost, so only a token budget binds it; a refused turn is a `429` with
`Retry-After` and is not audited.

## The period

A limit stores `anchored_at`, the instant its count started. Its periods are runs of `period_days` whole UTC days,
the anchor's own day being the first:

- period *k* covers the UTC days `[anchorDay + k·N, anchorDay + (k+1)·N)`, where `N = period_days` and *k* is the
  number of whole periods since the anchor's day, so the current period is the one that contains today;
- the first period starts at the anchor instant itself; every later one starts at UTC midnight;
- the period ends, and `resetsAt` falls, at `anchorDay + (k+1)·N` 00:00 UTC.

Example: a 7-day limit set at 2026-12-01 14:37 UTC counts from 14:37 that day until 2026-12-08 00:00 UTC, then
from 2026-12-08 00:00 to 2026-12-15 00:00, and so on.

**Why boundaries at UTC midnight.** `ai_usage` is a daily UTC rollup, as Onyx's `user_usage` is: one accumulating row
per day, with no time inside it. A boundary in the middle of a day could not split that day's row. Only the anchor
needs a cut inside a day, and it can have one because the anchor is a moment the application chooses and can take a
snapshot at (below). Later boundaries fall at midnight, where the ledger already splits. A first period is therefore
up to one day shorter than `period_days × 24` hours, never longer, and the anchor's day still counts as one of its
days, as today counted in the trailing window.

Rejected: boundaries at `anchored_at + k·N·24h`. Each boundary would need its own snapshot at the exact boundary
instant, which means a scheduled job writing on the hot path of the ledger for every limit; the gain is a reset at
the anchor's clock time instead of at midnight UTC. Rejected also: a finer ledger (hourly or per call); it changes
the recording, reporting and export contracts of every flow to serve one consumer.

## Counting from the anchor inside its day

The anchor's day may already hold spend from before the anchor. When a limit is anchored, the same transaction
copies what each person has spent on that UTC day so far into `ai_usage_limit_baseline` (one row per limit and
actor, tokens excluding cache reads, and cost). While the current period is the first one, the count is the ledger
from the anchor's day on, minus the baseline, both read through the same scope filter:

- `TENANT`: every row with an actor;
- `PERSON`: the person's own rows, standard accounts only;
- `GROUP`: the rows of the Group's members at query time, as the ledger has always been read for a Group.

Each actor's baseline is a part of that actor's own row for the day, so subtracting it never drives a total below
zero. From the second period on the baseline is not read; the next anchor replaces it.

Per actor rather than one total per limit, because a `PERSON` limit is a separate budget for each person and a
`GROUP` total depends on who belongs to the Group when it is read. One snapshot shape serves all three scopes.

Precision is unchanged from MEM-123: the count reads settled spend. A turn that settles in the same instant as the
anchor may land on either side of it.

## What starts the count again

| Change | Anchor | Used |
| --- | --- | --- |
| Create a limit | now | 0 |
| Change a token or cost budget | kept | kept |
| Switch a limit off | kept | kept (a disabled limit refuses nothing) |
| Switch a disabled limit on | now | 0 |
| Change `period_days` | now | 0 |
| Recalculate from now | now | 0 |
| Deploy V208 | the migration's time | 0 |

Raising a budget in the middle of a period lifts a refusal at once; lowering it may refuse the next turn at once.

## Recalculate from now

`POST /api/ai-costs/limits/{limitId}/recalculate` re-anchors the limit at now and answers the limit with its new
period and 0 used. It requires `MODELS_MANAGE`, like every other limit change. It is recorded as
`ai_limit.recalculate` with the scope, the Group, and `before` (the discarded period's start and what had been used
in it; for `PERSON`, the busiest person) and `after` (the new period's start). A refused turn stays unaudited;
recalculation is a manager's decision, so it is evidence.

The change and the update record `anchoredAt` beside the budgets in `ai_limit.create` and `ai_limit.update`, so the
audit stream shows when an update started the count again.

## Contract

- `AiUsageLimit` (the list, create, update and recalculate answers) gains `periodStart` and `resetsAt`. Create,
  update and recalculate now answer the limit with what has been used in its period instead of zeroes.
- `AiUsageStanding` (`GET /api/ai-costs/limits/mine`) gains `periodStart`; `resetsAt` is the period's end.
- The refusal's `resetsAt` and `Retry-After` are the period's end.

## Schema

`V208__ai_usage_limit_anchor.sql`:

- `ai_usage_limit.anchored_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP`. Existing rows take the migration's
  time, which is the owner's reset at deployment. The default also keeps an insert of the previous release valid, so
  the previous release runs against V208 and rollback needs no restore.
- `ai_usage_limit_baseline(limit_id, tenant_id, actor_id, tokens, cost_usd)`, keyed by limit and actor, removed with
  its limit.
- A backfill copies today's spend into the baseline of every existing limit, so the reset at deployment does not
  count what was spent earlier that day.

## Screens

- *Theo dõi › Chi phí AI › Hạn mức chi tiêu*: each row reads its period ("Since {{start}} · resets {{end}}"), and a
  **Recalculate from now** button opens a confirmation that says the count restarts at 0 and the change is recorded.
- *Cài đặt › Mức sử dụng*: the member's budget says since when it counts and when it resets, as a moment, not a day,
  because the boundary is midnight UTC, which is 07:00 in Vietnam.

## Scope

In: the anchored period and its baseline, the four rules above, the recalculate endpoint and its audit, V208 and
its backfill, the contract and generated client, the two screens, the spec and verification matrix.

Out: threshold warnings, limits managed by a Group manager, reservations that close the concurrency gap, and any
change to what counts or where a turn is refused.
