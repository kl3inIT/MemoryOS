# Search ranking consolidation — design

Issues: [#971](https://github.com/kl3inIT/MemoryOS/issues/971) (title boost), [#972](https://github.com/kl3inIT/MemoryOS/issues/972) (table rows), [#975](https://github.com/kl3inIT/MemoryOS/issues/975) (semantic floor), and [#966](https://github.com/kl3inIT/MemoryOS/issues/966) through [#969](https://github.com/kl3inIT/MemoryOS/pull/969). Pull requests compared: [#980](https://github.com/kl3inIT/MemoryOS/pull/980) (Phạm Nhật Anh), [#981](https://github.com/kl3inIT/MemoryOS/pull/981) (Nguyễn Đức Anh) and [#984](https://github.com/kl3inIT/MemoryOS/pull/984) (Phạm Nhật Anh, which combines the two). See the [plan](plan.md) and the [verification](verification.md).

## Problem

Several changes moved Search ranking in different directions, none of them measured:

- #969 stops writing a chunk per heading ([heading-path-only](../heading-path-only/design.md)), convention `structured-cl100k-768-v5`. It goes in first.
- #981 matches BM25 on a new `body` field, the chunk without its `Title:` and `Section:` header, with Onyx's weights (title 0.1, title phrase 0.2, body 1, body phrase 1.5), and packs the rows of a page table into passages of up to 768 tokens, also as convention v5 ([search-passage-ranking](../search-passage-ranking/design.md)).
- #980 lowers the title boost from 2 to 1.1, adds a `match_phrase` should-clause on `content`, halves the accent-folded fields when the question carries a Vietnamese diacritic, and raises the default semantic floor from 0.70 to 0.72 (V204).
- #984 combined #980 and #981 and **was merged into `main` on 2026-11-29 at 20:39 UTC**, while this increment was waiting for staging: #981's `body` clause with the body phrase at boost 1, #980's diacritic halving on `body.folded` and `title.folded`, #981's packed page tables (v5), the floor default 0.72 and V204. Staging has served it (`45f6aa6c`) since 21:12 UTC.
- #971, #972 and #975 ask for the options their references support to be measured with `tools/rag-benchmark`.

The owner asked on 2026-11-29 to bring the options together and optimise coarsely ("tổng hợp các phương án rồi tối ưu thô"): a small set of combinations measured on retrieval only, and one pull request with the best. Since #984 is the release, every option below is measured against it, and #969 is measured on top of it.

## Options per decision

Each row names where the option comes from. "Unmeasured" means nobody had measured it before this increment.

### 1. What BM25 matches and how much the title weighs

| Option (probe name) | Clause | Source |
| --- | --- | --- |
| `old` (main before #984, and #969 alone) | `multi_match` best fields on `title^2`, `title.folded^2`, `content`, `content.folded`; `content` holds the header, so a title match counts twice | `aed6ac4da` (MEM-46), no reason, no reference ([#971](https://github.com/kl3inIT/MemoryOS/issues/971)) |
| `release` (#984, on `main`) | `bool.should`: `body`, `body.folded` 1; their phrase, slop 1, boost 1; `title`, `title.folded` 0.1; their phrase 0.2; a question with a diacritic halves every `.folded` field | #984, from #981 and #980 |
| `onyx-body` (#981 as opened) | as `release` with the body phrase at 1.5 and no halving | #981; the weights are Onyx `0794d920`, `backend/onyx/document_index/opensearch/search.py:1237-1296` |
| `onyx-content` (Onyx as it is) | Onyx's four clauses on `content`, header included | Onyx `search.py:1237-1296` ("The title fields are strongly discounted as they are included in the content"); Onyx's `content` holds the title, `backend/onyx/document_index/chunk_content_enrichment.py:7-8` writes `title_prefix + … + content` |
| `pr980` (#980 as opened) | `must` `multi_match` best fields on `title^1.1`, `title.folded`, `content`, `content.folded`, plus `should` `match_phrase` on `content`; a question with a diacritic gives `title.folded^0.55`, `content.folded^0.5` | #980, no reference |
| `body-only` | `release` without its two title clauses | #971's option "title dropped from the keyword query" |

### 2. The phrase clause's weight

| Option | Source |
| --- | --- |
| body phrase at 1 (`release`) | #984 |
| body phrase at 1.5 (`onyx-body`, `onyx-body-accent`) | Onyx `search.py:1278-1288`, #981 |
| `match_phrase` on `content`, slop 0, beside a `must` (`pr980`) | #980 |

### 3. Diacritic-aware folded weights

| Option | Source |
| --- | --- |
| folded fields at full weight (`onyx-body`, `p984-noaccent`) | Onyx has no folded field; #981 |
| a question with a diacritic (an NFD combining mark, or `đ`/`Đ`) halves the folded fields (`release`, `onyx-body-accent`) | #980, kept by #984; no reference |

### 4. Table rows

| Option | Source |
| --- | --- |
| one chunk per row, each cell labelled with its column (main before #984) | `aed6ac4da`, no reference ([#972](https://github.com/kl3inIT/MemoryOS/issues/972)) |
| rows of a table on a page packed into one passage up to 768 tokens; the passage cites `tableRow` and `tableRowEnd`; workbook, Google Docs and SharePoint tables keep one row a chunk because their row is their citation (`release`) | #981, merged by #984; packing as Docling `HybridChunker` (`repeat_table_header`) and Onyx `workbook_chunks.py:515-528` do |
| every non-workbook table whole when it fits 768 tokens, else packed; the provenance an array of row locations | the #972 bot branch `hyp/tsk_nazgxowmycxvdijlj62a2wfeca` (`863bdccf3`); not measured, since `main` already packs page tables and a third layout would have been a third re-index |
| whole table up to 0.625 of a chunk, else row groups up to 0.375 | LightRAG `71ff75c`, `lightrag/chunker/paragraph_semantic.py:18-33,87` (#972's variant `c`); not measured, same reason |

A row of a table on a page records the table's own box ([Document contract](../../../specs/document.md)), so a row a chunk buys no citation precision there; on a sheet the row number is the citation.

### 5. Semantic floor

The floor is the `min_score` of the radial k-NN branch, a score of `(1 + cosine) / 2`. Each generation records its own; the deployment default seeds a new generation. Staging and production serve `text-embedding-3-large` at 0.65.

| Option | Source |
| --- | --- |
| 0.65, the served generation's | entered on the Search settings page, `de9e78b4a`, no reason |
| 0.55 | #975's sweep |
| 0.60 | LightRAG's cosine threshold 0.2 (= 0.60 here), as #975 cites it |
| 0.70, the default before #984 | MEM-46 verification on three documents (`c8474dc06`) |
| 0.72, the default since #984 (V204 moves generations still on 0.70) | #980, no measurement |
| 0.75 | #975's sweep |
| no floor | Onyx and Dust (top-k). Not measured: without `min_score` the radial query returns every chunk, so "no floor" is a different query (`k`) |

The floor sweep measures `text-embedding-3-large`. The 0.72 default seeds Qwen3-Embedding-4B generations, which staging does not serve, so this increment cannot measure it.

### 6. A heading in the passage text

#969 as first measured here (`p1`) removed the heading chunk and left a heading only in the `Section:` header line. `DocumentChunk.body()` drops that line (#984's `body` field), and a section merged from several passages keeps only its first passage's header (#952), so a heading's words were neither in BM25's `body` nor in the merged text the model reads. In `svc-bb-dhdcd-2024` (`governance-001`) the release's merged text has `6. Giới thiệu và thông qua Chương trình của Đại Hội` right before the paragraph it heads; in `p1-release2` that line is in no returned section of the document. That is a functional defect, whatever it does to ranking. Read on 2026-11-30 at the commits named:

| Reference | Where the heading goes | A heading with no body of its own | Trailing headings |
| --- | --- | --- | --- |
| LightRAG `71ff75c`, `lightrag/chunker/paragraph_semantic.py` | the first line of its block's `content` (`_is_heading_only`, lines 1679-1708) | `HeadingGlue` (lines 39-43, 1710-1830) glues it forward into its first strictly deeper child; when the glued block passes the cap, the heading prefix stays on the first body piece only (`_split_to_cap`, 1775-1830), and a prefix longer than the cap is split like any text | not deeper-glued: "left for LevelMerge" (lines 42-43), which absorbs it into a neighbour |
| Haystack `979c6fd`, `haystack/components/preprocessors/markdown_header_splitter.py` | `keep_headers=True` by default (line 36) keeps the header line in the chunk's content | buffered and prepended to the next chunk with content (lines 211-224, 235-248), every buffered header in order | flushed as a last chunk of their own, "without this it would be silently dropped" (lines 266-277); a document of headers alone is returned whole (259-263) |
| Dify `59878ed`, `api/core/rag/extractor/markdown_extractor.py` | `page_content` is `header + "\n" + value` (line 45) | its section is the empty value under it | the same |
| RAGFlow `70ed4c9`, `internal/ingestion/component/chunker/hierarchy.go` | a chunk is its path titles followed by its body lines (`getPaths`, lines 100-135) | a leaf with no body still emits its titles (lines 116-118) | the same; the whole trail repeats in every body, which MemoryOS's `Section:` line already carries |
| Docling-core `3638cd7`, `docling_core/transforms/chunker/hierarchical_chunker.py`, `base.py` | headings are metadata (`meta.headings`), and `contextualize()` (`base.py:82`) puts them in front of the text that is embedded | `always_emit_headings=False` (line 213) drops it | dropped unless `always_emit_headings` |

**Chosen: the heading opens the text of the passage it heads**, as LightRAG and Haystack keep it, and the `Section:` trail stays as it is:

- The headings no body has followed yet are prepended to the next passage's own text, each once, in document order, a blank line after each (Haystack's buffer). A bare heading a shallower one closed in the trail is still in the text; nothing is dropped.
- Only the first passage under a heading holds it; a continuation does not repeat it (LightRAG's `_split_to_cap`). The heading's tokens count toward the 768-token bound, and a heading longer than a passage splits as any text does (LightRAG's fallback).
- The passage cites the heading's location before its body's and carries the heading's OCR lines, so a citation can mark it. A heading without a location adds none, so a Word or Markdown passage keeps the shape it had.
- **Tables.** The table's first passage opens with the headings before it; its provenance is `[heading location, {source, tableRow, tableRowEnd}]`, which the reader already walks (`readSourceLocation`); the later passages of a split table hold rows only and cite the table alone. The opening counts toward the bound when rows are packed; when the opening and the first row do not fit, that row is split between cells as a row too large for a passage is, so `[A1] value` and `Label: value` lines are never cut by the heading. A table that writes no passage leaves its headings to the next passage.
- **Trailing headings** close the document as a passage of their own (Haystack). This also covers a document of headings alone, which kept only its last heading before; now it keeps all of them in order. LightRAG's absorption into the previous passage was not taken: that passage's `Section:` trail would not name the heading.
- RAGFlow's whole trail in every body was not taken: the `Section:` line already carries the trail, and repeating it in each body adds the same words to every passage of a section.

**The header is at most two lines ([#997](https://github.com/kl3inIT/MemoryOS/issues/997)).** `prefix` joined the headings as written, line breaks included, and `DocumentChunk.body()` removes only the one line after `Title:` that starts with `Section: `, so the later lines of a multi-line heading (Docling reads a scanned letterhead as one heading of several lines) stayed in the body: in BM25's `body` field of every passage under that heading, and as text in merged sections. Each heading in the `Section:` path, and the title, is now read on one line, every whitespace run collapsed to one space, as LightRAG `71ff75c` `lightrag/chunk_schema.py:84-124` (`_clean_heading_text`) flattens a heading before it joins the path; LightRAG also drops control and format characters and its own `→` separator, which this change does not need. The 192-token cut of the header can stop inside `Section:`, which would leave a line `body()` reads as text, so such a cut keeps the title line alone. What is not in the header keeps the document's text: the heading that opens a passage's body stays as written, line breaks included, so a citation still finds it in the original, and `headings` (`headings_json`) keeps the extracted headings, since nothing reads it as a single line and no test needed it changed.

The convention stays `structured-cl100k-768-v6`: v6 was never served as a release (staging's `search_settings` hold `p1`, `p2`, v4 and v5 only, checked on 2026-11-30), and the `p1` probe ran under its own convention.

## How the options are measured

The method is METHOD.md's retrieval stage (section 7.2): one `POST /api/search` per question as `exec` to depth 50, no rewrite, no Chat run; recall@10, nDCG@10, MRR@10 and passage recall@10 over the 97 questions `exec` must answer, tempting first over the 25 that have a tempting document, and, from #975's branch, `documents_returned` (share of the depth filled, over all 120 rows) and `no_result` over the 23 questions the corpus cannot answer. Every difference is paired, the same questions resampled for both runs, with 95% bootstrap intervals (10,000 resamples, seed 230), per text layer as well (#972's branch); an interval that includes zero is no measured difference (METHOD.md section 8).

One probe image, never merged ([ADR 0002](../../../decisions/0002-no-speculative-operational-surfaces.md), as METHOD.md section 9's probes): `main` at `45f6aa6c` plus #969, with the clause chosen by `MEMORYOS_PROBE_QUERY`, the floor by `MEMORYOS_PROBE_FLOOR`, and the table layout by `MEMORYOS_PROBE_TABLES` under its own chunk convention (`p1` packed page tables, `p2` one row a chunk), so each layout rebuilt the index once. Query-time options were swept on the `p1` index by recreating the API alone. The release was measured before (twice) and after.

## Decision

From the [verification](verification.md), all on 2026-11-29 on the same 61 documents and 120 questions:

1. **Clause: keep `release` (#984).** No clause beats it beyond noise on the packed index. `pr980` has the best point estimates (nDCG@10 +1.4 [−2.0, 4.9], recall@10 +2.6 [−2.1, 7.6], passage recall@10 +2.9 [−1.3, 7.6]) all within their intervals. `onyx-content` (Onyx's clause on the header-carrying `content`) raises MRR@10 on the 31 questions over mixed documents, +11.3 [1.0, 22.2], but not overall (+2.8 [−2.4, 8.0]), so one stratum of 31 questions does not decide it. `body-only` is slightly worse (nDCG@10 −1.2 [−2.4, −0.0]), so the title clauses stay.
2. **Phrase weight: keep 1 (#984).** 1 and 1.5 give the same ranking on every question without a diacritic, and differences within noise with one.
3. **Diacritic halving: keep it (#984).** No measured difference either way (`onyx-body` against `onyx-body-accent`).
4. **Table rows: keep the packed page tables (#981 through #984).** One chunk a row (`p2`) is worse than packed (`p1`): nDCG@10 −3.7 [−6.9, −0.6], MRR@10 −4.8 [−9.0, −0.9], with 20,806 chunks instead of 6,295. With rows unpacked, #980's clause would win (nDCG@10 +3.7 [0.6, 7.1] over `release` on `p2`), which is why #980 looked better on the old index; with packed rows the clause no longer matters.
5. **Floor: keep 0.65 for `text-embedding-3-large`.** 0.55, 0.60, 0.70 and 0.72 give no measured difference from 0.65; 0.75 is worse (nDCG@10 −3.0 [−5.9, −0.2], passage recall@10 −3.5 [−7.3, −0.3]). No floor makes a question the corpus cannot answer return nothing (`no_result` 0% at every floor): the BM25 branch always matches some of its words, so the floor does not decide "nothing found". The 0.72 default (#984, V204) is left as it is: it applies to the Qwen model and this increment has no measurement for it.
6. **Headings (#969) on top of #984, with the heading kept in its passage's text (§6) and the header on two lines at most (#997): merge recommended under the rule fixed before measuring, with a weaker mixed stratum for the owner to weigh.** As first measured (`p1`, heading only in `Section:`), chunks fell from 9,932 to 6,295 with no measured difference overall (nDCG@10 −0.5 [−3.7, 2.8]) and scanned nDCG@10 −5.5 [−11.8, −0.3] against `release2` but −4.2 [−10.3, 0.6] against `release-after`, the same release configuration; that version also lost a heading's words from `body` and from merged sections, a functional defect. With the heading in the text, before #997 (`0fe827f6`), the morning of 2026-11-30: no overall interval entirely below zero, but scanned nDCG@10 −6.8 [−12.6, −2.1] and −6.4 [−11.8, −2.0], three questions whose gold document dropped from rank 1 to rank 2 behind a sibling of its kind, so mixed. With the #997 fix (`c4ea6579`), measured the same day against the release (`23555a73`) run three times in one session: 6,331 chunks, none with heading-path text in `body()` (5,333 of 9,927 on v5); no overall interval entirely below zero (nDCG@10 −0.6 [−3.8, 2.7], MRR@10 −2.1 [−6.3, 1.9]); passage recall@10 +7.4 [2.0, 12.9]; scanned nDCG@10 +3.0 [−2.3, 9.5], the three questions back at rank 1; a gold document's own heading missing from a returned section 71.8% → 30.7%. The mixed stratum (31 questions), which the rule does not cover, is below zero: nDCG@10 −4.8 [−9.7, −0.2], MRR@10 −9.4 [−18.7, −0.8]. The comparison is the whole branch against the release; it does not isolate the #997 fix ([verification](verification.md#after-the-997-fix-2026-11-30-retrieval-only-second-session)).

So the change this pull request carries is #969's chunker, with the heading kept in its passage's text, on `main` as chunk convention **`structured-cl100k-768-v6`** (#984 took v5 for the packed tables, so the two v5 conventions are told apart), no change to the query or the floors, the two `tools/rag-benchmark` changes the measurement needed, and the measurements recorded in the Search spec's Tuning values. #969's branch conflicts with `main` since #984; this branch resolves it.

## What this leaves to the other pull requests

#984 merged everything of #980 and #981 that touches ranking; this increment keeps all of it, now measured. It takes nothing else of them: #980's highlighting, its sentences endpoint and MCP `q` links, #981's `matchingContent` card text and its PaddleOCR table lines are unchanged here (all already on `main` through #984). #969's own pull request and the open #980 and #981 are left for the owner to close.
