package io.memoryos.document.application;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import io.memoryos.document.DocumentChunk;
import io.memoryos.document.DocumentContentException;
import io.memoryos.document.ExtractedDocument;
import io.memoryos.document.application.StructuredDocumentChunker;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.ObjectMapper;

class StructuredDocumentChunkerTest {
    private final ObjectMapper mapper = new ObjectMapper();
    private final StructuredDocumentChunker chunker = new StructuredDocumentChunker(mapper);

    @Test
    void nativeTableIndexesValuesCoordinatesAndSheetWithoutExecutingFormulas() {
        var chunks = chunker.chunk("Báo cáo", """
                {"schema":"memoryos-extraction-v2","blocks":[{"index":0,"kind":"TABLE","text":"Doanh thu",
                  "sheetName":"Doanh thu","locations":[{"sheetIndex":1,"sheetName":"Doanh thu"}],"table":{"cells":[
                  {"row":0,"column":0,"text":"Chỉ tiêu"},
                  {"row":1,"column":0,"text":"Việt Nam"},
                  {"row":1,"column":1,"text":"90,5","formula":"SECRET_FORMULA()"}
                ]}}]}
                """);
        assertEquals(2, chunks.size());
        assertTrue(chunks.get(1).content().contains("[A2] Việt Nam"));
        assertTrue(chunks.get(1).content().contains("[B2] 90,5"));
        assertTrue(chunks.get(1).content().contains("Doanh thu"));
        assertTrue(chunks.stream().noneMatch(chunk -> chunk.content().contains("SECRET_FORMULA")));
        assertEquals(1, mapper.readTree(chunks.get(1).provenanceJson()).path("source").path("sheetIndex").asInt());
    }

    @Test
    void aPassageCarriesTheLocatedLinesOfTheBlocksItCitesBesideAnUnchangedProvenance() {
        String box = "\"coord_origin\":\"TOPLEFT\",\"frame_width\":1000.0,\"frame_height\":800.0";
        var chunks = chunker.chunk("Ảnh scan", """
                {"schema":"memoryos-extraction-v2","blocks":[
                  {"index":0,"kind":"HEADING","headingLevel":1,"text":"Quy định",
                   "locations":[{"page_no":1,"bbox":{"l":100,"t":40,"r":900,"b":80,%1$s}}]},
                  {"index":1,"kind":"PARAGRAPH","text":"Nghỉ phép năm được tính theo tháng.",
                   "locations":[{"page_no":1,"bbox":{"l":100,"t":100,"r":900,"b":200,%1$s}}]},
                  {"index":2,"kind":"PARAGRAPH","text":"Nghỉ ốm cần giấy của bác sĩ.",
                   "locations":[{"page_no":1,"bbox":{"l":100,"t":220,"r":900,"b":300,%1$s}}]},
                  {"index":3,"kind":"TABLE","text":"","locations":[{"page_no":1}],"table":{"cells":[
                    {"row":0,"column":0,"text":"Loại"},{"row":1,"column":0,"text":"Phép năm"}]}}],
                 "lines":[
                  {"block":0,"page_no":1,"text":"Quy định","bbox":{"l":110,"t":45,"r":400,"b":75,%1$s,
                   "polygon":[[110,45],[400,45],[400,75],[110,75]]}},
                  {"block":1,"page_no":1,"text":"Nghỉ phép năm được tính","bbox":{"l":110,"t":110,"r":800,"b":150,%1$s,
                   "polygon":[[110,110],[800,110],[800,150],[110,150]]}},
                  {"block":1,"page_no":1,"text":"theo tháng.","bbox":{"l":110,"t":155,"r":400,"b":195,%1$s,
                   "polygon":[[110,155],[400,155],[400,195],[110,195]]}},
                  {"block":2,"page_no":1,"text":"Nghỉ ốm cần giấy của bác sĩ.","bbox":{"l":110,"t":230,"r":800,"b":290,%1$s,
                   "polygon":[[110,230],[800,230],[800,290],[110,290]]}}]}
                """.formatted(box));

        // The heading opens the passage with the two paragraphs, so it carries the three blocks' lines in block order.
        var passage = chunks.getFirst();
        assertEquals(List.of("Quy định", "Nghỉ phép năm được tính", "theo tháng.", "Nghỉ ốm cần giấy của bác sĩ."),
                texts(passage.linesJson()));
        var first = mapper.readTree(passage.linesJson()).get(1);
        assertEquals(1, first.path("page_no").asInt());
        assertEquals("TOPLEFT", first.path("bbox").path("coord_origin").asString());
        assertEquals(4, first.path("bbox").path("polygon").size());
        assertTrue(first.path("block").isMissingNode());
        // The provenance a citation carries is what it was without lines.
        assertTrue(mapper.readTree(passage.provenanceJson()).get(0).path("lines").isMissingNode());
        assertTrue(chunks.stream().filter(chunk -> chunk.content().contains("Phép năm"))
                .allMatch(chunk -> chunk.linesJson() == null), "a table the OCR located no line in carries none");
    }

    @Test
    void theRowsOfAScannedTableAreOnePassageThatCarriesTheTablesLines() {
        String box = "\"coord_origin\":\"TOPLEFT\",\"frame_width\":1000.0,\"frame_height\":800.0";
        var chunks = chunker.chunk("Báo cáo tài chính năm 2023.pdf", """
                {"schema":"memoryos-extraction-v2","blocks":[
                  {"index":0,"kind":"HEADING","headingLevel":1,"text":"BẢNG CÂN ĐỐI KẾ TOÁN"},
                  {"index":1,"kind":"TABLE","text":"","locations":[{"page_no":7,"bbox":{"l":50,"t":100,"r":950,"b":500,%1$s}}],
                   "table":{"cells":[
                    {"row":0,"column":0,"text":"TÀI SẢN","columnHeader":true},
                    {"row":0,"column":1,"text":"Mã số","columnHeader":true},
                    {"row":1,"column":0,"text":"Nguyên giá"},{"row":1,"column":1,"text":"228"},
                    {"row":2,"column":0,"text":"Giá trị hao mòn lũy kế"},{"row":2,"column":1,"text":"229"}]}}],
                 "lines":[
                  {"block":1,"page_no":7,"text":"Nguyên giá","bbox":{"l":60,"t":150,"r":300,"b":180,%1$s,
                   "polygon":[[60,150],[300,150],[300,180],[60,180]]}},
                  {"block":1,"page_no":7,"text":"Giá trị hao mòn lũy kế","bbox":{"l":60,"t":190,"r":400,"b":220,%1$s,
                   "polygon":[[60,190],[400,190],[400,220],[60,220]]}}]}
                """.formatted(box));

        var table = chunks.stream().filter(chunk -> chunk.blockIndex() == 1).toList();
        // One row a passage made each row a passage of a title and two numbers, which the title alone matched best.
        assertEquals(1, table.size());
        assertTrue(table.getFirst().content().endsWith(
                "TÀI SẢN: Nguyên giá\nMã số: 228\n\nTÀI SẢN: Giá trị hao mòn lũy kế\nMã số: 229"), table.getFirst().content());
        var location = mapper.readTree(table.getFirst().provenanceJson());
        assertEquals(1, location.path("tableRow").asInt());
        assertEquals(2, location.path("tableRowEnd").asInt());
        assertEquals(7, location.path("source").path("page_no").asInt());
        // The table's lines let the reader of the scan mark the line that holds the question, not the whole table.
        assertEquals(List.of("Nguyên giá", "Giá trị hao mòn lũy kế"), texts(table.getFirst().linesJson()));
    }

    @Test
    void aPageTableFillsEachPassageToTheBoundAndAWorkbookKeepsOneRowAPassage() {
        var root = mapper.createObjectNode().put("schema", ExtractedDocument.SCHEMA);
        var blocks = root.putArray("blocks");
        var page = blocks.addObject().put("index", 0).put("kind", "TABLE");
        page.putArray("locations").addObject().put("page_no", 3);
        var sheet = blocks.addObject().put("index", 1).put("kind", "TABLE").put("sheetName", "Số liệu");
        sheet.putArray("locations").addObject().put("sheetIndex", 0).put("sheetName", "Số liệu");
        for (var block : List.of(page, sheet)) {
            var cells = block.putObject("table").putArray("cells");
            cells.addObject().put("text", "Chỉ tiêu").put("columnHeader", true).put("row", 0).put("column", 0);
            cells.addObject().put("text", "Giá trị").put("columnHeader", true).put("row", 0).put("column", 1);
            for (int row = 1; row <= 200; row++) {
                cells.addObject().put("text", "Khoản mục số " + row).put("row", row).put("column", 0);
                cells.addObject().put("text", row + ".000.000").put("row", row).put("column", 1);
            }
        }

        var chunks = chunker.chunk("Bảng dài", mapper.writeValueAsString(root));

        var paged = chunks.stream().filter(chunk -> chunk.blockIndex() == 0).toList();
        assertTrue(paged.size() > 1 && paged.size() < 20, "rows fill passages to the bound: " + paged.size());
        assertTrue(paged.stream().allMatch(chunk -> chunk.tokenCount() <= StructuredDocumentChunker.MAX_TOKENS));
        // Passages follow one another without a gap or an overlap, and every row is read once.
        int next = 1;
        for (var chunk : paged) {
            var location = mapper.readTree(chunk.provenanceJson());
            assertEquals(next, location.path("tableRow").asInt());
            next = location.path("tableRowEnd").asInt(location.path("tableRow").asInt()) + 1;
        }
        assertEquals(201, next);
        // A workbook row is located by its own number, so it stays a passage of its own.
        assertEquals(200, chunks.stream().filter(chunk -> chunk.blockIndex() == 1).count());
    }

    private List<String> texts(String linesJson) {
        var texts = new ArrayList<String>();
        mapper.readTree(linesJson).forEach(line -> texts.add(line.path("text").asString()));
        return texts;
    }

    @Test
    void nativeDocumentTableReadsNestedCellBlocks() {
        var chunks = chunker.chunk("Tài liệu", """
                {"schema":"memoryos-extraction-v2","blocks":[{"index":0,"kind":"TABLE","text":"","table":{"cells":[
                  {"row":0,"column":0,"text":"","blocks":[{"index":0,"kind":"PARAGRAPH","text":"Nội dung trong ô"}]}
                ]}}]}
                """);
        assertTrue(chunks.getFirst().content().contains("[A1] Nội dung trong ô"));
    }

    @Test
    void bodyIsThePassageWithoutTheHeaderTheChunkerWrites() {
        var chunks = chunker.chunk("Chính sách công tác", """
                {"schema":"memoryos-extraction-v2","blocks":[
                  {"index":0,"kind":"PARAGRAPH","text":"Áp dụng cho mọi nhân viên."},
                  {"index":1,"kind":"HEADING","headingLevel":1,"text":"Thanh toán"},
                  {"index":2,"kind":"PARAGRAPH","text":"Nộp hóa đơn trong vòng 07 ngày."}]}
                """);
        var bodies = chunks.stream().map(chunk -> DocumentChunk.body(chunk.content())).toList();
        assertTrue(bodies.contains("Áp dụng cho mọi nhân viên."), bodies.toString());
        // The heading is in the Section: line and in the body of the passage it opens.
        assertTrue(bodies.contains("Thanh toán\n\nNộp hóa đơn trong vòng 07 ngày."), bodies.toString());
        assertTrue(bodies.stream().noneMatch(body -> body.startsWith("Title: ") || body.startsWith("Section: ")),
                bodies.toString());
        assertEquals("No header here", DocumentChunk.body("No header here"));
    }

    @Test
    void preservesVietnameseSectionAndRealPageLocation() {
        var chunks = chunker.chunk("Chính sách công tác", """
                {"schema":"memoryos-extraction-v2","blocks":[
                  {"index":0,"kind":"HEADING","headingLevel":1,"text":"Thanh toán"},
                  {"index":1,"kind":"PARAGRAPH","text":"Nộp hóa đơn trong vòng 07 ngày.",
                   "locations":[{"page_no":3,"bbox":{"l":12.5,"t":20.0,"r":300.0,"b":40.0,"coord_origin":"TOPLEFT"}}]}]}
                """);
        assertEquals(1, chunks.size());
        var passage = chunks.getFirst();
        assertTrue(passage.content().contains("Chính sách công tác"));
        assertTrue(passage.content().contains("Thanh toán"));
        assertTrue(passage.content().contains("07 ngày"));
        var location = mapper.readTree(passage.provenanceJson());
        assertEquals(3, location.path("page_no").asInt());
        assertEquals(12.5, location.path("bbox").path("l").asDouble());
        assertEquals("TOPLEFT", location.path("bbox").path("coord_origin").asString());
        // The passage starts at its heading; a heading without a location adds none to its provenance.
        assertEquals(0, passage.blockIndex());
        assertEquals(chunks, chunker.chunk("Chính sách công tác", """
                {"schema":"memoryos-extraction-v2","blocks":[
                  {"index":0,"kind":"HEADING","headingLevel":1,"text":"Thanh toán"},
                  {"index":1,"kind":"PARAGRAPH","text":"Nộp hóa đơn trong vòng 07 ngày.",
                   "locations":[{"page_no":3,"bbox":{"l":12.5,"t":20.0,"r":300.0,"b":40.0,"coord_origin":"TOPLEFT"}}]}]}
                """));
    }

    @Test
    void aBoxKeepsTheFrameItIsMeasuredInAndAnUnframedBoxIsWrittenAsBefore() {
        var chunks = chunker.chunk("Hóa đơn", """
                {"schema":"memoryos-extraction-v2","blocks":[
                  {"index":0,"kind":"PARAGRAPH","text":"Ảnh chụp",
                   "locations":[{"page_no":1,"bbox":{"l":158.0,"t":286.0,"r":1520.0,"b":876.0,"coord_origin":"TOPLEFT",
                     "frame_width":1685.0,"frame_height":1191.0}}]},
                  {"index":1,"kind":"TABLE","text":"","table":{"cells":[]}},
                  {"index":2,"kind":"PARAGRAPH","text":"Trang PDF",
                   "locations":[{"page_no":2,"bbox":{"l":12.5,"t":20.0,"r":300.0,"b":40.0,"coord_origin":"BOTTOMLEFT"}}]}]}
                """);

        assertEquals("{\"page_no\":1,\"bbox\":{\"l\":158.0,\"t\":286.0,\"r\":1520.0,\"b\":876.0,\"coord_origin\":\"TOPLEFT\","
                + "\"frame_width\":1685.0,\"frame_height\":1191.0}}", chunks.get(0).provenanceJson());
        assertEquals("{\"page_no\":2,\"bbox\":{\"l\":12.5,\"t\":20.0,\"r\":300.0,\"b\":40.0,\"coord_origin\":\"BOTTOMLEFT\"}}",
                chunks.get(1).provenanceJson());
    }

    @Test
    void aBoxKeepsItsOutlineAndABoxWithoutOneIsWrittenAsBefore() {
        var chunks = chunker.chunk("Ảnh nghiêng", """
                {"schema":"memoryos-extraction-v2","blocks":[
                  {"index":0,"kind":"PARAGRAPH","text":"Dòng chéo",
                   "locations":[{"page_no":1,"bbox":{"l":100.0,"t":100.0,"r":700.0,"b":400.0,"coord_origin":"TOPLEFT",
                     "frame_width":1000.0,"frame_height":800.0,
                     "polygon":[[100.0,340.0],[650.0,100.0],[700.0,160.0],[150.0,400.0]]}}]},
                  {"index":1,"kind":"TABLE","text":"","table":{"cells":[]}},
                  {"index":2,"kind":"PARAGRAPH","text":"Đoạn thẳng",
                   "locations":[{"page_no":1,"bbox":{"l":100.0,"t":720.0,"r":900.0,"b":790.0,"coord_origin":"TOPLEFT",
                     "frame_width":1000.0,"frame_height":800.0}}]}]}
                """);

        assertEquals("{\"page_no\":1,\"bbox\":{\"l\":100.0,\"t\":100.0,\"r\":700.0,\"b\":400.0,\"coord_origin\":\"TOPLEFT\","
                + "\"frame_width\":1000.0,\"frame_height\":800.0,"
                + "\"polygon\":[[100.0,340.0],[650.0,100.0],[700.0,160.0],[150.0,400.0]]}}", chunks.get(0).provenanceJson());
        assertEquals("{\"page_no\":1,\"bbox\":{\"l\":100.0,\"t\":720.0,\"r\":900.0,\"b\":790.0,\"coord_origin\":\"TOPLEFT\","
                + "\"frame_width\":1000.0,\"frame_height\":800.0}}", chunks.get(1).provenanceJson());
    }

    @Test
    void tableKeepsHeadersNumbersAndRowLocation() {
        var chunks = chunker.chunk("Báo cáo KPI", """
                {"schema":"memoryos-extraction-v2","blocks":[{"index":4,"kind":"TABLE","text":"","table":{
                  "cells":[
                    {"text":"Chỉ tiêu","columnHeader":true,"row":0,"column":0},
                    {"text":"Quý II (%)","columnHeader":true,"row":0,"column":1},
                    {"text":"Hoàn thành kế hoạch","rowHeader":true,"row":1,"column":0},
                    {"text":"90,5","row":1,"column":1}
                  ]}}]}
                """);
        assertEquals(1, chunks.size());
        assertTrue(chunks.getFirst().content().contains("Chỉ tiêu: Hoàn thành kế hoạch"));
        assertTrue(chunks.getFirst().content().contains("Quý II (%): 90,5"));
        assertEquals(1, mapper.readTree(chunks.getFirst().provenanceJson()).path("tableRow").asInt());
    }

    @Test
    void tableExpandsMergedColumnHeadersAndRepeatedRowHeaders() {
        var chunks = chunker.chunk("Báo cáo tài chính", """
                {"schema":"memoryos-extraction-v2","blocks":[{"index":7,"kind":"TABLE","text":"","table":{
                  "cells":[
                    {"text":"Chỉ tiêu","columnHeader":true,"row":0,"column":0},
                    {"text":"Kết quả","columnHeader":true,"row":0,"column":1,"columnSpan":2},
                    {"text":"Doanh thu","columnHeader":true,"row":1,"column":1},
                    {"text":"Chi phí","columnHeader":true,"row":1,"column":2},
                    {"text":"Miền Bắc","rowHeader":true,"row":2,"rowSpan":2,"column":0},
                    {"text":"120 tỷ","row":2,"column":1},
                    {"text":"80 tỷ","row":2,"column":2},
                    {"text":"130 tỷ","row":3,"column":1},
                    {"text":"75 tỷ","row":3,"column":2}
                  ]}}]}
                """);

        assertEquals(2, chunks.size());
        assertTrue(chunks.getFirst().content().contains("Row: Miền Bắc"));
        assertTrue(chunks.get(0).content().contains("Kết quả / Doanh thu: 120 tỷ"));
        assertTrue(chunks.get(0).content().contains("Kết quả / Chi phí: 80 tỷ"));
        assertTrue(chunks.get(1).content().contains("Row: Miền Bắc"));
        assertTrue(chunks.get(1).content().contains("Kết quả / Doanh thu: 130 tỷ"));
        assertEquals(2, mapper.readTree(chunks.get(0).provenanceJson()).path("tableRow").asInt());
        assertEquals(3, mapper.readTree(chunks.get(1).provenanceJson()).path("tableRow").asInt());
    }

    @Test
    void aBlankHeaderOrValueAddsNoEmptyLabel() {
        // PaddleOCR-VL shape: a blank corner over the item column, a two-row header, an empty provision.
        var chunks = chunker.chunk("HUT Q1 2026", """
                {"schema":"memoryos-extraction-v2","blocks":[
                  {"index":0,"kind":"HEADING","headingLevel":2,"text":"BÁO CÁO TÌNH HÌNH TÀI CHÍNH"},
                  {"index":1,"kind":"TABLE","text":"","table":{"cells":[
                    {"text":"","row":0,"column":0},
                    {"text":"Số cuối kỳ","columnHeader":true,"row":0,"column":1,"columnSpan":2},
                    {"text":"","row":1,"column":0},
                    {"text":"Giá gốc","columnHeader":true,"row":1,"column":1},
                    {"text":"Dự phòng","columnHeader":true,"row":1,"column":2},
                    {"text":"Tiền mặt","row":2,"column":0},
                    {"text":"37.200.070.561","row":2,"column":1},
                    {"text":"","row":2,"column":2}
                  ]}}]}
                """);

        var row = chunks.stream().filter(chunk -> chunk.content().contains("Tiền mặt")).findFirst().orElseThrow();
        assertTrue(row.content().endsWith("Section: BÁO CÁO TÌNH HÌNH TÀI CHÍNH\nBÁO CÁO TÌNH HÌNH TÀI CHÍNH\n\nColumn 1: Tiền mặt\nSố cuối kỳ / Giá gốc: 37.200.070.561"),
                row.content());
        assertTrue(chunks.stream().noneMatch(chunk -> chunk.content().contains(": \n") || chunk.content().endsWith(": ")
                || chunk.content().contains("Column 1: \n")));
    }

    @Test
    void wideTableRowsRemainBoundedAndKeepEveryValue() {
        var root = mapper.createObjectNode().put("schema", ExtractedDocument.SCHEMA);
        var blocks = root.putArray("blocks");
        var block = blocks.addObject().put("index", 9).put("kind", "TABLE");
        var cells = block.putObject("table").putArray("cells");
        for (int column = 0; column < 80; column++) {
            cells.addObject().put("text", "Cột " + column).put("columnHeader", true)
                    .put("row", 0).put("column", column);
            cells.addObject().put("text", "Giá trị " + column + " — " + "dữ liệu ".repeat(20))
                    .put("row", 1).put("column", column);
        }

        var chunks = chunker.chunk("Bảng rộng", mapper.writeValueAsString(root));

        assertTrue(chunks.size() > 1);
        assertTrue(chunks.stream().allMatch(chunk -> chunk.tokenCount() <= StructuredDocumentChunker.MAX_TOKENS));
        String combined = chunks.stream().map(DocumentChunk::content).reduce("", (left, right) -> left + "\n" + right);
        for (int column = 0; column < 80; column++) {
            assertTrue(combined.contains("Cột " + column + ": Giá trị " + column));
        }
        assertTrue(chunks.stream().allMatch(chunk ->
                mapper.readTree(chunk.provenanceJson()).path("tableRow").asInt() == 1));
    }

    @Test
    void rejectsOversizedTableSpans() {
        assertThrows(IllegalArgumentException.class, () -> chunker.chunk("Bảng lỗi", """
                {"schema":"memoryos-extraction-v2","blocks":[{"index":0,"kind":"TABLE","text":"","table":{"cells":[
                  {"text":"Quá rộng","columnHeader":true,"row":0,"column":0,"columnSpan":2049}
                ]}}]}
                """));
    }

    @Test
    void boundsLongUnicodePassagesWithoutLosingTheLastFact() {
        String text = "Nhân viên được hoàn trả chi phí đi công tác 🚗. ".repeat(400) + "Mã kết thúc: CT-2026-999.";
        String json = mapper.writeValueAsString(Map.of("schema", ExtractedDocument.SCHEMA, "blocks",
                List.of(Map.of("kind", "PARAGRAPH", "text", text, "index", 0))));
        var chunks = chunker.chunk("Quy định", json);
        assertTrue(chunks.size() > 1);
        assertTrue(chunks.stream().allMatch(c -> c.tokenCount() <= 768));
        assertTrue(chunks.getLast().content().contains("CT-2026-999"));
        assertTrue(chunks.stream().noneMatch(c -> c.content().contains("\uFFFD")));
    }

    @Test
    void rejectsUnsupportedAndEmptyArtifacts() {
        assertThrows(IllegalArgumentException.class, () -> chunker.chunk("A", "{\"schema\":\"other\",\"blocks\":[]}"));
        assertThrows(IllegalArgumentException.class, () -> chunker.chunk("A", "{\"schema\":\"memoryos-extraction-v2\",\"blocks\":[]}"));
    }

    @Test
    void mergesAdjacentParagraphsIntoOneChunk() {
        var blocks = new ArrayList<Map<String, Object>>();
        for (int i = 0; i < 40; i++) {
            blocks.add(Map.of("kind", "PARAGRAPH", "index", i, "text", "Dòng số " + i + " của báo cáo.",
                    "locations", List.of(Map.of("page_no", i + 1))));
        }
        var chunks = chunker.chunk("Báo cáo", mapper.writeValueAsString(
                Map.of("schema", ExtractedDocument.SCHEMA, "blocks", blocks)));
        assertEquals(1, chunks.size());
        var chunk = chunks.getFirst();
        assertTrue(chunk.content().contains("Dòng số 0"));
        assertTrue(chunk.content().contains("Dòng số 39"));
        assertEquals(0, chunk.blockIndex());
        // Merged provenance lists every source location, not just the first block's.
        assertEquals(40, mapper.readTree(chunk.provenanceJson()).size());
    }

    @Test
    void aHeadingFlushesTheMergeSoSectionsNeverMix() {
        var chunks = chunker.chunk("Báo cáo", """
                {"schema":"memoryos-extraction-v2","blocks":[
                  {"index":0,"kind":"PARAGRAPH","text":"Đoạn mở đầu."},
                  {"index":1,"kind":"HEADING","headingLevel":1,"text":"Kết quả kinh doanh"},
                  {"index":2,"kind":"PARAGRAPH","text":"Doanh thu tăng."}]}
                """);
        assertEquals(2, chunks.size());
        assertTrue(chunks.get(0).content().contains("Đoạn mở đầu"));
        assertTrue(chunks.get(0).content().contains("Section") == false);
        assertEquals("Title: Báo cáo\nSection: Kết quả kinh doanh\nKết quả kinh doanh\n\nDoanh thu tăng.",
                chunks.get(1).content());
    }

    @Test
    void aHeadingOpensTheTextOfThePassageUnderItAndIsNeverAChunkOfItsOwn() {
        var chunks = chunker.chunk("Báo cáo", """
                {"schema":"memoryos-extraction-v2","blocks":[
                  {"index":0,"kind":"HEADING","headingLevel":1,"text":"Hoạt động"},
                  {"index":1,"kind":"PARAGRAPH","text":"Ban Kiểm soát họp bốn lần."},
                  {"index":2,"kind":"HEADING","headingLevel":2,"text":"Kết quả"},
                  {"index":3,"kind":"TABLE","text":"","table":{"cells":[{"row":0,"column":0,"text":"Doanh thu"}]}},
                  {"index":4,"kind":"HEADING","headingLevel":1,"text":"Kiến nghị"},
                  {"index":5,"kind":"PARAGRAPH","text":"Tối ưu tồn kho."}]}
                """);

        assertEquals(List.of(
                "Title: Báo cáo\nSection: Hoạt động\nHoạt động\n\nBan Kiểm soát họp bốn lần.",
                "Title: Báo cáo\nSection: Hoạt động > Kết quả\nKết quả\n\n[A1] Doanh thu",
                "Title: Báo cáo\nSection: Kiến nghị\nKiến nghị\n\nTối ưu tồn kho."),
                chunks.stream().map(DocumentChunk::content).toList());
        // A text passage starts at its heading; a table's passages keep the table's block.
        assertEquals(List.of(0, 3, 4), chunks.stream().map(DocumentChunk::blockIndex).toList());
    }

    @Test
    void aBareHeadingIsGluedForwardIntoTheNextHeadingOfItsLevel() {
        // svc-bc-bks-2025.pdf as Docling reads it: every section header at level 1, so "III." has no
        // body before "1.", and only gluing keeps "III." in the Section: line of what follows it.
        var chunks = chunker.chunk("svc-bc-bks-2025.pdf", """
                {"schema":"memoryos-extraction-v2","blocks":[
                  {"index":45,"kind":"HEADING","headingLevel":1,"text":"III. Ý KIẾN VỀ TÌNH HÌNH HOẠT ĐỘNG"},
                  {"index":46,"kind":"HEADING","headingLevel":1,"text":"1. Kết quả kinh doanh hợp nhất"},
                  {"index":47,"kind":"PARAGRAPH","text":"Doanh thu đạt 94% kế hoạch."},
                  {"index":50,"kind":"IMAGE","text":""},
                  {"index":51,"kind":"TABLE","text":"","table":{"cells":[{"row":0,"column":0,"text":"Cổ tức 5%"}]}},
                  {"index":55,"kind":"HEADING","headingLevel":1,"text":"2. Tình hình tài chính"},
                  {"index":56,"kind":"PARAGRAPH","text":"Báo cáo tài chính được kiểm toán."}]}
                """);

        String glued = "Section: III. Ý KIẾN VỀ TÌNH HÌNH HOẠT ĐỘNG > 1. Kết quả kinh doanh hợp nhất\n";
        assertEquals(List.of(
                "Title: svc-bc-bks-2025.pdf\n" + glued
                        + "III. Ý KIẾN VỀ TÌNH HÌNH HOẠT ĐỘNG\n\n1. Kết quả kinh doanh hợp nhất\n\nDoanh thu đạt 94% kế hoạch.",
                // The headings opened the passage before; the table under them does not repeat them.
                "Title: svc-bc-bks-2025.pdf\n" + glued + "[A1] Cổ tức 5%",
                // "1." had a body, so its sibling "2." takes its place and the trail it was glued to.
                "Title: svc-bc-bks-2025.pdf\nSection: 2. Tình hình tài chính\n2. Tình hình tài chính\n\n"
                        + "Báo cáo tài chính được kiểm toán."),
                chunks.stream().map(DocumentChunk::content).toList());
        assertEquals(List.of("III. Ý KIẾN VỀ TÌNH HÌNH HOẠT ĐỘNG", "1. Kết quả kinh doanh hợp nhất"),
                chunks.getFirst().headings());
    }

    @Test
    void aGluedHeadingKeepsItsDeeperChildrenAndAShallowerHeadingClosesABareOne() {
        var chunks = chunker.chunk("Báo cáo", """
                {"schema":"memoryos-extraction-v2","blocks":[
                  {"index":0,"kind":"HEADING","headingLevel":1,"text":"Báo cáo tài chính"},
                  {"index":1,"kind":"HEADING","headingLevel":1,"text":"Bảng cân đối"},
                  {"index":2,"kind":"HEADING","headingLevel":2,"text":"Tiền"},
                  {"index":3,"kind":"PARAGRAPH","text":"Tiền gửi ngân hàng."},
                  {"index":4,"kind":"HEADING","headingLevel":3,"text":"Ghi chú trống"},
                  {"index":5,"kind":"HEADING","headingLevel":2,"text":"Phải thu"},
                  {"index":6,"kind":"PARAGRAPH","text":"Phải thu khách hàng."}]}
                """);

        assertEquals(List.of(
                List.of("Báo cáo tài chính", "Bảng cân đối", "Tiền"),
                List.of("Báo cáo tài chính", "Bảng cân đối", "Phải thu")),
                chunks.stream().map(DocumentChunk::headings).toList());
        // Bare headings open the next passage in document order, a closed one too, each once.
        assertEquals(List.of("Báo cáo tài chính\n\nBảng cân đối\n\nTiền\n\nTiền gửi ngân hàng.",
                "Ghi chú trống\n\nPhải thu\n\nPhải thu khách hàng."),
                chunks.stream().map(chunk -> DocumentChunk.body(chunk.content())).toList());
    }

    @Test
    void siblingHeadingsReplaceEachOtherAtWhateverLevelTheTrailStarts() {
        var chunks = chunker.chunk("Ghi chú", """
                {"schema":"memoryos-extraction-v2","blocks":[
                  {"index":0,"kind":"HEADING","headingLevel":2,"text":"Thứ hai"},
                  {"index":1,"kind":"PARAGRAPH","text":"Họp giao ban."},
                  {"index":2,"kind":"HEADING","headingLevel":2,"text":"Thứ ba"},
                  {"index":3,"kind":"PARAGRAPH","text":"Duyệt ngân sách."}]}
                """);

        assertEquals(List.of(List.of("Thứ hai"), List.of("Thứ ba")),
                chunks.stream().map(DocumentChunk::headings).toList());
    }

    @Test
    void aTrailOfBareHeadingsStopsAtEight() {
        var blocks = new ArrayList<Map<String, Object>>();
        for (int i = 0; i < 12; i++) blocks.add(Map.of("kind", "HEADING", "index", i, "headingLevel", 1, "text", "Mục " + i));
        blocks.add(Map.of("kind", "PARAGRAPH", "index", 12, "text", "Nội dung."));
        var chunks = chunker.chunk("Báo cáo", mapper.writeValueAsString(
                Map.of("schema", ExtractedDocument.SCHEMA, "blocks", blocks)));

        assertEquals(List.of("Mục 0", "Mục 1", "Mục 2", "Mục 3", "Mục 4", "Mục 5", "Mục 6", "Mục 11"),
                chunks.getFirst().headings());
    }

    @Test
    void aDocumentOfHeadingsAloneIsOnePassageOfThemAll() {
        var chunks = chunker.chunk("Bìa", """
                {"schema":"memoryos-extraction-v2","blocks":[
                  {"index":0,"kind":"HEADING","headingLevel":1,"text":"Savico"},
                  {"index":1,"kind":"IMAGE","text":""},
                  {"index":2,"kind":"HEADING","headingLevel":1,"text":"Báo cáo thường niên 2025",
                   "locations":[{"page_no":1,"bbox":{"l":10.0,"t":20.0,"r":300.0,"b":60.0,"coord_origin":"TOPLEFT"}}]}]}
                """);

        assertEquals(1, chunks.size());
        var chunk = chunks.getFirst();
        assertEquals("Title: Bìa\nSection: Savico > Báo cáo thường niên 2025\nSavico\n\nBáo cáo thường niên 2025",
                chunk.content());
        assertEquals(0, chunk.blockIndex());
        assertEquals(1, mapper.readTree(chunk.provenanceJson()).path("page_no").asInt());
    }

    @Test
    void trailingHeadingsCloseTheDocumentAsAPassageOfTheirOwn() {
        // Haystack's MarkdownHeaderSplitter keeps trailing headers as a last chunk rather than drop them.
        var chunks = chunker.chunk("Biên bản", """
                {"schema":"memoryos-extraction-v2","blocks":[
                  {"index":0,"kind":"HEADING","headingLevel":1,"text":"Nội dung"},
                  {"index":1,"kind":"PARAGRAPH","text":"Đại hội thông qua chương trình."},
                  {"index":2,"kind":"HEADING","headingLevel":1,"text":"Phụ lục"},
                  {"index":3,"kind":"TABLE","text":"","table":{"cells":[]}},
                  {"index":4,"kind":"HEADING","headingLevel":2,"text":"Danh sách cổ đông",
                   "locations":[{"page_no":4,"bbox":{"l":10.0,"t":20.0,"r":300.0,"b":60.0,"coord_origin":"TOPLEFT"}}]}]}
                """);

        assertEquals(List.of("Nội dung\n\nĐại hội thông qua chương trình.", "Phụ lục\n\nDanh sách cổ đông"),
                chunks.stream().map(chunk -> DocumentChunk.body(chunk.content())).toList());
        assertEquals(List.of("Phụ lục", "Danh sách cổ đông"), chunks.getLast().headings());
        assertEquals(2, chunks.getLast().blockIndex());
        assertEquals(4, mapper.readTree(chunks.getLast().provenanceJson()).path("page_no").asInt());
    }

    @Test
    void onlyThePassageAHeadingOpensCarriesItAndItsTokensCountTowardTheBound() {
        String text = "Cổ đông biểu quyết thông qua từng nội dung của chương trình đại hội. ".repeat(120);
        var chunks = chunker.chunk("Biên bản", mapper.writeValueAsString(Map.of("schema", ExtractedDocument.SCHEMA,
                "blocks", List.of(
                        Map.of("kind", "HEADING", "index", 0, "headingLevel", 1,
                                "text", "6. Giới thiệu và thông qua Chương trình của Đại Hội"),
                        Map.of("kind", "PARAGRAPH", "index", 1, "text", text)))));

        assertTrue(chunks.size() > 1);
        assertTrue(chunks.stream().allMatch(chunk -> chunk.tokenCount() <= StructuredDocumentChunker.MAX_TOKENS));
        var bodies = chunks.stream().map(chunk -> DocumentChunk.body(chunk.content())).toList();
        assertTrue(bodies.getFirst().startsWith("6. Giới thiệu và thông qua Chương trình của Đại Hội\n\nCổ đông"));
        assertTrue(bodies.stream().skip(1).noneMatch(body -> body.contains("Giới thiệu")), bodies.toString());
        // Every continuation keeps the heading as its section.
        assertTrue(chunks.stream().allMatch(chunk -> chunk.content().contains(
                "\nSection: 6. Giới thiệu và thông qua Chương trình của Đại Hội\n")));
    }

    @Test
    void aHeadingLongerThanAPassageSplitsWithinTheBound() {
        String heading = "Điều khoản chuyển tiếp áp dụng cho toàn bộ các đơn vị thành viên ".repeat(80).strip();
        var chunks = chunker.chunk("Quy chế", mapper.writeValueAsString(Map.of("schema", ExtractedDocument.SCHEMA,
                "blocks", List.of(
                        Map.of("kind", "HEADING", "index", 0, "headingLevel", 1, "text", heading),
                        Map.of("kind", "PARAGRAPH", "index", 1, "text", "Hiệu lực từ ngày ký."),
                        Map.of("kind", "HEADING", "index", 2, "headingLevel", 1, "text", heading),
                        Map.of("kind", "TABLE", "index", 3, "text", "", "locations", List.of(Map.of("page_no", 2)),
                                "table", Map.of("cells", List.of(Map.of("row", 0, "column", 0, "text", "Mã CT-9"))))))));

        assertTrue(chunks.stream().allMatch(chunk -> chunk.tokenCount() <= StructuredDocumentChunker.MAX_TOKENS));
        String bodies = chunks.stream().map(chunk -> DocumentChunk.body(chunk.content())).reduce("", String::concat);
        assertTrue(bodies.contains("Hiệu lực từ ngày ký."));
        assertTrue(bodies.contains("[A1] Mã CT-9"));
        assertTrue(chunks.stream().filter(chunk -> chunk.blockIndex() == 3).allMatch(chunk ->
                mapper.readTree(chunk.provenanceJson()).path("tableRow").asInt() == 0));
    }

    @Test
    void aHeadingOpensTheFirstPassageOfATableWithItsLocationAndLines() {
        String box = "\"coord_origin\":\"TOPLEFT\",\"frame_width\":1000.0,\"frame_height\":800.0";
        var root = mapper.createObjectNode().put("schema", ExtractedDocument.SCHEMA);
        var blocks = root.putArray("blocks");
        blocks.add(mapper.readTree("""
                {"index":0,"kind":"HEADING","headingLevel":2,"text":"2.2. Phiếu Lấy Ý Kiến không hợp lệ:",
                 "locations":[{"page_no":3,"bbox":{"l":50,"t":40,"r":600,"b":70,%s}}]}""".formatted(box)));
        var table = blocks.addObject().put("index", 1).put("kind", "TABLE").put("text", "");
        table.putArray("locations").add(mapper.readTree("{\"page_no\":3,\"bbox\":{\"l\":50,\"t\":100,\"r\":950,\"b\":700,%s}}"
                .formatted(box)));
        var cells = table.putObject("table").putArray("cells");
        cells.addObject().put("text", "Cổ đông").put("columnHeader", true).put("row", 0).put("column", 0);
        cells.addObject().put("text", "Số phiếu").put("columnHeader", true).put("row", 0).put("column", 1);
        for (int row = 1; row <= 200; row++) {
            cells.addObject().put("text", "Cổ đông số " + row).put("row", row).put("column", 0);
            cells.addObject().put("text", row + ".000").put("row", row).put("column", 1);
        }
        var lines = root.putArray("lines");
        lines.add(mapper.readTree("""
                {"block":0,"page_no":3,"text":"2.2. Phiếu Lấy Ý Kiến không hợp lệ:","bbox":{"l":55,"t":45,"r":590,"b":65,%s,
                 "polygon":[[55,45],[590,45],[590,65],[55,65]]}}"""
                .formatted(box)));
        lines.add(mapper.readTree("""
                {"block":1,"page_no":3,"text":"Cổ đông số 1","bbox":{"l":55,"t":110,"r":300,"b":130,%s,
                 "polygon":[[55,110],[300,110],[300,130],[55,130]]}}""".formatted(box)));

        var chunks = chunker.chunk("Biên bản kiểm phiếu.pdf", mapper.writeValueAsString(root));

        assertTrue(chunks.size() > 1 && chunks.stream().allMatch(chunk -> chunk.blockIndex() == 1));
        assertTrue(chunks.stream().allMatch(chunk -> chunk.tokenCount() <= StructuredDocumentChunker.MAX_TOKENS));
        var first = chunks.getFirst();
        assertTrue(DocumentChunk.body(first.content()).startsWith(
                "2.2. Phiếu Lấy Ý Kiến không hợp lệ:\n\nCổ đông: Cổ đông số 1\nSố phiếu: 1.000\n\n"), first.content());
        // The heading's box comes first, then the table's rows as every table passage cites them.
        var location = mapper.readTree(first.provenanceJson());
        assertEquals(40, location.get(0).path("bbox").path("t").asInt());
        assertEquals(1, location.get(1).path("tableRow").asInt());
        assertEquals(100, location.get(1).path("source").path("bbox").path("t").asInt());
        assertEquals(List.of("2.2. Phiếu Lấy Ý Kiến không hợp lệ:", "Cổ đông số 1"), texts(first.linesJson()));
        // The later passages of the split table hold rows only, cite the table alone and carry its lines alone.
        int next = location.get(1).path("tableRowEnd").asInt() + 1;
        for (var chunk : chunks.subList(1, chunks.size())) {
            assertTrue(DocumentChunk.body(chunk.content()).startsWith("Cổ đông: Cổ đông số " + next + "\n"), chunk.content());
            var rows = mapper.readTree(chunk.provenanceJson());
            assertEquals(next, rows.path("tableRow").asInt());
            next = rows.path("tableRowEnd").asInt(rows.path("tableRow").asInt()) + 1;
            assertEquals(List.of("Cổ đông số 1"), texts(chunk.linesJson()));
        }
        assertEquals(201, next);
    }

    @Test
    void aHeadingOpensOnlyTheFirstRowOfATableThatKeepsARowAPassage() {
        var chunks = chunker.chunk("Quy chế", """
                {"schema":"memoryos-extraction-v2","blocks":[
                  {"index":0,"kind":"HEADING","headingLevel":1,"text":"Mức phụ cấp"},
                  {"index":1,"kind":"TABLE","text":"","table":{"cells":[
                    {"row":0,"column":0,"text":"Chức danh"},{"row":0,"column":1,"text":"Mức"},
                    {"row":1,"column":0,"text":"Trưởng phòng"},{"row":1,"column":1,"text":"2.000.000"}]}}]}
                """);

        assertEquals(List.of("Mức phụ cấp\n\n[A1] Chức danh\n[B1] Mức", "[A2] Trưởng phòng\n[B2] 2.000.000"),
                chunks.stream().map(chunk -> DocumentChunk.body(chunk.content())).toList());
        assertEquals(List.of(0, 1), chunks.stream()
                .map(chunk -> mapper.readTree(chunk.provenanceJson()).path("tableRow").asInt()).toList());
    }

    @Test
    void aMultiLineHeadingIsOneLineOfTheSectionPathAndStaysAsWrittenInTheBody() {
        // #997: Docling reads a scanned letterhead as one heading of several lines.
        var chunks = chunker.chunk("Biên bản", mapper.writeValueAsString(Map.of("schema", ExtractedDocument.SCHEMA,
                "blocks", List.of(
                        Map.of("kind", "HEADING", "index", 0, "headingLevel", 1,
                                "text", "CÔNG TY CỔ PHẦN\nDỊCH VỤ TỔNG HỢP SÀI GÒN"),
                        Map.of("kind", "PARAGRAPH", "index", 1, "text", "Đại hội thông qua chương trình.")))));

        var chunk = chunks.getFirst();
        assertEquals("Title: Biên bản\nSection: CÔNG TY CỔ PHẦN DỊCH VỤ TỔNG HỢP SÀI GÒN\n"
                + "CÔNG TY CỔ PHẦN\nDỊCH VỤ TỔNG HỢP SÀI GÒN\n\nĐại hội thông qua chương trình.", chunk.content());
        // The body opens with the heading as the document has it, so a citation still finds it.
        assertEquals("CÔNG TY CỔ PHẦN\nDỊCH VỤ TỔNG HỢP SÀI GÒN\n\nĐại hội thông qua chương trình.",
                DocumentChunk.body(chunk.content()));
        assertEquals(List.of("CÔNG TY CỔ PHẦN\nDỊCH VỤ TỔNG HỢP SÀI GÒN"), chunk.headings());
    }

    @Test
    void aNestedPathOfMultiLineHeadingsLeavesNoneOfItInTheBodyOfATableUnderIt() {
        var chunks = chunker.chunk("Nghị quyết", mapper.writeValueAsString(Map.of("schema", ExtractedDocument.SCHEMA,
                "blocks", List.of(
                        Map.of("kind", "HEADING", "index", 0, "headingLevel", 1,
                                "text", "CÔNG TY CỔ PHẦN\r\nDỊCH VỤ\tTỔNG HỢP\u00a0SÀI GÒN"),
                        Map.of("kind", "PARAGRAPH", "index", 1, "text", "Căn cứ Điều lệ công ty."),
                        Map.of("kind", "HEADING", "index", 2, "headingLevel", 2, "text", "QUYẾT NGHỊ\n\n  Điều 1"),
                        Map.of("kind", "PARAGRAPH", "index", 3, "text", "Thông qua kết quả kinh doanh."),
                        Map.of("kind", "TABLE", "index", 4, "text", "", "locations", List.of(Map.of("page_no", 2)),
                                "table", Map.of("cells", List.of(Map.of("row", 0, "column", 0, "text", "Cổ tức 5%"))))))));

        String section = "Section: CÔNG TY CỔ PHẦN DỊCH VỤ TỔNG HỢP SÀI GÒN > QUYẾT NGHỊ Điều 1\n";
        assertEquals(List.of(
                "Title: Nghị quyết\nSection: CÔNG TY CỔ PHẦN DỊCH VỤ TỔNG HỢP SÀI GÒN\n"
                        + "CÔNG TY CỔ PHẦN\r\nDỊCH VỤ\tTỔNG HỢP\u00a0SÀI GÒN\n\nCăn cứ Điều lệ công ty.",
                "Title: Nghị quyết\n" + section + "QUYẾT NGHỊ\n\n  Điều 1\n\nThông qua kết quả kinh doanh.",
                "Title: Nghị quyết\n" + section + "[A1] Cổ tức 5%"),
                chunks.stream().map(DocumentChunk::content).toList());
        // The header is two lines, and body() removes all of it.
        assertEquals("[A1] Cổ tức 5%", DocumentChunk.body(chunks.getLast().content()));
    }

    @Test
    void aTitleWithALineBreakIsOneLineOfTheHeader() {
        var chunks = chunker.chunk("Biên bản họp\nĐại hội đồng cổ đông", """
                {"schema":"memoryos-extraction-v2","blocks":[
                  {"index":0,"kind":"PARAGRAPH","text":"Đại hội khai mạc lúc 8 giờ."}]}
                """);

        assertEquals("Title: Biên bản họp Đại hội đồng cổ đông\nĐại hội khai mạc lúc 8 giờ.", chunks.getFirst().content());
        assertEquals("Đại hội khai mạc lúc 8 giờ.", DocumentChunk.body(chunks.getFirst().content()));
    }

    @Test
    void aHeaderCutToItsTokenBoundNeverLeavesPartOfItInTheBody() {
        // The header is cut from its end to 192 tokens, which can stop inside "Section:" or inside a heading.
        for (int words = 20; words <= 200; words += 3) {
            String title = "Báo cáo thường niên ".repeat(words).strip();
            var chunks = chunker.chunk(title, mapper.writeValueAsString(Map.of("schema", ExtractedDocument.SCHEMA,
                    "blocks", List.of(
                            Map.of("kind", "HEADING", "index", 0, "headingLevel", 1, "text", "Phần I\nTổng quan"),
                            Map.of("kind", "HEADING", "index", 1, "headingLevel", 2, "text", "Mục 1\nHoạt động"),
                            Map.of("kind", "PARAGRAPH", "index", 2, "text", "Doanh thu tăng."),
                            Map.of("kind", "TABLE", "index", 3, "text", "", "locations", List.of(Map.of("page_no", 1)),
                                    "table", Map.of("cells", List.of(Map.of("row", 0, "column", 0, "text", "Lợi nhuận"))))))));

            assertEquals(List.of("Phần I\nTổng quan\n\nMục 1\nHoạt động\n\nDoanh thu tăng.", "[A1] Lợi nhuận"),
                    chunks.stream().map(chunk -> DocumentChunk.body(chunk.content())).toList(), "title of " + words + " words");
            for (var chunk : chunks) {
                String header = chunk.content().substring(0, chunk.content().length() - DocumentChunk.body(chunk.content()).length());
                assertTrue(header.chars().filter(c -> c == '\n').count() <= 2, header);
            }
        }
        // This title and heading are cut to "Title: …\nSection:", which keeps only the title line.
        String title = "Báo cáo thường niên ".repeat(100).substring(0, 328).strip();
        String heading = ("Phần I\nTổng quan " + "mục lục ".repeat(300)).substring(0, 471).strip();
        var chunk = chunker.chunk(title, mapper.writeValueAsString(Map.of("schema", ExtractedDocument.SCHEMA,
                "blocks", List.of(
                        Map.of("kind", "HEADING", "index", 0, "headingLevel", 1, "text", heading),
                        Map.of("kind", "PARAGRAPH", "index", 1, "text", "Doanh thu tăng."))))).getFirst();
        assertTrue(DocumentChunk.body(chunk.content()).startsWith("Phần I\nTổng quan mục lục"), chunk.content());
        // The body starts on the line right after the title line.
        assertEquals(chunk.content().indexOf('\n'), chunk.content().indexOf("\nPhần I\nTổng quan"), chunk.content());
    }

    @Test
    void aHeadingOfSeveralLinesKeepsTheHeaderToItsOwnLines() {
        var chunks = chunker.chunk("Báo cáo\nquý 3", """
                {"schema":"memoryos-extraction-v2","blocks":[
                  {"index":0,"kind":"HEADING","headingLevel":1,"text":"5. Thanh\\ntoán"},
                  {"index":1,"kind":"PARAGRAPH","text":"Nộp hóa đơn trong vòng\\n07 ngày."}]}
                """);
        // Convention v6: the heading opens its passage's text rather than being a passage of its own.
        assertEquals(1, chunks.size());
        assertEquals("Title: Báo cáo quý 3\nSection: 5. Thanh toán\n5. Thanh\ntoán\n\nNộp hóa đơn trong vòng\n07 ngày.",
                chunks.getFirst().content());
        // The heading and the paragraph read as the document writes them; no header line is left in the body.
        assertEquals("5. Thanh\ntoán\n\nNộp hóa đơn trong vòng\n07 ngày.", DocumentChunk.body(chunks.getFirst().content()));
    }

    @Test
    void reportsTypedCodesForContentRejections() {
        var invalid = assertThrows(DocumentContentException.class,
                () -> chunker.chunk("A", "{\"schema\":\"other\",\"blocks\":[]}"));
        assertEquals("SEARCH_INDEX_ARTIFACT_INVALID", invalid.code());
        var empty = assertThrows(DocumentContentException.class,
                () -> chunker.chunk("A", "{\"schema\":\"memoryos-extraction-v2\",\"blocks\":[]}"));
        assertEquals("SEARCH_INDEX_NO_TEXT", empty.code());
    }

    @Test
    void stillRejectsDocumentsBeyondTheChunkLimit() {
        // Tables flush the merge, so alternating blocks keep one chunk per paragraph.
        var blocks = new ArrayList<Map<String, Object>>();
        for (int i = 0; i < 10_001; i++) {
            blocks.add(Map.of("kind", "PARAGRAPH", "index", i * 2, "text", "Đoạn " + i));
            blocks.add(Map.of("kind", "TABLE", "index", i * 2 + 1, "text", "",
                    "table", Map.of("cells", List.of())));
        }
        var failure = assertThrows(DocumentContentException.class, () -> chunker.chunk("Lớn",
                mapper.writeValueAsString(Map.of("schema", ExtractedDocument.SCHEMA, "blocks", blocks))));
        assertEquals("SEARCH_INDEX_CONTENT_LIMIT", failure.code());
    }
}
