package io.memoryos.meeting;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.UUID;
import org.jspecify.annotations.Nullable;

/** Meeting read models. Every value belongs to the owner's own meeting. */
public final class Meeting {
    private Meeting() {}

    /** Online: the owner's microphone and the shared meeting tab. In person: one microphone hears the room. */
    public enum Kind { ONLINE, IN_PERSON }

    /** A meeting records live, transcribes an uploaded recording, or is finished. */
    public enum Status { RECORDING, TRANSCRIBING, ENDED }

    /** Where an uploaded recording is: never uploaded, reserved, queued, running, transcribed or given up on. */
    public enum AudioStatus { NONE, WAITING, PENDING, RUNNING, DONE, FAILED }

    /** An uploaded recording, as the owner watches it being transcribed. It is kept until the meeting is deleted. */
    public record Audio(AudioStatus status, @Nullable String failure, @Nullable String filename,
                        long sizeBytes, @Nullable String provider) {}

    /** The audio source of an utterance. */
    public enum Track { MIC, TAB }

    /**
     * Kept audio of one track from {@code startMs} to {@code endMs} of the meeting: one live socket's, or the uploaded
     * recording's. A line can be played when a recording of its track covers it.
     */
    public record Recording(UUID id, Track track, long startMs, long endMs) {}

    /** Where a meeting's generated minutes are: never asked for, queued, running, written or given up on. */
    public enum MinutesStatus { NONE, PENDING, RUNNING, READY, FAILED }

    /** A decision the meeting reached, work it handed out, or a subject it moved on to. */
    public enum ItemKind { DECISION, ACTION, TOPIC }

    /** One voice of a meeting, as its utterances and its speaker row know it. */
    public record SpeakerRef(Track track, String label) {}

    /**
     * A decision the meeting reached or work it handed out, with the line it rests on. Work is owned by a voice of the
     * meeting, named whenever it is shown, or by a name as written; never both.
     */
    public record MinutesItem(UUID id, ItemKind kind, String text, @Nullable String owner, @Nullable String due,
                              @Nullable String quote, @Nullable UUID sourceUtteranceId, boolean done,
                              boolean edited, @Nullable SpeakerRef ownerSpeaker) {
        public MinutesItem(UUID id, ItemKind kind, String text, @Nullable String owner, @Nullable String due,
                @Nullable String quote, @Nullable UUID sourceUtteranceId, boolean done) {
            this(id, kind, text, owner, due, quote, sourceUtteranceId, done, false, null);
        }

        public MinutesItem(UUID id, ItemKind kind, String text, @Nullable String owner, @Nullable String due,
                @Nullable String quote, @Nullable UUID sourceUtteranceId, boolean done, boolean edited) {
            this(id, kind, text, owner, due, quote, sourceUtteranceId, done, edited, null);
        }
    }

    /** What a run of the minutes job produced, as the owner reads it. */
    public record Minutes(MinutesStatus status, @Nullable String failure, String summary, String kind,
                          @Nullable Instant generatedAt, List<MinutesItem> decisions, List<MinutesItem> actions,
                          boolean edited, List<MinutesItem> topics) {
        public Minutes(MinutesStatus status, @Nullable String failure, String summary, String kind,
                @Nullable Instant generatedAt, List<MinutesItem> decisions, List<MinutesItem> actions) {
            this(status, failure, summary, kind, generatedAt, decisions, actions, false, List.of());
        }
    }

    /** What part of the minutes a change was made to. */
    public enum MinutesField { SUMMARY, TEXT, OWNER, DUE }

    public record Summary(UUID id, String title, Kind kind, Status status, int participants, long durationMs,
                          Instant createdAt, @Nullable Instant endedAt, boolean owned) {}

    /** Somebody the meeting is shared with: one member, or every member of one Group. */
    public enum ReaderKind { MEMBER, GROUP }

    public record Reader(ReaderKind kind, UUID id, String name) {}

    public record Detail(UUID id, String title, Kind kind, @Nullable String language, List<String> participants,
                         List<String> terms, String notes, Status status, @Nullable String provider, boolean diarized,
                         Instant createdAt, @Nullable Instant endedAt, long revision, List<Speaker> speakers,
                         List<Utterance> utterances, Minutes minutes, Audio audio, boolean owned,
                         List<Reader> readers, List<UUID> starred, List<Bookmark> bookmarks,
                         boolean correcting, List<Recording> recordings) {

        public Detail(UUID id, String title, Kind kind, @Nullable String language, List<String> participants,
                List<String> terms, String notes, Status status, @Nullable String provider, boolean diarized,
                Instant createdAt, @Nullable Instant endedAt, long revision, List<Speaker> speakers,
                List<Utterance> utterances, Minutes minutes, Audio audio, boolean owned, List<Reader> readers,
                List<UUID> starred, List<Bookmark> bookmarks) {
            this(id, title, kind, language, participants, terms, notes, status, provider, diarized, createdAt,
                    endedAt, revision, speakers, utterances, minutes, audio, owned, readers, starred, bookmarks, false,
                    List.of());
        }

        /** A meeting read for a document rather than for a person carries nobody's marks. */
        public Detail(UUID id, String title, Kind kind, @Nullable String language, List<String> participants,
                List<String> terms, String notes, Status status, @Nullable String provider, boolean diarized,
                Instant createdAt, @Nullable Instant endedAt, long revision, List<Speaker> speakers,
                List<Utterance> utterances, Minutes minutes, Audio audio, boolean owned, List<Reader> readers) {
            this(id, title, kind, language, participants, terms, notes, status, provider, diarized, createdAt,
                    endedAt, revision, speakers, utterances, minutes, audio, owned, readers, List.of(), List.of(),
                    false, List.of());
        }
    }

    /** The owner's notes as stored, and the revision the next save must name. */
    public record Notes(String notes, long revision) {}

    /** The name and the people of a meeting as stored, and the revision the next save must name. */
    public record Particulars(String title, List<String> participants, long revision) {}

    /** The summary as it now reads, and whether the words standing in the minutes are the owner's. */
    public record MinutesSummary(String summary, boolean edited) {}

    /**
     * A moment somebody marked while the meeting was still running, when there was no line yet to star. Times are
     * milliseconds from the start of the recording, the same clock the utterances are on.
     */
    public record Bookmark(UUID id, long atMs, String label) {}

    public record Speaker(Track track, String label, @Nullable String name,
                          @Nullable SpeakerSuggestion suggestion) {
        public Speaker(Track track, String label, @Nullable String name) {
            this(track, label, name, null);
        }
    }

    /**
     * The name this voice gave itself, and the line where it did. Offered to the owner only; accepting it is the
     * ordinary rename, and dismissing it keeps the automatic label without asking again.
     */
    public record SpeakerSuggestion(String name, UUID utteranceId, double confidence) {}

    /** One line as it now reads, and the voice it now belongs to. */
    public record LineSpeaker(Utterance utterance, Speaker speaker) {}

    public record Utterance(UUID id, Track track, String speaker, long startMs, long endMs, String text,
                            double confidence, List<Span> spans, @Nullable EditSource editSource) {
        public Utterance {
            // The text is trimmed and capped after the provider wrote it, so a stretch can fall outside; drop it
            // rather than store an offset that points past the line a reader sees.
            spans = Span.words(text, spans.stream().filter(span -> span.start() >= 0 && span.end() <= text.length()
                    && span.start() < span.end()).toList());
        }

        public Utterance(UUID id, Track track, String speaker, long startMs, long endMs, String text,
                double confidence) {
            this(id, track, speaker, startMs, endMs, text, confidence, List.of(), null);
        }

        public Utterance(UUID id, Track track, String speaker, long startMs, long endMs, String text,
                double confidence, List<Span> spans) {
            this(id, track, speaker, startMs, endMs, text, confidence, spans, null);
        }
    }

    /** A stretch of an utterance the provider was unsure of, by character offset, half-open. */
    public record Span(int start, int end, double confidence) {
        /**
         * Widens each stretch to the words it touches and joins the ones that then overlap. Soniox scores pieces of
         * words, so a mark can cover "Tr" of "Trực"; asking about or replacing half a word puts the rest of it back
         * twice ("Trựcực"). Stored marks stay as the provider gave them; everyone reads whole words.
         */
        static List<Span> words(String text, List<Span> spans) {
            var widened = new ArrayList<Span>(spans.size());
            for (var span : spans.stream().sorted(Comparator.comparingInt(Span::start)).toList()) {
                int start = wordStart(text, span.start()), end = wordEnd(text, span.end());
                var last = widened.isEmpty() ? null : widened.getLast();
                if (last != null && start < last.end())
                    widened.set(widened.size() - 1, new Span(last.start(), Math.max(last.end(), end),
                            Math.min(last.confidence(), span.confidence())));
                else widened.add(new Span(start, end, span.confidence()));
            }
            return List.copyOf(widened);
        }

        /** Where the word holding {@code offset} begins. */
        public static int wordStart(String text, int offset) {
            int at = offset;
            while (at > 0 && inWord(text.charAt(at - 1))) at--;
            return at;
        }

        /** Where the word holding the character before {@code offset} ends. */
        public static int wordEnd(String text, int offset) {
            int at = offset;
            while (at < text.length() && inWord(text.charAt(at))) at++;
            return at;
        }

        private static boolean inWord(char character) {
            return Character.isLetterOrDigit(character) || Character.getType(character) == Character.NON_SPACING_MARK;
        }
    }

    /** Who last changed what an utterance says. Absent means nobody has: the provider's own words still stand. */
    public enum EditSource { MODEL, HUMAN }

    /** What became of a proposal. */
    public enum CorrectionStatus { PENDING, ACCEPTED, KEPT, REVERTED }

    /**
     * One proposal for one uncertain stretch. It carries the model's own reasons and scores so the owner can weigh
     * it; nothing in the transcript changes until the owner decides.
     */
    public record Correction(UUID id, UUID utteranceId, UUID runId, int start, int end, String before, String after,
                             String reason, double confidence, double contextFit, double meaningSafe,
                             boolean matchedGlossary, CorrectionStatus status) {}

    /** What the owner enters before recording. */
    public record Draft(String title, Kind kind, @Nullable String language, List<String> participants, List<String> terms) {}
}
