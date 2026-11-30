# Plan

## Steps

1. **Harness** — `web/tests/citation-bench/citation-locating.bench.ts` drives the Search page and the reader,
   `reader-dom.ts` reads what the reader drew in the browser, `pdf-words.ts` reads an original's words with pdf.js
   in Node, `score.ts` finds the passage and builds each row and the summary; `playwright.citation-bench.config.ts`
   and `pnpm bench:citations` run it. `summarize.ts` recomputes a run's summary from its rows, `derive-before.ts`
   writes the derived "before" estimate. Done.
2. **Scoring tests** — `score.test.ts`: a passage on its page without the page's header, one that runs onto the
   next page, a figure as one word, too short or absent passages, region and range coverage, a table row whose
   region is its whole table, a scan citation whose words are on a text page, a PDF citation without a page, a
   rail-only row, the Word reader's painted ranges read in Chromium, the summary's denominators. Done.
3. **Sign-in** — `staging-session.py` prints a Keycloak storage state for the `exec` account by impersonation on
   the staging host. Done.
4. **Method** — `web/tests/citation-bench/METHOD.md`, the document matrix row, the RAG benchmark README's pointer
   and the roadmap row. Done.
5. **Runs** — before the reindex, only a 4-question probe survived (a full run was cut by a deploy and its file
   lost, and the reindex ran meanwhile); a full run after the reindex inside the staging benchmark lock; a "before"
   estimate derived from it. Committed as `tools/rag-benchmark/results/citation-locating-*`, numbers in
   [verification.md](verification.md). Done.
6. **The reader on main** — main gained #985, #1000, #1001 and #979 after the runs: the harness reads the rail's new
   states (waits out *Chưa xem*), every highlight and region variant, and a PDF passage placed from its page's text;
   `score.test.ts` checks the labels against the rail's source. Done (2026-11-30); the committed numbers stay as
   measured on the older reader.
7. **A new baseline** — the same run on a staging that runs the current main, added beside the others. Open; not
   part of this pull request.

## Verification

| What | Where |
| --- | --- |
| The truth finder and the coverage measures | `pnpm bench:citations score` (Playwright runner, no server) |
| Types of the harness | `pnpm typecheck` (`tsconfig.node.json` includes `tests/citation-bench`) |
| The harness against staging | the runs in [verification.md](verification.md) |
