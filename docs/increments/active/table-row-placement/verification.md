# Verification

## Regression tests

Commit `ec5a509ed` adds the first tests before the fix. On main (`0dc6e1780`) `pnpm exec vitest run
src/features/preview/preview-highlight.test.ts src/features/preview/pdf-text-marks.test.ts` fails four of them:

- *does not place a row whose values the table repeats, even under its heading*: `approximate`,
  `Alice 10 20 200` (the first row) instead of `none`;
- *does not read the column labels before the first row as identifying a repeated row*: `exact`,
  `Name Qty Price Total Alice 10 20 200` instead of `none`;
- *finds a row's values only on number boundaries*: `approximate` 13–18 (inside `11 2 33`) instead of `exact` 22–27;
- *draws nothing for a table row whose values the page repeats* (`locatePdfPassage`): a box on the first `Alice` line
  instead of `undefined`.

Commit `03361ad9c` adds the review's cases before their fix. On `955999d7d`, `pnpm exec vitest run
src/features/preview/preview-highlight.test.ts src/features/preview/citation-highlight.test.ts` fails four of them,
each `none` where main placed the row:

- *keeps a cell whose text runs over two lines with its label*;
- *places rows merged with the prose between them*;
- *is told apart by the heading of each table, when the original shows its headings* (the 2020 table);
- *tells two tables that read the same by the heading each stands under, in Markdown and Word* (`placeCitations` with
  `h2` and `docx_heading2` headings).

The anchored ends' tests pass on `955999d7d` as well; each fails when one of `anchoredOnce`'s four checks (the head
once, the tail once, the length's lower and upper bounds) is removed, which was tried one at a time.

Commit `dda09177e` adds the second review's cases before their fix. On `037885453`, `pnpm exec vitest run
src/features/preview` fails three tests:

- *does not place a row by its values where its labels and its heading point at another table*: `exact` on table 1;
- *does not end a section at a heading styled inside a table cell*: `approximate` on the first `Alice` row;
- *never covers text outside the cited rows (seed 20261130, 1500 trials)*: 22 wrong placements. The same generator
  gives 94 on main `0dc6e1780` and 14 on `955999d7d` (each measured by putting that commit's
  `preview-highlight.ts` and `citation-highlight.ts` in place).

## With the fix

- `pnpm exec vitest run src/features/preview`: all tests pass, the existing table cases (#1001's table without a
  header row, two tables told apart by their heading, rows merged with prose, labelled prose) included.
- The fuzz at seed `20261130`, 1500 trials: 0 wrong placements; 235 unplaced, of which 0 are rows no other run of
  rows repeats, 79 repeat in their own table and 156 only in another. Seeds 1, 7, 42, 99 and 12345 at 3000 trials,
  and seed 5 at 20000 trials (81 s), give 0 wrong placements (edited locally, not committed).
- `pnpm --dir web check`: exit 0 (`check:api`, `check:ci`, `check:i18n`, `check:knip`, oxlint with warnings denied,
  oxfmt, `tsc -b`, the Vitest suite, `check:routes` with the build budget).
