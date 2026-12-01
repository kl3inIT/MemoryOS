package io.memoryos.meeting.persistence;

import io.memoryos.meeting.Meeting;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/**
 * The audio a meeting keeps: the pieces of its live tracks and the recording it was uploaded from. Pieces are written
 * as a track records and read range by range as a line is played; they go only with the meeting.
 */
@Repository
@SuppressWarnings({"SqlResolve", "SqlNoDataSourceInspection"})
public class MeetingAudioRepository {
    private final JdbcClient jdbc;

    public MeetingAudioRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** One stretch of a live track, as stored so far. */
    public record Segment(UUID id, Meeting.Track track, long startMs, long endMs, long sizeBytes) {}

    /** A stored piece of a segment: where it starts in the segment's file, its size and its object. */
    public record Chunk(UUID segment, int seq, long firstByte, int sizeBytes, UUID storedObject, String key) {}

    /** The recording a meeting was uploaded from, kept after it was transcribed. */
    public record Upload(UUID id, String key, String mediaType, long sizeBytes, long endMs) {}

    /**
     * Holds the meeting against deletion until the caller's transaction ends, and says whether it still exists. A
     * piece is recorded only under this lock, so the delete, which locks the row for update, sees every piece.
     */
    public boolean holdMeeting(UUID tenant, UUID meeting) {
        return jdbc.sql("SELECT 1 FROM meeting WHERE tenant_id = :tenant AND id = :meeting FOR SHARE")
                .param("tenant", tenant).param("meeting", meeting).query(Integer.class).optional().isPresent();
    }

    /**
     * Records the next stored piece of a segment and how far the segment now reaches; the first piece creates it.
     * The segment's time and size only grow, so a piece recorded late never shortens it.
     */
    public void appendChunk(UUID tenant, UUID meeting, Segment segment, Chunk chunk) {
        jdbc.sql("""
                INSERT INTO meeting_audio_segment(tenant_id, id, meeting_id, track, start_ms, end_ms, size_bytes)
                VALUES (:tenant, :id, :meeting, :track, :start, :end, :size)
                ON CONFLICT (tenant_id, id) DO UPDATE
                    SET end_ms = GREATEST(meeting_audio_segment.end_ms, EXCLUDED.end_ms),
                        size_bytes = GREATEST(meeting_audio_segment.size_bytes, EXCLUDED.size_bytes)
                """).param("tenant", tenant).param("id", segment.id()).param("meeting", meeting)
                .param("track", segment.track().name()).param("start", segment.startMs())
                .param("end", segment.endMs()).param("size", segment.sizeBytes()).update();
        jdbc.sql("""
                INSERT INTO meeting_audio_chunk(tenant_id, segment_id, seq, first_byte, size_bytes, stored_object_id,
                                                object_key)
                VALUES (:tenant, :segment, :seq, :first, :size, :object, :key)
                """).param("tenant", tenant).param("segment", chunk.segment()).param("seq", chunk.seq())
                .param("first", chunk.firstByte()).param("size", chunk.sizeBytes())
                .param("object", chunk.storedObject()).param("key", chunk.key()).update();
    }

    /** A meeting's live segments, in time order per track. */
    public List<Segment> segments(UUID tenant, UUID meeting) {
        return jdbc.sql("""
                SELECT id, track, start_ms, end_ms, size_bytes FROM meeting_audio_segment
                WHERE tenant_id = :tenant AND meeting_id = :meeting ORDER BY track, start_ms, id
                """).param("tenant", tenant).param("meeting", meeting)
                .query((r, ignored) -> new Segment(r.getObject("id", UUID.class),
                        Meeting.Track.valueOf(r.getString("track")), r.getLong("start_ms"), r.getLong("end_ms"),
                        r.getLong("size_bytes"))).list();
    }

    /** One segment of this meeting. */
    public Optional<Segment> segment(UUID tenant, UUID meeting, UUID id) {
        return jdbc.sql("""
                SELECT id, track, start_ms, end_ms, size_bytes FROM meeting_audio_segment
                WHERE tenant_id = :tenant AND meeting_id = :meeting AND id = :id
                """).param("tenant", tenant).param("meeting", meeting).param("id", id)
                .query((r, ignored) -> new Segment(r.getObject("id", UUID.class),
                        Meeting.Track.valueOf(r.getString("track")), r.getLong("start_ms"), r.getLong("end_ms"),
                        r.getLong("size_bytes"))).optional();
    }

    /** The pieces of a segment that hold any of the bytes {@code first..last}, in order. */
    public List<Chunk> chunks(UUID tenant, UUID segment, long first, long last) {
        return jdbc.sql("""
                SELECT segment_id, seq, first_byte, size_bytes, stored_object_id, object_key FROM meeting_audio_chunk
                WHERE tenant_id = :tenant AND segment_id = :segment
                  AND first_byte <= :last AND first_byte + size_bytes > :first
                ORDER BY seq
                """).param("tenant", tenant).param("segment", segment).param("first", first).param("last", last)
                .query(MeetingAudioRepository::chunk).list();
    }

    /** Up to {@code limit} stored pieces of a meeting, for deleting them with it. */
    public List<Chunk> meetingChunks(UUID tenant, UUID meeting, int limit) {
        return jdbc.sql("""
                SELECT c.segment_id, c.seq, c.first_byte, c.size_bytes, c.stored_object_id, c.object_key
                FROM meeting_audio_chunk c
                JOIN meeting_audio_segment s ON s.tenant_id = c.tenant_id AND s.id = c.segment_id
                WHERE c.tenant_id = :tenant AND s.meeting_id = :meeting
                ORDER BY c.segment_id, c.seq LIMIT :limit
                """).param("tenant", tenant).param("meeting", meeting).param("limit", limit)
                .query(MeetingAudioRepository::chunk).list();
    }

    /** Forgets a piece whose object was deleted. */
    public void deleteChunk(UUID tenant, UUID segment, int seq) {
        jdbc.sql("DELETE FROM meeting_audio_chunk WHERE tenant_id = :tenant AND segment_id = :segment AND seq = :seq")
                .param("tenant", tenant).param("segment", segment).param("seq", seq).update();
    }

    /**
     * The recording this meeting was uploaded from, once it has been transcribed; it reaches the end of the last line
     * it carried. A recording transcribed before recordings were kept has no key left.
     */
    public Optional<Upload> upload(UUID tenant, UUID meeting) {
        return jdbc.sql("""
                SELECT m.audio_upload_id, m.audio_key, m.audio_media_type, m.audio_size_bytes,
                       COALESCE((SELECT max(u.end_ms) FROM meeting_utterance u
                                 WHERE u.tenant_id = m.tenant_id AND u.meeting_id = m.id AND u.track = 'MIC'), 0) AS end_ms
                FROM meeting m
                WHERE m.tenant_id = :tenant AND m.id = :meeting AND m.audio_status = 'DONE'
                  AND m.audio_upload_id IS NOT NULL AND m.audio_key IS NOT NULL
                """).param("tenant", tenant).param("meeting", meeting)
                .query((r, ignored) -> new Upload(r.getObject("audio_upload_id", UUID.class), r.getString("audio_key"),
                        r.getString("audio_media_type"), r.getLong("audio_size_bytes"), r.getLong("end_ms")))
                .optional();
    }

    private static Chunk chunk(ResultSet r, int ignored) throws SQLException {
        return new Chunk(r.getObject("segment_id", UUID.class), r.getInt("seq"), r.getLong("first_byte"),
                r.getInt("size_bytes"), r.getObject("stored_object_id", UUID.class), r.getString("object_key"));
    }
}
