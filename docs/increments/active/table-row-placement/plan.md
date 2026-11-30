# Plan

1. **Regression tests first** — in `preview-highlight.test.ts`, the three cases of the review (a repeated row under
   its heading, the labels reading of a repeated row, `1 2 3` beside `11 2 33`), and in `pdf-text-marks.test.ts` the
   repeated row on a PDF page's text, with the row held once still drawn. They fail on main. Done.
2. **Fix** — `locateTableReading` (now `locateTable`), `anchoredOnce` and `boundedOccurrences` in `preview-highlight.ts`;
   `tableReadings` also says whether the passage holds prose. Done.
3. **Review of `955999d7d`** — three false `none`s where main drew the right row: a cell over two lines, rows merged
   with the prose between them, and the first of two tables that read the same under their own headings. Tests first
   (`03361ad9c`, with the anchored ends' uniqueness and length tests), then: a label-less line after a cell is its
   next paragraph; the values check applies only to a labels reading of a passage of cells alone; the heading's part
   ends at the original's next heading of the same or a higher level (`readText` records them). Done; its two
   placement rules (continuation lines, the values check) were replaced in step 5.
4. **Documentation** — the [Document contract](../../../specs/document.md), the
   [document test matrix](../../../tests/document.md), the roadmap row and [verification](verification.md). Done.
5. **Review of `037885453`** — the previous round reopened wrong placements (the reviewer's fuzz: 375): the values
   reading placed a passage before its labelled reading, pointing at another table, was weighed, and a heading styled
   in a table cell ended a section. Tests first (`dda09177e`: the two cases and the seeded fuzz,
   `citation-table-fuzz.test.ts`), then: every reading is looked for at every place and the passage is placed only
   where all of them make one place (`locateTable`, `onePlace`); the labelled reading is not anchored; headings inside
   a table are not collected. Done.
6. **Review of `38ba21623`** (last round) — the labelled reading again needs the cited rows' values in its place; one
   place holds the other, so places that only touch are two; the labelled reading is anchored again (a PDF row past
   an empty column, which main draws). Tests first (`2d74e3d05`: a `.docx` with a merged cell through docx-preview,
   the raw locator, places touching at a heading, the PDF row, and `citation-table-fuzz-review.test.ts`). Done.
