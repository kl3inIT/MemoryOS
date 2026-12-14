package io.memoryos.ingestion.extraction;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.sun.net.httpserver.HttpServer;
import io.memoryos.ai.AiException;
import java.awt.Color;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.function.Supplier;
import javax.imageio.ImageIO;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.jspecify.annotations.Nullable;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * #1055: a chart block of a PaddleOCR-VL layout is read by the connection's figure model when it names one. The scan is
 * a generated A4 page with one blue chart area; the layout service and the model are loopback fakes.
 */
class PaddleOcrVlFiguresTest {
    private static final String CHART_TEXT = """
            Kind: bar chart
            Title: Doanh thu 2021-2025
            Series: Doanh thu
            Values: 2021: 1.250 tỷ đồng; 2022: not readable
            Note: the legend colours may not match the bars.""";
    private static final String CAPTION = "Biểu đồ 3: Doanh thu hợp nhất";
    private final ObjectMapper mapper = new ObjectMapper();
    private final List<Call> calls = Collections.synchronizedList(new ArrayList<>());
    private HttpServer server;
    private @Nullable OcrReader reader;

    private record Call(byte[] picture, String mediaType, @Nullable String caption) {}

    @BeforeEach
    void serve() throws Exception {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.start();
    }

    @AfterEach
    void stop() {
        if (reader != null) reader.close();
        server.stop(0);
    }

    @Test
    void withoutAFigureModelAChartStaysAnEmptyPictureBlockAndNoModelIsCalled() throws Exception {
        layout(1);
        var blocks = read(null);

        var chart = blocks.get(1);
        assertEquals("IMAGE", chart.path("kind").asString());
        assertEquals("", chart.path("text").asString(""));
        assertTrue(calls.isEmpty());
    }

    @Test
    void aChartTheModelReadsBecomesCitableTextAtItsPageAndBoxWithItsCaption() throws Exception {
        layout(1);
        var unread = read(null).get(1).path("locations");

        var blocks = read(() -> CHART_TEXT);

        var chart = blocks.get(1);
        assertEquals("PARAGRAPH", chart.path("kind").asString(), "chunked and cited like any passage");
        assertEquals(CAPTION + "\n" + CHART_TEXT, chart.path("text").asString());
        assertEquals(unread, chart.path("locations"), "the page and box are the picture block's");
        assertEquals(1, chart.path("locations").get(0).path("page_no").asInt());
        assertEquals(1, calls.size());
        var call = calls.getFirst();
        assertEquals(CAPTION, call.caption());
        assertEquals("image/png", call.mediaType());
        // The page is 595 x 842 points and the chart 300 x 200 of them, drawn blue on white: the picture sent is that
        // area alone, at the crop's resolution.
        var crop = ImageIO.read(new ByteArrayInputStream(call.picture()));
        assertEquals(1.5, (double) crop.getWidth() / crop.getHeight(), 0.02);
        assertTrue(crop.getWidth() > 600, "rendered above the screen resolution");
        for (int[] at : new int[][] {{5, 5}, {crop.getWidth() / 2, crop.getHeight() / 2},
                {crop.getWidth() - 5, crop.getHeight() - 5}}) {
            assertEquals(Color.BLUE.getRGB(), crop.getRGB(at[0], at[1]), "inside the chart at " + at[0] + "," + at[1]);
        }
    }

    @Test
    void aBlockTheModelCallsNotAChartOrAnswersNothingForStaysAnEmptyPictureBlock() throws Exception {
        layout(1);
        for (String answer : List.of("Kind: not a chart\nA photo of the board of directors.", "  ")) {
            var chart = read(() -> answer).get(1);

            assertEquals("IMAGE", chart.path("kind").asString(), answer);
            assertEquals("", chart.path("text").asString(""), answer);
        }
    }

    @Test
    void aFailedOrRefusedCallLeavesTheBlockEmptyIsNotRepeatedAndKeepsTheDocument() throws Exception {
        layout(1);
        List<Supplier<String>> failures = List.of(
                () -> { throw new IllegalStateException("provider timed out"); },
                () -> { throw AiException.invalid("The model does not read images."); });
        for (var failure : failures) {
            calls.clear();
            var blocks = read(failure);

            assertEquals("IMAGE", blocks.get(1).path("kind").asString());
            assertEquals("", blocks.get(1).path("text").asString(""));
            assertEquals("Doanh thu tăng so với cùng kỳ.", blocks.get(0).path("text").asString(), "the page text is kept");
            assertEquals(1, calls.size(), "one call a block, no retry");
        }
    }

    @Test
    void aDocumentSendsAtMostTheCapOfFigures() throws Exception {
        layout(PaddleOcrVlFigures.MAX_FIGURES + 3);

        var blocks = read(() -> CHART_TEXT);

        // Each chart is followed by its caption's block: the n-th chart is block 2n - 1.
        int last = 2 * PaddleOcrVlFigures.MAX_FIGURES - 1;
        assertEquals(PaddleOcrVlFigures.MAX_FIGURES, calls.size());
        assertEquals("PARAGRAPH", blocks.get(last).path("kind").asString());
        assertEquals("IMAGE", blocks.get(last + 2).path("kind").asString());
        assertEquals("", blocks.get(last + 2).path("text").asString(""));
    }

    /** One rendering of 1190 x 1684 pixels: a paragraph, then {@code charts} chart blocks over the same area, each captioned. */
    private void layout(int charts) {
        var items = new StringBuilder("""
                {"block_label":"text","block_content":"Doanh thu tăng so với cùng kỳ.","block_bbox":[200,100,1000,160]}""");
        for (int chart = 0; chart < charts; chart++) {
            items.append("""
                    ,{"block_label":"chart","block_content":"","block_bbox":[200,300,800,700]}
                    ,{"block_label":"figure_title","block_content":"%s","block_bbox":[200,710,800,740]}""".formatted(CAPTION));
        }
        byte[] answer = ("""
                {"logId":"fixture","errorCode":0,"result":{"layoutParsingResults":[{"prunedResult":
                {"width":1190,"height":1684,"parsing_res_list":[%s]}}]}}""".formatted(items))
                .getBytes(StandardCharsets.UTF_8);
        server.createContext("/layout-parsing", exchange -> {
            try (exchange) {
                exchange.getRequestBody().readAllBytes();
                exchange.getResponseHeaders().add("Content-Type", "application/json");
                exchange.sendResponseHeaders(200, answer.length);
                exchange.getResponseBody().write(answer);
            }
        });
    }

    /** The blocks the reader publishes for the scan; a null model is a connection without a figure model. */
    private JsonNode read(@Nullable Supplier<String> model) throws Exception {
        if (reader != null) reader.close();
        PaddleOcrVlFigures.FigureText figures = model == null ? null : (picture, mediaType, caption) -> {
            calls.add(new Call(picture, mediaType, caption));
            return model.get();
        };
        reader = new PaddleOcrVlExtractor(new PaddleOcrVlProperties(Duration.ofSeconds(10), 200, null, null, null),
                URI.create("http://127.0.0.1:" + server.getAddress().getPort()), mapper, figures,
                model == null ? null : "fixture-model");
        byte[] pdf = scan();
        try (var document = Loader.loadPDF(pdf)) {
            var content = reader.read(PaddleOcrVlClient.Input.of(pdf), PdfLayout.of(document, false), "scan.pdf",
                    "application/pdf", pdf.length, false);
            return mapper.readTree(content.structuredJson()).path("blocks");
        }
    }

    /** An A4 page whose chart area, 100 to 400 points across and 150 to 350 down, is filled blue. */
    private static byte[] scan() throws Exception {
        try (var document = new PDDocument(); var bytes = new ByteArrayOutputStream()) {
            var page = new PDPage(PDRectangle.A4);
            document.addPage(page);
            try (var content = new PDPageContentStream(document, page)) {
                content.setNonStrokingColor(Color.BLUE);
                content.addRect(100, PDRectangle.A4.getHeight() - 350, 300, 200);
                content.fill();
            }
            document.save(bytes);
            return bytes.toByteArray();
        }
    }
}
