package io.memoryos.chat;

import java.util.List;
import org.jspecify.annotations.Nullable;

/**
 * #1006: what an answer's citation check found, for each {@code [n]} occurrence in its order. It names segments by
 * passage, fingerprint and offsets into the passage body, never by their text, so a conversation keeps no document
 * content its reader may lose access to; the text is read through the Chat passage reader, which checks access and
 * the fingerprint on every read.
 */
public record ChatCitationEvidence(Status status, List<Occurrence> occurrences) {
    public static final ChatCitationEvidence NOT_CHECKED = new ChatCitationEvidence(Status.NOT_CHECKED, List.of());
    public static final ChatCitationEvidence CHECKING = new ChatCitationEvidence(Status.CHECKING, List.of());
    public static final ChatCitationEvidence FAILED = new ChatCitationEvidence(Status.FAILED, List.of());

    public ChatCitationEvidence {
        occurrences = List.copyOf(occurrences);
    }

    /**
     * {@code NOT_CHECKED}: no check was made (an answer from before checks, stopped, failed, or without a Document
     * citation); {@code CHECKING}: still running; {@code FAILED}: failed, refused or timed out.
     */
    public enum Status { NOT_CHECKED, CHECKING, CHECKED, FAILED }

    public enum Outcome {
        /** The evidence is in the cited source. */
        SUPPORTED,
        /** The evidence is only in one other source of the turn, which this occurrence opens instead. */
        MOVED,
        /** The evidence needs several sources, or could belong to more than one other source. */
        SEVERAL,
        /** Nothing found supports the whole statement. */
        NONE,
        /** The mark is not a Document citation of the turn. */
        UNCHECKED
    }

    public enum Kind { SENTENCE, ROW }

    /** A supporting segment: {@code body.substring(start, end)} of the passage at {@code ordinal} whose body has {@code fingerprint}. */
    public record Segment(int ordinal, String fingerprint, int start, int end, Kind kind) {}

    /**
     * One {@code [n]} mark: its place among the answer's marks, the number written, what was found and the source it
     * opens on ({@code n}, or the other source when moved), with the segments to highlight.
     */
    public record Occurrence(int index, int citationId, Outcome outcome, @Nullable Integer sourceCitationId,
                             List<Segment> segments) {
        public Occurrence {
            segments = List.copyOf(segments);
        }
    }
}
