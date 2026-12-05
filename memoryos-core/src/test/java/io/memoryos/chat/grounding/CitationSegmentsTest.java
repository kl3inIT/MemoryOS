package io.memoryos.chat.grounding;

import static org.junit.jupiter.api.Assertions.assertEquals;

import io.memoryos.chat.grounding.CitationSegments.Kind;
import java.util.List;
import org.junit.jupiter.api.Test;

class CitationSegmentsTest {
    private static List<String> texts(String body) {
        return CitationSegments.of(body).stream().map(CitationSegments.Segment::text).toList();
    }

    @Test
    void sentencesEndAtTheirPunctuationOrALineAndKeepTheirOffsets() {
        String body = "Doanh thu đạt 1.450 tỷ đồng, tăng 20,8%. Lợi nhuận đạt 182 tỷ đồng!\nGhi chú cuối dòng";
        var segments = CitationSegments.of(body);
        assertEquals(List.of("Doanh thu đạt 1.450 tỷ đồng, tăng 20,8%.", "Lợi nhuận đạt 182 tỷ đồng!", "Ghi chú cuối dòng"),
                segments.stream().map(CitationSegments.Segment::text).toList());
        for (var segment : segments) {
            assertEquals(segment.text(), body.substring(segment.start(), segment.end()));
            assertEquals(Kind.SENTENCE, segment.kind());
        }
    }

    @Test
    void aNumberedItemOrArticleIsNotCutAfterItsNumber() {
        assertEquals(List.of("Điều 1. Phạm vi áp dụng", "1. Nhân viên lập đề nghị trong 10 ngày.", "Có 3 bước."),
                texts("Điều 1. Phạm vi áp dụng\n1. Nhân viên lập đề nghị trong 10 ngày. Có 3 bước."));
    }

    @Test
    void aTableRowAsTheChunkerWritesItIsOneSegment() {
        String row = "Row: Doanh thu thuần\nNăm 2025: 1.450\nNăm 2024: 1.200";
        String other = "Row: Lợi nhuận sau thuế\nNăm 2025: 182\nNăm 2024: 151";
        String body = "BÁO CÁO KẾT QUẢ\nĐơn vị tính: tỷ đồng\n\n" + row + "\n\n" + other;
        var segments = CitationSegments.of(body);
        assertEquals(List.of("BÁO CÁO KẾT QUẢ", "Đơn vị tính: tỷ đồng", row, other),
                segments.stream().map(CitationSegments.Segment::text).toList());
        assertEquals(List.of(Kind.SENTENCE, Kind.SENTENCE, Kind.ROW, Kind.ROW),
                segments.stream().map(CitationSegments.Segment::kind).toList());
        assertEquals(row, body.substring(segments.get(2).start(), segments.get(2).end()));
    }

    @Test
    void aRowWithoutItsRowLineAndPunctuationOnlyLinesAreHandled() {
        assertEquals(List.of("Mã hàng: XM-01\nTồn cuối kỳ: 12.400 tấn", "Kết thúc."),
                texts("Mã hàng: XM-01\nTồn cuối kỳ: 12.400 tấn\n\n---\n\nKết thúc."));
    }

    @Test
    void anEmptyBodyHasNoSegments() {
        assertEquals(List.of(), texts(""));
        assertEquals(List.of(), texts("\n\n  \n"));
    }
}
