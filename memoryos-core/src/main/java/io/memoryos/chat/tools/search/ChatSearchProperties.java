package io.memoryos.chat.tools.search;

import io.memoryos.document.DocumentChunk;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;
import java.time.Duration;

/**
 * Onyx search sizes: {@code NUM_RETURNED_HITS} 50 candidates and at most 10 selected sections. The selection budget is
 * Onyx's formula, {@code MAX_CHUNKS_FED_TO_CHAT} 25 x the chunk size x {@code SELECTION_TOKEN_BUDGET_MULTIPLIER} 2,
 * with MemoryOS's 768-token chunk in place of Onyx's 512 ({@code DOC_EMBEDDING_CONTEXT_SIZE}): 38,400 tokens. As
 * Onyx, returned evidence is bounded by chunk count, not tokens: at most {@code sections} sections, each widened by at
 * most five chunks ({@code FULL_DOC_NUM_CHUNKS_AROUND}), within the context the model has left. There is no per-turn
 * search-call count: as Onyx, {@code MAX_LLM_CYCLES} bounds it.
 */
@ConfigurationProperties("memoryos.chat.search")
public record ChatSearchProperties(@DefaultValue("50") int candidates, @DefaultValue("10") int sections,
                                   @DefaultValue("" + SELECTION_TOKENS) int selectionTokens,
                                   @DefaultValue("60s") Duration helperTimeout,
                                   @DefaultValue("true") boolean autoDetectFilters,
                                   @DefaultValue("1s") Duration cleanupTimeout) {
    /** Onyx {@code search_tool.py}: {@code MAX_CHUNKS_FED_TO_CHAT * DOC_EMBEDDING_CONTEXT_SIZE * SELECTION_TOKEN_BUDGET_MULTIPLIER}. */
    static final int SELECTION_TOKENS = 25 * DocumentChunk.MAX_TOKENS * 2;

    public ChatSearchProperties {
        if (candidates > 50 || sections < 1 || sections > 10 || sections > candidates
                || selectionTokens < 512 || selectionTokens > 64000
            || helperTimeout == null || helperTimeout.isNegative() || helperTimeout.isZero()
            || helperTimeout.compareTo(Duration.ofMinutes(2)) > 0 || cleanupTimeout == null || cleanupTimeout.isNegative()
            || cleanupTimeout.isZero() || cleanupTimeout.compareTo(Duration.ofSeconds(5)) > 0)
            throw new IllegalArgumentException("Invalid Chat search limits");
    }

    /**
     * These limits for a model whose requests hold at most {@code inputLimit} tokens. Search helpers run on the
     * answering model, whose guard fails the turn on an oversized request, so, as Onyx {@code SearchPromptBudget} holds
     * a selection model's prompt within its window, the selection budget is held within the model's input limit:
     * Onyx's 32,000-token fallback window leaves 29,427 tokens, less than the 38,400 the formula gives.
     */
    public ChatSearchProperties within(int inputLimit) {
        int bounded = Math.clamp(inputLimit, 512, selectionTokens);
        return bounded == selectionTokens ? this
                : new ChatSearchProperties(candidates, sections, bounded, helperTimeout, autoDetectFilters, cleanupTimeout);
    }
}
