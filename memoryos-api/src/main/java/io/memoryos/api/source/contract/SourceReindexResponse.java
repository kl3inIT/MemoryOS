package io.memoryos.api.source.contract;

import io.memoryos.connector.SourceReindexResult;
import io.swagger.v3.oas.annotations.media.Schema;

@Schema(name = "SourceReindexResponse", additionalProperties = Schema.AdditionalPropertiesValue.FALSE)
public record SourceReindexResponse(
        @Schema(requiredMode = Schema.RequiredMode.REQUIRED, description = "Files queued for indexing again.")
        int queued,
        @Schema(requiredMode = Schema.RequiredMode.REQUIRED,
                description = "Files whose current version already had queued or running indexing.")
        int alreadyQueued,
        @Schema(requiredMode = Schema.RequiredMode.REQUIRED,
                description = "Files the per-file reindex would refuse: out of scope, excluded or read under another credential revision.")
        int skipped
) {
    public static SourceReindexResponse from(SourceReindexResult result) {
        return new SourceReindexResponse(result.queued(), result.alreadyQueued(), result.skipped());
    }
}
