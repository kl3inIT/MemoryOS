package io.memoryos.chat.tools.search;

import static org.junit.jupiter.api.Assertions.*;

import org.junit.jupiter.api.Test;
import org.springframework.boot.context.properties.bind.Binder;

class ChatSearchPropertiesTest {
    private final ChatSearchProperties defaults = new Binder().bindOrCreate("memoryos.chat.search", ChatSearchProperties.class);

    @Test
    void selectionBudgetIsOnyxFormulaWithTheChunkSize() {
        // MAX_CHUNKS_FED_TO_CHAT 25 x 768-token chunks x SELECTION_TOKEN_BUDGET_MULTIPLIER 2.
        assertEquals(38_400, defaults.selectionTokens());
    }

    @Test
    void selectionBudgetStaysWithinTheModelsInputLimit() {
        // Onyx's 32,000-token fallback window less the 1,024-token answer reserve, 5% below it.
        var fallbackWindow = defaults.within(29_427);
        assertEquals(29_427, fallbackWindow.selectionTokens());
        assertEquals(defaults.candidates(), fallbackWindow.candidates());
        assertEquals(defaults.sections(), fallbackWindow.sections());
        assertSame(defaults, defaults.within(200_000));
        assertEquals(512, defaults.within(100).selectionTokens());
    }
}
