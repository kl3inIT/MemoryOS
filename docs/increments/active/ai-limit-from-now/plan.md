# AI limits count from when they are set — plan

One pull request, one commit per concern. [Design](design.md).

- [x] 1. Docs: this increment, and the roadmap row.
- [x] 2. `V208__ai_usage_limit_anchor.sql`: `anchored_at` with its default, `ai_usage_limit_baseline`, and the
      backfill of today's spend for every existing limit.
- [x] 3. `io.memoryos.usage`: `AiUsagePeriod` (the period arithmetic), `AiUsageLimitRepository` (anchor with its
      baseline, spend since a day minus the baseline, the busiest person likewise), `AiUsageLimitService` (the
      anchored count, `resetsAt` at the period's end, the re-anchoring rules of create and update, `recalculate`),
      `AuditAction.AI_LIMIT_RECALCULATE`.
- [x] 4. HTTP: `POST /api/ai-costs/limits/{limitId}/recalculate`; `periodStart` and `resetsAt` on `AiUsageLimit`,
      `periodStart` on `AiUsageStanding`; `openapi.yml` and the Hey API client regenerated.
- [x] 5. Web: the period and the **Recalculate from now** confirmation on each limit row; since when and until when
      on the member's budget; Vietnamese copy.
- [x] 6. Tests: the period arithmetic; anchored counting inside the anchor's day; reset at the period's end; a budget
      change keeps what was used; a period change and switching back on restart at 0; recalculation restarts at 0
      and is audited; the V208 backfill; the API route and its gate; the two screens.
- [x] 7. Docs: [AI usage](../../../specs/ai-usage.md) "Spending limits" rewritten for the anchored period and its
      stale introduction fixed; [verification matrix](../../../tests/ai-usage.md). The audit catalog is read from
      `AuditAction`, so `ai_limit.recalculate` needs no other entry.
- [ ] 8. Gates: `gradlew clean check`, `pnpm --dir web check`; open the pull request, not merged.

## Verification (2026-12-01, local Windows)

- Backend: `:memoryos-core:test --tests 'io.memoryos.usage.*'` with the audit, `ModulithArchitectureTest` and
  `CoreDependencyRulesTest` suites; `:memoryos-api:test --tests '*OpenApiContractTest*'` and
  `--tests '*ChatSessionApiIntegrationTest.spendingLimits*'`: all green. A full `clean check` was started and stopped
  by the machine for low memory before its tests ran; the full gate is left to the pull request's CI.
- Web: every step of `pnpm check` run directly with node (the pnpm shim fails on this machine): the regenerated client,
  the Playwright image pin, the i18n audit, knip, oxlint, oxfmt, `tsc -b`, the whole Vitest suite (231 files, 1573
  tests) and `vite build` with an unchanged route tree. The bundle budget step was missed in that run: CI found the
  initial load at 332,187 of 332,000 gzip bytes, and moving the new copy to Vietnamese source keys (English loads on
  demand) and dropping an unused limits string brought it to 331,981 without changing the budget.

## Open

- After merge: move this increment to `completed/` and reconcile the roadmap once the owner accepts it on staging.
