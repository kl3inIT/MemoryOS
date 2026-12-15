package io.memoryos.ingestion.extraction;

import io.memoryos.ai.ocr.OcrConnectionService;
import io.memoryos.ai.ocr.OcrPageReader;
import io.memoryos.ai.ocr.OcrProvider;
import java.net.URI;
import tools.jackson.databind.ObjectMapper;

/** PaddleOCR-VL's layout-parsing service: the whole PDF or image in, layout blocks with tables and positions out. */
final class PaddleOcrVlOcrAdapter implements OcrAdapter {
    private final PaddleOcrVlProperties properties;
    private final OcrPageReader models;
    private final ObjectMapper mapper;

    PaddleOcrVlOcrAdapter(PaddleOcrVlProperties properties, OcrPageReader models, ObjectMapper mapper) {
        this.properties = properties;
        this.models = models;
        this.mapper = mapper;
    }

    @Override public OcrProvider provider() { return OcrProvider.PADDLEOCR_VL; }

    /**
     * The service takes no key; it is reached by network only. A connection that names a figure model has its chart and
     * picture blocks, and the pictures of the documents Docling reads for the Tenant, read by that model through its
     * own provider.
     */
    @Override public OcrReader reader(OcrConnectionService.Connection connection, String key) {
        var figureModel = connection.figureModelConfigurationId();
        var figures = figureModel == null ? null : new FigureReading.FigureModel(figureModel.toString(),
                (picture, mediaType, caption) -> models.readFigure(connection, picture, mediaType, caption));
        return new PaddleOcrVlExtractor(properties, URI.create(connection.endpoint()), mapper, figures);
    }
}
