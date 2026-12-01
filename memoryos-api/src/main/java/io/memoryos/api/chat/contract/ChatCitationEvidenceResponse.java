package io.memoryos.api.chat.contract;

import static io.swagger.v3.oas.annotations.media.Schema.RequiredMode.REQUIRED;

import io.memoryos.chat.ChatCitationEvidence;
import io.swagger.v3.oas.annotations.media.Schema;
import java.util.List;
import org.jspecify.annotations.Nullable;

/**
 * #1006: what an answer's citation check found for each {@code [n]} mark, in order. Segments are named by passage,
 * fingerprint and offsets into the passage body, never by text: the text is read through the Chat passage reader.
 */
@Schema(name = "ChatCitationEvidence")
public record ChatCitationEvidenceResponse(
        @Schema(requiredMode = REQUIRED, description = "NOT_CHECKED: no check was made (an answer from before checks, "
                + "stopped, failed or without a Document citation); CHECKING: still running, read again; CHECKED: "
                + "occurrences hold the result; FAILED: failed or timed out")
        ChatCitationEvidence.Status status,
        @Schema(requiredMode = REQUIRED, description = "Every [n] mark of the answer in prose, in order; empty unless CHECKED")
        List<Occurrence> occurrences) {

    @Schema(name = "ChatCitationOccurrence")
    public record Occurrence(
            @Schema(requiredMode = REQUIRED, description = "The mark's place among the answer's marks, from 0") int index,
            @Schema(requiredMode = REQUIRED, description = "The number the answer wrote") int citationId,
            @Schema(requiredMode = REQUIRED, description = "SUPPORTED: in the cited source; MOVED: only in one other "
                    + "source, which it opens instead; SEVERAL: needs several sources or could belong to more than one; "
                    + "NONE: nothing found; UNCHECKED: not a Document citation")
            ChatCitationEvidence.Outcome outcome,
            @Schema(requiredMode = REQUIRED, types = {"integer", "null"}, description = "The source this mark opens on: "
                    + "the cited one, or the other one when MOVED; null when UNCHECKED")
            @Nullable Integer sourceCitationId,
            @Schema(requiredMode = REQUIRED, description = "The segments to highlight; empty unless SUPPORTED or MOVED")
            List<Segment> segments) {}

    @Schema(name = "ChatCitationSegment")
    public record Segment(
            @Schema(requiredMode = REQUIRED, description = "The passage's ordinal in the source document") int ordinal,
            @Schema(requiredMode = REQUIRED, description = "SHA-256 of the passage body the segment was found in", pattern = "^[0-9a-f]{64}$")
            String fingerprint,
            @Schema(requiredMode = REQUIRED, description = "Start offset into the passage body, in UTF-16 code units") int start,
            @Schema(requiredMode = REQUIRED, description = "End offset into the passage body, exclusive") int end,
            @Schema(requiredMode = REQUIRED) ChatCitationEvidence.Kind kind) {}

    public static ChatCitationEvidenceResponse from(ChatCitationEvidence evidence) {
        return new ChatCitationEvidenceResponse(evidence.status(), evidence.occurrences().stream()
                .map(occurrence -> new Occurrence(occurrence.index(), occurrence.citationId(), occurrence.outcome(),
                        occurrence.sourceCitationId(), occurrence.segments().stream()
                        .map(segment -> new Segment(segment.ordinal(), segment.fingerprint(), segment.start(),
                                segment.end(), segment.kind())).toList())).toList());
    }
}
