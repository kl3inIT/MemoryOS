package io.memoryos.retrieval.opensearch;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

/** The BM25 branch of the hybrid query: the passage's words and phrase, the faint title and the accent-aware folds. */
class KeywordQueryTest {

    @Test
    void aQueryWithoutDiacriticsMatchesThePassageAtFullWeightAndTheTitleFaintly() {
        var should = should("ban hang tra gop");
        assertEquals(4, should.size());
        assertEquals(Map.of("query", "ban hang tra gop", "fields", List.of("body", "body.folded")),
                clause(should, 0));
        assertEquals(Map.of("query", "ban hang tra gop", "type", "phrase", "slop", 1,
                "fields", List.of("body", "body.folded")), clause(should, 1));
        assertEquals(Map.of("query", "ban hang tra gop", "fields", List.of("title", "title.folded"), "boost", 0.1),
                clause(should, 2));
        assertEquals(Map.of("query", "ban hang tra gop", "type", "phrase", "slop", 1,
                "fields", List.of("title", "title.folded"), "boost", 0.2), clause(should, 3));
    }

    @Test
    void aQueryWithDiacriticsHalvesEveryFoldedField() {
        for (String query : List.of("bán hàng trả góp", "Đơn vi")) {
            var should = should(query);
            assertEquals(List.of("body", "body.folded^0.5"), clause(should, 0).get("fields"), query);
            assertEquals(List.of("body", "body.folded^0.5"), clause(should, 1).get("fields"), query);
            assertEquals(List.of("title", "title.folded^0.5"), clause(should, 2).get("fields"), query);
            assertEquals(List.of("title", "title.folded^0.5"), clause(should, 3).get("fields"), query);
        }
    }

    @Test
    void thePhraseAddsScoreAtTheDefaultBoostAndNoClauseRequiresAShareOfTheWords() {
        var root = bool("quy trình nghỉ phép");
        // Only should clauses: any one matches a passage, so the phrase adds score and never filters.
        assertEquals(List.of("should"), List.copyOf(root.keySet()));
        var phrase = clause(should("quy trình nghỉ phép"), 1);
        assertFalse(phrase.containsKey("boost"));
        assertFalse(phrase.containsKey("minimum_should_match"));
        assertFalse(clause(should("quy trình nghỉ phép"), 0).containsKey("minimum_should_match"));
    }

    @Test
    @SuppressWarnings("unchecked")
    void anIndexWithoutBodyKeepsTheEarlierClause() {
        var root = (Map<String, Map<String, Object>>) OpenSearchIndexService.lexicalQuery("bán hàng", false);
        assertEquals(List.of("title^2", "title.folded^2", "content", "content.folded"),
                root.get("multi_match").get("fields"));
    }

    @Test
    void vietnameseDiacriticsAreDetectedInEveryForm() {
        assertTrue(OpenSearchIndexService.hasVietnameseDiacritic("nghỉ phép"));
        assertTrue(OpenSearchIndexService.hasVietnameseDiacritic("đi"));
        assertTrue(OpenSearchIndexService.hasVietnameseDiacritic("ĐI"));
        assertTrue(OpenSearchIndexService.hasVietnameseDiacritic("mười"), "a decomposed ừ, ờ");
        assertTrue(OpenSearchIndexService.hasVietnameseDiacritic("tư"));
        assertFalse(OpenSearchIndexService.hasVietnameseDiacritic("nghi phep 2026"));
        assertFalse(OpenSearchIndexService.hasVietnameseDiacritic(""));
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> bool(String query) {
        var root = (Map<String, Object>) OpenSearchIndexService.lexicalQuery(query, true);
        return (Map<String, Object>) root.get("bool");
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Map<String, Object>>> should(String query) {
        return (List<Map<String, Map<String, Object>>>) bool(query).get("should");
    }

    private static Map<String, Object> clause(List<Map<String, Map<String, Object>>> should, int index) {
        return should.get(index).get("multi_match");
    }
}
