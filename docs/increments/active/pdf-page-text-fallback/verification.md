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

## Simulation (not a staging measurement)

Every PDF citation of the benchmark corpus on staging has a box since the reindex, so a staging run cannot show what
the page-text fallback does. This section measures it by simulation: the same citations with every `bbox` removed
and every `page_no` kept, placed by the web reader's own code at three commits of main, and scored with the
benchmark's scorer (`web/tests/citation-bench/score.ts`). None of these numbers is a staging number. The staging
run of main is in the next section and is not comparable with them: there every citation has its box.

### Builds

| Build | Commit | What it has |
| --- | --- | --- |
| Before #979 | `4b5a6a6e` (first parent of `0dc6e178`, the #979 merge) | A PDF citation is drawn only from recorded boxes. A passage without a box is `none` with nothing drawn. |
| #979 without #1003 | `186a5add` (first parent of `9d571cc9`, the #1003 merge) | #979, #1008, #995 and #1014. A passage without a box is looked for in its recorded pages' text (`locatePdfPassage`). |
| Main | `d981c4ac` | Also #1003 (table rows: draw nothing on a repeated or partial match) and #1009. |

#979 and #1003 both lie between the first and the last build, so the middle build separates their shares.

### Inputs

- **Citations:** the 1,676 PDF rows of the staging run below (`citation-locating-2026-11-30-main-d981c4ac`). That is
  775 `pdf-text` citations (481 passages) and 901 `pdf-scan` citations (567 passages), on chunk convention v6.
- **Passages:** each document's passages as `GET /api/search/documents/{id}` served them right after that run,
  inside the same lock, read as the benchmark's account. Read-only. They are not committed, because they are
  document content.
- **Originals:** the PDFs that run downloaded and scored (its `MEMORYOS_BENCH_CACHE`).
- **Region removed:** `withoutBoxes` deletes every `bbox` key at any depth of the provenance. `readSourceLocation`
  then gives the pages and no box, as for a passage extracted without regions.

### What runs

`simulation/page-text-fallback.sim.test.ts` runs under Vitest in Node in each build. Each build gets main's
`score.ts` and `pdf-words.ts` beside it, so all three are scored alike. For a citation with recorded pages and no
box, the script follows `PdfView`'s path when the tree has `locatePdfPassage`:

1. Read the recorded pages' text with pdf.js `getTextContent()`, placed by `placeTextItems` at scale 1.
2. Locate the passage with `locatePdfPassage(pages, passageBody, passageSection, measure)`.
3. Turn each box into the rectangle `pdfBoxRect` draws on a page 1,000 px wide.

A passage found is `approximate` and its boxes are drawn. Otherwise the citation is `none` and nothing is drawn.
`pdfRow` scores the row, as the benchmark scores a PDF citation. The original's words come from `pdfWords`, with
text measured by `@napi-rs/canvas` in place of the browser's canvas.

What this does not reproduce:

- **No browser.**
- **One passage per citation:** a match that spans several passages is located from its first.
- **No question:** in the browser, a Search question can light sentences inside a region or hide a region that
  holds none of it. Here everything placed is drawn.

### Commands

```bash
for c in 4b5a6a6e3 186a5add0 d981c4ac1; do
  mkdir -p "$TMPDIR/$c"
  git archive $c web | tar -x -C "$TMPDIR/$c"
  # 4b5a6a6e3 predates the benchmark harness, so its tests/citation-bench does not exist yet
  mkdir -p "$TMPDIR/$c/web/tests/citation-bench"
  for f in score.ts pdf-words.ts; do
    git show d981c4ac1:web/tests/citation-bench/$f > "$TMPDIR/$c/web/tests/citation-bench/$f"
  done
  cp docs/increments/active/pdf-page-text-fallback/simulation/page-text-fallback.sim.test.ts \
    "$TMPDIR/$c/web/tests/citation-bench/"
  cp docs/increments/active/pdf-page-text-fallback/simulation/vitest.sim.config.ts "$TMPDIR/$c/web/"
done
# One pnpm install (the three lockfiles are identical), node_modules linked into the other two trees; then per tree:
SIM_LABEL=<build> SIM_OUT=<out> SIM_ROWS=citation-locating-2026-11-30-main-d981c4ac.jsonl \
  SIM_PASSAGES=passages.json SIM_PDFS=<bench cache> ./node_modules/.bin/vitest run --config vitest.sim.config.ts
```

All three passed, 1 test each: 73 s, 80 s and 81 s on this worker (Node 24.22). The summaries are
`simulation/2026-12-01-before-979-4b5a6a6e.json`, `simulation/2026-12-01-979-without-1003-186a5add.json` and
`simulation/2026-12-01-main-d981c4ac.json`. No build reported `exact`.

The commands above were run again as written on 2026-12-05 in a fresh scratch directory, to check that they
work. The measured inputs (the staging passages and the run's PDFs) are not kept, so this check used synthetic
input instead: the repository's `web/tests/fixtures/meeting-minutes.pdf`, and two made-up passages recorded on its
page 1 with a box, which the script strips. One passage is a sentence of the page; the other is text the page does
not hold. All three builds passed. `4b5a6a6e` placed neither passage (`none`). `186a5add` and `d981c4ac` placed the
sentence `approximate` on page 1 (right page, precision 1, recall 1) and the other `none`. This is a check that the
commands work, not a measurement.

### Result

Shares are over citations. Page accuracy and recall are over citations whose passage has a truth (*n*), with
nothing drawn counting as wrong and 0. Precision is over citations with something drawn.

| Format | Build | Citations (passages) | Approx. | None | Drawn | Page accuracy (n) | Precision (n) | Recall (n) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| PDF text | Before #979 | 775 (481) | 0% | 100% | 0% | 0% (701) | – (0) | 0% (701) |
| PDF text | #979 without #1003 | 775 (481) | 35.0% | 65.0% | 35.0% | 34.4% (701) | 91.4% (247) | 30.6% (701) |
| PDF text | Main | 775 (481) | 34.6% | 65.4% | 34.6% | 34.0% (701) | 91.5% (244) | 30.4% (701) |
| PDF scan | all three | 901 (567) | 0% | 100% | **0%** | | | |

Read from the rows:

- **Scans:** nothing is drawn or reported placed on any of the 901 scan citations, in any build.
- **#979's share:** placed falls from 271 of 775 text citations (in 25 documents) to none. Among the 247 placed
  citations with a truth, 241 are on the right page, with precision 0.91 and recall 0.87.
- **#1003's share:** small. Main places the same citations as `186a5add` except three, which it no longer draws.
  Under `186a5add` all three were on the right page with recall between 0.22 and 0.68: partial matches, which
  #1003 now leaves undrawn. No citation is gained, and no drawn page moves.
- **The rest stay `none`, as before #979:** 504 of 775 text citations. The fallback uses the text originals' strict
  locator, which draws nothing unless it finds the passage verbatim, by its two ends, or as a table row by its
  cells. Docling's chunk text differs from pdf.js's text at those points in tables read column by column, in
  printed page numbers inside a passage, and in letter-spaced fonts.

### Old simulation (2026-11-30, superseded)

The first version of this section is kept as it was measured, with its document examples removed. It used the 1,751
PDF citations of the after-reindex run (`citation-locating-2026-11-30-after-reindex`, chunk convention v5). It used
that run's scorer, which placed every word of a pdf.js item at the item's centre. Two trees were compared, main
`bd2b7b74` and #979's head `ec817b27`; the summaries are `simulation/old-2026-11-30-main-bd2b7b74.json` and
`simulation/old-2026-11-30-pr979-ec817b27.json`.

| Format | Tree | Citations | Approx. | None | Drawn | Page accuracy (n) | Precision (n) | Recall (n) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| PDF text | `bd2b7b74` | 803 | 0% | 100% | 0% | 0% (726) | – (0) | 0% (726) |
| PDF text | `ec817b27` | 803 | 17.6% | 82.4% | 17.6% | 18.6% (726) | 93.1% (139) | 18.3% (726) |
| PDF scan | both | 948 | 0% | 100% | 0% | | | |

It is not comparable with the new simulation:

- **Chunks:** it ran on v5 chunks, and the new one runs on v6, which put the heading into the passage text (#986).
- **Locator:** `ec817b27` predates main's table-row handling (#1001).
- **Scorer:** it used the old scorer.

The rise from 17.6% to about 35% placed is the effect of these changes together, not of any one of them.

## Staging run of the benchmark on main `d981c4ac`

One full run of `web/tests/citation-bench/citation-locating.bench.ts` on staging, as METHOD.md's "Running it" says,
on 2026-11-30 from 22:42:51 to 23:29:37 UTC (47 minutes). It was Search only: 120 questions, the first 5 results
each, as the benchmark's account, signed in with `staging-session.py`. Its files are
`tools/rag-benchmark/results/citation-locating-2026-11-30-main-d981c4ac.{json,jsonl}`. The `.jsonl` rows omit the
document title; the document id identifies the document.

- **Lock:** `flock -n` on `/home/dat/.memoryos-bench.lock`, held from 22:41:59Z to 23:31:44Z.
- **Before the run:** no CI run on main and no Deploy staging was running.
- **Images:** before and after, api, worker and web ran the digests `/apps/memoryos/deployments/current.env` names
  (`3a79125f`, `4aa74329`, `4ca4f22c`), each labelled `org.opencontainers.image.revision` `d981c4ac1`, none
  restarted since 21:52Z.
- **Documents:** 151 documents, all `ELIGIBLE`, chunk convention v6 and searchable. None was updated after
  11:21Z. No search index operation or index attempt was open.

Nothing on staging was changed. The storage state was kept readable by its owner only and deleted after the run.

| Format | Citations (passages) | Exact | Approx. | Unmatched | Outlined | None | Drawn | Right page (n) | Precision (n) | Recall (n) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| PDF text | 775 (481) | 98.7% | 0% | 0% | 1.3% | 0% | 97.0% | 94.0% (701) | 82.6% (679) | 72.0% (701) |
| PDF scan | 901 (567) | 94.5% | 0% | 5.1% | 0.4% | 0% | 99.2% | | | |
| Word | 2 (1) | 0% | 100% | 0% | 0% | 0% | 100% | | 94.5% (2) | 82.7% (2) |
| All | 1,678 (1,049) | 96.3% | 0.1% | 2.7% | 0.8% | 0% | 98.2% | 94.0% (701) | 82.6% (681) | 72.1% (703) |

What could not be measured:

- **Errors:** none; no result failed.
- **Text citations without a truth:** 74 of 775 have no truth and count only in the rail's shares and the drawn
  share. 73 passages are not in the pdf.js text and 1 is too short.
- **Scan citations:** none of the 901 has text measures, by method.
- **Unplaced words:** 0.
- **Words whose font size changes mid-word:** the harness can split such a word in two, which this run does not
  count. The coordinator's read-only estimate with pdfplumber on the 60 benchmark PDFs found `/UserUnit` ≠ 1 on 0
  pages, and 156 extra splits on 66 pages of 20 of the 34 text and mixed PDFs: about 0.06% of 270,554 words.
  pdfplumber may split differently from pdf.js.

Wrong or missing drawings seen in the rows, recorded and not fixed:

- **Drawn on another page than the scorer's truth:** 22 text citations (19 passages, 10 documents). Every one is
  drawn from its recorded box on its recorded page.
  - In 9 passages the drawn page holds the passage too, at a word share of 0.84–1.00. The text repeats, and the
    scorer's truth takes the earliest window.
  - In 6 passages the truth itself is borderline (a word share of 0.64–0.69, near the 60% threshold), and the
    passage is found on the drawn page in 1 of them only (a share of 0.62).
  - In 3 passages recorded over two pages, only the first page is drawn, while the passage's words are mostly on
    the second. The second page's region is placed but `hidden` there, the reader's rule for a region that holds none
    of the question while it was located elsewhere in the citation.
  - The last passage's words are on the drawn page at a share of 0.66, against 0.95 on the truth page.
- **Placed but drawn on no page:** 20 text citations have truth and a placed region, report *exact*, and draw
  nothing. Every region is `hidden`, so recall is 0 for each.

None of these is #1012's case, which is a row under a vertically merged cell, or a heading equal to another
table's, in a text original's locator: every PDF drawing here comes from a recorded box, not from the locator.

How to read this against the runs before:

- **The old numbers stay as measured.** The after-reindex run's 83.8% precision and 85.6% recall on PDF text
  measured release 45f6aa6c, then bd2b7b74: a reader before #979, #985, #1000 and #1001. They were scored with
  the old harness, which placed words at their item's centre.
- **Rescoring the old rows:** `node tests/citation-bench/summarize.ts` with today's `score.ts` gives the same
  aggregates: 97.8% right page, 83.8% precision and 85.6% recall on PDF text. It re-aggregates only. Each old row's
  precision and recall were computed when the run was made, and its rows do not keep the drawn rectangles, so they
  cannot be rescored with today's word placement. The two runs are not comparable as a before and after.
- **Other differences between the runs:**
  - The chunks differ: v5 then, v6 now.
  - The ranking returned 1,678 citations now, against 1,753 then.
  - Today's reader draws the sentences it lights for the question and hides a region that holds none of it, so its
    drawing covers less of a passage than a whole region does.

## Not done here

The staging check after the reindex (item 1) and the locating benchmark (item 3) of the same request.
