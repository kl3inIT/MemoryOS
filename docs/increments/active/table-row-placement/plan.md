# Plan

1. **Regression tests first** — in `preview-highlight.test.ts`, the three cases of the review (a repeated row under
   its heading, the labels reading of a repeated row, `1 2 3` beside `11 2 33`), and in `pdf-text-marks.test.ts` the
   repeated row on a PDF page's text, with the row held once still drawn. They fail on main. Done.
2. **Fix** — `locateTableReading`, `anchoredOnce` and `boundedOccurrences` in `preview-highlight.ts`;
   `tableReadings` also says whether the passage holds prose. Done.
3. **Review of `955999d7d`** — three false `none`s where main drew the right row: a cell over two lines, rows merged
   with the prose between them, and the first of two tables that read the same under their own headings. Tests first
   (`03361ad9c`, with the anchored ends' uniqueness and length tests), then: a label-less line after a cell is its
   next paragraph; the values check applies only to a labels reading of a passage of cells alone; the heading's part
   ends at the original's next heading of the same or a higher level (`readText` records them). Done.
4. **Documentation** — the [Document contract](../../../specs/document.md), the
   [document test matrix](../../../tests/document.md), the roadmap row and [verification](verification.md). Done.
