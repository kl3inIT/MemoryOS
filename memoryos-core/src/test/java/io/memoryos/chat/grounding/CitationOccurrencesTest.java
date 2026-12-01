package io.memoryos.chat.grounding;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.util.List;
import org.junit.jupiter.api.Test;

class CitationOccurrencesTest {
    private static List<Integer> numbers(String answer) {
        return CitationOccurrences.of(answer).stream().map(CitationOccurrences.Occurrence::citationId).toList();
    }

    @Test
    void everyMarkInProseIsAnOccurrenceInOrderWithItsPlace() {
        String answer = "Doanh thu đạt 1.450 [1]. Lợi nhuận 182 [2][1].\n\n| A | 41 [3] |";
        var occurrences = CitationOccurrences.of(answer);
        assertEquals(List.of(1, 2, 1, 3), occurrences.stream().map(CitationOccurrences.Occurrence::citationId).toList());
        assertEquals(List.of(0, 1, 2, 3), occurrences.stream().map(CitationOccurrences.Occurrence::index).toList());
        assertEquals("[2]", answer.substring(occurrences.get(1).start(), occurrences.get(1).end()));
    }

    @Test
    void codeAndLinkTextAreNotProse() {
        String answer = """
                Trước [1] và `mã [2]` rồi [đây](https://example.test) [3].
                ```
                không phải [4]
                ```
                Một liên kết [5](https://example.test/5) và sau cùng [6].
                ~~~~
                [7]
                ~~~~
                """;
        assertEquals(List.of(1, 3, 6), numbers(answer));
    }

    @Test
    void zeroAndOversizedNumbersAreNotMarks() {
        assertEquals(List.of(12), numbers("[0] [999999] [12]"));
    }
}
