# Plan: the selection budget follows the chunk size

[Design](design.md). One pull request on the branch of #973.

1. `DocumentChunk.MAX_TOKENS` (768) is the one chunk-size constant; `StructuredDocumentChunker.MAX_TOKENS` and the
   chunk's bound read it. Done.
2. `ChatSearchProperties.selectionTokens` defaults to Onyx's formula, `25 * DocumentChunk.MAX_TOKENS * 2` (38,400).
   Done.
3. `ChatSearchProperties.within(inputLimit)` and `ChatModelExecutor` passing the turn's and each research agent's
   guard input limit. Done.
4. Tests: `ChatSearchPropertiesTest` (bound default, held within an input limit) and
   `SearchToolTest.defaultSelectionBudgetShowsAsManyFullCandidatesAsOnyxsBudgetShowsItsChunks`. Done.
5. Spec `docs/specs/chat.md` (search sizes), matrix `docs/tests/chat.md`, roadmap row. Done.

Not done, by owner decision of 2026-11-29: the `tools/rag-benchmark` staging comparison the issue proposed.

Acceptance: the pull request merges with CI green; then this increment moves to `completed/`.
