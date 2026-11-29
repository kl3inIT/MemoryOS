# Plan

## Steps

1. **Regression test first** — `citation-locating.test.tsx` renders the fixture text PDF's passages through
   `FilePreview` with their boxes removed, against a stand-in for react-pdf that serves the fixture's page text
   as pdf.js does; on main the reader reports nothing and the test fails. Done (commit `test(preview): …`).
2. **Locator** — `locatePdfPassage` and the shared `joinRuns` in `pdf-text-marks.ts`; `PageText` gains the
   page's displayed height. Done.
3. **Reader** — `PdfView` takes `passages` (texts, sections, pages per citation, active, `onPlaced`), reads the
   pages' text (from the document for a page not drawn yet), draws the active citation's located boxes in place
   of recorded ones and reports what it found. `FilePreview` passes `textPages` through. Done.
4. **Callers** — `textPagesOf` in `source-provenance.ts`; the dialog's rail confidence and `located` flag; the
   Chat source panel's `OriginalEvidence.textPages`. Done.
5. **Documentation** — [Document](../../../specs/document.md) and [Search](../../../specs/search.md) contracts,
   the [document test matrix](../../../tests/document.md), the roadmap row and
   [verification.md](verification.md). Done.

## Verification

| What | Where |
| --- | --- |
| The fixture text PDF's passages with page and no box are placed from their page's text, approximate, as a Search match, a merged section and a Chat citation; on a page without text they are `none` and nothing is drawn | `citation-locating.test.tsx` ("a text PDF whose passages record a page but no region") |
| A passage is drawn over the lines that hold it, in the displayed page's frame; across a page break; not for text elsewhere or a scan | `pdf-text-marks.test.ts` (`locatePdfPassage`) |
| A passage with a box, or with no page, is not looked for in text | `source-provenance.test.ts` (`textPagesOf`) |
| In a browser with pdf.js, a Search hit with `{"page_no":5}` opens on page 5 with the passage drawn and the question marked, the rail reads "Approximate", a passage not on its page reads "Not found"; a scan opens on the cited page with "Not found" | `search.spec.ts` ("places a PDF passage recorded with its page and no region …", "opens a scanned PDF at the page …") |

## Open

- The staging check: after item 1 (reindex) and the benchmark (item 3) of the same request, open a hit of a
  document still without boxes on staging from Search and from a Chat answer.
