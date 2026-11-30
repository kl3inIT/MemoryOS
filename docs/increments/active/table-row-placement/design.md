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
   is not part of a longer one (`1` in `11`, `1.234` in `1.234.567`), the rule `markQuery` already applies to the
   question.
2. **Once, in the document or after the heading.** The reading must occur once in the document (`exact`), or once
   after the one heading of the passage's trail that itself occurs once (`approximate`). Two occurrences after the
   heading are `none`, where `underSection` took the first. Uniqueness after the heading, rather than in the whole
   document, keeps #1001's case of two tables that read the same told apart by their headings: a heading that occurs
   once and is followed by a single occurrence is the same evidence `underSection` already accepts.
3. **Labels do not identify a row.** The chunker writes the column labels before every row's values, so their
   being next to the first row in the original says nothing about which row a passage cites. When a reading other
   than the cells' values alone is found (the labels reading, or values merged with prose), the cells' values must
   also occur once from where the reading starts, and inside it. This keeps #1001's table without a header row,
   whose single matching row is still found, and refuses the second `Alice` row.
4. **Anchored ends occur once.** A reading not found verbatim is anchored on its first and last words as before, but
   each end must occur once (the tail once after the head), so a repeated row is not taken as an end.

A sure way to tell which of two identical rows was cited, such as a row index in the passage's provenance, is not
available to the text originals: their provenance records no row, and the passage's text is all the reader has. So a
repeated row is `none`, as the module's rule asks ("a passage that cannot be located is not drawn").

## Not in scope

The other #985 review findings (scan accent folding, the rail blink, the retry wiring test, the no-text-layer quirk)
and PR #995's branch.
