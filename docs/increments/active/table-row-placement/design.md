# Table rows placed only where they identify the cited row

## Problem

The independent review of #985 (P2) found that a table-row passage could be drawn on the wrong row; it was still on
main after #1001 renamed `tableCells` to `tableReadings`. `locatePassage` in
`web/src/features/preview/preview-highlight.ts` tries the passage, then each table reading, with `locateText`, which
was written for prose:

- `Sales Name Qty Price Total Alice 10 20 200 Bob 5 6 30 Alice 10 20 200`, passage
  `Row: Alice\nName: Alice\nQty: 10\nPrice: 20\nTotal: 200`:
  - with section `Sales`, the values `Alice 10 20 200` occur twice, so `underSection` took the first after the
    heading (`approximate`, 27–42), always the first row even when the second was cited;
  - without a section, the second reading (labels once, then values) `Name Qty Price Total Alice 10 20 200` occurs
    once, so it was `exact` 6–42: the labels plus the first row being unique was taken to mean the cited row.
- `Sales A B C 11 2 33 x 1 2 3`, passage `A: 1\nB: 2\nC: 3`, section `Sales`: `indexOf` found `1 2 3` inside
  `11 2 33` (`approximate`, 13–18).

`locatePdfPassage` (#979) uses the same `locatePassage` on a PDF page's text, so it drew the same wrong rows.

## Decision

A table reading is placed by `locateTableReading`, not `locateText`; non-table passages keep `locateText`,
`underSection` and `anchored` unchanged.

1. **Boundaries.** A reading matches only where it does not run into a word on either side and a number at its edge
   is not followed or preceded by a separator and a digit (`1` in `11`, `1.234` in `1.234.567`). This is stricter
   than `markQuery` for numbers: `markQuery` refuses only a following thousands group, so it finds `1.234` inside
   `1.234,5`, which `boundedOccurrences` refuses.
2. **Once, in the document or in its heading's part.** The reading must occur once in the document (`exact`), or once
   in the part of the document under one heading of the passage's trail that itself occurs once (`approximate`).
   That part ends at the next heading the original shows of the same or a higher level: `readText` records each
   `h1`–`h6` (Markdown) and each paragraph docx-preview renders with a Word heading style's class
   (`docx_heading<N>`), and `locatePassage` takes them as `headings`. Two occurrences in the part are `none`, where
   `underSection` took the first. So #1001's two tables that read the same are each found under their own heading,
   and a row repeated inside one heading's part stays `none`. Where the original shows no headings (a PDF page's text,
   plain text) or does not show the passage's heading as one (a Word heading in a custom style), the part runs to the
   end of the document: stricter, never wrong. The chunker's headings are Docling's, which reads Word headings by
   their heading style and Markdown headings by their `#`, the same blocks the reader takes.
3. **Labels do not identify a row.** The chunker writes the column labels before every row's values, so their being
   next to the first row in the original says nothing about which row a passage cites. When only the labels reading
   is found and the passage holds no other line, the cells' values must also occur once from where the reading
   starts to the end of the heading's part, and inside it. A passage merged from rows and prose is a run of adjacent
   blocks, so the prose fixes where its rows stand, and the values reading, the passage's own text without its
   labels, identifies its place by occurring once. This keeps #1001's table without a header row (a single match) and
   rows merged with the prose between them, and refuses the second `Alice` row.
4. **A cell over two lines.** The chunker writes `label: ` + the cell's text (`StructuredDocumentChunker.java:360`),
   which holds a line break where the cell has several paragraphs, so a line without a label right after a cell is read as the
   cell's next paragraph, not as prose.
5. **Anchored ends occur once.** A reading not found verbatim is anchored on its first and last words as before, but
   each end must occur once (the tail once after the head), so a repeated row is not taken as an end.

A sure way to tell which of two identical rows in one heading's part was cited, such as a row index in the passage's
provenance, is not available to the text originals: their provenance records no row, and the passage's text and its
heading trail are all the reader has. So such a row is `none`, as the module's rule asks ("a passage that cannot be
located is not drawn").

## Not in scope

The other #985 review findings (scan accent folding, the rail blink, the retry wiring test, the no-text-layer quirk)
and PR #995's branch.
