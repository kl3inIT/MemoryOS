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

1. **Which passages.** `textPagesOf(place)` (`source-provenance.ts`) names the pages of a passage whose
   provenance recorded pages and no box. A passage with a box keeps its box; one with no page (a Tika fallback,
   `null`) keeps `none`. The Search and Chat dialog and the Chat source panel pass these per citation to the
   original as `textPages`.
2. **Reading the pages.** The PDF reader reads each such page's text with pdf.js `getTextContent()`, as it
   already does for boxed pages when a question is marked (no text layer is rendered). The pages of the passage
   being read are read with the page it opens at; the other passages' pages once that page is drawn, so they do
   not hold it up. A page not drawn yet is asked of the document (`getPage`), which reads it by range like any
   other page.
3. **Locating.** `locatePdfPassage` (`pdf-text-marks.ts`) joins the runs of the passage's pages in order, by the
   same spacing rule `markPdfRegions` uses (a page or a block gap is a block start), normalizes them and asks
   `locatePassage`. A passage over a page break is found across it.
4. **Drawing.** The located span becomes one box per line it covers, in the displayed page's frame at scale 1
   (`coord_origin: TOPLEFT`, `frame_width`/`frame_height` the viewport), so `pdfBoxRect` places it on a page of
   any rotation like a recorded framed box. The active citation's boxes take the place of its recorded ones:
   the opening scroll centres the first one, the legend appears, and a Search question is marked in their text
   by the existing `markPdfRegions` path (focus sentences, marks, margin bar).
5. **Reporting.** The reader reports, once every such passage has been looked for, `approximate` for one found
   and `none` for one not found; the dialog uses that for those passages and keeps `exact` for a recorded box
   and `none` for no page. A found passage is `approximate` even when the locator found it verbatim: it was
   matched in text rather than read from where the extraction found it. A page without a text layer (a scan)
   yields no runs: the passage is `none`, nothing is drawn, and the reader still opens on the cited page.

## Out of scope

- Reindexing the staging documents and the locating benchmark (items 1 and 3 of the same owner request).
- A box for a passage on a scan: only reindexing through the OCR can give one.
- Rendering pdf.js's text layer: the text is read, never shown.
