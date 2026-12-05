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

A table passage is placed by `locateTable`, not `locateText`; non-table passages keep `locateText`, `underSection` and
`anchored` unchanged, and are tried first as before.

1. **Every reading, every place, one answer.** The original can show a row under its header row or, when the chunker
   read the table's first row as its header, right after it; so the passage has two readings, the cells' values and
   the labels once then the values. Each reading is looked for at every place it occurs, never only the first. One
   reading found inside the other's place is one place; two occurrences of one reading are two places, even when
   they overlap (the rows `a a a` hold `a a` twice), and so are two places that only overlap: in the review's trial,
   a heading `Alice 12 30` reads as the last row of one table and the cited first row of the next, so the values
   reading spans the one table's row and the heading and the labelled reading the heading and the next table's row.
   A place of the labelled reading counts only where it also holds the cited rows' own values together, from the
   passage's first cell to its last with the lines between (`rows`): the labels are written before every row, and a
   cell merged down over two rows is written in both by the chunker but drawn once, so a row of another table can read
   as the labels and the values (`Name East July Qty Price 10 20`) while the cited row's values never stand together
   in the original. The passage is placed only when there is one place: in the document
   (`exact`), or in the part of the document under a heading of its trail (`approximate`). Anything else is `none`.
   A looser reading never wins over a stricter one that disagrees: in the review's document, a paragraph
   "Quarterly sales were published." before a table without a header and a heading of the same words before a table
   with one (`Name Qty Price`), both holding `Alice 10 20`, the values reading finds table 1 and the labelled
   reading table 2, so the passage is `none`. This subsumes the earlier rule that the labels before the first row do
   not identify a repeated row: the values found at the later row are a second place.
2. **Boundaries.** A reading matches only where it does not run into a word on either side and a number at its edge
   is not preceded or followed by a separator and a digit (`1` in `11`, `1.234` in `1.234.567`, `1.234` in
   `1.234,5`, `12` in `1.12`). `markQuery` refuses a number only before a following thousands group (`.` or `,` and
   exactly three digits) or, for a number that starts with a group of three digits, after a digit and a separator; so
   it finds `1.234` in `1.234,5` and `12` in `1.12`, which `boundedOccurrences` refuses.
3. **The heading's part.** The heading must occur once in the document's text. If its words also occur in a body
   paragraph, the passage is `none` even where the original shows the heading: accepted for now, as `underSection`
   does the same for repeated passages. The part ends at the next heading the original shows of the same or a higher
   level: `readText` records each `h1`–`h6` and each paragraph docx-preview renders with a Word heading style's class
   (`docx_heading<N>`) outside a table, and `locatePassage` takes them as `headings`. A heading styled inside a table
   cell is the table's content (Docling reads text in a cell as table content), so it ends no section. So #1001's two
   tables that read the same are each found under their own heading, and a row repeated inside one heading's part
   stays `none`. Where the original shows no headings (a PDF page's text, plain text), or does not show the passage's
   heading as one (a Word heading in a custom style), the part runs to the end of the document: stricter, never
   wrong. Word sections come from Docling, which reads headings by their Word heading style; a Markdown upload is read
   by the native (Tika) reader, not Docling (`DoclingSourceContentExtractor.java:130-135`), and its sections are not
   claimed to match the rendered `h1`–`h6`; where they differ, the heading's part can only be longer or the heading
   not found, both of which give `none`, never another row.
4. **Anchored ends.** Each reading, when not found verbatim, is anchored on its first and last words, each of which
   must occur once (the tail once after the head), the span within 40% of its length; a labelled place holds the
   cited rows' values (point 1). Anchoring the labelled reading is what finds a table's first row cited with its
   heading past a column the row leaves empty (`Name Qty Price Obsolete`), which main draws on a PDF page's text. A
   labelled span that runs over other rows is drawn only when no values place disagrees, and then the values' own span
   is drawn when they were found in it.
5. **Measured.** `citation-table-fuzz.test.ts` builds, from seed `20261130`, 1500 Word documents of two or three
   tables with different headers (one without), repeated paragraphs and headings, and headings in and out of cells,
   writes the cited rows' passage as `StructuredDocumentChunker` does, and places it with `placeCitations`. No
   placement covers text outside the cited rows, their header row and the heading the passage opens with. Unplaced:
   235, of which 0 are rows no other run of rows repeats, 79 repeat in their own table and 156 only in another. The
   same generator gives 94 wrong placements on main `0dc6e1780`, 14 on `955999d7d` and 22 on `037885453`; seeds 1, 7,
   42, 99 and 12345 with 3000 trials, and seed 5 with 20000, give 0.

6. **The review's shape.** `citation-table-fuzz-review.test.ts` rebuilds the second review's generator (two or three
   tables, labelled and unlabelled columns, headings in and out of cells and one reading as a row, repeated prose,
   cells of two paragraphs, a first cell merged down, passages running from one table over a paragraph into the
   next) and runs its seeds `41382291` and `27182819`, 3200 trials each. Its trials are not the reviewer's. Every
   wrong placement it finds on this head is also made by main on the same document: a row whose first cell is merged
   down reads, in the passage, as the row above it, which the text cannot tell apart (83 and 84 trials); and trial
   1070 of `41382291`, a row with a cell of two paragraphs under a heading that reads as another table's row, whose
   values and heading are found only in that other table. Both are left as they are on main, as this change is
   limited to what it introduced.
7. **Numbers.** The box of `A: 1\nB: 2\nC: 3` moving from inside `11 2 33` to `1 2 3` is the intended fix.

The passage's provenance records the cited row within its table (`tableRow`, `StructuredDocumentChunker.java:449`),
but not which of the rendered tables that is in a way the reader can map surely: Docling's table order and
docx-preview's tables need not agree (nested tables, text boxes, headers and footers). So it is not used, and two
identical rows in one heading's part are `none`, as the module's rule asks ("a passage that cannot be located is not
drawn").

## Not in scope

The other #985 review findings (scan accent folding, the rail blink, the retry wiring test, the no-text-layer quirk)
and PR #995's branch.
