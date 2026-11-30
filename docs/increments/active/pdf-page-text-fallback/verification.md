# Verification: a PDF passage without a region is placed from its page's text

## Regression test first

`test(preview): a PDF passage with a page and no region is placed from the page's text` (`4da8e036d`) was
committed before the fix. On that commit `pnpm exec vitest run src/features/chat/sources/citation-locating.test.tsx`
failed its four new cases (the PDF reader reported nothing for passages with `page_no` and no `bbox`) and passed the
fifteen existing ones. The first review of the pull request covered `ec817b273`, the fix before main was merged in.

## Up to date with main (2026-11-30)

Main was merged in after #984, #985, #986 (convention v6, the heading in the passage text) and #991. Since #985 the
PDF reader draws only the citation being read and says what it drew through `onMarked`; the placement now reports
through it, and the test opens each passage in turn as the citation being read. Run on the merged tree, the new cases
still fail with main's `pdf-view.tsx` put back (every passage `none`, `expected 0 to be greater than or equal to 1`)
and pass with this branch's. The fixtures were not regenerated: main's `chunks.json` is the chunker's v6 output.

What the fixture text PDF (`citation-fixtures/quy-che-cong-tac-phi`) gives with its boxes removed, each passage
reported `approximate` and drawn, none reported placed without a drawing:

| Cited as | This head (v6 chunks) | v5 fixture on this head | v6, table-cell labels off | `ec817b273` (v5, no label handling) |
| --- | --- | --- | --- | --- |
| Search match, alone | 6 of 6 | 14 of 14 | 5 of 6 | 11 of 14 |
| Search section, three passages | 4 of 4 | 12 of 12 | 2 of 4 | 7 of 12 |
| Chat citation | 6 of 6 | 14 of 14 | 5 of 6 | 11 of 14 |

The rise to every passage comes from two changes main brought in, not from this increment: main's handling of table
rows the chunker writes as labelled cells (`locatePassage` looks for a row by its cells' values,
the function `tableCells` in `preview-highlight.ts` when this was measured, `tableReadings` since #1001) and the v6
chunks (#986). The split is the reviewer's of
`96907fe36`, run again here: main's `chunks.json` from before v6 (`720f98bdc`) on this head places 14/12/14 of 14/12/14,
so the label handling alone recovers the table rows; with the label handling taken out of `locatePassage` on the v6
fixture it is 5/6, 2/4 and 5/6, the misses being the expense table's rows. A page without text (a scan) reports every
passage `none` with nothing drawn.

Vitest: `citation-locating.test.tsx` (19), `pdf-text-marks.test.ts` (13) and `source-provenance.test.ts` (10) passed.

## Review of `96907fe36` (2026-11-30)

The reviewer found three ways the rail and the drawing could disagree with what the reader did. The regression tests
were committed first (`46f4bf9d9`, `pdf-page-text.test.tsx`) and failed on the merged head `8b644a524`: 3 failed, 1
passed (`expected last "vi.fn()" call to have been called with [ [ 'approximate' ] ]`, `… [ [ 'none' ] ]`, `expected 1 to
be +0`). With the fix they pass:

| Finding | Fix | Test |
| --- | --- | --- |
| A range read that fails while the page's text is read reopens the original whole, but the text was never read again and the rail stayed *Đang tìm…* | `readWhole` starts a new text opening: the loaded document and pages, the pages being read and the texts read are dropped, and a text that arrives from the old opening is ignored | "reads the page's text again from the whole original when a range read fails while it is read" |
| When the passages API fails (503, 404) the passage's text is empty and the reader waited for ever | `useDocumentReading`'s `pending` reaches the reader (`PreviewCitations.pending`, the dialog and the Chat panel): an empty text that is still being read is waited for, one that is not ends the read, `none`, nothing drawn | "ends the read when the passage's text could not be read, drawing nothing" |
| A page whose canvas failed reported `none` but still drew the located region | No citation is drawn on a page whose canvas failed (for recorded regions too, which reported `none` there already) | "draws nothing on a page whose canvas could not be drawn, as it reports" |

Main was merged in again (`8b644a524`, #1000 strict scan marks); the only conflict was the Search contract's text. After the fix: `pnpm check` from `web/` passed (Vitest 223
files, 1,463 tests, with lint, oxfmt, `tsc -b`, i18n audit, API client and route tree), and the seven browser specs
below passed again on the fixed tree (2.5 min, same local config).

## Up to date with main again (#1001), review of `7d63887b0` (2026-11-30)

The review of `7d63887b0` was correct; main then moved to `abdd61b7f` (#1001, scan-align-passage) and was merged in
(`13e2f00a1`, merge commit). Resolved by hand: `pdf-view.tsx` (main moved `measureText` to `measure-text.ts`; #1001's
`passage` string, the OCR lines' words, merged into this branch's `passage` object, whose text feeds `lineMarks` as the
string did) and `file-preview.tsx` (the PDF reader takes the object, the picture keeps #1001's string). The rest,
`docs/specs/document.md` and `docs/tests/document.md` included, merged on its own.

The review's follow-up: "keeps the whole read's text when the failed opening's text arrives after it"
(`pdf-page-text.test.tsx`) settles the first opening's text, which holds no line, after the whole read has placed the
passage; the rail stays `approximate` and the region stays drawn. With the stale-opening guard in `readText` taken out
(`opening === textOpening.current` made always true) it fails: `expected last "vi.fn()" call to have been called with [
[ 'approximate' ] ]`.

After the merge: Vitest on `src/features/preview` and `citation-locating.test.tsx` 23 files, 312 tests passed
(`pdf-page-text` 5, `pdf-view` 21, `citation-locating` 19 with 6/6, 4/4, 6/6 placed); `pnpm check` from `web/` passed
(Vitest 223 files, 1,496 tests); Playwright, the nine PDF and scan specs of `search.spec.ts` and Chat's citation spec,
9 passed (3.1 min, same local config).

## Browser (Playwright with pdf.js in Chromium)

A local, uncommitted config: the cached headless shell, an isolated port, no video, a 40 s expect timeout (this
machine draws the scan's pictures slowly; the scanned specs fail at 5 s on main's code too). 7 passed (2.6 min):

| Spec | Result |
| --- | --- |
| `search.spec.ts` places a PDF passage recorded with its page and no region from the page's own text | passed |
| `search.spec.ts` opens a scanned PDF at the page a passage without a region recorded, and says it could not be placed | passed |
| `search.spec.ts` opens a scanned report at its cited page without reading the rest of it | passed |
| `search.spec.ts` marks the question in its line on a scanned PDF page, the other block only barred | passed |
| `search.spec.ts` steps between the cited passages of a PDF original from the reader's own toolbar | passed |
| `search.spec.ts` marks the question and its sentence inside a PDF's cited region, and fills a match by meaning | passed |
| `chat.spec.ts` grounds prose citations in message sources, opens the cited range, … | passed |

The new Search case on page 5 of the handbook fixture with `{"page_no":5}` and the question "manager approval": the
passage drawn in its line with the phrase marked and the margin bar, the rail *Approximate*, the second passage *Not
viewed yet*; stepped to, that one (not on its page 7) reads *Not found* with nothing drawn. The scan case opens on
page 13 with *Not found*. Taken by the specs with `UI_CHECK`:

| | Desktop | Phone |
| --- | --- | --- |
| Text PDF | ![](pdf-page-text-desktop.png) | ![](pdf-page-text-phone.png) |
| Scan | ![](pdf-page-scan-desktop.png) | ![](pdf-page-scan-phone.png) |

## Gates

`pnpm check` from `web/` on the merged tree (Node 24, engine warning) passed: API client and route tree stable, i18n audit, Oxlint, oxfmt, `tsc -b`, Vitest 222 files and 1,424 tests.

## Not done here

The staging check after the reindex (item 1) and the locating benchmark (item 3) of the same request.
