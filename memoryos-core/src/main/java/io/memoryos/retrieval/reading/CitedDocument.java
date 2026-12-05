package io.memoryos.retrieval.reading;

import io.memoryos.document.DocumentChunk;
import java.util.UUID;
import org.jspecify.annotations.Nullable;

/**
 * A window of the passages a Chat citation reader serves, of the document's current generation, and what it says of
 * the cited passage. {@code citation} is null when no passage was named, or when the cited generation is served and
 * this window does not hold the named passage.
 */
public record CitedDocument(SearchDocument document, @Nullable CitationState citation) {
    /**
     * Compares the cited passage with the text served in this very window, so no republish can fall between the
     * comparison and the text a reader draws.
     */
    public static CitedDocument of(SearchDocument served, UUID cited, @Nullable CitedPassage passage) {
        if (!served.generation().equals(cited)) return new CitedDocument(served, CitationState.DOCUMENT_CHANGED);
        if (passage == null) return new CitedDocument(served, null);
        return served.passages().stream().filter(candidate -> candidate.ordinal() == passage.ordinal()).findFirst()
                .map(candidate -> new CitedDocument(served, passage.fingerprint() != null
                        && passage.fingerprint().equals(DocumentChunk.fingerprint(candidate.content()))
                        ? CitationState.CITED : CitationState.UNCONFIRMED))
                .orElseGet(() -> new CitedDocument(served, null));
    }
}
