package io.memoryos.api.search.contract;

import io.memoryos.retrieval.reading.PassageSentences;
import io.swagger.v3.oas.annotations.media.Schema;
import java.util.List;

/**
 * At most two sentences of one passage closest in meaning to the question (cosine similarity at least 0.5), in
 * reading order, for a reader to mark lightly in a passage that holds none of the question's words. Empty when no
 * sentence is close enough.
 */
@Schema(name = "SearchPassageSentences")
public record SearchPassageSentencesResponse(
        @Schema(requiredMode = Schema.RequiredMode.REQUIRED) List<Sentence> sentences) {
    public static SearchPassageSentencesResponse from(List<PassageSentences.Sentence> sentences) {
        return new SearchPassageSentencesResponse(sentences.stream()
                .map(sentence -> new Sentence(sentence.start(), sentence.end(), sentence.text())).toList());
    }

    /** One sentence as character offsets into the passage body (its title and section lines removed), and its text. */
    @Schema(name = "SearchPassageSentence")
    public record Sentence(
            @Schema(requiredMode = Schema.RequiredMode.REQUIRED) int start,
            @Schema(requiredMode = Schema.RequiredMode.REQUIRED) int end,
            @Schema(requiredMode = Schema.RequiredMode.REQUIRED) String text) { }
}
