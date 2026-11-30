# Search passage ranking: the passage that holds the question

## Problem

On staging, the Search question *Báo cáo tài chính* over three audited financial statements (scanned PDFs read by
PaddleOCR-VL, 2023 to 2025) opened each one on a passage that holds nothing of the question, labelled it
*Khớp chính xác* and filled the whole region yellow. The `/api/search` response of 2026-11-30 shows what matched:

| Document | Section | Matching chunk | Its text | Score |
| --- | --- | --- | --- | --- |
| 2023 | 0–123 | 58 | one balance-sheet row: *Nguyên giá · Mã số 228 · 799.759.838* (page 7) | 0.935 |
| 2023 | 125–193 | 168 | the signature block *Người lập biểu… Kế toán trưởng* (page 13) | 0.913 |
| 2023 | 224–260 | 233 | one table row (page 22) | 0.704 |
| 2024 | 0–61 | 32 | the signature block (page 4) | 0.865 |
| 2025 | 51 | 51 | the same *Nguyên giá · 228* row | 0.500 |

Every matching chunk is a table row or a signature: a body of numbers or names. A score of exactly 0.5 under the
0.5/0.5 min-max fusion means the chunk led one branch and was absent from the other.

## Root cause

Four causes, each confirmed in the code and the response above.

1. **The question matched the header of every chunk.** The chunker writes `Title: <document title>` and
   `Section: <heading trail>` in front of every chunk, and the lexical clause matched `content` (header included) and
   `title^2`. A question that names the document is in every chunk. BM25 length normalisation (`b = 0.75`) then gives
   the shortest body the best score: a row of three numbers beats the auditor's paragraph that actually says
   *báo cáo tài chính*. A heading trail the OCR attached wrongly (*BÁO CÁO KIỂM TOÁN ĐỘC LẬP > CONTYPNH KIỂM TOÁN BDO*
   over a balance-sheet row) added the words once more.
2. **A table on a page was one chunk per row.** `appendLabelledTable` and `appendAddressedTable` wrote each row as
   its own chunk, so a financial statement, mostly tables, became hundreds of chunks of a header and a few numbers.
   That is what made cause 1 decide nearly every result. The row bought no precision either: every row of a table on
   a page records the table's own box ([Document contract](../../../specs/document.md)), so citing row 12 drew the
   whole table.
3. **The card judged a different chunk than the original drew.** The badge and snippet were computed on the whole
   section, 124 chunks for pages 1–10 of the 2023 statements, so the phrase found on page 1 labelled the section
   *Khớp chính xác* while the original drew chunk 58 on page 7. The web could not pick out the matching chunk's text,
   because a section keeps only its first chunk's header (`matchingChunkContent` split on `Title:` and failed).
4. **A scan region that holds none of the question was filled.** A scan has no text layer, so the PDF reader fell
   back to the recorded fill, and the OCR's located lines, which narrow a scan to the line holding the question,
   were never kept for a table (`PaddleOcrVlDocument.LINED` left tables out).

Ruled out: coordinates (the boxes sit on the table), Lark against Drive (both download the PDF and take the same
Docling/PaddleOCR-VL path) and OCR quality as the reason a chunk was chosen.

## How comparable products do it

Read from the Onyx source at `.tmp/onyx` (commit `06aa2b0`) and from public documentation.

| Concern | Onyx | Others | MemoryOS before |
| --- | --- | --- | --- |
| Title in the BM25 text | `title_prefix` in `content` (`chunk_content_enrichment.py`) | Azure AI Search and Vespa keep the title a field of its own | `Title:` and `Section:` in `content` |
| Title weight | `match` 0.1, `match_phrase` 0.2, content 1.0 and 1.5 (`opensearch/search.py`: "strongly discounted as they are included in the content") | Azure `titleField` at most 128 tokens | `title^2` |
| Title in the embedding | yes, plus a `title_embedding` | Anthropic Contextual Retrieval, dsRAG: context belongs in the embedding | yes |
| Table rows | packed into one chunk up to 512 tokens, a `Columns:` line in front of each (`tabular_section_chunker.py`) | Docling `HybridChunker` merges peers and repeats the header | one chunk per row |
| What is drawn in the original | nothing: a snippet only, highlights off by default | Glean draws a quoted snippet only when the model matched it confidently, and otherwise cites the document | the matching chunk, filled when nothing matched |

Onyx shares cause 1 but not cause 2, and the low title weight keeps the title from deciding the passage.

## Design

The fix is applied at each cause. Nothing here is a temporary mode.

### Lexical matching reads the passage, not its header (cause 1)

The index maps `body`, the chunk without its header (`DocumentChunk.body`), with the same `folded` subfield as
`content`. In an index that maps it, the lexical clause is a `bool` of four `should` clauses, any one of which
matches a passage (the default of a `bool` without `must`; no `minimum_should_match` is set):

| Clause | Fields | Boost |
| --- | --- | --- |
| `multi_match` | `body`, `body.folded` | 1 |
| `multi_match` `phrase`, `slop: 1` | `body`, `body.folded` | 1 |
| `multi_match` | `title`, `title.folded` | 0.1 |
| `multi_match` `phrase`, `slop: 1` | `title`, `title.folded` | 0.2 |

The title weights are Onyx's; the body phrase stays at 1, the owner's decision, rather than Onyx's 1.5. A question
typed with a Vietnamese diacritic halves every folded field (`body.folded^0.5`, `title.folded^0.5`), carried over
from the accent-aware weights of #980, so an accented word outranks a different word that folds to it. A document
that the question names still outranks one it does not name, but its title no longer decides which of its passages
is shown, and a passage whose body holds the question outranks a short one that only repeats the title. `content` keeps the header and stays what is embedded, returned and shown: the title
in the vector is the context Contextual Retrieval recommends. The heading trail is not matched on its own: each
heading is a chunk of its own, so a question naming a heading still finds it.

An index created before `body` keeps its strict mapping and its old clause until the rebuild below replaces it;
whether an index maps `body` is read from its mapping once per process, and `body` is written only where it is
mapped.

### A table on a page is read in passages of rows (cause 2)

Chunk convention `structured-cl100k-768-v5`. A table whose block records a page reads its rows into one passage
until the next row would pass 768 tokens; rows are parted by a blank line, a labelled row keeps its `Label: value`
lines with its row header as a leading `Row:` line, an addressed row its `[A1]` cells. A row too large for one
passage is read alone and split between cells as before, with its row header in every part's header. The passage
cites the first row as `tableRow` and the last as `tableRowEnd` when they differ. A workbook, Google Docs or
SharePoint table keeps one row a passage: its row is its citation (a sheet row is located by its number).

The convention change starts the existing automatic rebuild ([Search](../../../specs/search.md)): a FUTURE
generation is chunked again from the stored artifacts into a new index with `body`, and replaces PRESENT when
complete. PRESENT keeps serving meanwhile. Every chunk is embedded again, since the new index holds no vector.

### A scanned table carries its lines (cause 4)

`PaddleOcrVlDocument` gives a line to the smallest text or table block whose outline holds its centre, so a table
keeps the lines the spotting answer located inside it (`parser_configuration` `lines=spotting-v2`). Every passage of
a table carries all of the table's lines, as every part of a split block does; the Search reader keeps only the lines
of the rows the passage holds (`tableRow` to `tableRowEnd`), a line whose every word, compared without case or
diacritics, is in the passage's text, and every line when none is. A document read before this keeps no table lines
until it is reindexed ([runbook](../../../runbooks/docling-extraction.md)).

### The card describes the chunk the original draws (cause 3)

A Search section adds `matchingContent`, the matching chunk alone with its header. The badge, the snippet and the
heading beside them are read from it, never from the section. The opened original was already given only that
chunk's provenance.

### What a searched scan region is drawn with (cause 4)

Drawing is left to [highlight-legend](../highlight-legend/design.md), merged first: a region that holds none of
the question, a scan's included, takes the one light mark for related text rather than a full fill. This increment
adds only what that mark could not: a scanned table now carries its lines, so the line that holds the question is
marked inside it.

## Excluded

- A per-row box from Docling `TableCell.bbox`: the scans this fixes are read by PaddleOCR-VL, whose tables are HTML
  without cell boxes; the table's lines narrow a scan instead.
- `collapse` on `document_id` for the candidate pool, still a [roadmap candidate](../../roadmap.md#candidates). With
  the title no longer matching every chunk, a long document that only the title names no longer fills the lexical
  pool with tied chunks; the semantic branch can still take many.
- Chat's highlight: Chat still passes no question (#954).
- Measuring ranking quality: the MEM-230 benchmark is to be rerun after the rebuild (see the plan).
