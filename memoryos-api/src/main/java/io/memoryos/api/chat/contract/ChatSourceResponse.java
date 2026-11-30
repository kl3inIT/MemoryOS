package io.memoryos.api.chat.contract;

import static io.swagger.v3.oas.annotations.media.Schema.RequiredMode.REQUIRED;

import io.memoryos.chat.ChatSource;
import io.memoryos.connector.SourceType;
import io.swagger.v3.oas.annotations.media.Schema;
import java.util.List;
import java.util.UUID;
import org.jspecify.annotations.Nullable;

@Schema(name = "ChatSource")
public record ChatSourceResponse(@Schema(requiredMode = REQUIRED) int citationId,
                                 @Nullable UUID documentId,
                                 @Nullable UUID generation,
                                 @Schema(requiredMode = REQUIRED) String title,
                                 @Schema(requiredMode = REQUIRED) int startOrdinal,
                                 @Schema(requiredMode = REQUIRED) int endOrdinal,
                                 @Schema(description = "The passage search matched inside the cited range; null for "
                                         + "file and Web citations and for answers saved before it was recorded")
                                 @Nullable Integer matchingOrdinal,
                                 @Schema(requiredMode = REQUIRED) List<Provenance> provenance,
                                 @Nullable UUID fileId, ChatSource.@Nullable FileLocation fileLocation, ChatSource.@Nullable WebLocation web,
                                 @Nullable String mediaType,
                                 @Schema(requiredMode = REQUIRED) List<SourceType> sourceTypes,
                                 @Nullable String providerUrl) {
    public record Provenance(@Schema(requiredMode = REQUIRED) int ordinal,
                             @Schema(requiredMode = REQUIRED) String provenanceJson,
                             @Schema(description = "SHA-256 of the passage body the model read, 64 lowercase hex "
                                     + "characters; null for answers saved before it was recorded")
                             @Nullable String fingerprint) {}
    public static ChatSourceResponse from(ChatSource source) {
        return new ChatSourceResponse(source.citationId(), source.documentId(), source.generation(), source.title(),
                source.startOrdinal(), source.endOrdinal(), source.matchingOrdinal(), source.provenance().stream()
                .map(p -> new Provenance(p.ordinal(), p.provenanceJson(), p.fingerprint())).toList(), source.fileId(), source.fileLocation(), source.web(),
                source.mediaType(), source.sourceTypes(), source.providerUrl());
    }
}
