package io.memoryos.api.search.contract;

import io.memoryos.retrieval.query.SearchRequestException;
import io.swagger.v3.oas.annotations.media.Schema;
import java.util.UUID;

/** The question a passage was matched by meaning for, and the generation the search result named. */
@Schema(name = "SearchPassageSentencesRequest")
public record SearchPassageSentencesRequest(
        @Schema(requiredMode = Schema.RequiredMode.REQUIRED) UUID generation,
        @Schema(requiredMode = Schema.RequiredMode.REQUIRED, maxLength = 1000) String query) {
    @SuppressWarnings("ConstantValue") // JSON can still bind a missing member to null.
    public SearchPassageSentencesRequest {
        if (generation == null || query == null) throw new SearchRequestException();
    }
}
