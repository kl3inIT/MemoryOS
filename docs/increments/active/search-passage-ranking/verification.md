# Search passage ranking: verification

Run on 2026-11-30 on a Windows workstation without Docker, before rebasing on `main`; the rebase checks are below.

## Passed

- `./gradlew :memoryos-core:test :memoryos-sources:test :memoryos-api:test`: every test that does not need Docker
  passes, including `StructuredDocumentChunkerTest` (two new cases: a scanned table is one passage carrying the
  table's lines; a page table fills passages to the bound without gap or overlap while a workbook keeps one row a
  passage), `ExtractionArtifactReaderTest` (Docling's labelled and headerless page tables each read as one passage,
  the other passages as before), `CitationFixtureChunksTest` (`chunks.json` regenerated), `PaddleOcrVlDocumentTest`
  (a table keeps the line inside it), `PaddleOcrVlRoutingTest` (`lines=spotting-v2`), `DocumentSearchServiceTest`
  (`matchingContent` is the anchor's content) and `QueryVectorReuseTest`. The 634 failures of that run are all
  Testcontainers or Spring context start-ups that need Docker.
- `pnpm --dir web check`: generated client and routes stable, i18n, knip, lint, format, typecheck, 1,201 unit tests.
  New: `sectionMatchKind` finds no match in a table row whose header alone repeats a question naming the document;
  `sectionPlace` reads the heading of the matching chunk however its section was joined.
- `pnpm exec playwright test tests/e2e/search.spec.ts --workers=1`: 14 passed. With eight workers the same suite timed
  out on seven PDF-rendering cases on this machine, unrelated cases included; one worker passes them all.

## Not run here

- `OpenSearchRetrievalIntegrationTest` (new case
  `aQuestionNamingTheDocumentRanksThePassageThatHoldsItAboveATableRowThatOnlyRepeatsTheTitle`) and
  `OpenApiContractTest`: both need Docker. `openapi.yml` was edited by hand to the generator's form; CI regenerates
  and compares it.
- Staging: the automatic v5 rebuild, a reindex of the three financial statements, the searches *Báo cáo tài chính*
  and *Nguyên giá*, and the MEM-230 rerun ([plan](plan.md), step 7).

## After rebasing on main (highlight-legend)

- `pnpm --dir web check`: 1,214 unit tests pass.
- `pnpm exec playwright test tests/e2e/search.spec.ts --workers=1`: 14 passed.
- The core and sources tests above pass again. `CitationFixtureChunksTest` fails on Windows only because Jackson
  writes CRLF; the regenerated `chunks.json`, with LF line endings, equals the committed file.

## Combined with #980

Run on 2026-11-30 on the combined branch, with Docker.

- `./gradlew :memoryos-core:test` and `:memoryos-sources:test` for `KeywordQueryTest`, `PassageSentencesTest`,
  `StructuredDocumentChunkerTest`, `DocumentSearchServiceTest`, `ExtractionArtifactReaderTest`,
  `SemanticFloorMigrationTest` (Testcontainers PostgreSQL), `PaddleOcrVlDocumentTest` and `PaddleOcrVlRoutingTest`:
  129 tests pass. `:memoryos-api:test --tests '*OpenApiContractTest'` passes, so the `openapi.yml` both pull requests
  changed equals what the controllers generate; the regenerated web client is unchanged.
- Web: oxlint, oxfmt, `tsc -b`, the i18n audit and Vitest of `src/features/preview`, `documents` and `search`
  (44 files, 337 tests) pass.
- Left to CI and staging: the full Gradle check, `OpenSearchRetrievalIntegrationTest`, the Playwright suite, and
  step 7 of the plan.
