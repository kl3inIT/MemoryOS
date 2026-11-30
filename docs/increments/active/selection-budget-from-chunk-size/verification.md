# Verification: the selection budget follows the chunk size

[Design](design.md) · [Plan](plan.md).

Not benchmarked: the owner dropped the `tools/rag-benchmark` staging comparison the issue proposed on 2026-11-29 and
judged the fix obvious. No retrieval or grounded Chat measure was run for any option.

## Focused tests (2026-11-29, Temurin 25.0.5, aarch64 worker)

`./gradlew :memoryos-core:test --tests '*ChatSearchPropertiesTest' --tests '*SearchToolTest' --tests
'*StructuredDocumentChunkerTest' --tests '*ModulithArchitectureTest' --tests '*CoreDependencyRulesTest'
:memoryos-core:checkRuntimeClasspathIsolation`: all passed (2, 34, 18, 1 and 2 tests).

- `ChatSearchPropertiesTest.selectionBudgetIsOnyxFormulaWithTheChunkSize`: the bound default is 38,400.
- `ChatSearchPropertiesTest.selectionBudgetStaysWithinTheModelsInputLimit`: a 29,427-token input limit (Onyx's
  32,000-token fallback window) lowers the budget to 29,427 and keeps the other sizes; a larger limit keeps the
  default.
- `SearchToolTest.defaultSelectionBudgetShowsAsManyFullCandidatesAsOnyxsBudgetShowsItsChunks`: 50 candidates of three
  768-token chunks each; the selection prompt stays within the budget and shows at least 15 in full.

## The tests tell the options apart

Run once with the default set back to `25 * 512 * 2` (then restored):

| Budget | Candidates shown | In full | Test result |
| --- | --- | --- | --- |
| 25,600 (before) | 11 | 10 | `ChatSearchPropertiesTest` both fail; the `SearchToolTest` case fails with "11 shown, 1 truncated" |
| 38,400 (shipped) | 17 | 16 | pass ("17 shown, 1 truncated", read by raising the asserted minimum) |

Onyx's own budget holds 15 full three-chunk sections of 512 tokens (`_trim_sections_by_tokens`, 25,600 / 1,613).

## Not run here

Redis and OpenSearch integration tests need Docker, which this worker lacks; CI runs them.
