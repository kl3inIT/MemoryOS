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

| Cited as | Located (`approximate`) | Before the merge (v5 chunks) |
| --- | --- | --- |
| Search match, alone | 6 of 6 | 11 of 14 |
| Search section, three passages | 4 of 4 | 7 of 12 |
| Chat citation | 6 of 6 | 11 of 14 |

The v5 misses were the expense table's rows read as labelled cells; v6 chunks no longer cut them out. A page without
text (a scan) reports every passage `none` with nothing drawn.

Vitest: `citation-locating.test.tsx` (19), `pdf-text-marks.test.ts` (13) and `source-provenance.test.ts` (10) passed.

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
