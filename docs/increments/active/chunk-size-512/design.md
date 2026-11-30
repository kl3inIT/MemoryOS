# A 512-token chunk limit against 768 — design

Issue [#974](https://github.com/kl3inIT/MemoryOS/issues/974), from the RAG pipeline audit of 2026-11-29. See the [plan](plan.md) and the [verification](verification.md).

## Problem

Every passage the chunker writes holds at most 768 `cl100k_base` tokens, its `Title:`/`Section:` header included (`DocumentChunk.MAX_TOKENS`, `DocumentChunk.java:19`). Nobody measured that number. It first appears in `aed6ac4da` (MEM-46) without a reason, traced to OrgMemory code that was never reviewed at a commit ([Search tuning values](../../../specs/search.md#tuning-values)).

On 2026-11-30 the owner asked for one comparison, coarse and retrieval only: 512 against the current 768. No Chat run, no other variant, no tuning. The owner approved about 2 USD of OpenAI embeddings for #974; this measurement needs two re-indexes of staging, about 5 million tokens each.

A comment on #974 (2026-11-30) asked for the mixed questions to be reported separately. The comment compared saved runs of v5 and v6 (`c4ea6579`): v6 chunks are longer (mean 434 tokens, up from 302), and the mixed stratum fell (nDCG@10 −4.8 [−9.7, −0.2]). That comparison did not show a cause. This session has no v5 build, so it can neither show that 512 restores v5 nor that chunk length caused that drop.

## References

| Reference | Chunk limit | What the limit counts |
| --- | --- | --- |
| Onyx `0794d920`, read for this increment | 512: `DOC_EMBEDDING_CONTEXT_SIZE` (`backend/shared_configs/configs.py:60`), the chunker's `chunk_token_limit` (`backend/onyx/indexing/chunker.py:144`) | The title and metadata count toward the 512 (`chunker.py:270-273`). Metadata at 25% of the limit or more is dropped (`MAX_METADATA_PERCENTAGE`, lines 32 and 244-246). When the content would get 256 tokens or fewer (`CHUNK_MIN_CONTENT`, line 33), the title and metadata are dropped and the content gets the whole 512 (lines 277-291). |
| Dust | 512, with a 64-token prefix | As cited by #974. Not re-read: `github.com/dust-tt/dust` was not reachable on 2026-11-30. |
| LightRAG | 1200 | As cited by #974. Out of scope here (see below). |

MemoryOS keeps its own header rule: the header is cut to 192 tokens (`StructuredDocumentChunker.java:303-313`), and nothing drops it. At 512, a header can take 37.5% of a passage; at 768 it can take 25%.

## Candidate

A test build that is never pushed or merged and has no runtime switch ([ADR 0002](../../../decisions/0002-no-speculative-operational-surfaces.md)). It is built on zm from the exact commit staging serves: `main` `abdd61b7`, the release.

- `DocumentChunk.MAX_TOKENS` is 512.
- `DocumentChunk.CONVENTION` is `structured-cl100k-512-v6`, so staging re-chunks and re-embeds every document from its stored artifact.
- `ChatSearchProperties.SELECTION_TOKENS` keeps its release value, 38,400 (`25 * 768 * 2`), instead of following the limit (`25 * DocumentChunk.MAX_TOKENS * 2` would give 25,600).
- Nothing else changes: the 192-token header bound, the query, the semantic floor (0.65 on the served `text-embedding-3-large` generation) and the embedding model stay as they are.

### Every use of the limit

Each use of `DocumentChunk.MAX_TOKENS` and `StructuredDocumentChunker.MAX_TOKENS` on `main` `abdd61b7`:

| Use | Where | In the candidate |
| --- | --- | --- |
| A chunk's bound, checked when a chunk is built or read | `DocumentChunk.java:46` | 512. Chunks are read only on the current convention (`JdbcDocumentChunkRepository.java:105-111`), so 768-token chunks are never read back under 512. |
| Adjacent text blocks merge up to the bound | `StructuredDocumentChunker.java:136` | 512 (chunk size) |
| A page table's rows packed up to the bound, the opening included | `StructuredDocumentChunker.java:379-381` | 512 (chunk size) |
| A row too large for a passage is split between cells | `StructuredDocumentChunker.java:415` | 512 (chunk size) |
| The character lookahead when a long block is cut, `MAX_TOKENS * 12` | `StructuredDocumentChunker.java:466` | 6,144 characters instead of 9,216. It only bounds where a cut is searched for, so it acts only on chunk size. |
| The binary search for the cut | `StructuredDocumentChunker.java:480-492` (`boundedEnd`) | 512 (chunk size) |
| Chat's selection budget, `25 * MAX_TOKENS * 2` | `ChatSearchProperties.java:23` | **Kept at 38,400.** It also bounds the query-rewrite helpers (`SearchTool`), so following the limit would have changed Chat's search, though not `POST /api/search`. |
| Tests | `StructuredDocumentChunkerTest` lines 129, 326, 542, 562 and 600 (`<= MAX_TOKENS`), line 351 (`<= 768`); `ChatSearchPropertiesTest:14` (38,400); `SearchToolTest:662-665` (a 768-token passage) | Unchanged. |

Values that do not derive from the limit but interact with it:

- **The 192-token header cut** (`StructuredDocumentChunker.java:307`) is kept, so the header's share of a passage grows. The [verification](verification.md) measures that share for each stratum.
- **The 256-token row-header bound** (`StructuredDocumentChunker.java:459`) is kept. At 512 the body still gets at least 256 tokens.
- **At most 10,000 chunks per document** (`StructuredDocumentChunker.java:31`) is kept. The largest document on staging has 1,229 chunks at 768.
- **`document_chunks.token_count` CHECK 1 to 768** (V17) still holds, since 512 is lower.
- **Counts of chunks rather than tokens:** the three representative chunks of a section (`SearchSection.java:20-24`), at most three sections per document, and Chat's five chunks around a hit. These now hold less text. That is an effect of chunk size, so it is part of what is measured.

## Method

The method is the one in [search-ranking-consolidation](../search-ranking-consolidation/design.md#how-the-options-are-measured), METHOD.md §7.2, run with `tools/rag-benchmark` from the measured commit.

- **Runs.** Each run sends one `POST /api/search` per question as `exec`, to depth 50, with no rewrite and no Chat run.
- **Corpus and questions.** 61 documents and 120 questions.
- **Metrics.** Recall@10, nDCG@10, MRR@10 and passage recall@10 are scored over the 97 answerable questions. Tempting first is scored over the 25 questions that have a tempting document.
- **Statistics.** Differences are paired, with 95% bootstrap intervals (10,000 resamples, seed 230), over all questions and for the text (43), mixed (31) and scanned (23) strata.

Everything runs in one session of `flock /home/dat/.memoryos-bench.lock`, with Deploy staging disabled:

1. The release twice.
2. The candidate twice, after its one re-index.
3. The release restored, its index rebuilt, then measured once.

Only this session's release runs are the baseline. The difference between two release runs is the noise.

## Decision rule (fixed before measuring)

Recommend 512 only if all of these hold:

- the tests pass, apart from expectations of 768;
- against both of the first two release runs, at least one overall metric among recall@10, nDCG@10, MRR@10 and passage recall@10 has an interval entirely above zero;
- against both of those runs, none of these four has an overall interval entirely below zero;
- against both of those runs, the nDCG@10 interval of none of the three strata is entirely below zero.

Otherwise recommend keeping 768, and say so if the result is mixed. The comparison with the restored release is reported too. Several metrics and strata are compared without a correction, so close results are described with care.

The result is a recommendation only. A real change needs its own pull request, with its effect on Chat's search budget and on stored data reviewed.

## Out of scope

- **1024.** `document_chunks.token_count` has a live CHECK of 1 to 768 (`V17__add_document_chunks_and_search_work.sql:20`), so a 1024 build could not save its longer chunks. Measuring 1024 would need:
  - a migration that widens that CHECK, applied to the shared staging database (append-only, so it stays after the measurement);
  - its own plan and owner approval;
  - the restore to 768 handled: 768 chunks fit either CHECK, but the migration stays applied.

  The rest is as here: a test build with `MAX_TOKENS` 1024 and its own convention, the selection budget held at 38,400, two re-indexes (about 1.3 USD), and the same rule.
- **The leaf heading kept when the header is cut** (LightRAG's `first → … → leaf`).
- **A grounded Chat run, any other variant, any tuning.**
