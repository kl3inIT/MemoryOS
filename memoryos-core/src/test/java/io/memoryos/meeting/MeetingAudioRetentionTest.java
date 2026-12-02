package io.memoryos.meeting;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.zaxxer.hikari.HikariDataSource;
import io.memoryos.TestDatabase;
import io.memoryos.audit.AuditAction;
import io.memoryos.audit.AuditTrail;
import io.memoryos.iam.Authority;
import io.memoryos.iam.IamAccess;
import io.memoryos.iam.IamAuthorization;
import io.memoryos.iam.IamCapability;
import io.memoryos.meeting.persistence.MeetingAudioRepository;
import io.memoryos.meeting.persistence.MeetingRepository;
import io.memoryos.objectstorage.ContentSha256;
import io.memoryos.objectstorage.ObjectContent;
import io.memoryos.objectstorage.ObjectKey;
import io.memoryos.objectstorage.ObjectMetadata;
import io.memoryos.objectstorage.ObjectRangeContent;
import io.memoryos.objectstorage.ObjectStorage;
import io.memoryos.objectstorage.ObjectStorageException;
import io.memoryos.objectstorage.ObjectStorageFailureCode;
import io.memoryos.objectstorage.ObjectUploadAuthorization;
import io.memoryos.objectstorage.ObjectUploadException;
import io.memoryos.objectstorage.ObjectUploadId;
import io.memoryos.objectstorage.ObjectUploadPurpose;
import io.memoryos.objectstorage.ObjectUploadService;
import io.memoryos.objectstorage.ObjectUploadSpecification;
import io.memoryos.objectstorage.ObjectVerificationToken;
import io.memoryos.objectstorage.UploadAuthorization;
import io.memoryos.objectstorage.UploadConstraints;
import io.memoryos.objectstorage.VerifiedObject;
import io.memoryos.objectstorage.application.DefaultObjectWriteService;
import io.memoryos.objectstorage.application.ObjectUploadProperties;
import io.memoryos.objectstorage.persistence.JdbcObjectWriteRepository;
import io.memoryos.objectstorage.persistence.JdbcStoredObjectRepository;
import io.memoryos.shared.ActorId;
import io.memoryos.shared.Sha256;
import io.memoryos.shared.TenantId;
import io.memoryos.voice.BatchTranscriptionService;
import io.memoryos.voice.LiveTranscriptionService;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.time.Duration;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import org.jspecify.annotations.Nullable;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;

/**
 * A meeting keeps its audio until it is deleted: an uploaded recording after it is transcribed or given up on, and
 * what every live socket received, stored a minute at a time through the object write registry. Deleting the meeting
 * deletes all of it, and nothing is left behind when a piece cannot be stored or the meeting goes while it records.
 */
@SuppressWarnings({"SqlResolve", "SqlNoDataSourceInspection"})
class MeetingAudioRetentionTest {
    /** 100 ms of PCM16 at 24 kHz, the size of a browser's capture chunk. */
    private static final int PIECE = 4_800;
    private HikariDataSource dataSource;
    private JdbcClient jdbc;
    private MeetingRepository meetings;
    private MemoryStorage storage;
    private RecordingUploads uploads;
    private DefaultObjectWriteService writes;
    private AuditTrail audit;
    private MeetingAudioService audio;
    private MeetingRecordingService recordings;
    private IamAuthorization authorization;
    private UUID tenant, owner;

    @BeforeEach void setup() throws Exception {
        dataSource = TestDatabase.freshPostgres();
        jdbc = JdbcClient.create(dataSource);
        meetings = new MeetingRepository(jdbc);
        storage = new MemoryStorage();
        uploads = new RecordingUploads();
        audit = mock(AuditTrail.class);
        jdbc.sql("ALTER TABLE tenants DROP CONSTRAINT uq_tenants_deployment_slot").update();
        tenant = UUID.randomUUID();
        jdbc.sql("INSERT INTO tenants(id, slug, display_name, status, bootstrap_reference) VALUES (:id, :slug, 'Sample', 'ACTIVE', 'test')")
                .param("id", tenant).param("slug", tenant.toString()).update();
        owner = UUID.randomUUID();
        jdbc.sql("INSERT INTO actors(id) VALUES (:id)").param("id", owner).update();
        jdbc.sql("INSERT INTO tenant_memberships(tenant_id, actor_id, role, status) VALUES (:tenant, :actor, 'MEMBER', 'ACTIVE')")
                .param("tenant", tenant).param("actor", owner).update();
        authorization = mock(IamAuthorization.class);
        when(authorization.require(any(), eq(IamCapability.CHAT_WRITE), eq(false)))
                .thenReturn(new IamAccess(new TenantId(tenant), Authority.GLOBAL));
        var transactions = new DataSourceTransactionManager(dataSource);
        var objects = new JdbcStoredObjectRepository(jdbc);
        writes = new DefaultObjectWriteService(objects, new JdbcObjectWriteRepository(jdbc), storage,
                new ObjectUploadProperties(Duration.ofMinutes(5), Duration.ofSeconds(30), Duration.ofMinutes(5),
                        Duration.ofMinutes(1), 20), transactions);
        audio = new MeetingAudioService(authorization, meetings, new MeetingAudioRepository(jdbc), storage, writes,
                audit, transactions);
        var service = new MeetingService(authorization, meetings, mock(LiveTranscriptionService.class), audio);
        recordings = new MeetingRecordingService(authorization, meetings, uploads, storage,
                mock(BatchTranscriptionService.class), service, audio, transactions);
    }

    @AfterEach void close() { if (dataSource != null) dataSource.close(); }

    @Test void aSocketsAudioIsStoredAMinuteAtATimeAndTheRestWhenItCloses() throws Exception {
        UUID meeting = meeting();
        var track = audio.record(tenant, meeting, Meeting.Track.MIC, 90_000);
        speak(track, 119_900);
        assertEquals(1, pieces(), "the first minute is stored once it is complete");
        speak(track, 30_100);
        assertEquals(2, pieces());
        track.close();
        assertEquals(3, pieces(), "the rest is stored when the socket closes");

        var kept = audio.recordings(tenant, meeting);
        assertEquals(1, kept.size());
        var recording = kept.getFirst();
        assertEquals(Meeting.Track.MIC, recording.track());
        assertEquals(90_000, recording.startMs(), "time 0 of the file is the socket's first sample");
        assertEquals(240_000, recording.endMs());
        assertEquals(3, jdbc.sql("SELECT count(*) FROM object_writes WHERE status = 'ADOPTED'").query(Integer.class).single(),
                "every piece is adopted by the meeting, so no cleanup takes it");

        var actor = new ActorId(owner);
        byte[] whole;
        try (var read = audio.open(actor, meeting, recording.id(), null)) {
            assertEquals("audio/ogg", read.mediaType());
            whole = read.inputStream().readAllBytes();
            assertEquals(read.sizeBytes(), whole.length);
        }
        assertEquals("OggS", new String(whole, 0, 4));
        int boundary = jdbc.sql("SELECT size_bytes FROM meeting_audio_chunk WHERE seq = 0").query(Integer.class).single();
        try (var read = audio.open(actor, meeting, recording.id(),
                new MeetingAudioService.ByteRange(boundary - 10, boundary + 9))) {
            assertArrayEquals(Arrays.copyOfRange(whole, boundary - 10, boundary + 10), read.inputStream().readAllBytes(),
                    "a range across two pieces reads both");
        }
        try (var read = audio.open(actor, meeting, recording.id(), new MeetingAudioService.ByteRange(whole.length - 5,
                Long.MAX_VALUE))) {
            assertEquals(new MeetingAudioService.ByteRange(whole.length - 5, whole.length - 1), read.range());
            assertEquals(5, read.inputStream().readAllBytes().length);
        }
        var past = assertThrows(MeetingAudioService.RangeNotSatisfiableException.class,
                () -> audio.open(actor, meeting, recording.id(), new MeetingAudioService.ByteRange(whole.length, whole.length)));
        assertEquals(whole.length, past.sizeBytes());
        verify(audit, times(1)).recordSeparately(argThat(event -> event.action() == AuditAction.MEETING_AUDIO_READ
                && event.details().get("recording").equals(recording.id().toString())));
        assertEquals("MEETING_NOT_FOUND", assertThrows(MeetingException.class,
                () -> audio.open(actor, meeting, UUID.randomUUID(), null)).code(), "a recording of no meeting of the reader's");
    }

    @Test void anotherTenantNeverReadsTheAudio() {
        UUID meeting = meeting();
        var track = audio.record(tenant, meeting, Meeting.Track.MIC, 0);
        speak(track, 2_000);
        track.close();
        var recording = audio.recordings(tenant, meeting).getFirst();
        UUID foreign = UUID.randomUUID(), stranger = UUID.randomUUID();
        jdbc.sql("INSERT INTO tenants(id, slug, display_name, status, bootstrap_reference) VALUES (:id, :slug, 'Other', 'ACTIVE', 'test')")
                .param("id", foreign).param("slug", foreign.toString()).update();
        jdbc.sql("INSERT INTO actors(id) VALUES (:id)").param("id", stranger).update();
        jdbc.sql("INSERT INTO tenant_memberships(tenant_id, actor_id, role, status) VALUES (:tenant, :actor, 'OWNER', 'ACTIVE')")
                .param("tenant", foreign).param("actor", stranger).update();
        when(authorization.require(eq(new ActorId(stranger)), eq(IamCapability.CHAT_WRITE), eq(false)))
                .thenReturn(new IamAccess(new TenantId(foreign), Authority.GLOBAL));

        assertEquals("MEETING_NOT_FOUND", assertThrows(MeetingException.class,
                () -> audio.open(new ActorId(stranger), meeting, recording.id(), null)).code(),
                "a meeting of another Tenant answers as one that does not exist");
        verify(audit, times(0)).recordSeparately(any());
    }

    @Test void aPieceThatCannotBeStoredEndsItsSegmentAndTheNextAudioStartsAnother() {
        UUID meeting = meeting();
        var track = audio.record(tenant, meeting, Meeting.Track.TAB, 0);
        storage.failWrites = true;
        speak(track, 60_000);
        storage.failWrites = false;
        speak(track, 30_000);
        track.close();

        var kept = audio.recordings(tenant, meeting);
        assertEquals(1, kept.size(), "the lost minute is a gap, not a file whose times are wrong");
        assertEquals(60_000, kept.getFirst().startMs());
        assertEquals(90_000, kept.getFirst().endMs());
        assertEquals(1, pieces());
    }

    @Test void aMeetingDeletedWhileItRecordsKeepsNothingOfIt() {
        UUID meeting = meeting();
        var track = audio.record(tenant, meeting, Meeting.Track.MIC, 0);
        speak(track, 10_000);
        jdbc.sql("DELETE FROM meeting WHERE id = :id").param("id", meeting).update();
        track.close();

        assertEquals(0, pieces());
        assertEquals(1, jdbc.sql("SELECT count(*) FROM object_writes WHERE status = 'DISCARDED'").query(Integer.class).single(),
                "the staged piece is discarded, so the object cleanup deletes its bytes");
        speak(track, 1_000);
        assertEquals(1, storage.writes, "a closed track stores nothing more");
    }

    @Test void aTranscribedRecordingIsKeptAndPlaysFromItsStart() throws Exception {
        UUID meeting = meeting();
        UUID upload = queued(meeting);
        var claim = meetings.claimAudio(Duration.ofMinutes(10), MeetingRecordingService.MAX_ATTEMPTS).orElseThrow();
        assertTrue(meetings.writeAudio(tenant, meeting, claim.attempts(), "SONIOX", "stt-async-v5", true, List.of(
                new Meeting.Utterance(UUID.randomUUID(), Meeting.Track.MIC, "1", 1_000, 4_000, "Chốt ngân sách.", 0.9))));
        storage.put("raw/" + upload, "fake-m4a-bytes".getBytes(), "audio/mp4");

        assertFalse(recordings.transcribeNext());
        assertTrue(uploads.retired.isEmpty(), "nothing retires a recording but deleting its meeting");
        assertEquals(List.of(new Meeting.Recording(upload, Meeting.Track.MIC, 0, 4_000)), audio.recordings(tenant, meeting));
        try (var read = audio.open(new ActorId(owner), meeting, upload, new MeetingAudioService.ByteRange(5, 7))) {
            assertEquals("audio/mp4", read.mediaType(), "an upload plays in the container it arrived in");
            assertEquals("m4a", new String(read.inputStream().readAllBytes()));
        }
    }

    @Test void deletingAMeetingDeletesItsRecordingAndEveryPieceOfItsLiveAudio() {
        UUID meeting = meeting();
        UUID upload = queued(meeting);
        var claim = meetings.claimAudio(Duration.ofMinutes(10), MeetingRecordingService.MAX_ATTEMPTS).orElseThrow();
        assertTrue(meetings.writeAudio(tenant, meeting, claim.attempts(), "SONIOX", "stt-async-v5", true, List.of()));
        var track = audio.record(tenant, meeting, Meeting.Track.MIC, 0);
        speak(track, 61_000);
        track.close();
        assertEquals(2, pieces());
        // The API's storage account may not delete objects; only the Worker's may.
        storage.denyDeletes = true;

        recordings.delete(new ActorId(owner), meeting);

        assertTrue(meetings.find(tenant, owner, meeting).isEmpty());
        assertEquals(List.of(upload), uploads.retired, "the upload is retired with the meeting");
        assertEquals(0, pieces());
        assertEquals(List.of("DISCARDED", "DISCARDED"),
                jdbc.sql("SELECT status FROM object_writes").query(String.class).list(),
                "every piece of the live audio is handed to the object cleanup");
        assertEquals(2, storage.objects.size(), "the API deleted no object itself");

        storage.denyDeletes = false;
        assertEquals(2, writes.cleanup(16), "the Worker's cleanup deletes the bytes at its next sweep");
        assertTrue(storage.objects.isEmpty(), "no piece outlives the meeting");
        assertEquals(0, jdbc.sql("SELECT count(*) FROM stored_objects").query(Integer.class).single());
        assertEquals(0, jdbc.sql("SELECT count(*) FROM object_writes").query(Integer.class).single());
    }

    @Test void aMeetingAnEarlierDeleteLeftHalfDoneIsDeleted() {
        UUID meeting = meeting();
        var track = audio.record(tenant, meeting, Meeting.Track.MIC, 0);
        speak(track, 2_000);
        track.close();
        // Before this fix, a delete marked the pieces for deletion, then failed to delete them from the API.
        jdbc.sql("UPDATE stored_objects SET state = 'DELETE_PENDING'").update();

        recordings.delete(new ActorId(owner), meeting);

        assertTrue(meetings.find(tenant, owner, meeting).isEmpty());
        assertEquals(1, writes.cleanup(16));
        assertTrue(storage.objects.isEmpty());
    }

    @Test void anUploadThatCannotBeRetiredNowRefusesTheDeleteAsUnavailableAndKeepsEverything() {
        UUID meeting = meeting();
        queued(meeting);
        var track = audio.record(tenant, meeting, Meeting.Track.MIC, 0);
        speak(track, 2_000);
        track.close();
        uploads.failure = new IllegalStateException("database unavailable");

        var refused = assertThrows(MeetingException.class, () -> recordings.delete(new ActorId(owner), meeting));
        assertEquals("MEETING_DELETE_UNAVAILABLE", refused.code(), "a passing failure, not a meeting that changed");
        assertTrue(meetings.find(tenant, owner, meeting).isPresent());
        assertEquals(1, pieces());
        assertEquals(List.of("ADOPTED"), jdbc.sql("SELECT status FROM object_writes").query(String.class).list());

        uploads.failure = null;
        recordings.delete(new ActorId(owner), meeting);
        assertTrue(meetings.find(tenant, owner, meeting).isEmpty(), "deleting again finishes it");
    }

    /** Sends {@code millis} of a quiet tone in browser-sized pieces. */
    private static void speak(TrackAudio track, int millis) {
        byte[] piece = new byte[PIECE];
        for (int i = 0; i < PIECE / 2; i++) {
            short sample = (short) (Math.sin(2 * Math.PI * 220 * i / 24_000.0) * 3_000);
            piece[2 * i] = (byte) sample;
            piece[2 * i + 1] = (byte) (sample >> 8);
        }
        for (int sent = 0; sent < millis; sent += 100) track.append(piece);
    }

    private int pieces() {
        return jdbc.sql("SELECT count(*) FROM meeting_audio_chunk").query(Integer.class).single();
    }

    private UUID meeting() {
        UUID id = UUID.randomUUID();
        meetings.insert(tenant, id, owner, new Meeting.Draft("Họp giao ban", Meeting.Kind.IN_PERSON, "vi", List.of(), List.of()));
        return id;
    }

    private UUID queued(UUID meeting) {
        UUID upload = UUID.randomUUID();
        meetings.reserveAudio(tenant, meeting, upload, "hop.m4a", "audio/mp4", 14, null);
        assertTrue(meetings.queueAudio(tenant, meeting, "raw/" + upload));
        return upload;
    }

    /** Object storage in memory, whose writes and deletes can be made to fail. */
    private static final class MemoryStorage implements ObjectStorage {
        final Map<String, byte[]> objects = new ConcurrentHashMap<>();
        final Map<String, String> types = new ConcurrentHashMap<>();
        volatile boolean failWrites;
        volatile boolean denyDeletes;
        int writes;

        void put(String key, byte[] bytes, String type) {
            objects.put(key, bytes);
            types.put(key, type);
        }

        @Override public void write(ObjectKey key, byte[] content, String mediaType) {
            if (failWrites) throw new ObjectStorageException(ObjectStorageFailureCode.UNAVAILABLE, true, null);
            writes++;
            put(key.value(), content.clone(), mediaType);
        }

        @Override public ObjectMetadata inspect(ObjectKey key) {
            byte[] bytes = objects.get(key.value());
            if (bytes == null) throw new ObjectStorageException(ObjectStorageFailureCode.NOT_FOUND, false, null);
            return new ObjectMetadata(bytes.length, types.get(key.value()), new ContentSha256(Sha256.hex(bytes)));
        }

        @Override public ObjectContent open(ObjectKey key) {
            var metadata = inspect(key);
            InputStream stream = new ByteArrayInputStream(objects.get(key.value()));
            return new ObjectContent() {
                @Override public ObjectMetadata metadata() { return metadata; }
                @Override public InputStream inputStream() { return stream; }
                @Override public void close() {}
            };
        }

        @Override public ObjectRangeContent openRange(ObjectKey key, long first, long last) {
            byte[] bytes = objects.get(key.value());
            if (bytes == null) throw new ObjectStorageException(ObjectStorageFailureCode.NOT_FOUND, false, null);
            long end = Math.min(last, bytes.length - 1);
            var slice = new ByteArrayInputStream(Arrays.copyOfRange(bytes, (int) first, (int) end + 1));
            return new ObjectRangeContent() {
                @Override public long first() { return first; }
                @Override public long last() { return end; }
                @Override public long totalBytes() { return bytes.length; }
                @Override public InputStream inputStream() { return slice; }
                @Override public void close() {}
            };
        }

        @Override public void delete(ObjectKey key) {
            if (denyDeletes) throw new ObjectStorageException(ObjectStorageFailureCode.ACCESS_DENIED, false, null);
            objects.remove(key.value());
            types.remove(key.value());
        }

        @Override public UploadAuthorization authorizeUpload(ObjectKey key, UploadConstraints constraints) {
            throw new UnsupportedOperationException();
        }
    }

    /** Object storage as far as retiring an upload goes: what was retired. */
    private static final class RecordingUploads implements ObjectUploadService {
        final List<UUID> retired = new CopyOnWriteArrayList<>();
        volatile @Nullable RuntimeException failure;

        @Override public void retireAdopted(TenantId tenantId, ObjectUploadId uploadId) {
            var failing = failure;
            if (failing != null) throw failing;
            retired.add(uploadId.value());
        }

        @Override public ObjectUploadAuthorization initiate(TenantId tenantId, ObjectUploadSpecification specification) {
            throw new UnsupportedOperationException();
        }

        @Override public VerifiedObject verify(TenantId tenantId, ObjectUploadId uploadId) {
            throw new UnsupportedOperationException();
        }

        @Override public VerifiedObject verify(TenantId tenantId, ObjectUploadId uploadId, ObjectUploadPurpose purpose) {
            throw new UnsupportedOperationException();
        }

        @Override public ObjectUploadAuthorization resume(TenantId tenantId, ObjectUploadId uploadId, ObjectUploadPurpose purpose) {
            throw new UnsupportedOperationException();
        }

        @Override public void adopt(TenantId tenantId, ObjectUploadId uploadId, ObjectVerificationToken token) {
            throw new UnsupportedOperationException();
        }

        @Override public void discard(TenantId tenantId, ObjectUploadId uploadId, ObjectVerificationToken token) {
            throw new UnsupportedOperationException();
        }

        @Override public void releaseAdopted(TenantId tenantId, ObjectUploadId uploadId) {
            throw new UnsupportedOperationException();
        }
    }
}
