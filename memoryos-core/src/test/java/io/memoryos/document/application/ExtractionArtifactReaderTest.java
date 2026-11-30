package io.memoryos.document.application;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import io.memoryos.document.DocumentChunk;
import io.memoryos.document.DocumentContentException;
import io.memoryos.document.ExtractedDocument;
import io.memoryos.shared.Sha256;
import io.memoryos.shared.Tokenizers;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.function.UnaryOperator;
import java.util.stream.IntStream;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * Stored `memoryos-extraction-v1` artifacts must chunk as they did before the v2 model. The
 * `*.convention-v2.json` expectations were recorded by running the convention-v2 chunker on the
 * v1 fixtures before the model existed; they are not derived from the code under test. Since
 * convention v6 a heading is no chunk of its own but opens the text of the passage after it, so each
 * recorded heading chunk's text is moved to the front of the next recorded chunk's body, its location
 * cited first, and the rest renumbered; every heading of these fixtures has a body, so no Section: line
 * changes.
 */
class ExtractionArtifactReaderTest {
    private static final String TITLE = "Tài liệu kiểm thử";
    /** The Docling table without column headers; its rendering changed on purpose, see below. */
    private static final int HEADERLESS_TABLE_BLOCK = 8;
    /** The Docling table with column headers, on a page like the other. */
    private static final int LABELLED_TABLE_BLOCK = 5;
    private static final Set<Integer> PAGE_TABLE_BLOCKS = Set.of(LABELLED_TABLE_BLOCK, HEADERLESS_TABLE_BLOCK);
    private final ObjectMapper mapper = new ObjectMapper();
    private final StructuredDocumentChunker chunker = new StructuredDocumentChunker(mapper);

    @ParameterizedTest
    @ValueSource(strings = {"spreadsheet", "google-docs", "plain"})
    void upgradedNativeArtifactsChunkExactlyAsBefore(String fixture) throws IOException {
        var expected = recordedWithHeadingsInTheirPassage(fixture);
        var actual = chunker.chunk(TITLE, resource(fixture + ".json"));

        assertEquals(expected.size(), actual.size());
        for (int i = 0; i < actual.size(); i++) {
            assertSameChunk(expected.get(i), actual.get(i));
            assertSameProvenance(expected.get(i), actual.get(i), location -> location);
        }
    }

    @Test
    void upgradedDoclingArtifactChunksAsBeforeWithOnlyContractLocationKeys() throws IOException {
        var expected = recordedWithHeadingsInTheirPassage("docling");
        var actual = chunker.chunk(TITLE, resource("docling.json"));

        // Convention v5 reads the rows of a table on a page together, so only the other passages are as before.
        var before = new ArrayList<JsonNode>();
        expected.forEach(chunk -> { if (!PAGE_TABLE_BLOCKS.contains(chunk.path("blockIndex").asInt())) before.add(chunk); });
        var after = actual.stream().filter(chunk -> !PAGE_TABLE_BLOCKS.contains(chunk.blockIndex())).toList();
        assertEquals(before.size(), after.size());
        for (int i = 0; i < after.size(); i++) {
            assertSameChunk(before.get(i), after.get(i), false);
            // Docling `charspan` is dropped; one location is an object and none is null.
            assertSameProvenance(before.get(i), after.get(i), this::contractProvenance);
        }
        assertEquals(IntStream.range(0, actual.size()).boxed().toList(), actual.stream().map(DocumentChunk::ordinal).toList());
        assertEquals(expected.size() - 2, actual.size());
        assertTrue(actual.stream().noneMatch(chunk -> chunk.provenanceJson().contains("charspan")));
    }

    @Test
    void theRowsOfALabelledTableOnAPageAreOnePassageCitingTheFirstAndLastRow() throws IOException {
        var table = chunker.chunk(TITLE, resource("docling.json")).stream()
                .filter(chunk -> chunk.blockIndex() == LABELLED_TABLE_BLOCK).toList();

        assertEquals(1, table.size());
        // The table opens with its heading, whose location is cited before the table's rows.
        assertTrue(DocumentChunk.body(table.getFirst().content()).startsWith("Bảng cân đối kế toán\n\n"),
                table.getFirst().content());
        var location = mapper.readTree(table.getFirst().provenanceJson()).get(1);
        assertTrue(location.path("tableRowEnd").asInt() > location.path("tableRow").asInt(), location.toString());
        // Each row keeps its labelled values; a blank line parts one row from the next.
        assertTrue(table.getFirst().content().contains("\n\n"), table.getFirst().content());
    }

    @Test
    void aDoclingTableWithoutColumnHeadersNowReadsByCellAddress() throws IOException {
        var rows = chunker.chunk(TITLE, resource("docling.json")).stream()
                .filter(chunk -> chunk.blockIndex() == HEADERLESS_TABLE_BLOCK).toList();

        // Convention v2 read it as "Row: Phải thu khách hàng\nColumn 1: …\nColumn 2: 45.000"; v4 read one passage a
        // row. A table on a page is cited by its box, so v5 reads its rows as one passage.
        assertEquals(List.of(
                "Title: Tài liệu kiểm thử\nSection: Báo cáo tài chính quý I > Thuyết minh\nThuyết minh\n\n"
                        + "[A1] Phải thu khách hàng\n[B1] 45.000\n\n[A2] Trả trước người bán\n[B2] 7.500"),
                rows.stream().map(DocumentChunk::content).toList());
        var location = mapper.readTree(rows.getFirst().provenanceJson()).get(1);
        assertEquals(0, location.path("tableRow").asInt());
        assertEquals(1, location.path("tableRowEnd").asInt());
        assertEquals(3, location.path("source").path("page_no").asInt());
    }

    @Test
    void googleSheetsProvenanceKeepsTheSheetIndexInsteadOfTheProviderProperties() throws IOException {
        var expected = recordedWithHeadingsInTheirPassage("google-sheets");
        var actual = chunker.chunk(TITLE, resource("google-sheets.json"));

        assertEquals(expected.size(), actual.size());
        for (int i = 0; i < actual.size(); i++) {
            assertSameChunk(expected.get(i), actual.get(i));
            assertEquals("{\"source\":{\"sheetIndex\":0},\"tableRow\":" + i + "}", actual.get(i).provenanceJson());
        }
    }

    @Test
    void sharePointPagesGainTheirHeadingsListsAndTables() throws IOException {
        // Convention v2 did not recognise the lowercase kinds: one merged paragraph and no table.
        var chunks = chunker.chunk(TITLE, resource("sharepoint.json"));

        assertEquals(List.of(
                "Title: Tài liệu kiểm thử\nSection: Quy trình mua sắm\nQuy trình mua sắm\n\nMọi đề nghị mua sắm phải được phê duyệt.\n\nLập phiếu đề nghị",
                "Title: Tài liệu kiểm thử\nSection: Quy trình mua sắm\n[A1] Hạn mức\n[B1] Người duyệt",
                "Title: Tài liệu kiểm thử\nSection: Quy trình mua sắm\n[A2] Dưới 50 triệu\n[B2] Trưởng phòng"),
                chunks.stream().map(DocumentChunk::content).toList());
    }

    @ParameterizedTest
    @ValueSource(strings = {"docling", "spreadsheet", "google-docs", "google-sheets", "plain", "sharepoint"})
    void aWrittenV2ArtifactChunksLikeTheV1ArtifactItCameFrom(String fixture) throws IOException {
        String v1 = resource(fixture + ".json");
        ExtractedDocument document = ExtractionArtifactReader.read(mapper, v1);
        String v2 = mapper.writeValueAsString(document);

        assertEquals(ExtractedDocument.SCHEMA, mapper.readTree(v2).path("schema").asString());
        assertFalse(v2.contains("table_cells") || v2.contains("charspan") || v2.contains("start_row_offset_idx"));
        assertEquals(document, ExtractionArtifactReader.read(mapper, v2));
        assertEquals(chunker.chunk(TITLE, v1), chunker.chunk(TITLE, v2));
    }

    @Test
    void upgradeKeepsPagesImagesOrientationAndFinancialChecks() throws IOException {
        JsonNode document = mapper.valueToTree(ExtractionArtifactReader.read(mapper, resource("docling.json")));

        assertEquals(mapper.readTree("""
                [{"page_no":1,"width":595.2,"height":841.8},{"page_no":2,"width":595.2,"height":841.8},
                 {"page_no":3,"width":595.2,"height":841.8},{"page_no":4,"width":841.8,"height":595.2}]"""),
                document.path("pages"));
        assertEquals("data:image/png;base64,aW1hZ2U=", document.at("/blocks/6/image/uri").asString());
        assertEquals(90, document.at("/page_orientation/4/correction").asInt());
        assertTrue(document.path("financial_checks").isArray());
        var cell = document.at("/blocks/5/table/cells/1");
        assertEquals(mapper.readTree("""
                {"row":0,"column":1,"columnSpan":2,"columnHeader":true,"text":"Số dư"}"""), cell);
    }

    @Test
    void rejectsUnknownSchemasAndMalformedV2Artifacts() {
        for (String json : List.of("{\"schema\":\"other\",\"blocks\":[]}", "[]",
                "{\"schema\":\"memoryos-extraction-v2\",\"blocks\":[{\"index\":0,\"text\":\"no kind\"}]}",
                "{\"schema\":\"memoryos-extraction-v2\",\"blocks\":[{\"index\":0,\"kind\":\"SECTION\",\"text\":\"x\"}]}")) {
            var failure = assertThrows(DocumentContentException.class, () -> chunker.chunk("A", json));
            assertEquals("SEARCH_INDEX_ARTIFACT_INVALID", failure.code());
        }
    }

    /**
     * The recorded chunks with the text of each heading block's chunk opening the next chunk's body after a blank line,
     * each numbered by its new place. A text passage then starts at its first heading's block, a table's keeps its
     * table's, and the headings' recorded locations are kept as {@code lead}, which the passage cites first.
     */
    private ArrayNode recordedWithHeadingsInTheirPassage(String fixture) throws IOException {
        var recorded = (ArrayNode) mapper.readTree(resource(fixture + ".convention-v2.json"));
        var headingBlocks = ExtractionArtifactReader.read(mapper, resource(fixture + ".json")).blocks().stream()
                .filter(block -> block.kind() == ExtractedDocument.Kind.HEADING).map(ExtractedDocument.Block::index)
                .toList();
        var kept = mapper.createArrayNode();
        var heading = new StringBuilder();
        var lead = mapper.createArrayNode();
        int leadBlock = -1;
        for (JsonNode chunk : recorded) {
            String content = chunk.path("content").asString();
            String body = DocumentChunk.body(content);
            if (headingBlocks.contains(chunk.path("blockIndex").asInt())) {
                if (heading.isEmpty()) leadBlock = chunk.path("blockIndex").asInt();
                else heading.append("\n\n");
                heading.append(body);
                lead.add(chunk.path("provenanceJson").asString());
                continue;
            }
            var expected = (ObjectNode) chunk.deepCopy();
            if (!heading.isEmpty()) {
                String led = content.substring(0, content.length() - body.length()) + heading + "\n\n" + body;
                expected.put("content", led).put("contentSha256", Sha256.hex(led))
                        .put("tokenCount", Tokenizers.cl100k().estimate(led));
                if (!mapper.readTree(chunk.path("provenanceJson").asString()).has("tableRow")) {
                    expected.put("blockIndex", leadBlock);
                }
                expected.set("lead", lead);
                heading.setLength(0);
                lead = mapper.createArrayNode();
            }
            kept.add(expected.put("ordinal", kept.size()));
        }
        return kept;
    }

    /**
     * The passage cites what the recorded chunk did, read through {@code contract}; a passage a heading opens cites the
     * heading's location first, when it has one, and the recorded chunk's after it.
     */
    private void assertSameProvenance(JsonNode expected, DocumentChunk actual, UnaryOperator<JsonNode> contract) {
        JsonNode recorded = contract.apply(mapper.readTree(expected.path("provenanceJson").asString()));
        JsonNode cited = mapper.readTree(actual.provenanceJson());
        var lead = new ArrayList<JsonNode>();
        expected.path("lead").forEach(json -> {
            JsonNode location = contract.apply(mapper.readTree(json.asString()));
            if (!location.isNull()) lead.add(location);
        });
        if (lead.isEmpty()) {
            assertEquals(recorded, cited);
            return;
        }
        assertTrue(cited.isArray() && cited.size() > lead.size(), cited.toString());
        for (int i = 0; i < lead.size(); i++) assertEquals(lead.get(i), cited.get(i));
        var rest = mapper.createArrayNode();
        for (int i = lead.size(); i < cited.size(); i++) rest.add(cited.get(i));
        assertEquals(recorded, rest.size() == 1 ? rest.get(0) : rest);
    }

    private void assertSameChunk(JsonNode expected, DocumentChunk actual) {
        assertSameChunk(expected, actual, true);
    }

    private void assertSameChunk(JsonNode expected, DocumentChunk actual, boolean sameOrdinal) {
        if (sameOrdinal) assertEquals(expected.path("ordinal").asInt(), actual.ordinal());
        assertEquals(expected.path("content").asString(), actual.content());
        assertEquals(mapper.convertValue(expected.path("headings"), List.class), actual.headings());
        assertEquals(expected.path("blockIndex").asInt(), actual.blockIndex());
        assertEquals(expected.path("part").asInt(), actual.part());
        assertEquals(expected.path("contentSha256").asString(), actual.contentSha256());
        assertEquals(expected.path("tokenCount").asInt(), actual.tokenCount());
    }

    /** Recorded Docling provenance reduced to the contract: a block's `prov` array, or merged arrays. */
    private JsonNode contractProvenance(JsonNode recorded) {
        if (recorded.isObject() && recorded.has("tableRow")) {
            var table = (ObjectNode) recorded.deepCopy();
            table.set("source", blockProvenance(recorded.path("source")));
            return table;
        }
        boolean merged = recorded.isArray() && !recorded.isEmpty() && recorded.get(0).isArray();
        if (!merged) return blockProvenance(recorded);
        var blocks = mapper.createArrayNode();
        recorded.forEach(block -> blocks.add(blockProvenance(block)));
        return blocks;
    }

    private JsonNode blockProvenance(JsonNode prov) {
        var locations = mapper.createArrayNode();
        for (JsonNode item : prov) locations.add(((ObjectNode) item.deepCopy()).without("charspan"));
        if (locations.isEmpty()) return mapper.nullNode();
        return locations.size() == 1 ? locations.get(0) : locations;
    }

    private static String resource(String name) throws IOException {
        try (InputStream input = ExtractionArtifactReaderTest.class.getResourceAsStream("/extraction-v1/" + name)) {
            if (input == null) throw new IOException("missing fixture " + name);
            return new String(input.readAllBytes(), StandardCharsets.UTF_8);
        }
    }
}
