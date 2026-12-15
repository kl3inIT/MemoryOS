package io.memoryos.document;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.util.Map;
import org.junit.jupiter.api.Test;

class DocumentContentTest {
    @Test
    void storesTheTitleStrippedWithinItsColumnAndNamesAnUntitledOne() {
        assertEquals("Untitled document", content(" \t ").storedTitle());
        assertEquals("a".repeat(255), content("a".repeat(300)).storedTitle());
        assertEquals("report.docx", content("  report.docx\n").storedTitle());
    }

    private static DocumentContent content(String title) {
        return new DocumentContent("text/plain", title, "text", Map.of());
    }
}
