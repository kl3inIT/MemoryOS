package io.memoryos.meeting;

import io.memoryos.meeting.persistence.MeetingAudioRepository;
import java.util.UUID;
import java.util.concurrent.ThreadLocalRandom;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Keeps what one live socket of a meeting receives, so its lines can be played later. The audio is one Ogg Opus
 * segment whose time 0 is the meeting time of the socket's first sample, stored a minute at a time and the rest when
 * the socket closes. A piece that cannot be stored ends the segment, and the next audio starts another one, so the lost
 * minute is a gap between two segments rather than a file whose times are wrong. Nothing here ever fails the socket:
 * the transcript does not depend on the audio being kept.
 */
final class TrackAudio implements AutoCloseable {
    private static final Logger LOG = LoggerFactory.getLogger(TrackAudio.class);
    private static final long SAMPLES_PER_MS = OggOpusStream.SAMPLE_RATE / 1000;

    private final MeetingAudioService store;
    private final UUID tenant;
    private final UUID meeting;
    private final Meeting.Track track;
    private final long offsetMs;
    /** Samples this socket received, kept or not: the clock a new segment starts from. */
    private long received;
    private @Nullable Segment open;
    private boolean stopped;

    TrackAudio(MeetingAudioService store, UUID tenant, UUID meeting, Meeting.Track track, long offsetMs) {
        this.store = store;
        this.tenant = tenant;
        this.meeting = meeting;
        this.track = track;
        this.offsetMs = offsetMs;
    }

    /** The segment being written: its stream, and how much of it is already stored. */
    private static final class Segment {
        private final UUID id = UUID.randomUUID();
        private final long startMs;
        private final OggOpusStream stream = new OggOpusStream(ThreadLocalRandom.current().nextInt());
        private int pieces;
        private long storedBytes;
        private long storedPackets;

        private Segment(long startMs) {
            this.startMs = startMs;
        }
    }

    /** Takes PCM16 24 kHz mono samples, as the socket received them. */
    synchronized void append(byte[] pcm) {
        if (stopped || pcm.length == 0) return;
        var segment = open;
        if (segment == null) open = segment = new Segment(offsetMs + received / SAMPLES_PER_MS);
        try {
            segment.stream.write(pcm);
        } catch (RuntimeException broken) {
            // An encoder that fails once fails again; stop keeping this socket's audio rather than logging every frame.
            stopped = true;
            open = null;
            warn("meeting.audio.encode_failed", broken);
            return;
        }
        received += pcm.length / 2;
        if (segment.stream.pagedPackets() - segment.storedPackets >= MeetingAudioService.CHUNK_PACKETS)
            store(segment, false);
    }

    /** Stores what is left once the socket closes, whatever closed it. */
    @Override
    public synchronized void close() {
        var segment = open;
        open = null;
        if (stopped || segment == null) {
            stopped = true;
            return;
        }
        stopped = true;
        if (segment.stream.heard()) store(segment, true);
    }

    private void store(Segment segment, boolean last) {
        if (last) segment.stream.finish();
        byte[] bytes = segment.stream.drain();
        if (bytes.length == 0) return;
        var stretch = new MeetingAudioRepository.Segment(segment.id, track, segment.startMs,
                segment.startMs + segment.stream.pagedMillis(), segment.storedBytes + bytes.length);
        MeetingAudioService.Stored stored;
        try {
            stored = store.store(tenant, meeting, stretch, segment.pieces, segment.storedBytes, bytes);
        } catch (RuntimeException failure) {
            // This minute is lost; the segment ends with the pieces already stored, and the next audio starts anew.
            if (open == segment) open = null;
            warn("meeting.audio.store_failed", failure);
            return;
        }
        if (stored == MeetingAudioService.Stored.MEETING_GONE) {
            stopped = true;
            open = null;
            return;
        }
        segment.pieces++;
        segment.storedBytes += bytes.length;
        segment.storedPackets = segment.stream.pagedPackets();
    }

    private static void warn(String event, RuntimeException failure) {
        LOG.atWarn().addKeyValue("event", event).addKeyValue("error_type", failure.getClass().getName())
                .log("Meeting audio not kept; the transcript goes on");
    }
}
