package io.memoryos.retrieval.reading;

import io.memoryos.document.DocumentChunk;
import io.memoryos.retrieval.query.SearchRequestException;
import org.jspecify.annotations.Nullable;

/**
 * The passage a saved Chat citation names: its ordinal and the {@link DocumentChunk#fingerprint} of its text when
 * it was cited, null for an answer saved before fingerprints existed.
 */
public record CitedPassage(int ordinal, @Nullable String fingerprint) {
    public CitedPassage {
        if (ordinal < 0 || ordinal > 9999 || fingerprint != null && !DocumentChunk.isFingerprint(fingerprint))
            throw new SearchRequestException();
    }

    /** The passage a reader's request names, if it names one; a fingerprint without an ordinal names none. */
    public static @Nullable CitedPassage of(@Nullable Integer ordinal, @Nullable String fingerprint) {
        if (ordinal == null) {
            if (fingerprint != null) throw new SearchRequestException();
            return null;
        }
        return new CitedPassage(ordinal, fingerprint);
    }
}
