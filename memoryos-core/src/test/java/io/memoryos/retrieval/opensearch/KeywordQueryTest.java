package io.memoryos.retrieval.opensearch;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

/** The BM25 branch of the hybrid query: title weight, the phrase bonus and the accent-aware folded weights. */
class KeywordQueryTest {
    private static final List<Object> FILTERS = List.of(Map.of("term", Map.of("tenant_id", "t")));

    @Test
    void aQueryWithoutDiacriticsWeighsTheTitleSlightlyAboveTheBodyAndKeepsTheFoldedFieldsWhole() {
        var bool = bool("ban hang tra gop");
        assertEquals(FILTERS, bool.get("filter"));
        assertEquals(List.of("title^1.1", "title.folded^1.1", "content", "content.folded"), fields(bool));
    }

    @Test
    void aQueryWithDiacriticsHalvesTheFoldedFields() {
        assertEquals(List.of("title^1.1", "title.folded^0.55", "content", "content.folded^0.5"), fields(bool("bán hàng trả góp")));
        assertEquals(List.of("title^1.1", "title.folded^0.55", "content", "content.folded^0.5"), fields(bool("Đơn vi")));
    }

    @Test
    void theExactPhraseAddsScoreWithoutFiltering() {
        var bool = bool("quy trình nghỉ phép");
        assertEquals(List.of(Map.of("match_phrase", Map.of("content", "quy trình nghỉ phép"))),
                bool.get("should"));
        // A should clause beside a must only scores; no minimum_should_match turns it into a filter.
        assertFalse(bool.containsKey("minimum_should_match"));
        assertEquals(1, ((List<?>) bool.get("must")).size());
    }

    @Test
    void vietnameseDiacriticsAreDetectedInEveryForm() {
        assertTrue(OpenSearchIndexService.hasVietnameseDiacritic("nghỉ phép"));
        assertTrue(OpenSearchIndexService.hasVietnameseDiacritic("đi"));
        assertTrue(OpenSearchIndexService.hasVietnameseDiacritic("ĐI"));
        assertTrue(OpenSearchIndexService.hasVietnameseDiacritic("mu\u031bo\u031b\u0300i"), "a decomposed ừ, ờ");
        assertTrue(OpenSearchIndexService.hasVietnameseDiacritic("tư"));
        assertFalse(OpenSearchIndexService.hasVietnameseDiacritic("nghi phep 2026"));
        assertFalse(OpenSearchIndexService.hasVietnameseDiacritic(""));
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> bool(String query) {
        var root = (Map<String, Object>) OpenSearchIndexService.keywordQuery(query, FILTERS);
        return (Map<String, Object>) root.get("bool");
    }

    @SuppressWarnings("unchecked")
    private static List<String> fields(Map<String, Object> bool) {
        var must = (List<Map<String, Map<String, Object>>>) bool.get("must");
        return (List<String>) must.get(0).get("multi_match").get("fields");
    }
}
