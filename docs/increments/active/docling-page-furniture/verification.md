# Verification: Docling page furniture stays out of the index

[Design](design.md) · [Plan](plan.md).

## Unit (JUnit, the extractor's boundary)

`DoclingSourceContentExtractorTest.leavesPageFurnitureOutAndKeepsSpeakerNotesAndFootnotes` hands the extractor a
Docling document whose body holds, in order, a `page_header` and a `page_footer` in `furniture` (the header and the
footer of `svc-bc-bks-2025.pdf`), two body paragraphs (one under a `furniture` group), a watermark in `background`,
speaker notes in `notes`, an item without `content_layer` and a Word `footnote` in `furniture`. The normalized text
and the five blocks hold the two paragraphs, the notes, the item without a layer and the footnote, in order, and
neither the header, the footer nor the watermark; `parser_configuration` ends `;layers=body,notes;furniture=footnotes`.

Each fix was committed after the test that fails without it:

- 05241f657 (test) cannot pass on the base walk, which reads every item with text, header, footer and watermark
  included; b88ec4413 (fix) reads `body` and `notes`.
- dd41604d4 (test) failed on b88ec4413: the Word footnote was dropped (`expected … Theo Nghị quyết số 01/2025. but
  was … Lưu Ban Kiểm soát.`); fd0538571 (fix) reads a `footnote` in any layer.

## Module gate

`./gradlew :memoryos-sources:clean :memoryos-sources:check --no-daemon` with Temurin 25.0.5.1 on aarch64,
2026-11-29: BUILD SUCCESSFUL, 321 tests, 0 failures, 0 errors, 4 skipped (three `DoclingServeIntegrationTest` cases
without `DOCLING_TEST_ENDPOINT`, `ChatFileResourceMeasurementTest`'s opt-in measurement), `SourcesDependencyRulesTest`
3 of 3. Nothing outside `memoryos-sources` changed in code; CI runs the rest.

## Not done

- No `tools/rag-benchmark` run on staging and no grounded Chat run: the owner judged the fix obvious on 2026-11-29
  and did not accept a week of sequential staging runs.
- No conversion through a live docling-serve: the layer is read from Docling's source and its own groundtruth
  outputs (design, Evidence), not from a staging artifact, which keeps no Docling keys.
