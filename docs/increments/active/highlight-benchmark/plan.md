# Plan

- [x] Read the marking code at `f128e3ee3`, `faf5ca421` and `cc2e2dbea`, the fixtures, #979, #995 and #996.
- [x] Documents, passages from the project's own chunker, 130 cases with gold; the set's integrity test.
- [x] The measures (`score.ts`) with tests on hand-made marks.
- [ ] Runner over the real reader (`highlight.bench.tsx`), report, compare and at-commit commands, the
      `bench:highlights` script and its Vitest config. METHOD.md already names them; they do not exist yet.
- [ ] Runs at `f128e3ee3` (before #985), `faf5ca421` (after #985) and `cc2e2dbea` (after #1000).
- [ ] One-page summary for the defence, test matrix and roadmap rows.
- [ ] After the merge: move this increment to `completed/`.

## Where it stands (2026-11-30)

No case has been run on any version. Next, in this order:

1. The runner opens each case in `DocumentPreviewDialog` with the msw handlers of `src/test/search-reader.tsx`, and
   reads the marks: highlight-registry ranges mapped to offsets of the reading text (aligned without white space per
   fragment: passage bodies, the Word pages, Markdown, the table, the source text); elements filled with a
   `bg-`/`fill-` `pdf-highlight` or `evidence-highlight` token; on pages `pdf-citation-mark`, `pdf-citation-focus`,
   the citation boxes by `data-variant`, `data-mark` and the polygons. An unknown drawing fails the run. `react-pdf`
   is mocked as in `scan-marks.test.tsx`, its text items taken from the fixture's lines; every page counts as near
   the view; a picture's size and load are given by hand.
2. The lockfile and `package.json` are the same at `f128e3ee3`, `faf5ca421` and `cc2e2dbea`, and so are the modules the
   runner needs, so each version can run in a worktree with these `node_modules`.
3. Read from the code, to be confirmed by a run: the CSV extractor writes cell addresses (`[A2] …`) while
   `placeCsvCitations` looks for `Column N: …`, so a CSV citation indexed today may never be placed.
