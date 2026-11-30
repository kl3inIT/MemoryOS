package io.memoryos.ingestion.extraction;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.Mockito.*;

import ai.docling.serve.api.convert.request.ConvertDocumentRequest;
import ai.docling.serve.api.convert.response.ResponseType;
import com.sun.net.httpserver.HttpServer;
import io.memoryos.connector.SourceInputDescriptor;
import io.memoryos.document.DocumentContent;
import io.memoryos.document.ExtractionException;
import io.memoryos.document.ExtractionFailure;
import io.memoryos.shared.TenantId;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Function;
import javax.imageio.IIOImage;
import javax.imageio.ImageIO;
import javax.imageio.ImageWriteParam;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.font.PDType1Font;
import org.apache.pdfbox.pdmodel.font.Standard14Fonts;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.jspecify.annotations.Nullable;
import org.mockito.ArgumentCaptor;
import org.springframework.boot.context.properties.bind.Bindable;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.boot.context.properties.source.MapConfigurationPropertySource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * MEM-192, MEM-243, #976. The reader is chosen by the text layer, not the file extension: a scan or an image goes
 * to the Tenant's PaddleOCR-VL connection when it has one, a text layer to Docling without OCR, the scanned pages
 * of a PDF that also has text pages to PaddleOCR-VL alone, and without a reader Docling keeps reading scans with
 * its own OCR. A PaddleOCR-VL failure is final.
 */
class PaddleOcrVlRoutingTest {
    private static final String SENTENCE = "Doanh thu hop nhat quy ba tang so voi cung ky nam truoc nho mang logistics. ";
    private final ObjectMapper mapper = new ObjectMapper();
    private final BoundedDoclingClient docling = mock(BoundedDoclingClient.class);
    private static final TenantId TENANT = new TenantId(UUID.randomUUID());
    private final AtomicInteger paddleCalls = new AtomicInteger();
    /** Each request's {@code promptLabel}, empty for the layout request. */
    private final List<String> prompts = Collections.synchronizedList(new ArrayList<>());
    private HttpServer server;
    /** The Tenant's reader the extraction is given; null reads with Docling's own OCR. */
    private @Nullable OcrReader ocr;

    @TempDir Path temporary;

    @AfterEach
    void stop() {
        if (ocr != null) ocr.close();
        if (server != null) server.stop(0);
    }

    @Test
    void aScannedPdfIsReadByPaddleOcrVl() throws Exception {
        serve(200, fixture("financial-statement-page.json"));
        try (var extractor = withPaddle()) {
            var result = extract(extractor, scan(1), "report.pdf");

            assertEquals("paddleocr-vl", result.metadata().get("parser"));
            assertTrue(result.metadata().get("parser_configuration").startsWith("memoryos-extraction-v2;paddleocr-vl=PaddleOCR-VL-1.6@"));
            assertFalse(result.metadata().containsKey("fallback_from"));
            assertTrue(result.normalizedText().contains("11.030.333.521.790"));
            var document = mapper.readTree(result.structuredJson());
            assertEquals("memoryos-extraction-v2", document.path("schema").asString());
            assertEquals(842.04, document.path("pages").get(0).path("width").asDouble(), 0.01);
            assertEquals("BOTTOMLEFT", document.path("blocks").get(1).path("locations").get(0).path("bbox").path("coord_origin").asString());
            assertTrue(document.path("financial_checks").isArray());
            // A Source scan is read twice: its layout, then its text lines for Search's reader.
            assertEquals(List.of("", "spotting"), prompts);
            assertTrue(result.metadata().get("parser_configuration").endsWith(";lines=spotting-v2;linesTimeoutSeconds=600"));
            verifyNoInteractions(docling);
        }
    }

    @Test
    void aTextReportWithOneScannedPageSendsOnlyThatPageToPaddleOcrVl() throws Exception {
        // #976: Docling reads the text page alone from its text layer; the page without one is read by OCR alone,
        // and each comes back to its own page.
        String layout = fixture("financial-statement-page.json");
        var sent = Collections.synchronizedList(new ArrayList<Integer>());
        serve(request -> {
            sent.add(pageCount(request));
            return new Answer(200, layout);
        });
        when(docling.convertDocument(any())).thenReturn(doclingPages());
        try (var extractor = withPaddle()) {
            var result = extract(extractor, textThenScan(), "report.pdf");

            assertEquals("docling", result.metadata().get("parser"));
            assertTrue(result.metadata().get("parser_configuration").contains(";ocr=none;"));
            assertEquals("paddleocr-vl", result.metadata().get("ocr_parser"));
            assertTrue(result.metadata().get("ocr_parser_configuration").endsWith(";lines=spotting-v2;linesTimeoutSeconds=600"));
            assertEquals("2", result.metadata().get("ocr_pages"));
            assertFalse(submittedOptions().path("do_ocr").asBoolean(true));
            assertEquals(1, submittedPageCount(), "the text page alone, as a PDF of its own");
            assertEquals(List.of("", "spotting"), prompts);
            assertEquals(List.of(1, 1), sent, "the scanned page alone, as a PDF of its own");
            var document = mapper.readTree(result.structuredJson());
            var blocks = document.path("blocks");
            assertEquals("Doanh thu quy ba", blocks.get(0).path("text").asString());
            assertEquals(1, blocks.get(0).path("locations").get(0).path("page_no").asInt());
            for (int index = 1; index < blocks.size(); index++) {
                assertEquals(index, blocks.get(index).path("index").asInt());
                assertEquals(2, blocks.get(index).path("locations").get(0).path("page_no").asInt());
            }
            assertTrue(result.normalizedText().startsWith("Doanh thu quy ba"));
            assertTrue(result.normalizedText().contains("11.030.333.521.790"));
            for (JsonNode line : document.path("lines")) {
                assertEquals(2, line.path("page_no").asInt());
                assertEquals(2, blocks.get(line.path("block").asInt()).path("locations").get(0).path("page_no").asInt());
            }
            var pages = document.path("pages");
            assertEquals(2, pages.size());
            assertEquals(612, pages.get(0).path("width").asDouble(), 0.01, "Docling's size of its page");
            assertEquals(842.04, pages.get(1).path("width").asDouble(), 0.01, "the scanned page's own size");
        }
    }

    @Test
    void aScannedCoverIsReadBeforeTheTextPagesItPrecedes() throws Exception {
        serve(200, fixture("financial-statement-page.json"));
        // Docling's PDF holds the text page alone, as its page 1.
        when(docling.convertDocument(any())).thenReturn(doclingPage(1, "Doanh thu quy ba"));
        try (var extractor = withPaddle()) {
            var result = extract(extractor, scanThenText(), "report.pdf");

            assertEquals("1", result.metadata().get("ocr_pages"));
            var blocks = mapper.readTree(result.structuredJson()).path("blocks");
            assertEquals(1, blocks.get(0).path("locations").get(0).path("page_no").asInt());
            var last = blocks.get(blocks.size() - 1);
            assertEquals("Doanh thu quy ba", last.path("text").asString());
            assertEquals(2, last.path("locations").get(0).path("page_no").asInt());
        }
    }

    @Test
    void aBlankPageInATextReportLeavesTheTextLayerAlone() throws Exception {
        serve(200, blankAnswer());
        when(docling.convertDocument(any())).thenReturn(doclingPage(1, "Doanh thu quy ba"));
        try (var extractor = withPaddle()) {
            var result = extract(extractor, textThenScan(), "report.pdf");

            assertEquals("docling", result.metadata().get("parser"));
            assertFalse(result.metadata().containsKey("ocr_parser"), "the page held no text for OCR to read");
            assertEquals("2", result.metadata().get("ocr_pages"));
            assertEquals("Doanh thu quy ba", result.normalizedText());
        }
    }

    @Test
    void aDoclingFailureOnAReportWithScannedPagesStands() throws Exception {
        serve(200, fixture("financial-statement-page.json"));
        when(docling.convertDocument(any())).thenReturn(new BoundedDoclingClient.CanonicalResponse(
                mapper.createObjectNode(), List.of(), "failure", ResponseType.IN_BODY));
        try (var extractor = withPaddle()) {
            var error = assertThrows(ExtractionException.class, () -> extract(extractor, textThenScan(), "report.pdf"));

            assertEquals(ExtractionFailure.MALFORMED, error.failure());
            assertEquals(0, paddleCalls.get());
        }
    }

    @Test
    void aChatAttachmentWithAScannedPageSendsThatPageFromBesideItsSpool() throws Exception {
        serve(200, fixture("financial-statement-page.json"));
        var doclingPages = new ArrayList<Integer>();
        when(docling.convertFile(any(), any(), any(), anyBoolean())).thenAnswer(call -> {
            try (var pdf = Loader.loadPDF(call.<Path>getArgument(0).toFile())) {
                doclingPages.add(pdf.getNumberOfPages());
            }
            return doclingPages();
        });
        Path file = temporary.resolve("attachment.pdf");
        Files.write(file, textThenScan());
        try (var extractor = withPaddle()) {
            var result = extractor.extractChatFile(file, "attachment.pdf", "application/pdf", ocr);

            assertEquals("docling", result.metadata().get("parser"));
            assertEquals("2", result.metadata().get("ocr_pages"));
            assertTrue(result.normalizedText().contains("11.030.333.521.790"));
            verify(docling).convertFile(argThat(sent -> !sent.equals(file)), any(), any(), eq(false));
            assertEquals(List.of(1), doclingPages, "the text page alone, written beside the spool");
            assertEquals(List.of(""), prompts, "a Chat file locates no lines");
            try (var left = Files.list(temporary)) {
                assertEquals(List.of(file), left.toList(), "both pages' PDFs are removed");
            }
        }
    }

    @Test
    void aSourceScanWhoseLinesCannotBeReadIsKeptWithoutThem() throws Exception {
        String layout = fixture("financial-statement-page.json");
        serve(request -> request.path("promptLabel").isMissingNode()
                ? new Answer(200, layout)
                : new Answer(503, "{\"errorCode\":503,\"errorMsg\":\"busy\"}"));
        try (var extractor = withPaddle()) {
            var result = extract(extractor, scan(1), "report.pdf");

            assertEquals("paddleocr-vl", result.metadata().get("parser"));
            assertTrue(result.normalizedText().contains("11.030.333.521.790"));
            assertTrue(mapper.readTree(result.structuredJson()).path("lines").isMissingNode());
            assertEquals(List.of("", "spotting"), prompts, "each sent once, not retried");
        }
    }

    @Test
    void aChatScanIsReadOnceWithoutLines() throws Exception {
        serve(200, fixture("financial-statement-page.json"));
        Path file = temporary.resolve("scan.pdf");
        Files.write(file, scan(1));
        try (var extractor = withPaddle(); var pdf = Loader.loadPDF(file.toFile())) {
            var result = ocr.extract(PaddleOcrVlClient.Input.of(file), PdfLayout.of(pdf, true),
                    "scan.pdf", "application/pdf", 262_144_000, false);

            assertFalse(result.metadata().get("parser_configuration").contains(";lines="));
            assertEquals(List.of(""), prompts);
        }
    }

    @Test
    void aTableBlockWithoutCellsKeepsItsTextAsAParagraph() throws Exception {
        serve(200, """
                {"logId":"table-text","errorCode":0,"errorMsg":"Success","result":{"layoutParsingResults":[
                 {"prunedResult":{"width":1685,"height":1191,"parsing_res_list":[
                  {"block_label":"table","block_content":"Tổng cộng tài sản 12.345.678","block_bbox":[10,10,500,500]},
                  {"block_label":"table","block_content":"<table></table>","block_bbox":[10,600,500,900]}]}}]}}
                """);
        try (var extractor = withPaddle()) {
            var result = extract(extractor, scan(1), "scan.pdf");

            var blocks = mapper.readTree(result.structuredJson()).path("blocks");
            assertEquals(1, blocks.size(), "a table block with neither cells nor text adds nothing");
            assertEquals("PARAGRAPH", blocks.get(0).path("kind").asString());
            assertEquals("Tổng cộng tài sản 12.345.678", blocks.get(0).path("text").asString());
            assertTrue(result.normalizedText().contains("Tổng cộng tài sản 12.345.678"));
        }
    }

    @Test
    void aPdfWithATextLayerGoesToDoclingWithoutOcr() throws Exception {
        serve(200, fixture("financial-statement-page.json"));
        doclingAnswers();
        try (var extractor = withPaddle()) {
            var result = extract(extractor, textPdf(2), "report.pdf");

            assertEquals("docling", result.metadata().get("parser"));
            assertTrue(result.metadata().get("parser_configuration").contains(";ocr=none;"));
            assertFalse(submittedOptions().path("do_ocr").asBoolean(true));
            assertFalse(submittedOptions().has("ocr_engine"), "no engine is named for OCR that does not run");
            assertEquals(0, paddleCalls.get());
        }
    }

    @Test
    void withoutPaddleOcrVlDoclingKeepsReadingScansWithItsOwnOcr() throws Exception {
        doclingAnswers();
        try (var extractor = new DoclingSourceContentExtractor(properties(), mapper, docling, new SimpleMeterRegistry())) {
            var result = extract(extractor, scan(2), "scan.pdf");

            assertEquals("docling", result.metadata().get("parser"));
            assertTrue(result.metadata().get("parser_configuration").contains(";ocr=easyocr:vi,en;force=false;"));
            assertTrue(submittedOptions().path("do_ocr").asBoolean(false));
            assertEquals("easyocr", submittedOptions().path("ocr_engine").asString());
        }
    }

    @Test
    void aPaddleOcrVlFailureOnAScanIsNotReplacedByAnotherReader() throws Exception {
        serve(503, "{\"errorCode\":503,\"errorMsg\":\"busy\"}");
        doclingAnswers();
        try (var extractor = withPaddle()) {
            var error = assertThrows(ExtractionException.class, () -> extract(extractor, scan(1), "scan.pdf"));

            assertEquals(ExtractionFailure.CONNECTION_FAILED, error.failure());
            assertEquals(1, paddleCalls.get(), "sent once, not retried");
            verifyNoInteractions(docling);
        }
    }

    @Test
    void anUnreachablePaddleOcrVlLeavesTheScanFailedForReindex() throws Exception {
        serve(200, "{}");
        var closed = URI.create("http://127.0.0.1:" + server.getAddress().getPort());
        server.stop(0);
        server = null;
        ocr = new PaddleOcrVlExtractor(new PaddleOcrVlProperties(Duration.ofSeconds(10), 200, null, null, null), closed, mapper);
        try (var extractor = new DoclingSourceContentExtractor(properties(), mapper, docling, new SimpleMeterRegistry())) {
            var error = assertThrows(ExtractionException.class, () -> extract(extractor, scan(1), "scan.pdf"));
            assertEquals(ExtractionFailure.CONNECTION_FAILED, error.failure());
            verifyNoInteractions(docling);
        }
    }

    @Test
    void aBlankLayoutIsMalformedForASource() throws Exception {
        serve(200, blankAnswer());
        try (var extractor = withPaddle()) {
            var error = assertThrows(ExtractionException.class, () -> extract(extractor, scan(1), "scan.pdf"));
            assertEquals(ExtractionFailure.MALFORMED, error.failure());
            verifyNoInteractions(docling);
        }
    }

    @Test
    void aSourceImageIsReadByPaddleOcrVlThroughTheRouter() throws Exception {
        serve(200, fixture("financial-statement-page.json"));
        try (var extractor = withPaddle()) {
            byte[] png = png();
            var result = new SourceContentExtractorRouter(extractor, tenant -> ocr, mapper, List.of())
                    .extract(TENANT, new ByteArrayInputStream(png), png.length, "scan.png", SourceInputDescriptor.binary());

            assertEquals("paddleocr-vl", result.metadata().get("parser"));
            assertEquals("image/png", result.mediaType());
            var document = mapper.readTree(result.structuredJson());
            assertTrue(document.path("pages").isMissingNode() || document.path("pages").isEmpty());
            var location = document.path("blocks").get(0).path("locations").get(0);
            assertEquals(1, location.path("page_no").asInt());
            // The picture's own pixels, from its top left, with the size the service read it at.
            assertEquals("TOPLEFT", location.path("bbox").path("coord_origin").asString());
            assertEquals(1685, location.path("bbox").path("frame_width").asDouble());
            assertEquals(1191, location.path("bbox").path("frame_height").asDouble());
            assertTrue(result.metadata().get("parser_configuration").contains(";boxes=displayed-frame-v1;outlines=block-polygon-v1"));
        }
    }

    @Test
    void withoutPaddleOcrVlAnImageIsNotReadAsASource() throws Exception {
        try (var extractor = new DoclingSourceContentExtractor(properties(), mapper, docling, new SimpleMeterRegistry())) {
            byte[] png = png();
            var error = assertThrows(ExtractionException.class, () -> new SourceContentExtractorRouter(extractor, tenant -> null, mapper, List.of())
                    .extract(TENANT, new ByteArrayInputStream(png), png.length, "scan.png", SourceInputDescriptor.binary()));
            assertEquals(ExtractionFailure.UNSUPPORTED, error.failure());
        }
    }

    @Test
    void aScannedChatAttachmentIsReadByPaddleOcrVlFromItsSpool() throws Exception {
        serve(200, fixture("financial-statement-page.json"));
        Path file = temporary.resolve("attachment.pdf");
        Files.write(file, scan(1));
        try (var extractor = withPaddle()) {
            var result = extractor.extractChatFile(file, "attachment.pdf", "application/pdf", ocr);
            assertEquals("paddleocr-vl", result.metadata().get("parser"));
            assertTrue(result.metadata().get("parser_configuration").contains(";maxInput=262144000;"));
            verifyNoInteractions(docling);
        }
    }

    @Test
    void aTextChatAttachmentGoesToDoclingWithoutOcr() throws Exception {
        serve(200, fixture("financial-statement-page.json"));
        when(docling.convertFile(any(), any(), any(), anyBoolean())).thenReturn(doclingDocument());
        Path file = temporary.resolve("attachment.pdf");
        Files.write(file, textPdf(1));
        try (var extractor = withPaddle()) {
            var result = extractor.extractChatFile(file, "attachment.pdf", "application/pdf", ocr);
            assertEquals("docling", result.metadata().get("parser"));
            verify(docling).convertFile(any(), any(), any(), eq(false));
            assertEquals(0, paddleCalls.get());
        }
    }

    @Test
    void aChatPhotographWithoutTextKeepsItsImageReader() throws Exception {
        serve(200, blankAnswer());
        Path file = temporary.resolve("photo.png");
        Files.write(file, png());
        try (var extractor = withPaddle()) {
            assertTrue(ocr.readsImage("image/png"));
            assertNull(ocr.read(PaddleOcrVlClient.Input.of(file), null, "photo.png", "image/png", 262_144_000, false),
                    "no text is not a failure for an attachment; the ordinary image description follows");
            assertEquals(1, paddleCalls.get());
        }
    }

    @Test
    void aChatImageFailureIsNotHidden() throws Exception {
        serve(500, "{\"errorCode\":500}");
        Path file = temporary.resolve("scan.png");
        Files.write(file, png());
        try (var extractor = withPaddle()) {
            var error = assertThrows(ExtractionException.class, () -> ocr.read(PaddleOcrVlClient.Input.of(file), null, "scan.png", "image/png", 262_144_000, false));
            assertEquals(ExtractionFailure.INTERNAL, error.failure());
        }
    }

    @Test
    void anOversizedImageIsRefusedBeforeItIsSent() throws Exception {
        serve(200, fixture("financial-statement-page.json"));
        try (var extractor = withPaddle()) {
            byte[] huge = new byte[20_971_521];
            byte[] png = png();
            System.arraycopy(png, 0, huge, 0, png.length);
            var error = assertThrows(ExtractionException.class,
                    () -> extractor.extract(huge, "huge.png", "image/png", SourceInputDescriptor.binary(), ocr));
            assertEquals(ExtractionFailure.WRITE_LIMIT, error.failure());
            assertEquals(0, paddleCalls.get());
        }
    }

    @Test
    void aTiffWithMoreFramesThanThePageLimitIsRefusedBeforeItIsSent() throws Exception {
        serve(200, fixture("financial-statement-page.json"));
        try (var extractor = withPaddle(2)) {
            byte[] tiff = tiff(frame(40, 30), frame(40, 30), frame(40, 30));
            var error = assertThrows(ExtractionException.class,
                    () -> extractor.extract(tiff, "scan.tiff", "image/tiff", SourceInputDescriptor.binary(), ocr));
            assertEquals(ExtractionFailure.WRITE_LIMIT, error.failure());
            assertEquals(0, paddleCalls.get());
        }
    }

    @Test
    void aTiffWhoseLaterFrameIsOversizedIsRefusedBeforeItIsSent() throws Exception {
        serve(200, fixture("financial-statement-page.json"));
        try (var extractor = withPaddle()) {
            // 12001 x 12000 is just over the 144 million pixel bound; one bit a pixel keeps it cheap to build.
            var large = new BufferedImage(12_001, 12_000, BufferedImage.TYPE_BYTE_BINARY);
            byte[] tiff = tiff(frame(40, 30), large);
            assertTrue(tiff.length < 20_971_520, "refused for its pixels, not its bytes");
            var error = assertThrows(ExtractionException.class,
                    () -> extractor.extract(tiff, "scan.tiff", "image/tiff", SourceInputDescriptor.binary(), ocr));
            assertEquals(ExtractionFailure.WRITE_LIMIT, error.failure());
            assertEquals(0, paddleCalls.get());
        }
    }

    @Test
    void aTiffWithinThePageAndPixelLimitsIsSent() throws Exception {
        serve(200, fixture("financial-statement-page.json"));
        try (var extractor = withPaddle(2)) {
            for (int frames = 1; frames <= 2; frames++) {
                var images = new BufferedImage[frames];
                Arrays.fill(images, frame(40, 30));
                byte[] tiff = tiff(images);
                var result = extractor.extract(tiff, "scan.tiff", "image/tiff", SourceInputDescriptor.binary(), ocr);
                assertEquals("paddleocr-vl", result.metadata().get("parser"));
                assertEquals(2 * frames, paddleCalls.get());
            }
        }
    }

    @Test
    void theServiceSettingsHaveDefaultsAndBounds() {
        var source = new MapConfigurationPropertySource(Map.of(
                "memoryos.extraction.paddleocr-vl.revision", ""));
        var bound = new Binder(source)
                .bindOrCreate("memoryos.extraction.paddleocr-vl",
                        Bindable.of(PaddleOcrVlProperties.class));
        assertEquals(PaddleOcrVlProperties.DEFAULT_REVISION, bound.revision());
        assertEquals(Duration.ofMinutes(30), bound.timeout());
        assertEquals(2, bound.maxConcurrentRequests());
        assertEquals(Duration.ofMinutes(10), bound.linesTimeout());

        var configured = new Binder(
                new MapConfigurationPropertySource(Map.of(
                        "memoryos.extraction.paddleocr-vl.timeout", "15m",
                        "memoryos.extraction.paddleocr-vl.max-concurrent-requests", "3",
                        "memoryos.extraction.paddleocr-vl.lines-timeout", "4m")))
                .bind("memoryos.extraction.paddleocr-vl",
                        Bindable.of(PaddleOcrVlProperties.class)).get();
        assertEquals(Duration.ofMinutes(15), configured.timeout());
        assertEquals(3, configured.maxConcurrentRequests());
        assertEquals(Duration.ofMinutes(4), configured.linesTimeout());
        assertThrows(IllegalArgumentException.class, () -> new PaddleOcrVlProperties(null, 0, null, null, Duration.ZERO));
        assertThrows(IllegalArgumentException.class,
                () -> new PaddleOcrVlProperties(null, 0, null, null, Duration.ofMinutes(61)));
        assertThrows(IllegalArgumentException.class, () -> new PaddleOcrVlProperties(null, 201, null, null, null));
        assertThrows(IllegalArgumentException.class, () -> new PaddleOcrVlProperties(Duration.ZERO, 0, null, null, null));
        assertThrows(IllegalArgumentException.class, () -> new PaddleOcrVlProperties(null, 0, "a;b", null, null));
        assertThrows(IllegalArgumentException.class, () -> new PaddleOcrVlProperties(null, 0, null, 0, null));
        assertThrows(IllegalArgumentException.class, () -> new PaddleOcrVlProperties(null, 0, null, 17, null));
        assertEquals(16, new PaddleOcrVlProperties(null, 0, null, 16, null).maxConcurrentRequests());
    }

    private DoclingSourceContentExtractor withPaddle() {
        return withPaddle(200);
    }

    private DoclingSourceContentExtractor withPaddle(int maxPages) {
        ocr = new PaddleOcrVlExtractor(new PaddleOcrVlProperties(Duration.ofSeconds(10), maxPages, null, null, null),
                URI.create("http://127.0.0.1:" + server.getAddress().getPort()), mapper);
        return new DoclingSourceContentExtractor(properties(), mapper, docling, new SimpleMeterRegistry());
    }

    private static DoclingProperties properties() {
        return new DoclingProperties(null, null, null, 0, null, null, false, null);
    }

    private DocumentContent extract(DoclingSourceContentExtractor extractor, byte[] bytes, String name) throws ExtractionException {
        return extractor.extract(new ByteArrayInputStream(bytes), bytes.length, name, SourceInputDescriptor.binary(), ocr);
    }

    private void doclingAnswers() {
        when(docling.convertDocument(any())).thenReturn(doclingDocument());
    }

    private BoundedDoclingClient.CanonicalResponse doclingDocument() {
        var document = mapper.readTree("""
                {"body":{"children":[{"$ref":"#/texts/0"}]},
                 "texts":[{"label":"text","text":"Doanh thu","prov":[]}],"pages":{}}
                """);
        return new BoundedDoclingClient.CanonicalResponse(mapper.createObjectNode().set("json_content", document),
                List.of(), "success", ResponseType.IN_BODY);
    }

    /** Docling's reading of the text page of {@link #textThenScan()}, sent as a PDF of its own. */
    private BoundedDoclingClient.CanonicalResponse doclingPages() {
        var document = mapper.readTree("""
                {"body":{"children":[{"$ref":"#/texts/0"}]},
                 "texts":[{"label":"text","text":"Doanh thu quy ba","prov":[{"page_no":1,
                    "bbox":{"l":40,"t":750,"r":500,"b":700,"coord_origin":"BOTTOMLEFT"}}]}],
                 "pages":{"1":{"page_no":1,"size":{"width":612,"height":792}}}}
                """);
        return new BoundedDoclingClient.CanonicalResponse(mapper.createObjectNode().set("json_content", document),
                List.of(), "success", ResponseType.IN_BODY);
    }

    private BoundedDoclingClient.CanonicalResponse doclingPage(int page, String text) {
        var document = mapper.readTree("""
                {"body":{"children":[{"$ref":"#/texts/0"}]},
                 "texts":[{"label":"text","text":"%s","prov":[{"page_no":%d,
                    "bbox":{"l":40,"t":750,"r":500,"b":700,"coord_origin":"BOTTOMLEFT"}}]}],"pages":{}}
                """.formatted(text, page));
        return new BoundedDoclingClient.CanonicalResponse(mapper.createObjectNode().set("json_content", document),
                List.of(), "success", ResponseType.IN_BODY);
    }

    /** The page count of the PDF a layout request carries. */
    private static int pageCount(JsonNode request) {
        try (var pdf = Loader.loadPDF(Base64.getDecoder().decode(request.path("file").asString()))) {
            return pdf.getNumberOfPages();
        } catch (Exception unreadable) {
            return -1;
        }
    }

    /** The page count of the PDF the last Docling request carried. */
    private int submittedPageCount() throws Exception {
        var request = ArgumentCaptor.forClass(ConvertDocumentRequest.class);
        verify(docling, atLeastOnce()).convertDocument(request.capture());
        String base64 = mapper.<JsonNode>valueToTree(request.getValue()).path("sources").get(0).path("base64_string").asString();
        try (var pdf = Loader.loadPDF(Base64.getDecoder().decode(base64))) {
            return pdf.getNumberOfPages();
        }
    }

    private JsonNode submittedOptions() {
        var request = ArgumentCaptor.forClass(ConvertDocumentRequest.class);
        verify(docling, atLeastOnce()).convertDocument(request.capture());
        return mapper.<JsonNode>valueToTree(request.getValue()).path("options");
    }

    private record Answer(int status, String body) {}

    private void serve(int status, String answer) throws Exception {
        serve(request -> new Answer(status, answer));
    }

    /** A layout service that answers each request by its body. */
    private void serve(Function<JsonNode, Answer> answers) throws Exception {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/layout-parsing", exchange -> {
            try (exchange) {
                JsonNode request = mapper.readTree(exchange.getRequestBody().readAllBytes());
                paddleCalls.incrementAndGet();
                prompts.add(request.path("promptLabel").asString(""));
                var answer = answers.apply(request);
                byte[] bytes = answer.body().getBytes(StandardCharsets.UTF_8);
                exchange.getResponseHeaders().add("Content-Type", "application/json");
                exchange.sendResponseHeaders(answer.status(), bytes.length);
                exchange.getResponseBody().write(bytes);
            }
        });
        server.start();
    }

    private String fixture(String name) throws Exception {
        try (var input = getClass().getResourceAsStream("/paddleocr-vl/" + name)) {
            return new String(Objects.requireNonNull(input).readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    private static String blankAnswer() {
        return """
                {"logId":"blank","errorCode":0,"errorMsg":"Success","result":{"layoutParsingResults":[
                 {"prunedResult":{"width":1685,"height":1191,"parsing_res_list":[
                  {"block_label":"image","block_content":"","block_bbox":[10,10,500,500]},
                  {"block_label":"number","block_content":"7","block_bbox":[1522,1147,1538,1161]}]}}]}}
                """;
    }

    /** Landscape A4 pages with nothing on them but an image would carry: the Tasco scan shape. */
    private static byte[] scan(int pages) throws Exception {
        try (var pdf = new PDDocument(); var out = new ByteArrayOutputStream()) {
            for (int page = 0; page < pages; page++) pdf.addPage(new PDPage(new PDRectangle(842.04f, 595.44f)));
            pdf.save(out);
            return out.toByteArray();
        }
    }

    private static byte[] textPdf(int pages) throws Exception {
        try (var pdf = new PDDocument(); var out = new ByteArrayOutputStream()) {
            for (int page = 0; page < pages; page++) {
                var target = new PDPage();
                pdf.addPage(target);
                try (var content = new PDPageContentStream(pdf, target)) {
                    content.beginText();
                    content.setFont(new PDType1Font(Standard14Fonts.FontName.HELVETICA), 10);
                    content.newLineAtOffset(40, 740);
                    for (int line = 0; line < 4; line++) {
                        content.showText(SENTENCE);
                        content.newLineAtOffset(0, -14);
                    }
                    content.endText();
                }
            }
            pdf.save(out);
            return out.toByteArray();
        }
    }

    /** A text-rich page followed by a page with no text layer. */
    private static byte[] textThenScan() throws Exception {
        try (var pdf = Loader.loadPDF(textPdf(1)); var out = new ByteArrayOutputStream()) {
            pdf.addPage(new PDPage(new PDRectangle(842.04f, 595.44f)));
            pdf.save(out);
            return out.toByteArray();
        }
    }

    /** A page with no text layer followed by a text-rich page. */
    private static byte[] scanThenText() throws Exception {
        try (var pdf = Loader.loadPDF(textPdf(1)); var out = new ByteArrayOutputStream()) {
            pdf.getPages().insertBefore(new PDPage(new PDRectangle(842.04f, 595.44f)), pdf.getPage(0));
            pdf.save(out);
            return out.toByteArray();
        }
    }

    private static BufferedImage frame(int width, int height) {
        return new BufferedImage(width, height, BufferedImage.TYPE_INT_RGB);
    }

    private static byte[] tiff(BufferedImage... frames) throws Exception {
        var writer = ImageIO.getImageWritersByFormatName("tiff").next();
        var out = new ByteArrayOutputStream();
        try (var stream = ImageIO.createImageOutputStream(out)) {
            writer.setOutput(stream);
            var parameters = writer.getDefaultWriteParam();
            parameters.setCompressionMode(ImageWriteParam.MODE_EXPLICIT);
            parameters.setCompressionType("Deflate");
            writer.prepareWriteSequence(null);
            for (var frame : frames) writer.writeToSequence(new IIOImage(frame, null, null), parameters);
            writer.endWriteSequence();
        } finally {
            writer.dispose();
        }
        return out.toByteArray();
    }

    private static byte[] png() throws Exception {
        var image = new BufferedImage(40, 30, BufferedImage.TYPE_INT_RGB);
        var out = new ByteArrayOutputStream();
        ImageIO.write(image, "png", out);
        return out.toByteArray();
    }
}
