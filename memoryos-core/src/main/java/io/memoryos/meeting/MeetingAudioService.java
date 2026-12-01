package io.memoryos.meeting;

import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;
import io.memoryos.audit.AuditAction;
import io.memoryos.audit.AuditRecord;
import io.memoryos.audit.AuditTrail;
import io.memoryos.iam.IamAuthorization;
import io.memoryos.iam.IamCapability;
import io.memoryos.meeting.persistence.MeetingAudioRepository;
import io.memoryos.meeting.persistence.MeetingRepository;
import io.memoryos.objectstorage.ObjectKey;
import io.memoryos.objectstorage.ObjectRangeContent;
import io.memoryos.objectstorage.ObjectStorage;
import io.memoryos.objectstorage.ObjectWriteService;
import io.memoryos.objectstorage.StoredObjectId;
import io.memoryos.objectstorage.StoredObjectRegistry;
import io.memoryos.shared.ActorId;
import io.memoryos.shared.TenantId;
import java.io.IOException;
import java.io.InputStream;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * The audio a meeting keeps so that every line of its transcript can be played: what each live socket received,
 * stored as Ogg Opus a minute at a time, and the recording it was uploaded from. Whoever reads the meeting reads its
 * audio, a byte range at a time; it goes only when the meeting is deleted.
 */
@Service
public class MeetingAudioService {
    /** The live file's media type; Chrome, Edge and Firefox seek an Ogg Opus file through byte ranges. */
    static final String OGG = "audio/ogg";
    /** A piece of a live file: a minute of audio, about 150 KB, so a process that dies loses at most that much. */
    static final long CHUNK_PACKETS = 60L * 50;
    /** Pieces deleted per pass when a meeting is deleted. */
    static final int RELEASE_BATCH = 100;
    /** One event per person and recording in this window: a single play reads the file in several ranges. */
    static final Duration AUDIT_WINDOW = Duration.ofMinutes(10);
    private static final Logger LOG = LoggerFactory.getLogger(MeetingAudioService.class);

    private final IamAuthorization authorization;
    private final MeetingRepository meetings;
    private final MeetingAudioRepository audio;
    private final ObjectStorage storage;
    private final ObjectWriteService writes;
    private final StoredObjectRegistry objects;
    private final AuditTrail audit;
    private final TransactionTemplate tx;
    private final Cache<String, Boolean> audited = Caffeine.newBuilder().expireAfterWrite(AUDIT_WINDOW)
            .maximumSize(10_000).build();

    public MeetingAudioService(IamAuthorization authorization, MeetingRepository meetings, MeetingAudioRepository audio,
            ObjectStorage storage, ObjectWriteService writes, StoredObjectRegistry objects, AuditTrail audit,
            PlatformTransactionManager transactions) {
        this.authorization = authorization;
        this.meetings = meetings;
        this.audio = audio;
        this.storage = storage;
        this.writes = writes;
        this.objects = objects;
        this.audit = audit;
        this.tx = new TransactionTemplate(transactions);
    }

    /** Inclusive byte positions; an open-ended request uses {@link Long#MAX_VALUE} as {@code last}. */
    public record ByteRange(long first, long last) {
        public ByteRange {
            if (first < 0 || last < first) throw new IllegalArgumentException("A byte range is non-negative and ordered.");
        }

        public long length() {
            return last - first + 1;
        }
    }

    /** The requested range starts at or beyond the end of a recording the actor may read. */
    public static final class RangeNotSatisfiableException extends RuntimeException {
        private final long sizeBytes;

        public RangeNotSatisfiableException(long sizeBytes) {
            super("Requested range is outside the recording", null, false, false);
            this.sizeBytes = sizeBytes;
        }

        public long sizeBytes() {
            return sizeBytes;
        }
    }

    /**
     * Bytes of a recording, opened for one reader. {@code range} is the served range clamped to the recording, or null
     * for all of it; the stream reads only the pieces the range touches, opening each as it is reached.
     */
    public record Audio(String mediaType, long sizeBytes, @Nullable ByteRange range, InputStream inputStream)
            implements AutoCloseable {
        @Override
        public void close() {
            try {
                inputStream.close();
            } catch (IOException ignored) {
                // Nothing was written; the object store releases the connection.
            }
        }
    }

    /**
     * The recordings of a meeting, each with the stretch of its track it covers: every live socket's, then the
     * uploaded one, which covers the lines it carried from time 0.
     */
    List<Meeting.Recording> recordings(UUID tenant, UUID meeting) {
        var recordings = new ArrayList<Meeting.Recording>();
        for (var segment : audio.segments(tenant, meeting))
            recordings.add(new Meeting.Recording(segment.id(), segment.track(), segment.startMs(), segment.endMs()));
        audio.upload(tenant, meeting).ifPresent(upload ->
                recordings.add(new Meeting.Recording(upload.id(), Meeting.Track.MIC, 0, upload.endMs())));
        recordings.sort(Comparator.comparing(Meeting.Recording::track).thenComparingLong(Meeting.Recording::startMs));
        return List.copyOf(recordings);
    }

    /**
     * Opens one recording of a meeting the actor reads — its owner, or anybody it is shared with — and records the
     * read. Anything else answers as a meeting that does not exist.
     */
    public Audio open(ActorId actor, UUID meetingId, UUID recordingId, @Nullable ByteRange requested) {
        UUID tenant = authorization.require(actor, IamCapability.CHAT_WRITE, false).tenantId().value();
        var meeting = meetings.read(tenant, actor.value(), meetingId).orElseThrow(MeetingException::notFound);
        var segment = audio.segment(tenant, meetingId, recordingId);
        Audio opened;
        Meeting.Track track;
        if (segment.isPresent()) {
            track = segment.get().track();
            opened = openSegment(tenant, segment.get(), requested);
        } else {
            var upload = audio.upload(tenant, meetingId).filter(candidate -> candidate.id().equals(recordingId))
                    .orElseThrow(MeetingException::notFound);
            track = Meeting.Track.MIC;
            opened = openUpload(upload, requested);
        }
        if (audited.asMap().putIfAbsent(tenant + ":" + actor.value() + ":" + recordingId, Boolean.TRUE) == null)
            audit.recordSeparately(AuditRecord.of(AuditAction.MEETING_AUDIO_READ, new TenantId(tenant)).actor(actor)
                    .resource("MEETING", meetingId, meeting.title()).detail("recording", recordingId.toString())
                    .detail("track", track.name()).build());
        return opened;
    }

    private Audio openSegment(UUID tenant, MeetingAudioRepository.Segment segment, @Nullable ByteRange requested) {
        long size = segment.sizeBytes();
        var range = clamp(requested, size);
        long first = range == null ? 0 : range.first();
        long last = range == null ? size - 1 : range.last();
        var pieces = audio.chunks(tenant, segment.id(), first, last).stream()
                .map(chunk -> new Piece(new ObjectKey(chunk.key()), Math.max(first, chunk.firstByte()) - chunk.firstByte(),
                        Math.min(last, chunk.firstByte() + chunk.sizeBytes() - 1) - chunk.firstByte(), chunk.sizeBytes()))
                .toList();
        long covered = pieces.stream().mapToLong(piece -> piece.last() - piece.first() + 1).sum();
        // Every byte of a segment is in exactly one piece; a gap means a piece is missing.
        if (covered != last - first + 1) throw MeetingException.notFound();
        return new Audio(OGG, size, range, Pieces.opened(storage, pieces));
    }

    private Audio openUpload(MeetingAudioRepository.Upload upload, @Nullable ByteRange requested) {
        var range = clamp(requested, upload.sizeBytes());
        var key = new ObjectKey(upload.key());
        long last = range == null ? upload.sizeBytes() - 1 : range.last();
        var pieces = List.of(new Piece(key, range == null ? 0 : range.first(), last, upload.sizeBytes()));
        return new Audio(upload.mediaType(), upload.sizeBytes(), range, Pieces.opened(storage, pieces));
    }

    private static @Nullable ByteRange clamp(@Nullable ByteRange requested, long size) {
        if (requested == null) return null;
        if (requested.first() >= size) throw new RangeNotSatisfiableException(size);
        return new ByteRange(requested.first(), Math.min(requested.last(), size - 1));
    }

    /** The bytes {@code first..last} of one stored object whose whole size is {@code size}. */
    private record Piece(ObjectKey key, long first, long last, long size) {}

    /**
     * The pieces a range touches, read one after another; each object is opened only when it is reached, except the
     * first, which is opened before any byte is answered so that a missing object fails the request instead of
     * truncating a response already under way.
     */
    private static final class Pieces extends InputStream {
        private final ObjectStorage storage;
        private final List<Piece> pieces;
        private int next;
        private @Nullable ObjectRangeContent current;
        private @Nullable InputStream stream;

        private Pieces(ObjectStorage storage, List<Piece> pieces) {
            this.storage = storage;
            this.pieces = pieces;
        }

        static Pieces opened(ObjectStorage storage, List<Piece> pieces) {
            var read = new Pieces(storage, pieces);
            try {
                read.advance();
            } catch (IOException mismatch) {
                throw MeetingException.notFound();
            }
            return read;
        }

        @Override
        public int read() throws IOException {
            byte[] one = new byte[1];
            int read = read(one, 0, 1);
            return read < 0 ? -1 : one[0] & 0xFF;
        }

        @Override
        public int read(byte[] buffer, int offset, int length) throws IOException {
            if (length == 0) return 0;
            while (true) {
                if (stream == null && !advance()) return -1;
                var open = stream;
                int read = open == null ? -1 : open.read(buffer, offset, length);
                if (read >= 0) return read;
                closeCurrent();
            }
        }

        /** Opens the next piece; false when there is none. */
        private boolean advance() throws IOException {
            if (next >= pieces.size()) return false;
            var piece = pieces.get(next++);
            var content = storage.openRange(piece.key(), piece.first(), piece.last());
            current = content;
            if (content.first() != piece.first() || content.last() != piece.last()
                    || content.totalBytes() != piece.size()) {
                closeCurrent();
                throw new IOException("A stored piece of the recording does not match what was recorded");
            }
            stream = content.inputStream();
            return true;
        }

        @Override
        public void close() {
            closeCurrent();
            next = pieces.size();
        }

        private void closeCurrent() {
            var content = current;
            current = null;
            stream = null;
            if (content != null) content.close();
        }
    }

    /** Starts keeping what one live socket of a meeting receives; the socket's first sample is at {@code offsetMs}. */
    TrackAudio record(UUID tenant, UUID meeting, Meeting.Track track, long offsetMs) {
        return new TrackAudio(this, tenant, meeting, track, offsetMs);
    }

    /** What storing a piece came to. */
    enum Stored { STORED, MEETING_GONE }

    /**
     * Stores the next piece of a live segment. The bytes are staged first, outside any transaction, then adopted in
     * the transaction that records the piece, under a hold on the meeting row: a process that dies in between leaves
     * a staged object the object cleanup deletes, and a meeting deleted meanwhile refuses the piece.
     */
    Stored store(UUID tenant, UUID meeting, MeetingAudioRepository.Segment segment, int seq, long firstByte,
            byte[] bytes) {
        var tenantId = new TenantId(tenant);
        var staged = writes.stage(tenantId, new ObjectWriteService.Specification("meeting-audio.ogg", OGG, false), bytes);
        boolean recorded;
        try {
            recorded = Boolean.TRUE.equals(tx.execute(ignored -> {
                if (!audio.holdMeeting(tenant, meeting)) return false;
                audio.appendChunk(tenant, meeting, segment, new MeetingAudioRepository.Chunk(segment.id(), seq,
                        firstByte, bytes.length, staged.object().id().value(), staged.object().key().value()));
                writes.adopt(tenantId, staged);
                return true;
            }));
        } catch (RuntimeException failure) {
            discard(tenantId, staged);
            throw failure;
        }
        if (recorded) return Stored.STORED;
        discard(tenantId, staged);
        return Stored.MEETING_GONE;
    }

    private void discard(TenantId tenant, ObjectWriteService.StagedObject staged) {
        try {
            writes.discard(tenant, staged);
        } catch (RuntimeException ignored) {
            // The staged object's adoption deadline passes and the object cleanup deletes it.
        }
    }

    /**
     * Deletes a meeting's live audio ahead of the meeting, outside its transaction, a batch at a time. A failure
     * refuses the delete: deleting again picks up where this stopped.
     */
    void release(UUID tenant, UUID meeting) {
        List<MeetingAudioRepository.Chunk> batch;
        while (!(batch = audio.meetingChunks(tenant, meeting, RELEASE_BATCH)).isEmpty()) {
            var pieces = batch;
            try {
                tx.executeWithoutResult(ignored -> pieces.forEach(chunk ->
                        objects.markDeletePending(new TenantId(tenant), new StoredObjectId(chunk.storedObject()))));
                for (var chunk : pieces) storage.delete(new ObjectKey(chunk.key()));
                tx.executeWithoutResult(ignored -> pieces.forEach(chunk -> forget(tenant, chunk)));
            } catch (RuntimeException failure) {
                throw failedToDelete(failure);
            }
        }
    }

    /**
     * Deletes whatever live audio is left, in the caller's transaction, which holds the meeting row for update: a piece
     * a socket stored after {@link #release} is deleted here, and none can be stored after it.
     */
    void releaseLocked(UUID tenant, UUID meeting) {
        try {
            for (var chunk : audio.meetingChunks(tenant, meeting, Integer.MAX_VALUE)) {
                objects.markDeletePending(new TenantId(tenant), new StoredObjectId(chunk.storedObject()));
                storage.delete(new ObjectKey(chunk.key()));
                forget(tenant, chunk);
            }
        } catch (RuntimeException failure) {
            throw failedToDelete(failure);
        }
    }

    private void forget(UUID tenant, MeetingAudioRepository.Chunk chunk) {
        var object = new StoredObjectId(chunk.storedObject());
        writes.releaseAdopted(new TenantId(tenant), object);
        objects.remove(new TenantId(tenant), object);
        audio.deleteChunk(tenant, chunk.segment(), chunk.seq());
    }

    private static MeetingException failedToDelete(RuntimeException failure) {
        LOG.atWarn().addKeyValue("event", "meeting.audio.delete_failed")
                .addKeyValue("error_type", failure.getClass().getName())
                .log("Meeting audio not deleted; deleting the meeting again finishes it");
        return MeetingException.conflict();
    }
}
