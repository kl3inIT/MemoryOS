package io.memoryos.ingestion.extraction;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import ai.docling.serve.api.convert.response.ResponseType;
import ai.docling.serve.client.DoclingServeClientException;
import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import io.memoryos.connector.SourceInputDescriptor;
import io.memoryos.document.DocumentContent;
import io.memoryos.document.DocumentContentException;
import io.memoryos.document.ExtractionException;
import io.memoryos.document.ExtractionFailure;
import io.memoryos.document.application.StructuredDocumentChunker;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.net.ConnectException;
import java.net.SocketException;
import java.net.UnknownHostException;
import java.net.http.HttpConnectTimeoutException;
import java.net.http.HttpTimeoutException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Optional;
import java.util.function.Function;
import java.util.stream.Stream;
import javax.imageio.ImageIO;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.encryption.AccessPermission;
import org.apache.pdfbox.pdmodel.encryption.StandardProtectionPolicy;
import org.jspecify.annotations.Nullable;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.slf4j.LoggerFactory;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

class DoclingSourceContentExtractorTest {
    private final ObjectMapper mapper = new ObjectMapper();
    private final BoundedDoclingClient client = mock(BoundedDoclingClient.class);

    @Test
    void excludesEmbeddedImagesAndPreservesSemanticContentAndProvenance() throws Exception {
        var document = mapper.readTree("""
                {"schema_name":"DoclingDocument","version":"1.10.0","name":"test",
                 "body":{"self_ref":"#/body","children":[{"$ref":"#/texts/0"},{"$ref":"#/pictures/0"},{"$ref":"#/tables/0"}]},
                 "texts":[{"self_ref":"#/texts/0","label":"section_header","level":1,
                   "text":"Báo cáo HROD","orig":"Báo cáo HROD","prov":[{"page_no":1,
                   "bbox":{"l":0,"t":20,"r":100,"b":0,"coord_origin":"BOTTOMLEFT"},"charspan":[0,12]}]}],
                 "tables":[{"self_ref":"#/tables/0","label":"table","data":{"num_rows":1,"num_cols":1,
                   "table_cells":[{"text":"Doanh thu","row_span":1,"col_span":1,"start_row_offset_idx":0,
                   "end_row_offset_idx":1,"start_col_offset_idx":0,"end_col_offset_idx":1,
                   "column_header":true,"row_header":false,"row_section":false}]}}],
                 "pictures":[{"self_ref":"#/pictures/0","label":"picture","image":{"mimetype":"image/png",
                   "dpi":144,"size":{"width":1,"height":1},"uri":"data:image/png;base64,aW1hZ2U="}}],"pages":{}}
                """);
        when(client.convertDocument(any())).thenReturn(response(document, "Báo cáo HROD\n![image](data:image/png;base64,aW1hZ2U=)\nDoanh thu", "success"));
        try (var extractor = extractor()) {
            var result = pdf(extractor);
            var json = mapper.readTree(result.structuredJson());
            assertEquals("HEADING", json.at("/blocks/0/kind").asString());
            assertEquals(1, json.at("/blocks/0/locations/0/page_no").asInt());
            assertEquals("IMAGE", json.at("/blocks/1/kind").asString());
            assertEquals("data:image/png;base64,aW1hZ2U=", json.at("/blocks/1/image/uri").asString());
            assertEquals("TABLE", json.at("/blocks/2/kind").asString());
            assertEquals("Doanh thu", json.at("/blocks/2/table/cells/0/text").asString());
            assertEquals("Báo cáo HROD\n\nDoanh thu", result.normalizedText());
            assertFalse(result.normalizedText().contains("data:image"));
            assertFalse(result.normalizedText().contains("aW1hZ2U="));
        }
    }

    @Test
    void leavesPageFurnitureOutAndKeepsSpeakerNotesAndFootnotes() throws Exception {
        // Docling's layout model files each page header and footer under the body with content_layer furniture
        // (readingorder_model.py), and a Word header or footer the same way; a slide's speaker notes are notes;
        // a Word footnote is furniture too (msword_backend.py), where a PDF footnote is body.
        var document = mapper.readTree("""
                {"schema_name":"DoclingDocument","version":"1.10.0","name":"test",
                 "body":{"self_ref":"#/body","children":[{"$ref":"#/texts/0"},{"$ref":"#/texts/1"},
                   {"$ref":"#/texts/2"},{"$ref":"#/groups/0"},{"$ref":"#/texts/4"},{"$ref":"#/texts/5"},{"$ref":"#/texts/6"},
                   {"$ref":"#/texts/7"}]},
                 "groups":[{"self_ref":"#/groups/0","label":"section","content_layer":"furniture",
                   "children":[{"$ref":"#/texts/3"}]}],
                 "texts":[
                   {"self_ref":"#/texts/0","label":"page_header","content_layer":"furniture","text":"CÔNG TY CỔ PHẦN DỊCH VỤ TỔNG HỢP SÀI GÒN"},
                   {"self_ref":"#/texts/1","label":"text","content_layer":"body","text":"Ban Kiểm soát đã tổ chức 04 phiên họp."},
                   {"self_ref":"#/texts/2","label":"page_footer","content_layer":"furniture","text":"Saigon General Service Corporation A member of TASCO"},
                   {"self_ref":"#/texts/3","label":"text","content_layer":"body","text":"Doanh thu hợp nhất 27.809 tỷ đồng."},
                   {"self_ref":"#/texts/4","label":"text","content_layer":"background","text":"BẢN NHÁP"},
                   {"self_ref":"#/texts/5","label":"text","content_layer":"notes","text":"Nhấn mạnh cổ tức 5%."},
                   {"self_ref":"#/texts/6","label":"text","text":"Lưu Ban Kiểm soát."},
                   {"self_ref":"#/texts/7","label":"footnote","content_layer":"furniture","text":"Theo Nghị quyết số 01/2025."}],
                 "pages":{}}
                """);
        when(client.convertDocument(any())).thenReturn(response(document, null, "success"));
        try (var extractor = extractor()) {
            var result = pdf(extractor);
            assertEquals("""
                    Ban Kiểm soát đã tổ chức 04 phiên họp.

                    Doanh thu hợp nhất 27.809 tỷ đồng.

                    Nhấn mạnh cổ tức 5%.

                    Lưu Ban Kiểm soát.

                    Theo Nghị quyết số 01/2025.""", result.normalizedText());
            assertEquals(5, mapper.readTree(result.structuredJson()).path("blocks").size());
            assertTrue(result.metadata().get("parser_configuration").contains(";layers=body,notes;furniture=footnotes;"));
        }
    }

    @Test
    void writesTheMemoryOsDocumentWithoutDoclingKeys() throws Exception {
        var document = mapper.readTree("""
                {"schema_name":"DoclingDocument","version":"1.10.0","name":"test",
                 "body":{"self_ref":"#/body","children":[{"$ref":"#/texts/0"},{"$ref":"#/tables/0"}]},
                 "texts":[{"self_ref":"#/texts/0","label":"text","text":"Thuyết minh","orig":"Thuyết minh",
                   "prov":[{"page_no":2,"bbox":{"l":72.5,"t":700.25,"r":300.0,"b":680.0,"coord_origin":"BOTTOMLEFT"},
                     "charspan":[0,11]},{"page_no":0,"bbox":{"l":1,"t":1,"r":2,"b":2}}]}],
                 "tables":[{"self_ref":"#/tables/0","label":"table","prov":[{"page_no":3,
                   "bbox":{"l":10.0,"t":20.0,"r":300.0,"b":200.0,"coord_origin":"TOPLEFT"},"charspan":[0,0]}],
                   "data":{"num_rows":3,"num_cols":2,"grid":[],"table_cells":[
                     {"text":"Chỉ tiêu","row_span":2,"col_span":1,"start_row_offset_idx":0,"end_row_offset_idx":2,
                      "start_col_offset_idx":0,"end_col_offset_idx":1,"column_header":true,"row_header":false,
                      "row_section":false,"bbox":{"l":1,"t":2,"r":3,"b":4,"coord_origin":"TOPLEFT"}},
                     {"text":"Số dư","row_span":1,"col_span":1,"start_row_offset_idx":0,"end_row_offset_idx":1,
                      "start_col_offset_idx":1,"end_col_offset_idx":2,"column_header":true,"row_header":false,"row_section":false},
                     {"text":"Tiền","row_span":1,"col_span":2,"start_row_offset_idx":2,"end_row_offset_idx":3,
                      "start_col_offset_idx":0,"end_col_offset_idx":2,"column_header":false,"row_header":true,"row_section":false}
                   ]}}],
                 "pages":{"2":{"size":{"width":595.2,"height":841.8},"page_no":2,"image":{"uri":"data:image/png;base64,cGFnZQ=="}},
                          "3":{"size":{"width":841.8,"height":595.2},"page_no":3}}}
                """);
        when(client.convertDocument(any())).thenReturn(response(document, null, "success"));
        try (var extractor = extractor()) {
            var json = mapper.readTree(pdf(extractor).structuredJson());

            assertEquals("memoryos-extraction-v2", json.path("schema").asString());
            assertEquals(mapper.readTree("""
                    [{"page_no":2,"bbox":{"l":72.5,"t":700.25,"r":300.0,"b":680.0,"coord_origin":"BOTTOMLEFT"}}]"""),
                    json.at("/blocks/0/locations"), "only page_no and bbox survive; a page 0 item is not a location");
            assertEquals(mapper.readTree("""
                    [{"row":0,"column":0,"rowSpan":2,"columnHeader":true,"text":"Chỉ tiêu"},
                     {"row":0,"column":1,"columnHeader":true,"text":"Số dư"},
                     {"row":2,"column":0,"columnSpan":2,"rowHeader":true,"text":"Tiền"}]"""),
                    json.at("/blocks/1/table/cells"));
            assertEquals(3, json.at("/blocks/1/table/rowCount").asInt());
            assertEquals(2, json.at("/blocks/1/table/columnCount").asInt());
            assertEquals("TOPLEFT", json.at("/blocks/1/locations/0/bbox/coord_origin").asString());
            assertEquals(mapper.readTree("""
                    [{"page_no":2,"width":595.2,"height":841.8},{"page_no":3,"width":841.8,"height":595.2}]"""),
                    json.path("pages"));
            String written = mapper.writeValueAsString(json);
            for (String doclingKey : List.of("charspan", "table_cells", "start_row_offset_idx", "column_header",
                    "num_rows", "grid", "row_section", "cGFnZQ==")) {
                assertFalse(written.contains(doclingKey), doclingKey);
            }
        }
    }

    @Test
    void rendersTableOnlyDocumentInRowAndColumnOrderWithoutTextExport() throws Exception {
        var document = mapper.readTree("""
                {"schema_name":"DoclingDocument","version":"1.10.0","name":"test",
                 "body":{"self_ref":"#/body","children":[{"$ref":"#/tables/0"}]},
                 "tables":[{"self_ref":"#/tables/0","label":"table","data":{"num_rows":2,"num_cols":2,
                   "table_cells":[
                     {"text":"1.234","row_span":1,"col_span":1,"start_row_offset_idx":1,"end_row_offset_idx":2,
                      "start_col_offset_idx":1,"end_col_offset_idx":2,"column_header":false,"row_header":false,"row_section":false},
                     {"text":"Chỉ tiêu","row_span":1,"col_span":1,"start_row_offset_idx":0,"end_row_offset_idx":1,
                      "start_col_offset_idx":0,"end_col_offset_idx":1,"column_header":true,"row_header":false,"row_section":false},
                     {"text":"Doanh thu","row_span":1,"col_span":1,"start_row_offset_idx":1,"end_row_offset_idx":2,
                      "start_col_offset_idx":0,"end_col_offset_idx":1,"column_header":false,"row_header":true,"row_section":false},
                     {"text":"2024","row_span":1,"col_span":1,"start_row_offset_idx":0,"end_row_offset_idx":1,
                      "start_col_offset_idx":1,"end_col_offset_idx":2,"column_header":true,"row_header":false,"row_section":false}
                   ]}}],"pages":{}}
                """);
        when(client.convertDocument(any())).thenReturn(response(document, null, "success"));
        try (var extractor = extractor()) {
            var result = pdf(extractor);
            assertEquals("Chỉ tiêu\t2024\nDoanh thu\t1.234", result.normalizedText());
            assertEquals("1.234", mapper.readTree(result.structuredJson()).at("/blocks/0/table/cells/0/text").asString());
        }
    }

    @Test
    void preservesMissingLeadingAndIntermediateTableColumns() throws Exception {
        var document = mapper.readTree("""
                {"schema_name":"DoclingDocument","version":"1.10.0","name":"test",
                 "body":{"self_ref":"#/body","children":[{"$ref":"#/tables/0"}]},
                 "tables":[{"self_ref":"#/tables/0","label":"table","data":{"num_rows":3,"num_cols":3,
                   "table_cells":[
                     {"text":"2025","row_span":1,"col_span":1,"start_row_offset_idx":0,"end_row_offset_idx":1,
                      "start_col_offset_idx":1,"end_col_offset_idx":2,"column_header":true,"row_header":false,"row_section":false},
                     {"text":"2024","row_span":1,"col_span":1,"start_row_offset_idx":0,"end_row_offset_idx":1,
                      "start_col_offset_idx":2,"end_col_offset_idx":3,"column_header":true,"row_header":false,"row_section":false},
                     {"text":"Doanh thu","row_span":1,"col_span":1,"start_row_offset_idx":1,"end_row_offset_idx":2,
                      "start_col_offset_idx":0,"end_col_offset_idx":1,"column_header":false,"row_header":true,"row_section":false},
                     {"text":"1.234","row_span":1,"col_span":1,"start_row_offset_idx":1,"end_row_offset_idx":2,
                      "start_col_offset_idx":2,"end_col_offset_idx":3,"column_header":false,"row_header":false,"row_section":false},
                     {"text":"3.456","row_span":1,"col_span":1,"start_row_offset_idx":2,"end_row_offset_idx":3,
                      "start_col_offset_idx":1,"end_col_offset_idx":2,"column_header":false,"row_header":false,"row_section":false}
                   ]}}],"pages":{}}
                """);
        when(client.convertDocument(any())).thenReturn(response(document, null, "success"));
        try (var extractor = extractor()) {
            assertEquals("\t2025\t2024\nDoanh thu\t\t1.234\n\t3.456", pdf(extractor).normalizedText());
        }
    }

    @Test
    void boundsSparseColumnPaddingBeforeAllocatingText() throws Exception {
        var document = mapper.readTree("""
                {"schema_name":"DoclingDocument","version":"1.10.0","name":"test",
                 "body":{"self_ref":"#/body","children":[{"$ref":"#/tables/0"}]},
                 "tables":[{"self_ref":"#/tables/0","label":"table","data":{"num_rows":1,"num_cols":2147483647,
                   "table_cells":[
                     {"text":"1.234","row_span":1,"col_span":1,"start_row_offset_idx":0,"end_row_offset_idx":1,
                      "start_col_offset_idx":2147483646,"end_col_offset_idx":2147483647,
                      "column_header":false,"row_header":false,"row_section":false}
                   ]}}],"pages":{}}
                """);
        when(client.convertDocument(any())).thenReturn(response(document, null, "success"));
        try (var extractor = extractor()) {
            assertEquals(ExtractionFailure.WRITE_LIMIT,
                    assertThrows(ExtractionException.class, () -> pdf(extractor)).failure());
        }
    }

    @Test
    void rejectsImageOnlyDocumentEvenWhenTextExportContainsImageMarkup() throws Exception {
        var document = mapper.readTree("""
                {"schema_name":"DoclingDocument","version":"1.10.0","name":"test",
                 "body":{"self_ref":"#/body","children":[{"$ref":"#/pictures/0"}]},
                 "pictures":[{"self_ref":"#/pictures/0","label":"picture","image":{"mimetype":"image/png",
                   "dpi":144,"size":{"width":1,"height":1},"uri":"data:image/png;base64,aW1hZ2U="}}],"pages":{}}
                """);
        when(client.convertDocument(any())).thenReturn(response(document, "![image](data:image/png;base64,aW1hZ2U=)", "success"));
        try (var extractor = extractor()) {
            assertEquals(ExtractionFailure.MALFORMED,
                    assertThrows(ExtractionException.class, () -> pdf(extractor)).failure());
        }
    }

    @Test
    void rejectsTableWithoutSemanticCellText() throws Exception {
        var document = mapper.readTree("""
                {"schema_name":"DoclingDocument","version":"1.10.0","name":"test",
                 "body":{"self_ref":"#/body","children":[{"$ref":"#/tables/0"}]},
                 "tables":[{"self_ref":"#/tables/0","label":"table","data":{"num_rows":1,"num_cols":2,
                   "table_cells":[
                     {"text":" ","row_span":1,"col_span":1,"start_row_offset_idx":0,"end_row_offset_idx":1,
                      "start_col_offset_idx":0,"end_col_offset_idx":1,"column_header":true,"row_header":false,"row_section":false},
                     {"text":"","row_span":1,"col_span":1,"start_row_offset_idx":0,"end_row_offset_idx":1,
                      "start_col_offset_idx":1,"end_col_offset_idx":2,"column_header":true,"row_header":false,"row_section":false}
                   ]}}],"pages":{}}
                """);
        when(client.convertDocument(any())).thenReturn(response(document, "| | |", "success"));
        try (var extractor = extractor()) {
            assertEquals(ExtractionFailure.MALFORMED,
                    assertThrows(ExtractionException.class, () -> pdf(extractor)).failure());
        }
    }

    @Test
    void rejectsSemanticTextOverCharacterLimitWithoutTextExport() throws Exception {
        var document = mapper.readTree("""
                {"schema_name":"DoclingDocument","version":"1.10.0","name":"test",
                 "body":{"self_ref":"#/body","children":[{"$ref":"#/texts/0"}]},
                 "texts":[{"self_ref":"#/texts/0","label":"text","text":"%s","orig":""}],"pages":{}}
                """.formatted("a".repeat(2_000_001)));
        when(client.convertDocument(any())).thenReturn(response(document, null, "success"));
        try (var extractor = extractor()) {
            assertEquals(ExtractionFailure.WRITE_LIMIT,
                    assertThrows(ExtractionException.class, () -> pdf(extractor)).failure());
        }
    }

    @Test
    void rejectsPartialSuccessInsteadOfPublishingIncompleteDocument() {
        when(client.convertDocument(any())).thenReturn(response(null, null, "partial_success"));
        try (var extractor = extractor()) {
            assertEquals(ExtractionFailure.MALFORMED,
                    assertThrows(ExtractionException.class, () -> pdf(extractor)).failure());
        }
    }

    @ParameterizedTest
    @MethodSource("transportFailures")
    void distinguishesConnectionFailuresFromProcessingTimeoutsWithoutResubmitting(
            Exception cause, ExtractionFailure expected) {
        when(client.convertDocument(any())).thenThrow(new DoclingServeClientException(cause));
        try (var extractor = extractor()) {
            var error = assertThrows(ExtractionException.class, () -> pdf(extractor));
            assertEquals(expected, error.failure());
            assertNull(error.getCause());
            assertFalse(error.toString().contains("private-endpoint"));
            verify(client, times(1)).convertDocument(any());
        }
    }

    private static Stream<Arguments> transportFailures() {
        return Stream.of(
                Arguments.of(new HttpConnectTimeoutException("private-endpoint"), ExtractionFailure.CONNECTION_FAILED),
                Arguments.of(new ConnectException("private-endpoint"), ExtractionFailure.CONNECTION_FAILED),
                Arguments.of(new UnknownHostException("private-endpoint"), ExtractionFailure.CONNECTION_FAILED),
                Arguments.of(new HttpTimeoutException("private-endpoint"), ExtractionFailure.TIMEOUT),
                Arguments.of(new SocketException("private-endpoint"), ExtractionFailure.INTERNAL));
    }


    @Test
    void plainTextDoesNotCallDoclingAndInputSizeIsValidated() throws Exception {
        try (var extractor = extractor()) {
            byte[] text = "MemoryOS indexing test".getBytes(StandardCharsets.UTF_8);
            assertTrue(extractor.extract(new ByteArrayInputStream(text), text.length, "note.txt", SourceInputDescriptor.binary(), null)
                    .normalizedText().contains("MemoryOS indexing test"));
            assertThrows(ExtractionException.class,
                    () -> extractor.extract(new ByteArrayInputStream(text), text.length + 1, "note.txt", SourceInputDescriptor.binary(), null));
            verifyNoInteractions(client);
        }
    }

    private BoundedDoclingClient.CanonicalResponse response(JsonNode document, String text, String status) {
        return new BoundedDoclingClient.CanonicalResponse(
                mapper.createObjectNode().put("text_content", text).set("json_content", document),
                List.of(), status, ResponseType.IN_BODY);
    }

    private DoclingSourceContentExtractor extractor() {
        return extractor(this::searchRefusal);
    }

    private DoclingSourceContentExtractor extractor(Function<DocumentContent, Optional<String>> chunkRefusal) {
        return new DoclingSourceContentExtractor(new DoclingProperties(null, null, null, 0, null, null, false, null), mapper, client,
                new SimpleMeterRegistry(), chunkRefusal);
    }

    /** What DocumentChunkService answers: the real chunker under the title the document is stored with. */
    private Optional<String> searchRefusal(DocumentContent content) {
        try {
            new StructuredDocumentChunker(mapper).chunk(content.storedTitle(), content.structuredJson());
            return Optional.empty();
        } catch (DocumentContentException refused) {
            return Optional.of(refused.code());
        }
    }

    @Test
    void readsANativeChartsSeriesAsATableAtThePicturesPlace() throws Exception {
        var document = wordDocument(1, chart(5, 3), true);
        when(client.convertDocument(any())).thenReturn(response(document, "", "success"));
        try (var extractor = extractor()) {
            var result = word(extractor);
            var json = mapper.readTree(result.structuredJson());
            var chart = json.at("/blocks/2");
            assertEquals("TABLE", chart.path("kind").asString());
            assertEquals(2, chart.path("index").asInt());
            assertEquals(20, chart.at("/table/cells").size());
            assertEquals("Series 1", chart.at("/table/cells/1/text").asString());
            assertEquals(2, chart.at("/locations/0/page_no").asInt());
            assertTrue(result.normalizedText().contains("Q1\t1.1\t1.2\t1.3"));
            assertTrue(result.metadata().get("parser_configuration").endsWith(";charts=native-v1"));
        }
    }

    @Test
    void readsASparseChartWhoseBlankCellsWouldPassTheBudgetIfLabelled() throws Exception {
        // 199 categories x 20 long-named series, one value a row: about 22,000 labelled characters, 420,000 if blanks counted.
        int rows = 200;
        int series = 20;
        var cells = mapper.createArrayNode();
        cells.add(cell(0, 0, "", true, false));
        for (int column = 1; column <= series; column++) {
            cells.add(cell(0, column, "Series " + column + " " + "n".repeat(100), true, false));
        }
        for (int row = 1; row < rows; row++) {
            cells.add(cell(row, 0, "Q" + row, false, true));
            for (int column = 1; column <= series; column++) {
                cells.add(cell(row, column, column == row % series + 1 ? row + ".5" : "", false, false));
            }
        }
        var sparse = mapper.createObjectNode().put("num_rows", rows).put("num_cols", series + 1);
        sparse.set("table_cells", cells);
        when(client.convertDocument(any())).thenReturn(response(wordDocument(1, sparse, false), "", "success"));
        try (var extractor = extractor(); var logs = new Logs()) {
            var json = mapper.readTree(word(extractor).structuredJson());
            assertEquals("TABLE", json.at("/blocks/2/kind").asString());
            assertEquals(List.of(), logs.values("docling.chart.unread", "reason"));
        }
    }

    @Test
    void keepsAChartPastTheDocumentsBudgetOrMalformedAsAPicture() throws Exception {
        ObjectNode tooLong = chart(DoclingCharts.MAX_DATA_ROWS + 2, 1);
        ObjectNode duplicated = chart(3, 1);
        ((ObjectNode) duplicated.withArray("table_cells").get(4)).put("start_row_offset_idx", 1);
        var document = wordDocument(1, tooLong, false);
        document.withArray("pictures").add(picture(1, duplicated, false));
        document.withObject("body").withArray("children").add(mapper.createObjectNode().put("$ref", "#/pictures/1"));
        when(client.convertDocument(any())).thenReturn(response(document, "", "success"));
        try (var extractor = extractor(); var logs = new Logs()) {
            var json = mapper.readTree(word(extractor).structuredJson());
            assertEquals("IMAGE", json.at("/blocks/2/kind").asString());
            assertEquals("IMAGE", json.at("/blocks/3/kind").asString());
            assertEquals(List.of("OVER_BUDGET", "MALFORMED"), logs.values("docling.chart.unread", "reason"));
        }
    }

    @Test
    void dropsTheChartsWhenSearchWouldRefuseTheDocumentWithThem() throws Exception {
        // The paragraph and 9,997 rows are 9,998 passages; a 4-row chart passes Search's 10,000.
        var withChart = wordDocument(9_997, chart(5, 3), false);
        var without = wordDocument(9_997, null, false);
        DocumentContent expected;
        when(client.convertDocument(any())).thenReturn(response(without, "", "success"));
        try (var extractor = extractor()) {
            expected = word(extractor);
        }
        when(client.convertDocument(any())).thenReturn(response(withChart, "", "success"));
        try (var extractor = extractor(); var logs = new Logs()) {
            var result = word(extractor);
            assertEquals(expected.structuredJson(), result.structuredJson());
            assertEquals(expected.normalizedText(), result.normalizedText());
            assertEquals("IMAGE", mapper.readTree(result.structuredJson()).at("/blocks/2/kind").asString());
            assertEquals(9_998, new StructuredDocumentChunker(mapper).chunk(result.storedTitle(), result.structuredJson()).size());
            assertEquals(List.of("SEARCH_INDEX_CONTENT_LIMIT"), logs.values("docling.charts.dropped", "error_code"));
            assertEquals(List.of("1"), logs.values("docling.charts.dropped", "chart_count"));
        }
    }

    @Test
    void keepsTheChartsWhenTheDocumentStaysWithinSearchsPassages() throws Exception {
        when(client.convertDocument(any())).thenReturn(response(wordDocument(9_995, chart(5, 3), false), "", "success"));
        try (var extractor = extractor()) {
            var result = word(extractor);
            assertEquals("TABLE", mapper.readTree(result.structuredJson()).at("/blocks/2/kind").asString());
            assertEquals(10_000, new StructuredDocumentChunker(mapper).chunk(result.storedTitle(), result.structuredJson()).size());
        }
    }

    @Test
    void publishesADocumentPastSearchsPassagesWithoutItsChartsAsBefore() throws Exception {
        DocumentContent expected;
        when(client.convertDocument(any())).thenReturn(response(wordDocument(10_001, null, false), "", "success"));
        try (var extractor = extractor()) {
            expected = word(extractor);
        }
        when(client.convertDocument(any())).thenReturn(response(wordDocument(10_001, chart(5, 3), false), "", "success"));
        try (var extractor = extractor()) {
            var result = word(extractor);
            assertEquals(expected.structuredJson(), result.structuredJson());
            assertEquals(expected.normalizedText(), result.normalizedText());
        }
    }

    @Test
    void neverChecksADocumentWithoutAChartTable() throws Exception {
        when(client.convertDocument(any())).thenReturn(response(wordDocument(3, null, true), "", "success"));
        try (var extractor = extractor(content -> { throw new AssertionError("checked"); })) {
            assertEquals("IMAGE", mapper.readTree(word(extractor).structuredJson()).at("/blocks/2/kind").asString());
        }
    }

    @Test
    void dropsTheChartsWhenTheyWouldCarryTheTextPastItsLimit() throws Exception {
        var document = wordDocument(1, chart(5, 3), false);
        // The body alone fits the 2,000,000-character limit; the chart's rows would carry it over.
        ((ObjectNode) document.withArray("texts").get(0)).put("text", "x".repeat(1_999_940));
        when(client.convertDocument(any())).thenReturn(response(document, "", "success"));
        try (var extractor = extractor(); var logs = new Logs()) {
            var result = word(extractor);
            assertEquals("IMAGE", mapper.readTree(result.structuredJson()).at("/blocks/2/kind").asString());
            assertEquals(List.of("WRITE_LIMIT"), logs.values("docling.charts.dropped", "error_code"));
        }
    }

    @Test
    void readsARasterPictureWithTheTenantsFigureModelAndLeavesTheChartsToTheirData() throws Exception {
        var document = wordDocument(1, chart(5, 3), false);
        document.withArray("pictures").add(picture(1, null, true).set("image", image()));
        ((ObjectNode) document.withArray("pictures").get(1)).putArray("captions").addObject().put("$ref", "#/texts/1");
        document.withArray("texts").addObject().put("self_ref", "#/texts/1").put("label", "caption").put("text", "Hình 2: Doanh thu");
        var children = document.withObject("body").withArray("children");
        children.addObject().put("$ref", "#/texts/1");
        children.addObject().put("$ref", "#/pictures/1");
        var calls = new ArrayList<String>();
        when(client.convertDocument(any())).thenReturn(response(document, "", "success"));
        try (var extractor = extractor()) {
            var result = word(extractor, figures((picture, mediaType, caption) -> {
                calls.add(mediaType + " " + caption + " " + picture.length);
                return "Kind: bar chart\nValues: 2023: 355,5";
            }));
            var json = mapper.readTree(result.structuredJson());
            assertEquals("TABLE", json.at("/blocks/2/kind").asString());
            var figure = json.at("/blocks/4");
            assertEquals("PARAGRAPH", figure.path("kind").asString());
            assertEquals("Hình 2: Doanh thu\nKind: bar chart\nValues: 2023: 355,5", figure.path("text").asString());
            assertEquals(2, figure.at("/locations/0/page_no").asInt());
            assertEquals(List.of("image/png Hình 2: Doanh thu " + png().length), calls);
            assertTrue(result.normalizedText().contains("2023: 355,5"));
            assertTrue(result.metadata().get("parser_configuration").endsWith(";charts=native-v1;figures=fixture-model-v1"));
        }
    }

    @Test
    void leavesAPictureTheModelFailsOnOrCallsNoChartEmpty() throws Exception {
        var document = wordDocument(1, null, false);
        ((ObjectNode) document.withArray("pictures").get(0)).set("image", image());
        when(client.convertDocument(any())).thenReturn(response(document, "", "success"));
        try (var extractor = extractor(); var logs = new Logs()) {
            assertEquals("IMAGE", mapper.readTree(word(extractor, figures((picture, mediaType, caption) -> {
                throw new IllegalStateException("provider down");
            })).structuredJson()).at("/blocks/2/kind").asString());
            assertEquals("IMAGE", mapper.readTree(word(extractor, figures((picture, mediaType, caption) ->
                    "Kind: not a chart")).structuredJson()).at("/blocks/2/kind").asString());
            assertEquals(List.of("FAILED", "NOT_A_CHART"), logs.values("docling.figure.unread", "reason"));
        }
    }

    @Test
    void dropsTheFigureTextButKeepsTheChartsWhenTheTextWouldPassItsLimit() throws Exception {
        var document = wordDocument(1, chart(5, 3), false);
        ((ObjectNode) document.withArray("pictures").get(0)).set("image", image());
        document.withArray("pictures").add(picture(1, null, false).set("image", image()));
        document.withObject("body").withArray("children").addObject().put("$ref", "#/pictures/1");
        when(client.convertDocument(any())).thenReturn(response(document, "", "success"));
        DocumentContent charts;
        try (var extractor = extractor()) {
            int length = word(extractor).normalizedText().length();
            ((ObjectNode) document.withArray("texts").get(0)).put("text",
                    "x".repeat(2_000_000 - length + "Revenue grew in every region.".length()));
            charts = word(extractor);
            assertEquals(2_000_000, charts.normalizedText().length());
        }
        var calls = new ArrayList<String>();
        try (var extractor = extractor(); var logs = new Logs()) {
            var result = word(extractor, figures((picture, mediaType, caption) -> {
                calls.add(mediaType);
                return "2023: 355,5";
            }));
            assertEquals(charts.structuredJson(), result.structuredJson());
            assertEquals(charts.normalizedText(), result.normalizedText());
            assertEquals(1, calls.size());
            assertEquals(List.of("WRITE_LIMIT"), logs.values("docling.figures.dropped", "error_code"));
            assertEquals(List.of(), logs.values("docling.charts.dropped", "error_code"));
        }
    }

    @Test
    void publishesTheBlocksAsBeforeWhenNeitherTheChartsNorTheFigureTextFit() throws Exception {
        var withParts = wordDocument(1, chart(5, 3), false);
        withParts.withArray("pictures").add(picture(1, null, false).set("image", image()));
        withParts.withObject("body").withArray("children").addObject().put("$ref", "#/pictures/1");
        var plain = withParts.deepCopy();
        ((ObjectNode) plain.withArray("pictures").get(0)).remove("meta");
        DocumentContent expected;
        when(client.convertDocument(any())).thenReturn(response(plain, "", "success"));
        try (var extractor = extractor()) {
            int length = word(extractor).normalizedText().length();
            String body = "x".repeat(2_000_000 - 5 - length + "Revenue grew in every region.".length());
            ((ObjectNode) plain.withArray("texts").get(0)).put("text", body);
            ((ObjectNode) withParts.withArray("texts").get(0)).put("text", body);
            expected = word(extractor);
        }
        when(client.convertDocument(any())).thenReturn(response(withParts, "", "success"));
        try (var extractor = extractor(); var logs = new Logs()) {
            var result = word(extractor, figures((picture, mediaType, caption) -> "2023: 355,5"));
            assertEquals(expected.structuredJson(), result.structuredJson());
            assertEquals(expected.normalizedText(), result.normalizedText());
            assertEquals(List.of("WRITE_LIMIT"), logs.values("docling.figures.dropped", "error_code"));
            assertEquals(List.of("WRITE_LIMIT"), logs.values("docling.charts.dropped", "error_code"));
        }
    }

    @Test
    void dropsTheFigureTextWhenSearchWouldRefuseTheDocumentWithIt() throws Exception {
        // The paragraph and 9,999 rows are 10,000 passages; the figure's text would be one more.
        var document = wordDocument(9_999, null, false);
        ((ObjectNode) document.withArray("pictures").get(0)).set("image", image());
        when(client.convertDocument(any())).thenReturn(response(document, "", "success"));
        try (var extractor = extractor(); var logs = new Logs()) {
            var expected = word(extractor);
            var result = word(extractor, figures((picture, mediaType, caption) -> "2023: 355,5"));
            assertEquals(expected.structuredJson(), result.structuredJson());
            assertEquals(10_000, new StructuredDocumentChunker(mapper).chunk(result.storedTitle(), result.structuredJson()).size());
            assertEquals(List.of("SEARCH_INDEX_CONTENT_LIMIT"), logs.values("docling.figures.dropped", "error_code"));
        }
    }

    @Test
    void citesAWordFigureWithoutAPlace() throws Exception {
        var document = wordDocument(1, null, false);
        ((ObjectNode) document.withArray("pictures").get(0)).set("image", image());
        when(client.convertDocument(any())).thenReturn(response(document, "", "success"));
        try (var extractor = extractor()) {
            var result = word(extractor, figures((picture, mediaType, caption) -> "2023: 355,5"));
            var passage = new StructuredDocumentChunker(mapper).chunk(result.storedTitle(), result.structuredJson()).stream()
                    .filter(chunk -> chunk.content().contains("2023: 355,5")).findFirst().orElseThrow();
            assertTrue(List.of("null", "[null,null]").contains(passage.provenanceJson()), passage.provenanceJson());
        }
    }

    private DocumentContent word(DoclingSourceContentExtractor extractor, OcrReader ocr) throws Exception {
        return extractor.extract("docx".getBytes(StandardCharsets.UTF_8), "report.docx", DOCX,
                SourceInputDescriptor.binary(), ocr);
    }

    /** A Tenant's PaddleOCR-VL reader as Docling sees it: one that names a figure model and reads no Word file. */
    private static OcrReader figures(FigureReading.FigureText model) {
        var figureModel = new FigureReading.FigureModel("fixture-model", model);
        return new OcrReader() {
            @Override public boolean readsImage(String mediaType) { return false; }
            @Override public @Nullable DocumentContent read(PaddleOcrVlClient.Input input, @Nullable PdfLayout layout,
                    String filename, String mediaType, long maxInput, boolean lines) {
                throw new AssertionError("Docling reads a Word file");
            }
            @Override public FigureReading.FigureModel figureModel() { return figureModel; }
            @Override public void close() {}
        };
    }

    private ObjectNode image() throws Exception {
        return mapper.createObjectNode().put("mimetype", "image/png").put("dpi", 72)
                .put("uri", "data:image/png;base64," + Base64.getEncoder().encodeToString(png()));
    }

    private static byte[] png() throws Exception {
        var out = new ByteArrayOutputStream();
        ImageIO.write(new BufferedImage(8, 6, BufferedImage.TYPE_INT_RGB), "png", out);
        return out.toByteArray();
    }

    private static final String DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

    private DocumentContent word(DoclingSourceContentExtractor extractor) throws Exception {
        return extractor.extract("docx".getBytes(StandardCharsets.UTF_8), "report.docx", DOCX,
                SourceInputDescriptor.binary(), null);
    }

    /**
     * A Word document as Docling writes it: a paragraph, a two-column table of {@code rows} data rows, and a picture
     * carrying {@code chartData} when given; nothing has a page, as in Word, except a located picture.
     */
    private ObjectNode wordDocument(int rows, @Nullable ObjectNode chartData, boolean locatedPicture) {
        var document = mapper.createObjectNode().put("schema_name", "DoclingDocument").put("version", "1.10.0")
                .put("name", "report");
        var children = document.putObject("body").put("self_ref", "#/body").putArray("children");
        children.addObject().put("$ref", "#/texts/0");
        children.addObject().put("$ref", "#/tables/0");
        children.addObject().put("$ref", "#/pictures/0");
        document.putArray("texts").addObject().put("self_ref", "#/texts/0").put("label", "text")
                .put("text", "Revenue grew in every region.");
        var cells = mapper.createArrayNode();
        cells.add(cell(0, 0, "Region", true, false)).add(cell(0, 1, "Revenue", true, false));
        for (int row = 1; row <= rows; row++) {
            cells.add(cell(row, 0, "Region " + row, false, false)).add(cell(row, 1, Integer.toString(row), false, false));
        }
        var table = document.putArray("tables").addObject().put("self_ref", "#/tables/0").put("label", "table");
        table.putObject("data").put("num_rows", rows + 1).put("num_cols", 2).set("table_cells", cells);
        document.putArray("pictures").add(picture(0, chartData, locatedPicture));
        document.putObject("pages");
        return document;
    }

    private ObjectNode picture(int index, @Nullable ObjectNode chartData, boolean located) {
        var picture = mapper.createObjectNode().put("self_ref", "#/pictures/" + index).put("label", "picture");
        if (located) {
            picture.putArray("prov").addObject().put("page_no", 2).putObject("bbox").put("l", 10).put("t", 20)
                    .put("r", 110).put("b", 120).put("coord_origin", "TOPLEFT");
        }
        if (chartData != null) picture.putObject("meta").putObject("tabular_chart").set("chart_data", chartData);
        return picture;
    }

    /** Docling's native chart table: a header row of series names, then a category and its values a row. */
    private ObjectNode chart(int rows, int series) {
        var cells = mapper.createArrayNode();
        cells.add(cell(0, 0, "", true, false));
        for (int column = 1; column <= series; column++) cells.add(cell(0, column, "Series " + column, true, false));
        for (int row = 1; row < rows; row++) {
            cells.add(cell(row, 0, "Q" + row, false, true));
            for (int column = 1; column <= series; column++) cells.add(cell(row, column, row + "." + column, false, false));
        }
        var data = mapper.createObjectNode().put("num_rows", rows).put("num_cols", series + 1);
        data.set("table_cells", cells);
        return data;
    }

    private ObjectNode cell(int row, int column, String text, boolean columnHeader, boolean rowHeader) {
        return mapper.createObjectNode().put("text", text).put("row_span", 1).put("col_span", 1)
                .put("start_row_offset_idx", row).put("end_row_offset_idx", row + 1)
                .put("start_col_offset_idx", column).put("end_col_offset_idx", column + 1)
                .put("column_header", columnHeader).put("row_header", rowHeader);
    }

    /** The extractor's and the chart reader's log events while it is open. */
    private static final class Logs implements AutoCloseable {
        private final ListAppender<ILoggingEvent> appender = new ListAppender<>();
        private final List<Logger> loggers = List.of((Logger) LoggerFactory.getLogger(DoclingSourceContentExtractor.class),
                (Logger) LoggerFactory.getLogger(DoclingCharts.class), (Logger) LoggerFactory.getLogger(FigureReading.class));

        private final List<Level> levels = new ArrayList<>();

        Logs() {
            appender.start();
            for (var logger : loggers) {
                levels.add(logger.getLevel());
                logger.setLevel(Level.INFO);
                logger.addAppender(appender);
            }
        }

        List<String> values(String event, String key) {
            var values = new ArrayList<String>();
            for (var logged : appender.list) {
                var pairs = logged.getKeyValuePairs();
                if (pairs == null || pairs.stream().noneMatch(pair -> "event".equals(pair.key) && event.equals(pair.value))) continue;
                pairs.stream().filter(pair -> key.equals(pair.key)).forEach(pair -> values.add(String.valueOf(pair.value)));
            }
            return values;
        }

        @Override public void close() {
            for (int at = 0; at < loggers.size(); at++) {
                loggers.get(at).detachAppender(appender);
                loggers.get(at).setLevel(levels.get(at));
            }
        }
    }

    @Test
    void encryptedAndMalformedPdfAreRejectedBeforeSendingToService() throws Exception {
        byte[] bytes;
        try (var pdf = new PDDocument(); var out = new ByteArrayOutputStream()) {
            pdf.addPage(new PDPage());
            pdf.protect(new StandardProtectionPolicy("owner", "reader",
                    new AccessPermission()));
            pdf.save(out);
            bytes = out.toByteArray();
        }
        try (var extractor = extractor()) {
            assertEquals(ExtractionFailure.ENCRYPTED, assertThrows(ExtractionException.class,
                    () -> extractor.extract(new ByteArrayInputStream(bytes), bytes.length, "encrypted.pdf", SourceInputDescriptor.binary(), null)).failure());
            byte[] broken = "%PDF-1.7\nbroken".getBytes(StandardCharsets.UTF_8);
            assertEquals(ExtractionFailure.MALFORMED, assertThrows(ExtractionException.class,
                    () -> extractor.extract(new ByteArrayInputStream(broken), broken.length, "broken.pdf", SourceInputDescriptor.binary(), null)).failure());
            verifyNoInteractions(client);
        }
    }

    private DocumentContent pdf(DoclingSourceContentExtractor extractor) throws Exception {
        byte[] bytes;
        try (var pdf = new PDDocument(); var out = new ByteArrayOutputStream()) {
            pdf.addPage(new PDPage());
            pdf.save(out);
            bytes = out.toByteArray();
        }
        return extractor.extract(new ByteArrayInputStream(bytes), bytes.length, "file.pdf", SourceInputDescriptor.binary(), null);
    }
}
