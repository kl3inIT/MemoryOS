# Verification: a PDF passage without a region is placed from its page's text

## Regression test first

`test(preview): a PDF passage with a page and no region is placed from the page's text` was committed before
the fix. On that commit `pnpm exec vitest run src/features/chat/sources/citation-locating.test.tsx` failed its
four new cases (`expected "vi.fn()" to be called at least once`: the PDF reader reported nothing for passages
with `page_no` and no `bbox`) and passed the fifteen existing ones.

## After the fix (this machine, 2026-11-29)

Vitest, the changed and neighbouring files (`src/features/preview`, `src/features/documents`,
`src/features/chat/sources`, `src/features/search`): 35 files, 295 tests passed, except one run of
`search-page.test.tsx` that hit its 5 s timeout under load and passed alone (19/19).

What the fixture text PDF (`citation-fixtures/quy-che-cong-tac-phi`) gives with its boxes removed:

| Cited as | Located (`approximate`) | Not found |
| --- | --- | --- |
| Search match, alone | 11 of 14 (0.79) | the three rows of the expense table, read as labelled cells (`Khoản chi: …`) |
| Search section, three passages | 7 of 12 (0.58) | sections that hold a table row |
| Chat citation | 11 of 14 (0.79) | the same three rows |

These are the shares the simulated text-PDF case already measured for boxed passages (0.78, 0.58, 0.78): the
reader finds what the locator finds, and a table row stays unplaced, as #954 recorded for every text original.

Playwright with pdf.js in Chromium (a local, uncommitted config: the cached headless shell, an isolated port,
no video):

| Spec | Result |
| --- | --- |
| `search.spec.ts` places a PDF passage recorded with its page and no region from the page's own text (new) | passed |
| `search.spec.ts` opens a scanned PDF at the page a passage without a region recorded, and says it could not be placed (new) | passed with a 40 s expect timeout |
| `search.spec.ts` opens a scanned report at its cited page without reading the rest of it | passed with a 40 s expect timeout; with the default 5 s it failed here on `main`'s code as well, because this machine draws the scan's pictures slowly |
| `search.spec.ts` steps between the cited passages of a PDF original from the reader's own toolbar | passed |
| `search.spec.ts` marks the question and its sentence inside a PDF's cited region, and fills a match by meaning | passed |
| `chat.spec.ts` grounds prose citations in message sources, opens the cited range, … | passed |

The new Search case, on page 5 of the handbook fixture with `{"page_no":5}` and the question "manager
approval": the passage is drawn in its line with the phrase marked, the margin bar beside it, the rail reads
*Approximate*, and the second passage (not on its page 7) reads *Not found*:

![The passage found in page 5's text](pdf-page-text.png)

## Gates

`pnpm check` (from `web/`, Node 24 with an engine warning) passed on the final tree: API client and route tree stable, i18n audit, Oxlint, oxfmt, `tsc -b`, Vitest 211 files and 1,221 tests.

## Not done here

The staging check after the reindex (item 1) and the locating benchmark (item 3) of the same request.
