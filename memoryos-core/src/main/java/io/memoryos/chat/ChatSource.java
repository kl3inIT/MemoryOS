package io.memoryos.chat;

import io.memoryos.chat.web.WebHttp;
import io.memoryos.connector.SourceType;
import io.memoryos.document.DocumentChunk;
import java.net.URI;
import java.net.URISyntaxException;
import java.time.Instant;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import org.jspecify.annotations.NonNull;
import org.jspecify.annotations.Nullable;

/**
 * Evidence supplied to this answer. Historical evidence does not grant access to current source content.
 * {@code mediaType} and {@code sourceTypes} describe the evidence when it was cited, for presentation only;
 * answers saved before they existed carry null and an empty list. {@code matchingOrdinal} is the passage of a
 * Document citation that search matched, inside the window given to the model; answers saved before it existed
 * carry null.
 */
public record ChatSource(int citationId, @Nullable UUID documentId, @Nullable UUID generation, String title,
                         int startOrdinal, int endOrdinal, @Nullable Integer matchingOrdinal,
                         List<Provenance> provenance, @Nullable UUID fileId,
                         @Nullable FileLocation fileLocation, @Nullable WebLocation web,
                         @Nullable String mediaType, List<SourceType> sourceTypes, @Nullable String providerUrl) {
    /** Passages of an indexed Document, of which {@code matchingOrdinal} is the one search matched. */
    public static ChatSource document(int citationId, UUID documentId, UUID generation, String title,
                                      int startOrdinal, int endOrdinal, int matchingOrdinal, List<Provenance> provenance) {
        return new ChatSource(citationId, documentId, generation, title, startOrdinal, endOrdinal, matchingOrdinal,
                provenance, null, null, null, null, List.of(), null);
    }

    /** A file of the conversation, as a whole or at {@code location}. */
    public static ChatSource file(int citationId, UUID fileId, String title, @Nullable String mediaType,
                                  @Nullable FileLocation location) {
        return new ChatSource(citationId, null, null, title, 0, 0, null, List.of(), fileId, location, null,
                mediaType, List.of(), null);
    }

    /** A Web page. */
    public static ChatSource web(int citationId, String title, WebLocation web) {
        return new ChatSource(citationId, null, null, title, 0, 0, null, List.of(), null, null, web, null, List.of(), null);
    }

    /** The same evidence with how it was presented when it was cited. */
    public ChatSource described(@Nullable String mediaType, List<SourceType> sourceTypes, @Nullable String providerUrl) {
        return new ChatSource(citationId, documentId, generation, title, startOrdinal, endOrdinal, matchingOrdinal,
                provenance, fileId, fileLocation, web, mediaType, sourceTypes, providerUrl);
    }

    public record WebLocation(String url, String excerpt, Instant retrievedAt) {
        public WebLocation {
            WebHttp.pageUri(url);
            if (excerpt == null || excerpt.length() > 4000 || retrievedAt == null) throw new IllegalArgumentException("Invalid Web evidence");
        }
    }
    public ChatSource {
        sourceTypes = sourceTypes == null ? List.of() : sourceTypes.stream().distinct().toList();
        if (mediaType != null && (mediaType.isBlank() || mediaType.length() > 160) || sourceTypes.size() > SourceType.values().length
                || providerUrl != null && !providerLink(providerUrl))
            throw new IllegalArgumentException("Invalid Chat source presentation metadata");
        if (web != null) {
            if (fileId != null || fileLocation != null || documentId != null || generation != null || startOrdinal != 0 || endOrdinal != 0 || !provenance.isEmpty()
                    || mediaType != null || !sourceTypes.isEmpty() || providerUrl != null)
                throw new IllegalArgumentException("Web citations identify a URL, not a document or file");
        } else if (fileId == null) {
            if (fileLocation != null) throw new IllegalArgumentException("Only file citations have a file location");
            Objects.requireNonNull(documentId);
            Objects.requireNonNull(generation);
        } else if (documentId != null || generation != null || startOrdinal != 0 || endOrdinal != 0 || !provenance.isEmpty()) {
            throw new IllegalArgumentException("File citations identify a file, not a fabricated document passage");
        }
        if (citationId < 1 || title == null || title.length() > 1024
                || startOrdinal < 0 || endOrdinal < startOrdinal || endOrdinal > 9999)
            throw new IllegalArgumentException("Invalid Chat source");
        if (matchingOrdinal != null && (documentId == null || matchingOrdinal < startOrdinal || matchingOrdinal > endOrdinal))
            throw new IllegalArgumentException("Only a Document citation matches a passage, inside its range");
        provenance = List.copyOf(provenance);
        if (web == null && fileId == null && provenance.isEmpty() || provenance.size() > 60 || provenance.stream().anyMatch(p -> p.ordinal() < startOrdinal || p.ordinal() > endOrdinal))
            throw new IllegalArgumentException("Invalid Chat source provenance");
    }
    /** An https address without credentials; which provider hosts it may name is the connector adapter's rule. */
    private static boolean providerLink(String url) {
        if (url.length() > 2048) return false;
        try {
            var uri = new URI(url);
            return "https".equalsIgnoreCase(uri.getScheme()) && uri.getHost() != null && uri.getRawUserInfo() == null;
        } catch (URISyntaxException malformed) {
            return false;
        }
    }

    /** The same evidence under another citation number, when a research agent's source is merged into the turn. */
    public ChatSource withCitationId(int id) {
        return new ChatSource(id, documentId, generation, title, startOrdinal, endOrdinal, matchingOrdinal, provenance, fileId,
                fileLocation, web, mediaType, sourceTypes, providerUrl);
    }
    /**
     * Where a file citation points: a character range of the file's text, or an indexed passage of one generation.
     * A passage keeps the {@link DocumentChunk#fingerprint} of its text when it was cited, so a reader can tell
     * whether the passage now at {@code ordinal} is still that text; answers saved before it existed carry null.
     */
    public record FileLocation(@Nullable Integer offset, @Nullable Integer count,
                               @Nullable UUID generation, @Nullable Integer ordinal, @Nullable String fingerprint) {
        public FileLocation {
            boolean text = offset != null && count != null && generation == null && ordinal == null && fingerprint == null
                    && offset >= 0 && offset <= 2000000 && count > 0 && count <= 16000;
            boolean passage = offset == null && count == null && generation != null && ordinal != null
                    && ordinal >= 0 && ordinal <= 9999 && (fingerprint == null || DocumentChunk.isFingerprint(fingerprint));
            if (!text && !passage) throw new IllegalArgumentException("Invalid file citation location");
        }
    }

    /**
     * One passage of a Document citation's window: where the extraction located it and the {@link
     * DocumentChunk#fingerprint} of the text the model read, never the text itself, so a conversation does not keep
     * document content its reader may lose access to. Answers saved before the fingerprint existed carry null.
     */
    public record Provenance(int ordinal, String provenanceJson, @Nullable String fingerprint) {
        public Provenance {
            if (ordinal < 0 || provenanceJson == null || provenanceJson.length() > 8192
                    || fingerprint != null && !DocumentChunk.isFingerprint(fingerprint))
                throw new IllegalArgumentException("Invalid Chat source provenance");
        }
        @Override public @NonNull String toString() { return "Provenance[redacted]"; }
    }
    @Override public @NonNull String toString() { return "ChatSource[citationId=" + citationId + "]"; }
}
