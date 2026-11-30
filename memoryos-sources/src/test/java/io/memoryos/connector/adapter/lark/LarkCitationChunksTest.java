package io.memoryos.connector.adapter.lark;

import static org.junit.jupiter.api.Assertions.assertEquals;

import io.memoryos.connector.SourceInputDescriptor;
import io.memoryos.connector.SourceInputFormat;
import io.memoryos.document.DocumentContent;
import io.memoryos.document.application.StructuredDocumentChunker;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.text.Normalizer;
import java.util.Objects;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

/**
 * The passages the web tests of a Lark document's marks read are these readers' and the chunker's own output, so a
 * change to what a Lark passage reads like reaches those tests. When this fails after an intended change, regenerate
 * the committed file with {@code MEMORYOS_CITATION_FIXTURES_WRITE=true ./gradlew :memoryos-sources:test --tests
 * '*LarkCitationChunksTest'} and rerun {@code pnpm --dir web test:unit}.
 */
class LarkCitationChunksTest {
    private static final String URL = "https://example.larksuite.com/docx/docx-quy-che";
    private final ObjectMapper mapper = new ObjectMapper();

    @Test
    void committedPassagesAreWhatTheChunkerWritesForEachSnapshot() throws Exception {
        ObjectNode chunks = mapper.createObjectNode();
        put(chunks, "docx", document(resource("citation-docx-blocks")));
        put(chunks, "recordedDocx", document(resource("docx-blocks").path("data").path("items")));
        put(chunks, "sheet", sheet());
        String expected = mapper.writerWithDefaultPrettyPrinter().writeValueAsString(chunks) + "\n";
        Path committed = repositoryRoot().resolve("web/src/features/documents/lark-fixtures/chunks.json");
        if ("true".equals(System.getenv("MEMORYOS_CITATION_FIXTURES_WRITE"))) {
            Files.createDirectories(committed.getParent());
            Files.writeString(committed, expected);
        }
        assertEquals(expected, Files.readString(committed),
                "chunks.json is stale; rerun this test with MEMORYOS_CITATION_FIXTURES_WRITE=true");
    }

    private void put(ObjectNode chunks, String name, DocumentContent content) {
        var document = chunks.putObject(name);
        document.put("title", content.title()).put("mediaType", content.mediaType());
        var passages = document.putArray("passages");
        for (var chunk : new StructuredDocumentChunker(mapper).chunk(content.title(), content.structuredJson())) {
            passages.addObject().put("ordinal", chunk.ordinal()).put("content", chunk.content())
                    .put("provenanceJson", chunk.provenanceJson());
        }
    }

    /** A document in Lark's block format; its third paragraph is stored with combining marks, as a Mac pastes text. */
    private DocumentContent document(JsonNode blocks) throws Exception {
        ObjectNode snapshot = mapper.createObjectNode();
        snapshot.put("schema", RestLarkGateway.DOCX_SCHEMA);
        snapshot.put("documentId", "docx-quy-che");
        snapshot.set("blocks", blocks);
        snapshot.set("sheets", mapper.readTree(
                "{\"sheet-x_tab1\":{\"values\":[[\"Mục\",\"Đơn giá\"],[\"Thuê xe\",850000]],\"truncated\":false}}"));
        String json = mapper.writeValueAsString(snapshot);
        String paragraph = "Chi phí quản lý doanh nghiệp tăng 12% so với cùng kỳ.";
        byte[] bytes = json.replace(paragraph, Normalizer.normalize(paragraph, Normalizer.Form.NFD))
                .getBytes(StandardCharsets.UTF_8);
        return new LarkDocxSourceContentExtractor(mapper).extract(new ByteArrayInputStream(bytes), bytes.length,
                "ignored.json", new SourceInputDescriptor(SourceInputFormat.LARK_DOCX, "docx-quy-che", "1", URL));
    }

    private DocumentContent sheet() throws Exception {
        byte[] bytes = ("{\"schema\":\"" + RestLarkGateway.SHEET_SCHEMA + "\",\"spreadsheetToken\":\"sheet-bang-gia\","
                + "\"sheets\":[{\"sheetId\":\"1\",\"title\":\"Bảng giá\",\"truncated\":false,\"values\":["
                + "[\"Dịch vụ\",\"Mã số\",\"Đơn giá\",\"Ghi chú\"],"
                + "[\"Tư vấn triển khai\",\"VI.6\",\"1.234.567\",\"Báo giá theo yêu cầu của người mua\"],"
                + "[\"Đào tạo người dùng\",\"VI.7\",6500000,"
                + "[{\"text\":\"Xem \",\"type\":\"text\"},{\"text\":\"hợp đồng mẫu\",\"link\":\"https://example.com\",\"type\":\"url\"}]],"
                + "[\"" + Normalizer.normalize("Bảo trì hệ thống", Normalizer.Form.NFD) + "\",\"A\",\"11.234.567\",\"\"]]}]}")
                .getBytes(StandardCharsets.UTF_8);
        return new LarkSheetSourceContentExtractor(mapper).extract(new ByteArrayInputStream(bytes), bytes.length,
                "Bảng giá dịch vụ 2026.json",
                new SourceInputDescriptor(SourceInputFormat.LARK_SHEET, "sheet-bang-gia", "1", URL));
    }

    private JsonNode resource(String name) throws IOException {
        try (InputStream in = Objects.requireNonNull(
                LarkCitationChunksTest.class.getResourceAsStream("/lark/" + name + ".json"), name)) {
            return mapper.readTree(in.readAllBytes());
        }
    }

    private static Path repositoryRoot() {
        Path candidate = Path.of("").toAbsolutePath();
        while (candidate != null && !Files.exists(candidate.resolve("settings.gradle.kts"))) candidate = candidate.getParent();
        return Objects.requireNonNull(candidate, "repository root");
    }
}
