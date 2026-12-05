# Verification

## Checks of the change

| Gate | Result |
| --- | --- |
| `pnpm bench:citations score` (the scoring's own tests, Playwright runner, no server: the truth finder, the PDF, Word and rail-only rows, the summary's denominators, the rail labels against the rail's source and catalog, the Word and PDF reads and per-word PDF placement in Chromium) | 24 passed |
| `pnpm typecheck` (`tsc -b`; `tsconfig.node.json` now includes `tests/citation-bench`) | no errors |
| `oxlint --deny-warnings .`, `oxfmt --check .`, `knip` | clean |
| `staging-session.py` on zm | prints a storage state holding `KEYCLOAK_IDENTITY` and `KEYCLOAK_SESSION`; the harness signs in with it as *Benchmark Exec* |

## What could be measured before the reindex

The plan was one full run before the reindex. It could not be kept:

- The reindex of the 21 PaddleOCR-VL PDFs (item 1) ran on staging between about 21:40 and 22:20 UTC on 2026-11-29,
  while the harness was being finished. After it, every current passage of each of them records a `bbox` (SQL on
  `document_chunks`, 2026-11-30 01:30 UTC); the two Tika-fallback VETC PDFs and the two Chat pictures still record
  none.
- A full run from 20:01 to 20:50 UTC, before the reindex, was cut by the 20:50 deploy of release 45f6aa6c, and its
  file was overwritten by the next attempt. It is lost.
- Later attempts were cut by probe images replacing the API and rebuilding every Document's chunks (`rankprobe`,
  `probe976q`) and by the #976 probe re-extracting documents. The run below was made inside the shared staging
  benchmark lock on the staging host, after checking the release images and a quiet index.

So the "before" is recorded two ways, as agreed with the coordinator on 2026-11-30:

1. **Measured, small**: a 4-question probe at about 19:20 UTC on 2026-11-29 (cross-001, finance-001, hr-001,
   legal-001; 48 citations; web of release 2384b420 with the PR #969 API image). It was scored by an earlier truth
   finder, so only what the reader showed is kept: the rail's shares and the drawn share.
2. **Derived, an estimate**: the full run after the reindex with every citation into the 21 reindexed PDFs counted
   as it was before (rail *none*, nothing drawn, page wrong and recall 0 where its passage has a truth). This is our
   own reconstruction, not a measurement, and no reference does it. It rests on those documents' passages having
   recorded `page_no` without `bbox` before the reindex (the task's SQL; the probe saw it for svc-bb-nq-dhdcd-2025 and
   hax-bb-nq-dhdcd-2025/2026), and it ignores that the reindex may also have changed their chunks and so the ranking.

## Runs on staging

| Run | When (UTC) | Build | Questions | Citations | File |
| --- | --- | --- | --- | --- | --- |
| Before, measured probe | 2026-11-29 ~19:20 | web 2384b420, API `pr969-ab9f439c` | 4 | 48 | `citation-locating-2026-11-29-before-probe` |
| After the reindex, before the page-text fallback | 2026-11-30 03:53–04:58 | release 45f6aa6c, then bd2b7b74 from 04:10 (below) | 120 | 1,753 (1,101 passages), 1 result lost | `citation-locating-2026-11-30-after-reindex` |
| Before, derived estimate | from the run above | | 120 | 1,753, of which 590 into the reindexed PDFs | `citation-locating-2026-11-30-before-derived` |
| Main d981c4ac1, the current reader | 2026-11-30 22:42–23:29 | main d981c4ac1 (api, worker and web), chunk convention v6 | 120 | 1,678 (1,049 passages), no error | `citation-locating-2026-11-30-main-d981c4ac` |

Files are in `tools/rag-benchmark/results/`. During the after run, Deploy staging released bd2b7b74 at 04:09–04:10
(the workflow does not take the lock). Its changes over 45f6aa6c are a backend test date (#992) and keeping a Word
citation marked when the reader returns to its tab (#991): neither places nor ranks a citation, and no Document
changed during the run (all 147 `structured-cl100k-768-v5`, none updated). The run was kept; its one failed result
(cross-028, rank 5, HTTP 502 for a passage window) falls in that restart.

### Which reader these runs measured

The numbers stay as measured, scored by the harness of their time, which placed every word of a pdf.js text item at
the item's centre; the harness now places each word on its own, measured as the reader measures marks, so a new run
scores a rectangle that covers part of an item differently. The probe measured the web reader of release 2384b420; the after-reindex run that of
release 45f6aa6c, then bd2b7b74 from 04:10 UTC. Neither reader had #985, #1000, #1001 or #979, which main has since
gained: the rail's status follows what is drawn, with *Chưa xem* (not viewed yet), *Chưa định vị được từ* and
*Chỉ khoanh đoạn*; new marks, legend and region variants; and a PDF passage without a box placed from its page's
text, reported *approximate*. The harness was brought up to that reader on 2026-11-30 (method, "Which reader a run
measured"), and a new baseline needs a new run on a staging that runs the current main. That run reports the rail's
*unmatched* (*Chưa định vị được từ*: the region drawn, none of the question's words located) and *outlined* (*Chỉ
khoanh đoạn*: the region outlined, the citation holds none of the question) shares beside *exact*, *approximate* and
*none*; the readers measured here had neither state, so the table below has no column for them (both are 0). On
the current reader, "Drawn" counts a filled or outlined region, the sentences lit for the question and the
question's marks, never a `hidden` region (an unseen placeholder while a page's text is read or its OCR lines are
still on their way, or a region holding
none of the question while it was located elsewhere in the citation: its page's text, or another region's text or
OCR lines). The readers measured here had no `hidden` region; their `pending` placeholder, the same box while a page's
text was read, was counted as drawn, so their drawn share may count a region an instant before it showed.

### Per format

Rail shares and the drawn share are over all citations (a picture's, a workbook's or a passages-only file's would be
left out of the drawn share; this corpus has none); page accuracy, precision and recall over the citations whose
passage was found in the original's text (*n*). A citation into a scanned page counts in the rail's shares and the
drawn share, never in page accuracy, precision or recall, even when its words are found on another page. The summaries in the `.json` files were recomputed from their rows by
`summarize.ts` and `derive-before.ts` as of commit 05340fc1 (review of #995: a first version counted 4 scan rows in
"All") and stay as written; today's `summarize` gives the same numbers on these rows and adds only the `unmatched`
and `outlined` shares, both 0.

| Format | Run | Citations | Exact | Approx. | None | Drawn | Page accuracy (n) | Precision (n) | Recall (n) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| PDF text | Before, probe | 17 | 100% | 0% | 0% | 100% | | | |
| PDF text | Before, derived *(estimate)* | 803 | 87.3% | 0% | 12.7% | 87.3% | 83.9% (726) | 82.7% (624) | 73.5% (726) |
| PDF text | After the reindex | 803 | 100% | 0% | 0% | 100% | 97.8% (726) | 83.8% (726) | 85.6% (726) |
| PDF scan | Before, probe | 30 | 56.7% | 0% | 43.3% | 56.7% | | | |
| PDF scan | Before, derived *(estimate)* | 948 | 48.5% | 0% | 51.5% | 48.5% | | | |
| PDF scan | After the reindex | 948 | 100% | 0% | 0% | 100% | | | |
| Word | Before, probe | 1 | 0% | 100% | 0% | not measured | | | |
| Word | After the reindex | 2 | 0% | 100% | 0% | 100% | | 94.5% (2) | 82.7% (2) |
| All | Before, probe | 48 | 70.8% | 2.1% | 27.1% | 70.8% | | | |
| All | Before, derived *(estimate)* | 1,753 | 66.2% | 0.1% | 33.7% | 66.3% | 83.9% (726) | 82.7% (626) | 73.5% (728) |
| All | After the reindex | 1,753 | 99.9% | 0.1% | 0% | 100% | 97.8% (726) | 83.8% (728) | 85.6% (728) |

The corpus has no pictures, Markdown, text or workbooks, so those formats have no rows; the fixture test covers
their locator. The derived precision counts only what stays drawn, so it barely moves; the derived rows keep the
after run's truth.

### Reading it

- After the reindex every PDF citation the benchmark opens is drawn from a recorded box: the rail says *exact* for
  all 1,751 PDF citations. On text pages the region is on the passage's page 97.8% of the time; 83.8% of a region's
  words are the passage's and 85.6% of the passage's words are inside it.
- Precision is held down by table rows: a row's region is its whole table (METHOD, "Reading the numbers").
- 12.7% of text-page PDF citations belonged to the reindexed documents. These are the citations the PDF page-text
  fallback would have placed had they not been reindexed. After the reindex, no PDF citation of the benchmark lacks a
  box, so the after-fallback run can show the fallback only where a page has text and no box; on this corpus it is
  expected to change nothing unless a document loses its boxes.
- Of the 803 text-page citations, 77 have no truth: 75 passages not found in the text (legacy font encodings,
  OCR text differing from the text layer, column-ordered tables) and 2 too short. Four scan-page citations have
  their words on another, text page (all four drawn on the recorded scan page); like every scan citation they count
  in the rail's shares and the drawn share only.

### Main d981c4ac1 (2026-11-30, the current reader)

The run on a staging that runs main d981c4ac1 is the new baseline. Its per-format numbers, staging checks and the
wrong or missing drawings it shows are in
[the page-text fallback's verification](../pdf-page-text-fallback/verification.md#staging-run-of-the-benchmark-on-main-d981c4ac).
On PDF text it reports 98.7% exact and 1.3% outlined, draws on 97.0%, is on the right page for 94.0% (701), with
precision 82.6% (679) and recall 72.0% (701). It is not a before and after of the table above: the reader, the
harness's word placement, the chunks (v6 against v5) and the ranking all differ. Today's reader draws only the
sentences it lights for the question, and hides a region holding none of it, so its recall counts less of a passage
than a whole region would. Today's `summarize.ts` on the after-reindex rows gives the same aggregates as written;
those rows keep no rectangles, so they cannot be rescored with the per-word placement.

## Open

- None for the staging baseline: the run on main d981c4ac1 above is it.
