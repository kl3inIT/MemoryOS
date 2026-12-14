# Plan

1. `V209__ocr_figure_model.sql`, `OcrConnectionEntity`, `OcrConnectionService` (`Input`, `View`, `Connection`, `figureModel`), `OcrProvider.readsFigures`. Done.
2. `OcrPageReader.readFigure` with the chart prompt. Done.
3. `PaddleOcrVlDocument.layout` returns figures with their caption; `PaddleOcrVlFigures` crops and reads them; `PaddleOcrVlOcrAdapter` wires the connection's model. Done.
4. API contract, `openapi.yml`, Hey API client, the select in the OCR connection dialog. Done.
5. Tests: `OcrConnectionServiceTest`, `OcrPageReaderTest`, `PaddleOcrVlFiguresTest`, `ocr-settings.test.tsx`. Done.
6. Spec and test matrix. Done.
7. Live check with a real model, and the benchmark's chart question: the coordinator, after review.
