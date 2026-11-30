# Plan: Docling page furniture stays out of the index

[Design](design.md). One pull request, committed by concern, each fix after the test that fails without it.

1. `DoclingSourceContentExtractorTest.leavesPageFurnitureOutAndKeepsSpeakerNotesAndFootnotes`: a page header and
   footer in `furniture`, a watermark in `background`, a body item under a furniture group, speaker notes in
   `notes`, an item without a layer and a Word footnote in `furniture`. Done.
2. `DoclingSourceContentExtractor.visit` reads `body` and `notes`; `DoclingProperties.parserConfiguration` records
   the rule. Done.
3. A `footnote` is read in any layer. Done.
4. `docs/specs/ingestion.md` (the rule and its sources), `docs/tests/ingestion.md` (the test), the roadmap's active
   row. Done.
5. Pull request, not benchmarked by the owner's decision; no auto-merge. On merge, move this increment to
   `completed/` and reconcile the roadmap.
