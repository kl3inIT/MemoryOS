# Plan

1. **Regression tests first** — in `preview-highlight.test.ts`, the three cases of the review (a repeated row under
   its heading, the labels reading of a repeated row, `1 2 3` beside `11 2 33`), and in `pdf-text-marks.test.ts` the
   repeated row on a PDF page's text, with the row held once still drawn. They fail on main. Done.
2. **Fix** — `locateTableReading`, `anchoredOnce` and `boundedOccurrences` in `preview-highlight.ts`;
   `tableReadings` also returns the cells' values alone. Done.
3. **Documentation** — the [Document contract](../../../specs/document.md), the
   [document test matrix](../../../tests/document.md), the roadmap row and [verification](verification.md). Done.
