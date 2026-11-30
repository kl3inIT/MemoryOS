package io.memoryos.api.chat.contract;

import static io.swagger.v3.oas.annotations.media.Schema.RequiredMode.REQUIRED;

import io.memoryos.api.search.contract.SearchDocumentResponse;
import io.memoryos.retrieval.CitationState;
import io.memoryos.retrieval.CitedDocument;
import io.swagger.v3.oas.annotations.media.Schema;
import java.util.List;
import java.util.UUID;
import org.jspecify.annotations.Nullable;

/** Passages around a Chat citation, of the document's current generation, and what they say of the cited passage. */
@Schema(name = "ChatCitedDocument")
public record ChatCitedDocumentResponse(
        @Schema(requiredMode = REQUIRED) UUID documentId,
        @Schema(requiredMode = REQUIRED, description = "The generation served, the current one; it is the cited one "
                + "unless citation is DOCUMENT_CHANGED") UUID generation,
        @Schema(requiredMode = REQUIRED) String title,
        @Schema(requiredMode = REQUIRED) String mediaType,
        @Schema(requiredMode = REQUIRED) List<SearchDocumentResponse.Passage> passages,
        @Schema(requiredMode = REQUIRED) int firstOrdinal,
        @Schema(requiredMode = REQUIRED) int totalChunks,
        @Schema(requiredMode = REQUIRED) boolean hasMore,
        @Schema(requiredMode = REQUIRED, types = {"string", "null"}, description = "CITED when the cited generation is "
                + "served and the passage at the cited ordinal is the cited text; UNCONFIRMED when it is served but that "
                + "passage's text differs or no fingerprint was given; DOCUMENT_CHANGED when another generation is served; "
                + "null when no ordinal was given, or this window of the cited generation does not hold it")
        @Nullable CitationState citation) {
    public static ChatCitedDocumentResponse from(CitedDocument cited) {
        var document = cited.document();
        return new ChatCitedDocumentResponse(document.documentId(), document.generation(), document.title(),
                document.mediaType(), document.passages().stream()
                .map(value -> new SearchDocumentResponse.Passage(value.ordinal(), value.content(), value.provenanceJson())).toList(),
                document.firstOrdinal(), document.totalChunks(), document.hasMore(), cited.citation());
    }
}
