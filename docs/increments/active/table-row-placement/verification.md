# Verification

## Regression tests on main

Commit `test(preview)` adds the tests before the fix. On main (`0dc6e1780`) `pnpm exec vitest run
src/features/preview/preview-highlight.test.ts src/features/preview/pdf-text-marks.test.ts` fails four of them:

- *does not place a row whose values the table repeats, even under its heading*: `approximate`,
  `Alice 10 20 200` (the first row) instead of `none`;
- *does not read the column labels before the first row as identifying a repeated row*: `exact`,
  `Name Qty Price Total Alice 10 20 200` instead of `none`;
- *finds a row's values only on number boundaries*: `approximate` 13–18 (inside `11 2 33`) instead of `exact` 22–27;
- *draws nothing for a table row whose values the page repeats* (`locatePdfPassage`): a box on the first `Alice` line
  instead of `undefined`.

## With the fix

- `pnpm exec vitest run src/features/preview`: 297 tests passed, the existing table cases (#1001's table without a
  header row, two tables told apart by their heading, rows merged with prose, labelled prose) included.
- `pnpm --dir web check`: exit 0 (api and route stability, i18n audit, oxlint with warnings denied, oxfmt, `tsc -b`, the Vitest suite, build budget).
