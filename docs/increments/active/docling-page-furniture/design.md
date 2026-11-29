# Docling page furniture stays out of the index

[#970](https://github.com/kl3inIT/MemoryOS/issues/970). [Plan](plan.md) · [Verification](verification.md).

## Problem

`DoclingSourceContentExtractor.visit` walks Docling's body tree and turns every item with text into a block. A
`page_header` or `page_footer` falls into the `default` branch and becomes a `PARAGRAPH`, so a running header or
footer is chunked, embedded and searched like the document's own text. The walk came in with the first Docling
extraction (c0397a96e, MEM-61) without a reason recorded. The RAG audit of 2026-11-29 found the footer "Saigon
General Service Corporation … A member of …" of `svc-bc-bks-2025.pdf` inside chunk 22 on staging.

## Evidence

Read 2026-11-29 at the versions the pinned images lock. `compose.base.yaml` pins docling-serve-cpu v1.38.2, whose
`uv.lock` locks docling-slim 2.142.1 and docling-core 2.104.0; the issue names v1.34.0, which locks docling-slim
2.128.0 and docling-core 2.97.0. Both pairs say the same below unless noted.

- **Docling puts the furniture under the body and marks it.** `readingorder_model.py:135-147` and `:1039-1049`
  (2.128.0: `:122`, `:645`) add a `PAGE_HEADER` or `PAGE_FOOTER` item to the body tree with
  `content_layer=FURNITURE`; every other layout label is `BODY`, footnotes included. The Word backend files headers
  and footers as furniture (`msword_backend.py:4663`), the PowerPoint backend a slide's footer, date and number
  placeholders (`mspowerpoint_backend.py:993-1001`, 2.139.0 and later), speaker notes and Word comments as `NOTES`
  (`mspowerpoint_backend.py:1949`, `msword_backend.py:4867`). Since 2.131.0 the Word backend also reads
  footnotes and endnotes, each as a `FOOTNOTE` item in the furniture layer, "out of the reading order by default"
  (`msword_backend.py:4744-4747`, `:4790-4795`); 2.128.0 reads no Word footnote.
- **Docling's own groundtruth shows it on real files.** In `tests/data/**/groundtruth/*.json` of docling 2.142.1,
  all 76 PDF `page_header` and 72 PDF `page_footer` items are `furniture` and all 21 PDF `footnote` items are
  `body`; slide and Word notes are `notes`. These are the outputs Docling's CI compares each release against, which
  stands in for the issue's check of a stored MemoryOS artifact: the canonical artifact drops Docling's keys
  (`writesTheMemoryOsDocumentWithoutDoclingKeys`), so it cannot show the layer.
- **Docling reads the body only.** `content_layer.py:16`: `DEFAULT_CONTENT_LAYERS = {ContentLayer.BODY}`, the
  default of `iterate_items`, the exports and the chunkers. `document.py:3528-3543` (`_iterate_items_with_stack`)
  judges each node by its own layer and still descends into its children.
- **LightRAG drops everything outside the body.** `lightrag/parser/external/docling/ir_builder.py:16-17` (module
  contract), `:267` (traversal returns on a non-body item) and `:400` (a stray `page_header`/`page_footer` label is
  dropped too), HKUDS/LightRAG at f8fcac3.
- **MemoryOS's PaddleOCR-VL route already drops them**: `header`, `footer`, `number`, `header_image`,
  `footer_image` and `aside_text` are page furniture and never indexed ([ingestion spec](../../../specs/ingestion.md)).

## Options

1. **Drop every item outside the body layer** (the issue's first option; Docling's default, LightRAG). Removes the
   furniture, but also speaker notes and Word comments, which are indexed today, and Word footnotes, which are
   indexed today on v1.38.2 and which Docling files as body on a PDF.
2. **Keep the first occurrence of a repeated header as document metadata** (the issue's second option). No reference
   does it; a document has no metadata block it would go to, and a header that names the company is already in the
   title or the body. Not taken.
3. **Drop the furniture, keep notes and footnotes.** Chosen.

## Decision

- An item is read when its `content_layer` is `body` (or absent, docling-core's default) or `notes`, or when its
  label is `footnote` whatever its layer. Everything else in `furniture`, `background` (watermarks) and `invisible`
  is left out. Children are judged by their own layer, as `_iterate_items_with_stack` does, so a body item under a
  furniture group is kept.
- Notes stay because the issue is about page furniture: a slide's speaker notes and a Word comment are the author's
  words and are indexed today; removing them would be a second change nobody asked for.
- Footnotes stay because the same footnote is body on a PDF and furniture on a DOCX; reading it in both keeps one
  rule per document kind and the text a DOCX gives today.
- `parser_configuration` gains `;layers=body,notes;furniture=footnotes`, so an artifact says which rule made it.
- Documents extracted before keep their furniture until their Source is reindexed; no automatic re-extraction is
  added.

## Measurement

Not benchmarked, by the owner's decision of 2026-11-29: the issue asked for a paired staging run of
`tools/rag-benchmark` per option, and the owner judged the fix obvious and a week of sequential staging runs not
acceptable. The change is proven by a unit test at the extractor's boundary ([verification](verification.md)).

## Found on the way

`compose.base.yaml` pins docling-serve-cpu v1.38.2 (Dependabot, 0ad5c846a) while
`MEMORYOS_EXTRACTION_DOCLING_ENGINE_REVISION` still defaults to v1.34.0's digest and the ingestion spec still names
v1.34.0. Left as it is: outside this issue.
