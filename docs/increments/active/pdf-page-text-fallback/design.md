# A PDF passage without a region is placed from its page's text

## Problem

A PDF citation is drawn from the region its provenance recorded (`page_no` and `bbox`). A passage whose
provenance recorded its page and no box opens the original on that page with nothing drawn, and the rail
reports it not found (`document-preview-dialog.tsx`, the PDF branch of `confidence`: `boxes.length ? "exact" :
"none"`), even when the page has a text layer that holds the passage.

On staging (2026-11-30, documents by current chunk generation) 9 of 92 PDFs have some passages without a box
and 14 none at all. Of those, 21 were read by PaddleOCR-VL before the adapter kept boxes for `/Rotate` pages and
pictures ([citation-boxes](../citation-boxes/design.md)): their passages carry `page_no` without `bbox`. Two are
Tika fallbacks (`fallback_from=docling`), whose provenance is `null`. Reindexing is the fix for all of them
([runbook](../../../runbooks/docling-extraction.md#documents-read-before-boxes-were-kept-for-images-and-rotated-pages));
this increment makes the reader useful until then, and for any later extraction that records a page and no
box.

## References

- **Kotaemon** matches the cited text against the pdf.js text layer of the chunk's page
  (`libs/ktem/ktem/assets/js/pdf_viewer.js`, `compareText`, lines 84–119): every rendered text span longer than
  four characters whose longest common substring with a cited phrase covers more than half of the shorter of
  the two is highlighted. It has no notion of a box.
- **RAGFlow** opens the cited document on its first page and draws nothing without positions; **Onyx** draws
  nothing in originals. Our departure from them is deliberate: the page's text is there to be read.

We take Kotaemon's source of truth (the page's own text, read by pdf.js) and not its matcher. A span-by-span
fuzzy ratio marks any line that shares half its letters with the passage, which is the "drawn somewhere
plausible" the [Document contract](../../../specs/document.md) forbids. The passage is located with the matcher
the text originals already use (`locatePassage` in `preview-highlight.ts`): its single exact occurrence, a
repeated one only under its own heading, or the span between its first and last eight words within 40% of its
length; anything else is not drawn.

## Design

Since #985 the PDF reader draws only the citation being read and the rail says of each what the reader drew of it
(`PdfView.onMarked`), *Chưa xem* (`unread`) for one not read yet. This increment follows that model.

1. **Which passages.** The citation being read is given to `PdfView` with its text and heading (`passage`). When
   its provenance recorded pages and no box (`boxes` empty, `pages` not), the reader looks for it in those pages'
   text. A passage with a box keeps its box; one with no page (a Tika fallback, `null`) gets nothing to look in
   and stays `none`. The Search and Chat dialog and the Chat source panel reach this through `FilePreview`, which
   passes the active citation's text; they need no change of their own.
2. **Reading the pages.** The reader reads the cited pages' text with pdf.js `getTextContent()`, as it already
   does for boxed pages when a question is marked (no text layer is rendered). A page not drawn yet is asked of
   the document (`getPage`), which reads it by range like any other page.
3. **Locating.** `locatePdfPassage` (`pdf-text-marks.ts`) joins the runs of the passage's pages in order, by the
   same spacing rule `markPdfRegions` uses (`joinRuns`: a page, a block gap or a table's next line is a block
   start), normalizes them and asks `locatePassage`. A passage over a page break is found across it.
4. **Drawing.** The located span becomes one box per line it covers, in the displayed page's frame at scale 1
   (`coord_origin: TOPLEFT`, `frame_width`/`frame_height` the viewport), so `pdfBoxRect` places it on a page of
   any rotation like a recorded framed box. These boxes take the place of the recorded ones: the opening scroll
   centres the first, the legend appears, and a Search question is marked in their text by the existing
   `markPdfRegions` path (focus sentences, marks, margin bar, outline when no word is located).
5. **Reporting.** What the reader drew decides, through the same `onMarked` as a recorded region: nothing while
   the pages' text is read; `approximate` (*Gần đúng*) where #985 would say `exact`, that is once a found box is
   placed on its drawn page and, with a question, words of it are marked; `unmatched` and `outlined` as for a
   recorded region; and `none` when the pages hold no text (a scan) or not the passage, when the original or the
   page cannot be drawn, or when the box cannot be placed. A found passage is never `exact`: it was matched in
   text, not read from where the extraction found it. Nothing drawn is never reported placed. The dialog takes the
   reader's word for a citation with a box or with pages, and keeps `none` for one with neither.

## Out of scope

- Reindexing the staging documents and the locating benchmark (items 1 and 3 of the same owner request).
- A box for a passage on a scan: only reindexing through the OCR can give one.
- Rendering pdf.js's text layer: the text is read, never shown.
