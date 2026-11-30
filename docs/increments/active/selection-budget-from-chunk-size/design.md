# The selection budget follows the chunk size

[#973](https://github.com/kl3inIT/MemoryOS/issues/973), from the RAG pipeline audit of 2026-11-29.

## Problem

Chat's search shows the model up to 50 ranked candidates and lets it choose 10 sections
(`SearchTool.java:216-232`). The candidates it shows are bounded by `memoryos.chat.search.selection-tokens`, which was
25,600: Onyx's `MAX_CHUNKS_FED_TO_CHAT` 25 x 512-token chunks x `SELECTION_TOKEN_BUDGET_MULTIPLIER` 2, copied as a
number in [chat-onyx-limits](../../completed/chat-onyx-limits/design.md). Onyx derives that number from its own chunk
size. MemoryOS chunks hold up to 768 cl100k tokens (`DocumentChunk.MAX_TOKENS`; convention `structured-cl100k-768-v5` since #984, which reads a page table's rows together up to the same bound) and a
candidate shows up to three of them (`SearchSection.representative`, `SearchSection.java:20-24`), so a full candidate
costs about 2,340 tokens where Onyx's costs about 1,610: only 10 full candidates fit, against Onyx's 15.

The same number also bounds the query-rewrite helpers: each history message is cut to a sixth of it and the rewrite
request to the whole of it (`SearchTool.java:408`, `505-506`).

## References

Onyx `0794d9205187e0c0e15adc97846a341c9ec6e4ea` (main, 2026-11-28), read in a clone:

- `backend/onyx/tools/tool_implementations/search/search_tool.py:1622-1626`: `max_tokens_for_selection =
  MAX_CHUNKS_FED_TO_CHAT * DOC_EMBEDDING_CONTEXT_SIZE * SELECTION_TOKEN_BUDGET_MULTIPLIER`. The budget is a formula over
  the deployment's chunk size, not a constant.
- `backend/onyx/configs/chat_configs.py:9` (`MAX_CHUNKS_FED_TO_CHAT` 25), `backend/shared_configs/configs.py:60`
  (`DOC_EMBEDDING_CONTEXT_SIZE` 512, also the chunker's `chunk_token_limit`, `backend/onyx/indexing/chunker.py:144`),
  `backend/onyx/tools/tool_implementations/search/constants.py:22-24` (`SELECTION_TOKEN_BUDGET_MULTIPLIER` 2: "a wider
  budget lets the selection LLM rescue" documents RRF ranks just below the cut) and `:45` (`MAX_CHUNKS_FOR_RELEVANCE` 3).
- `search_tool.py:308-344` `_trim_sections_by_tokens`: keeps the ranked prefix whose 75-token metadata allowance plus
  its three representative chunks fit the budget. With full 512-token chunks: 25,600 / (75 + 3 x 512 + 2) = 15.9, so
  15 sections.
- `backend/onyx/secondary_llm_flows/search_prompt_budget.py:9-26` and `document_filter.py:340-376`: when the selection
  model is not the answering model (`search_tool.py:1597`), Onyx holds the selection prompt within that model's input
  window as well.

MemoryOS:

- Search helpers run on the answering model through its guard (`ChatModelExecutor.java:270-275`, `349`, `388-392`); a helper
  request above the guard's input limit throws `TurnFailure.CONTEXT_LIMIT` (`ModelRequestPolicy.java:65-69`), which
  `SearchTool.boundaryFailure` lets escape (`SearchTool.java:629-634`): the turn fails.
- A turn's input limit is the window less the 1,024-token answer reserve, 5% below it (`ModelBinding.java:157-159`); a
  model nobody describes is given Onyx's 32,000-token fallback window (`ModelResolver.java:99`), so its input limit is
  29,427 tokens.

## Options

1. **Keep 25,600.** Onyx's number with a chunk size MemoryOS does not have: 10 full candidates, not Onyx's 15.
2. **Onyx's formula with the configured chunk size: 25 x 768 x 2 = 38,400.** What Onyx's code does
   (`search_tool.py:1622-1626`). The budget is derived from `DocumentChunk.MAX_TOKENS`, which the chunker also takes,
   so a later chunk-size change moves it with it.
3. **A hard-coded 38,400.** The same value as option 2 without the link to the chunk size; it would drift on the next
   chunk-size change, which is how 25,600 went wrong.

The issue asked for a staging comparison of these options with `tools/rag-benchmark` before choosing. On 2026-11-29
the owner judged the fix obvious and dropped the benchmark: a week of sequential staging runs on the shared bench lock
was not acceptable. This change is therefore not benchmarked.

## Decision

Option 2, the one Onyx's code takes, with one hardening the larger number needs:

- `ChatSearchProperties.selectionTokens` defaults to `25 * DocumentChunk.MAX_TOKENS * 2` (38,400).
  `StructuredDocumentChunker.MAX_TOKENS` and the `DocumentChunk` bound read the same constant. With full 768-token
  chunks the selection prompt shows 16 candidates in full and a 17th cut to fit, where 25,600 showed 10 and a cut
  11th (`SearchToolTest.defaultSelectionBudgetShowsAsManyFullCandidatesAsOnyxsBudgetShowsItsChunks`, measured by
  setting the old value).
- **The budget is held within the model's input limit.** 38,400 is above the 29,427-token input limit of a model with
  Onyx's 32,000-token fallback window, where 25,600 was below it, so a turn on such a model that found enough evidence
  would now fail with `CONTEXT_LIMIT` instead of selecting. `ChatSearchProperties.within(inputLimit)` lowers the
  selection budget to the guard's input limit (never below the 512 the record accepts), as Onyx's
  `SearchPromptBudget` holds a selection model's prompt within its window; `ChatModelExecutor` passes the turn's and
  each research agent's guard limit. The input limit already carries the 5% safety margin and the answer reserve, so no
  further margin is added. A model whose input limit is at least 38,400 is unaffected.

The selection prompt grows by up to 12,800 input tokens per search call on large-window models; that is the cost Onyx
accepts with its own chunk size.

## Out of scope

- Search's own sizes (50 candidates, 10 sections), the chunk size and its convention: unchanged.
- A staging benchmark of the options, dropped by the owner on 2026-11-29.
