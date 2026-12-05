package io.memoryos.retrieval.reading;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import io.memoryos.retrieval.SearchUnavailableException;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;

/** The sentences of a passage matched by meaning that the reader marks: split, bounded, thresholded, in reading order. */
class PassageSentencesTest {
    private static final String BODY = """
            Nhân viên được nghỉ 12 ngày mỗi năm. Ngày nghỉ chưa dùng được chuyển sang quý một năm sau!
            Đơn xin nghỉ gửi trưởng phòng trước ba ngày làm việc; trường hợp khẩn cấp báo qua điện thoại.
            Ok.""";

    @Test
    void aPassageSplitsIntoSentencesWhoseOffsetsPointBackIntoTheBody() {
        var sentences = PassageSentences.split(BODY);
        assertEquals(List.of(
                "Nhân viên được nghỉ 12 ngày mỗi năm.",
                "Ngày nghỉ chưa dùng được chuyển sang quý một năm sau!",
                "Đơn xin nghỉ gửi trưởng phòng trước ba ngày làm việc;",
                "trường hợp khẩn cấp báo qua điện thoại."), sentences.stream().map(PassageSentences.Sentence::text).toList(),
                "a fragment shorter than twelve characters (Ok.) is no sentence");
        for (var sentence : sentences) assertEquals(sentence.text(), BODY.substring(sentence.start(), sentence.end()));
    }

    @Test
    void aDecimalOrAnAbbreviationWithoutASpaceDoesNotEndASentence() {
        assertEquals(List.of("Lãi suất 7.5% áp dụng từ ngày 01.01.2026 cho mọi hợp đồng."),
                PassageSentences.split("Lãi suất 7.5% áp dụng từ ngày 01.01.2026 cho mọi hợp đồng.").stream()
                        .map(PassageSentences.Sentence::text).toList());
    }

    @Test
    void theTwoClosestSentencesAtOrAboveTheThresholdAreAnsweredInReadingOrder() {
        var closest = PassageSentences.closest(BODY, texts -> List.of(0.62, 0.49, 0.71, 0.55));
        assertEquals(List.of("Nhân viên được nghỉ 12 ngày mỗi năm.", "Đơn xin nghỉ gửi trưởng phòng trước ba ngày làm việc;"),
                closest.stream().map(PassageSentences.Sentence::text).toList());
        assertEquals(List.of(), PassageSentences.closest(BODY, texts -> List.of(0.3, 0.49, 0.1, 0.2)), "nothing passes 0.5");
        assertEquals(1, PassageSentences.closest(BODY, texts -> List.of(0.5, 0.1, 0.1, 0.1)).size(), "0.5 itself passes");
    }

    @Test
    void aLongPassageIsEmbeddedInABoundedNumberOfSentencesAndAnEmptyOneNotAtAll() {
        var body = new StringBuilder();
        for (int index = 0; index < 60; index++) body.append("Câu thứ ").append(index).append(" nói về chính sách. ");
        var asked = new ArrayList<Integer>();
        PassageSentences.closest(body.toString(), texts -> {
            asked.add(texts.size());
            return texts.stream().map(text -> 0.0).toList();
        });
        assertEquals(List.of(PassageSentences.MAX_SENTENCES), asked);

        var calls = new AtomicInteger();
        assertTrue(PassageSentences.closest("  \n Ok. \n", texts -> { calls.incrementAndGet(); return List.of(); }).isEmpty());
        assertEquals(0, calls.get());
    }

    @Test
    void cosineIsTheNormalizedDotProductAndAMismatchedModelFails() {
        assertEquals(1.0, PassageSentences.cosine(new float[] {1, 2}, new float[] {2, 4}), 1e-9);
        assertEquals(0.0, PassageSentences.cosine(new float[] {1, 0}, new float[] {0, 1}), 1e-9);
        assertEquals(0.0, PassageSentences.cosine(new float[] {0, 0}, new float[] {0, 1}), 1e-9);
        assertThrows(SearchUnavailableException.class, () -> PassageSentences.cosine(new float[] {1}, new float[] {1, 2}));
        assertThrows(SearchUnavailableException.class, () -> PassageSentences.closest(BODY, texts -> List.of(0.9)));
    }
}
