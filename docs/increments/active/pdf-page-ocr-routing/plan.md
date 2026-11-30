# Plan: a PDF's scanned pages alone go to OCR

[Design](design.md) · [Verification](verification.md) · [#976](https://github.com/kl3inIT/MemoryOS/issues/976). One pull
request, committed by concern. Outcome: measured and not adopted; the code was reverted and the pull request
carries the measurement and its documents.

## Option P (`memoryos-sources`, `io.memoryos.ingestion.extraction`), reverted

1. `PdfLayout` records the numbers of the pages under 100 non-whitespace characters (`scans`) instead of one
   `scanned` flag, reads every page, and answers `scanned()`, `mixed()`, `texts()` and `ofScans()`. Done, reverted.
2. `ScannedPages.write` copies chosen pages into a PDF of their own with their CropBox, MediaBox, resources and
   `/Rotate`; `ScannedPages.combine` puts Docling's blocks and the OCR's blocks and lines back on their pages;
   `ScannedPages.pages` gives each page its size. Done, reverted.
3. `OcrReader.readPages` returns what a reader read without publishing it; `PaddleOcrVlExtractor` and
   `PagePictureOcrReader` implement it. Done, reverted.
4. `DoclingSourceContentExtractor` sends a mixed PDF's text pages to Docling without OCR and its scanned pages to
   the OCR reader, each as a PDF of their own (bytes and spool), and publishes one document. Done (`07e8b0a9`),
   reverted.

Tests: `ScannedPagesTest`, `PaddleOcrVlRoutingTest` (five cases). Passed while the code stood; reverted with it.

## Measurement (staging, retrieval only)

5. Under `flock /home/dat/.memoryos-bench.lock` on zm, Deploy staging disabled: retrieval on the release as held,
   P's first build stopped (Docling reading the whole PDF was too slow), the release reading the 22 mixed PDFs again
   and measured, P reading them and measured, the release reading them again and measured; release restored and
   Deploy staging enabled before the lock was released. No grounded Chat run (owner, 2026-11-29). Done.
6. The table and verdict in the design and verification, the per-row results in `tools/rag-benchmark/results/`.
   Done.

## Documents

7. `docs/specs/ingestion.md` (routing by page measured and not adopted, with its source), `docs/tests/ingestion.md`
   (the measurement), the roadmap's active row. Done.
