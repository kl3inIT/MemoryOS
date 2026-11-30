# Plan

## Steps

1. **Regression test first** — `citation-locating.test.tsx` renders the fixture text PDF's passages through
   `FilePreview` with their boxes removed, against a stand-in for react-pdf that serves the fixture's page text
   as pdf.js does; on main the reader reports nothing and the test fails. Done (commit `test(preview): …`).
2. **Locator** — `locatePdfPassage` and the shared `joinRuns` in `pdf-text-marks.ts`; `PageText` gains the
   page's displayed height. Done.
3. **Reader** — `PdfView` takes `passage` (the active citation's text and heading), reads its pages' text (from the
   document for a page not drawn yet), draws the located boxes in place of recorded ones and reports through
   `onMarked` (#985) `approximate` where it would say `exact`. `FilePreview` passes the active citation's text. Done.
4. **Callers** — the dialog's rail takes the reader's word for a citation with pages and no box, and its
   `located` flag counts pages. Done.
5. **Documentation** — [Document](../../../specs/document.md) and [Search](../../../specs/search.md) contracts,
   the [document test matrix](../../../tests/document.md), the roadmap row and
   [verification.md](verification.md). Done.
6. **Up to date with main (2026-11-30)** — main merged after #984, #985, #986 and #991; the placement now reports
   through #985's `onMarked`, and the per-citation `textPages` plumbing and `textPagesOf` were dropped, since the
   reader draws and reports only the citation being read. Done.

7. **Review of `96907fe36`** — a page's text is read again after the original is reopened whole; a passage whose
   text could not be read ends the read (`none`); no citation is drawn on a page whose canvas failed. Tests first in
   `pdf-page-text.test.tsx`. Done.
8. **Up to date with main again (#1001), review of `7d63887b0`** — main's `passage` string (#1001, the OCR lines'
   words) merged into this branch's `passage` object for the PDF reader; a test that a late text of the replaced
   opening does not overwrite the whole read's text. Done.

## Verification

| What | Where |
| --- | --- |
| The fixture text PDF's passages with page and no box, each opened as the citation being read, are placed from their page's text and reported approximate exactly when drawn, as a Search match, a merged section and a Chat citation; on a page without text they are `none` and nothing is drawn | `citation-locating.test.tsx` ("a text PDF whose passages record a page but no region") |
| A page's text is read again after a failed range read reopens the original whole; an unreadable passage text ends the read; a broken page draws nothing | `pdf-page-text.test.tsx` |
| A passage is drawn over the lines that hold it, in the displayed page's frame; across a page break; not for text elsewhere or a scan | `pdf-text-marks.test.ts` (`locatePdfPassage`) |
| In a browser with pdf.js, a Search hit with `{"page_no":5}` opens on page 5 with the passage drawn and the question marked, the rail reads "Approximate" and the second passage "Not viewed yet", which, not on its page, reads "Not found" once stepped to with nothing drawn; a scan opens on the cited page with "Not found" | `search.spec.ts` ("places a PDF passage recorded with its page and no region …", "opens a scanned PDF at the page …") |

## Open

- The staging check: after item 1 (reindex) and the benchmark (item 3) of the same request, open a hit of a
  document still without boxes on staging from Search and from a Chat answer.
