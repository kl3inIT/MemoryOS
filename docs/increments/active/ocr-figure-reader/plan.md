# Plan

1. `V209__ocr_figure_model.sql`, `OcrConnectionEntity`, `OcrConnectionService` (`Input`, `View`, `Connection`, `figureModel`), `OcrProvider.readsFigures`. Done.
2. `OcrPageReader.readFigure` with the chart prompt. Done.
3. `PaddleOcrVlDocument.layout` returns figures with their caption; `PaddleOcrVlFigures` (now `FigureReading`) crops and reads them; `PaddleOcrVlOcrAdapter` wires the connection's model. Done.
4. API contract, `openapi.yml`, Hey API client, the select in the OCR connection dialog. Done.
5. Tests: `OcrConnectionServiceTest`, `OcrPageReaderTest`, `PaddleOcrVlFiguresTest` (now `FigureReadingTest`), `ocr-settings.test.tsx`. Done.
6. Spec and test matrix. Done.
7. Live check with a real model, and the benchmark's chart question: the coordinator, after review.
8. Native chart data as tables with the document budget, `DocumentChunkPort.chunkRefusal` and `DocumentContent.storedTitle`, engine revision defaults; `DoclingSourceContentExtractorTest`, `DocumentChunkServiceTest`, `DocumentContentTest`. Done.
9. Docling pictures read by the figure model through `FigureReading`, the three-candidate publish; `DoclingSourceContentExtractorTest`, `FigureReadingTest`. Done.
10. Live check on a copy (a DOCX and a PPTX native chart, a text-PDF chart): the coordinator, after review.
