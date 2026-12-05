# AI usage and costs verification matrix

Contract: [AI usage and costs](../specs/ai-usage.md).

| Requirement | Durable verification |
| --- | --- |
| Calls of one day accumulate into one row; a call without a price counts as unknown and adds no cost | `memoryos-core/src/test/java/io/memoryos/usage/AiUsageRecorderTest.java` — `callsOfOneDayAccumulateAndUnknownCostIsCountedNotAddedAsZero` |
| Day, flow, model and boundary each start a separate row; system work without actor or boundary merges into one row (`NULLS NOT DISTINCT`) | `AiUsageRecorderTest.dayFlowModelAndBoundaryStartSeparateRows`, `systemWorkWithoutActorOrBoundaryMergesIntoOneRow` |
| A partly known call adds its reported tokens and cost and still counts as unknown; the guardrail check is its own flow (V138) | `AiUsageRecorderTest.aPartlyKnownCallAddsWhatWasReportedAndStillCountsAsUnknown`, `theGuardrailCheckIsItsOwnFlow` (PostgreSQL) |
| A turn's guards add up to complete, partly known (one silent call keeps the others' totals) or unknown usage, never invented | `memoryos-core/src/test/java/io/memoryos/ai/ModelAccountingTest.java` |
| Work made only of synchronous calls is known once they reported, and unknown when they did not | `ChatModelGuardTest.workMadeOnlyOfSynchronousCallsIsKnownOnceTheyReported`, `aSynchronousCallWithoutUsageIsNeitherKnownNorReported` |
| Deleting catalog entries leaves history unchanged; invalid usage is rejected | `AiUsageRecorderTest.catalogDeletionDoesNotTouchHistoryAndInvalidInputIsRejected` |
| Totals separate known, External and unknown cost and count active people; daily series split by boundary or model; breakdowns rank by cost and label people, Groups, models, flows and providers | `memoryos-core/src/test/java/io/memoryos/usage/AiCostQueriesTest.java` |
| Cached input costs the cache-read rate and defaults to the input rate | `memoryos-core/src/test/java/io/memoryos/ai/ModelPricingTest.java` |
| MEM-269: input written to the cache costs the provider's write rate (Anthropic 1.25 times input), nothing extra elsewhere | `memoryos-core/src/test/java/io/memoryos/ai/ModelPricingTest.java` |
| A Chat turn and its naming call reach the daily ledger with provider, boundary and cost | `memoryos-api/src/test/java/io/memoryos/api/chat/ChatSessionApiIntegrationTest.java` — `aiUsageRecordsTheTurnAndItsNamingToTheDailyLedger` (Spring API, PostgreSQL, synthetic provider) |
| `/api/ai-costs` reports the ledger only to model managers; `/mine` returns only the caller's own usage to any member | `ChatSessionApiIntegrationTest.aiCostsReportTheLedgerOnlyToModelManagers` |
| Settings → Usage shows the caller's spend, tokens per model, model prices with unpriced models and no budget | `web/src/features/usage/my-usage-page.test.tsx` |
| Embedding batches record reported tokens only for a known caller and price them when configured | `memoryos-core/src/test/java/io/memoryos/retrieval/embedding/ValidatedEmbeddingServiceTest.java` — `recordsReportedTokensForAKnownCallerOnlyAndPricesThemWhenConfigured` |
| Only a delivered image is recorded | `memoryos-core/src/test/java/io/memoryos/chat/tools/GenerateImageToolTest.java` — `onlyADeliveredImageIsAddedToAiUsage` |
| A closed dictation session adds its recorded seconds once | `memoryos-core/src/test/java/io/memoryos/voice/VoiceTranscriptionServiceTest.java` — `aClosedSessionAddsItsRecordedSecondsToAiUsageOnce` |
| A usage report is requested, built by the Worker step and downloaded only by model managers; the ZIP holds the three files, neutralizes a formula in data and exports system work | `ChatSessionApiIntegrationTest.usageReportsAreQueuedBuiltAndDownloadedOnlyByModelManagers` (Spring API, PostgreSQL, in-memory object storage) |
| A claim leases the oldest report once; failures requeue until the third attempt; a lapsed lease is reclaimed and the stale Worker cannot finish; reports stay in their Tenant | `memoryos-core/src/test/java/io/memoryos/usage/UsageReportRepositoryTest.java` |
| The PDF draws Vietnamese across the cover and section pages, numbers pages, survives an undrawable character, and is one page for an empty period; top lists fold into "Other" but never a single row | `memoryos-core/src/test/java/io/memoryos/usage/report/UsageReportPdfTest.java` |
| The CSV guard prefixes every formula character Onyx guards and leaves ordinary text alone | `memoryos-core/src/test/java/io/memoryos/usage/report/UsageReportCsvTest.java` |
| The Usage reports section lists ready, building and failed reports, blocks a second request while one builds, requests the chosen period and offers a retry | `web/src/features/usage/usage-reports.test.tsx` |
| A person, Group and Tenant budget each bind on their own; system work never counts; an unpriced call adds no cost; a disabled limit refuses nothing; the tightest budget is the one a person sees | `memoryos-core/src/test/java/io/memoryos/usage/AiUsageLimitServiceTest.java` |
| A limit counts only what is spent from the moment it is set, earlier the same UTC day included; the count goes back to 0 when its period ends and the next period starts at the boundary; `resetsAt` is the period's end | `AiUsageLimitServiceTest.aLimitCountsOnlyWhatIsSpentFromTheMomentItIsSet`, `AiUsageLimitServiceTest.theCountStartsAgainAtZeroWhenThePeriodEnds`, `memoryos-core/src/test/java/io/memoryos/usage/AiUsagePeriodTest.java` |
| A new budget keeps the period and what was used; a new period length and switching back on count again from now at 0; recalculating counts again from now at 0 and is audited with what was set aside; a refused turn is not audited | `AiUsageLimitServiceTest.aNewBudgetKeepsThePeriodAndWhatWasUsed`, `aNewPeriodLengthCountsAgainFromNowAtZero`, `switchingALimitBackOnCountsAgainFromNowAtZero`, `recalculatingCountsAgainFromNowAtZeroAndIsAudited`, `aRefusedTurnIsNotAudited` |
| V208 anchors every existing limit at deployment and sets aside what was spent earlier that UTC day | `memoryos-core/src/test/java/io/memoryos/usage/AiUsageLimitAnchorMigrationTest.java` |
| MEM-246: a service account is bound by the Tenant's budget and by no person's, and its spend is in the totals while it is not counted among the people | `AiUsageLimitServiceTest.aServiceAccountIsBoundByTheTenantsBudgetAndByNoPersons`, `AiCostQueriesTest.aServiceAccountSpendsAndIsNotCountedAmongThePeople` |
| Limits are set and recalculated only by model managers, every change is audited, a spent budget refuses a turn with 429 and `Retry-After`, recalculating frees the person at once, and indexing fills no one's budget | `ChatSessionApiIntegrationTest.spendingLimitsAreSetByModelManagersAndRefuseATurnWithTheBudgetSpent` |
| The Limits section reads a budget beside its usage and its period, keeps a budget when switched off, asks before recalculating from now and refuses to save a limit with no budget; the member's budget says since when it counts and the moment it frees | `web/src/features/usage/usage-limits.test.tsx`, `web/src/features/usage/my-usage-page.test.tsx` |
| A member sees the budget that binds them, and nothing when the Tenant sets none or the answer carries no budget; the API always answers with a body | `web/src/features/usage/my-usage-page.test.tsx`, `ChatSessionApiIntegrationTest` (`$.standing`) |
| HTTP paths and schemas are in the checked-in contract | `memoryos-api/src/test/java/io/memoryos/api/OpenApiContractTest.java` |
| The page shows known and unpriced spend, ranks people and opens a person's detail | `web/src/features/usage/ai-costs.test.tsx` |
| Pricing forms keep unknown pricing distinct from 0/0 and carry the optional cache-read price | `web/src/features/models/model-catalog.test.ts` |

Screens were reviewed at 1280 and 390 pixels with realistic fixtures before merge; no live provider billing reconciliation is claimed.
