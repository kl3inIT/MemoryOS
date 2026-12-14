# Charts and pictures read by a figure model (#1055 step 2)

Contract: the "Step 2 plan" comment on [#1055](https://github.com/kl3inIT/MemoryOS/issues/1055), approved by the owner on 2026-12-14 after the step 1 table (Haiku read 7 of 8 public crops, invented no number, and swapped two series where the legend's colours did not match the bars).

## Decisions

- **A setting, off by default.** The model is a nullable `figure_model_configuration_id` on the PaddleOCR-VL `ocr_connection`, validated like a `MODEL` connection's model (the Tenant's, reads images, provider enabled). Only a provider that answers layout blocks (`OcrProvider.readsFigures`) takes one. Any catalog model with vision is selectable, so a gateway model such as `codex-subscription/gpt-6-luna` is chosen the day it is in the catalog with vision.
- **The call.** `OcrPageReader.readFigure` reuses the page reader's lease, request policy and `OCR` usage record; one call a block, no tools, no thinking, no retry. Prompt: `tools/chart-eval/chart_eval/prompt.py` (PR #1056) with one added rule, a `Note:` line when the legend does not clearly match the marks (step 1's known weakness stays visible in the text).
- **The crop.** The block's `block_bbox` as fractions of the page the service read; the PDF page rendered by PDFBox at 200 DPI (it renders the CropBox with `/Rotate` applied, as PDFium does for PaddleX) or the image frame as decoded. Only blocks whose box is kept are read, so the crop is on the page as sent.
- **The stored text.** A read chart replaces the empty `IMAGE` block with a `PARAGRAPH` at the same index, page and box, the caption (`figure_title` next to it in reading order) on its first line. The chunker and `semanticText` skip `IMAGE` text, and Docling picture blocks share that kind, so changing the kind is the smallest way to make the text citable without changing chunking for Docling documents.
- **Failure.** "Not a chart", an empty answer, a refusal, a failed call, an unrenderable or oversized crop, and figures past 20 a document leave the block exactly as before; the reason is logged and counted. The document never fails for a figure.
- `useChartRecognition` stays `false`.

## Native chart data and Docling pictures (owner, 15 Dec)

Contract: the owner's "làm đi" on 15 Dec for the round-3 design on [#1055](https://github.com/kl3inIT/MemoryOS/issues/1055), from the reference comparison comment (Docling reads native charts without a model into `meta.tabular_chart`; LightRAG, RAG-Anything and RAGFlow add a model's text and keep the document when it fails).

- **Native chart data, for every Tenant.** A Word or PowerPoint chart's `chart_data` becomes a `TABLE` at the picture's index and locations, within a per-document budget of 10,000 cells, 1,000 data rows and 300,000 labelled characters, all or nothing a chart; a malformed table stays a picture. `charts=native-v1`.
- **Docling pictures, with the connection's figure model.** The same model and rules as PaddleOCR-VL's blocks (`FigureReading`, renamed from `PaddleOcrVlFigures`), with the picture Docling embedded instead of a crop. `figures=<model id>-v1`.
- **Optional parts never cost the document.** Chart tables and figure text are each kept only when publish and Search's chunker (`DocumentChunkPort.chunkRefusal`, under `DocumentContent.storedTitle()`) accept the document with them: figure text and charts, then charts alone, then the blocks as before through publish alone. The two core edits were needed because the chunker is in `core` and `sources` may not import `application`; the coordinator approved them.
- **Engine revision.** The three `engine-revision` defaults follow the pinned `docling-serve-cpu:v1.38.2` image, whose Docling writes `tabular_chart`.

## Left out (thesis deadline 2026-12-15)

- The LightRAG and RAG-Anything reading the issue asks to cite.
- A chart-question result in the RAG benchmark and the live check with a real model (the coordinator runs it).
- Figures for the `MODEL` and `AIHAY` readers, which return page text without blocks, and Docling pictures for a Tenant without a PaddleOCR-VL figure model.
- XLSX charts, picture classification before the call, number formats of chart values, and dropping chart tables one by one when Search refuses the document with all of them.
- The UI hint that the figure model also reads Docling pictures (`web/`, outside this change).
- The PaddleOCR-VL route publishes figure text without the chunk check (`PaddleOcrVlExtractor`), as it did since #1057.
- Concurrency across a document's figures; they are read one after another.
- EXIF orientation of a JPEG image input: the crop uses the frame as ImageIO decodes it, without the orientation OpenCV applies.
