# Search ranking consolidation — design

Issues: [#971](https://github.com/kl3inIT/MemoryOS/issues/971) (title boost), [#972](https://github.com/kl3inIT/MemoryOS/issues/972) (table rows), [#975](https://github.com/kl3inIT/MemoryOS/issues/975) (semantic floor). Pull requests it consolidates: [#980](https://github.com/kl3inIT/MemoryOS/pull/980) (Phạm Nhật Anh), [#981](https://github.com/kl3inIT/MemoryOS/pull/981) (Nguyen Duc Anh), built on [#969](https://github.com/kl3inIT/MemoryOS/pull/969) ([heading-path-only](../heading-path-only/design.md), convention v5). See the [plan](plan.md) and the [verification](verification.md).

## Problem

Three open pull requests and three audit issues change the same Search ranking in different ways, none of them measured:

- #969 stops writing a chunk per heading (convention v5). It goes in first.
- #981 matches BM25 on a new `body` field, the chunk without its `Title:` and `Section:` header, with Onyx's weights (title 0.1, title phrase 0.2, body 1, body phrase 1.5), and packs the rows of a page table into passages of up to 768 tokens (also called v5 there).
- #980 lowers the title boost from 2 to 1.1, adds a `match_phrase` should-clause on `content`, halves the accent-folded fields when the question carries a Vietnamese diacritic, and raises the default semantic floor from 0.70 to 0.72 (V204).
- #971, #972 and #975 ask for the options their references support to be measured with `tools/rag-benchmark`.

The owner asked on 2026-11-29 to bring the options together and optimise coarsely ("tổng hợp các phương án rồi tối ưu thô"): a small set of combinations measured on retrieval only, the best shipped in one pull request.

## Options per decision

Each row names where the option comes from. "Unmeasured" means nobody measured it before this increment.

### 1. What BM25 matches and how much the title weighs

| Option | Clause | Source |
| --- | --- | --- |
| `main` (today, and #969) | `multi_match` best fields on `title^2`, `title.folded^2`, `content`, `content.folded`; `content` holds the header, so a title match counts twice | `aed6ac4da` (MEM-46), no reason, no reference ([#971](https://github.com/kl3inIT/MemoryOS/issues/971)) |
| `onyx-content` | `bool.should`, `minimum_should_match` 1: `content` 1.0, `content` phrase (slop 1) 1.5, `title` 0.1, `title` phrase (slop 1) 0.2; folded subfields beside each | Onyx `0794d920`, `backend/onyx/document_index/opensearch/search.py:1236-1296` ("The title fields are strongly discounted as they are included in the content"). Onyx's `content` does hold the title: `chunk_content_enrichment.py:7-8` writes `title_prefix + … + content` into the indexed text |
| `onyx-body` (#981) | the same weights on `body`, the chunk without its header | #981, `docs/increments/active/search-passage-ranking/design.md` on its branch. Departs from Onyx by taking the title out of the matched text |
| `pr980-plain` | `must` `multi_match` best fields on `title^1.1`, `title.folded^1.1`, `content`, `content.folded`, plus a `should` `match_phrase` on `content` (boost 1, slop 0) | #980 (owner's items 3–5), no reference |
| `body-only` | `multi_match` on `body`, `body.folded`; the title is not matched | #971's option "title dropped from the keyword query" |
| `body-title1` | `multi_match` best fields on `title`, `title.folded`, `body`, `body.folded`, all boost 1 | #971's option "title boost 1 with best_fields" |

### 2. A phrase clause

| Option | Source |
| --- | --- |
| none (`main`) | `aed6ac4da` |
| `match_phrase` on `content`, boost 1, slop 0, as a `should` beside the `must` | #980 |
| phrase on the text 1.5 and on the title 0.2, slop 1, inside the `should` | Onyx `search.py:1256-1288`, #981 |

The phrase clause is not measured alone: it travels with its clause shape (`pr980-plain` against `main`, `onyx-*` against `body-only`).

### 3. Diacritic-aware folded weights

| Option | Source |
| --- | --- |
| folded and accented fields weigh the same (`main`, Onyx has no folded field) | `aed6ac4da`; Onyx `search.py` |
| a question with a Vietnamese diacritic (an NFD combining mark, or `đ`/`Đ`) halves the folded fields: `title.folded^0.55`, `content.folded^0.5` | #980, no reference |

Measured as `pr980` against `pr980-plain`, and as `onyx-body-accent` (the halving applied to the folded subfields of `onyx-body`) against `onyx-body`.

### 4. Table rows

| Option | Source |
| --- | --- |
| one chunk per row, each cell labelled with its column (`main`, #969) | `aed6ac4da`, no reference ([#972](https://github.com/kl3inIT/MemoryOS/issues/972)) |
| rows of a table on a page packed into one passage up to 768 tokens, a blank line between rows, the row header as a `Row:` line; the passage cites its first row as `tableRow` and its last as `tableRowEnd`; workbook, Google Docs and SharePoint tables keep one row a chunk because their row is their citation | #981 |
| every non-workbook table: whole when it fits 768 tokens, else consecutive rows packed up to 768, the provenance an array of the rows' locations | #972's bot branch `hyp/tsk_nazgxowmycxvdijlj62a2wfeca` (`863bdccf3`), from Docling `HybridChunker` (`repeat_table_header=True`) and Onyx `workbook_chunks.py:515-528` |
| whole table up to 0.625 of a chunk, else row groups up to 0.375 | LightRAG `71ff75c`, `lightrag/chunker/paragraph_semantic.py:18-33,87`; the #972 branch's variant `c` |

Every table row of a page records the table's own box ([Document contract](../../../specs/document.md)), so a row a chunk buys no citation precision on a page; on a sheet the row number is the citation. A table-layout option needs a re-index, so only one packed layout is measured: #981's, because it changes only page tables and keeps one provenance object (the reader already reads `source` and ignores `tableRow` on a page, `web/src/features/documents/source-provenance.ts:76-80`).

### 5. Semantic floor

The floor is the `min_score` of the radial k-NN branch: score `(1 + cosine) / 2`. A generation records its own; the deployment default (0.70) seeds a new generation. Staging and production serve `text-embedding-3-large` at 0.65.

| Option | Source |
| --- | --- |
| 0.65, the served generation's | entered on the Search settings page, `de9e78b4a`, no reason |
| 0.70, the default | MEM-46 verification on three documents (`c8474dc06`) |
| 0.72 default, and V204 moving generations still on 0.70 | #980, no measurement |
| 0.60 | LightRAG's cosine threshold 0.2 (= 0.60 here), as #975 cites it |
| 0.55, 0.75 | #975's sweep |
| no floor | Onyx and Dust (top-k only). Not measurable with this branch: without `min_score` the radial query returns every chunk, so "no floor" is a different query (`k`), left out |

0.72 cannot be measured here: it is a value for the Qwen default, and staging serves only `text-embedding-3-large`.

## How the options are measured

[Verification](verification.md) has the runs, the numbers and the commands. The method is METHOD.md's retrieval stage (section 7.2): one `POST /api/search` per question as `exec` to depth 50, no rewrite, no Chat; recall@10, nDCG@10, MRR@10, passage recall@10 over the 97 questions `exec` must answer, tempting first over the 25 that have a tempting document, and (from #975's branch) the documents returned and the share with no result over the 23 questions the corpus cannot answer. Every difference is paired with the same-day baseline on the same index, 95% bootstrap intervals over questions (10,000 resamples, seed 230), METHOD.md section 8; an interval that includes zero is no measured difference.

One probe image, never merged ([ADR 0002](../../../decisions/0002-no-speculative-operational-surfaces.md), as METHOD.md section 9's probe images): #969 plus a `body` field, the clause variants above chosen by `MEMORYOS_PROBE_QUERY`, the floor by `MEMORYOS_PROBE_FLOOR`, and the packed table layout by `MEMORYOS_PROBE_TABLES` with its own chunk convention (`p1` rows as now, `p2` packed), so each layout rebuilds the index once. Query-time options are swept on one index by recreating the API only.

## Decision

Filled in from the measurement; see below.
