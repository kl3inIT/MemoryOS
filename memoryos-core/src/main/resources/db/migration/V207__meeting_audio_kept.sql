-- A meeting keeps its audio until the meeting is deleted, so every transcript line can be played from it.
--
-- An uploaded recording stays on the meeting row (audio_upload_id, audio_key) after it is transcribed or given up
-- on; nothing sweeps finished recordings any more, so V129's index has no reader.
DROP INDEX IF EXISTS ix_meeting_audio_held;

-- One open socket of one live track: an Ogg Opus stream whose time 0 is the meeting time start_ms. A pause, a
-- reconnect or a muted microphone starts another one, so a gap in the meeting's audio is a gap between rows.
-- end_ms and size_bytes grow by a chunk at a time while the socket is open.
CREATE TABLE meeting_audio_segment (
    tenant_id UUID NOT NULL,
    id UUID NOT NULL,
    meeting_id UUID NOT NULL,
    track VARCHAR(8) NOT NULL CHECK (track IN ('MIC', 'TAB')),
    start_ms BIGINT NOT NULL CHECK (start_ms >= 0),
    end_ms BIGINT NOT NULL CHECK (end_ms >= start_ms),
    size_bytes BIGINT NOT NULL CHECK (size_bytes > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (tenant_id, id),
    FOREIGN KEY (tenant_id, meeting_id) REFERENCES meeting(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX ix_meeting_audio_segment_meeting ON meeting_audio_segment(tenant_id, meeting_id, track, start_ms);

-- The stored pieces of a segment, in order: each is a whole number of Ogg pages written through the object
-- write registry (staged, then adopted with this row), so their concatenation is the segment's file and first_byte
-- is where each piece starts in it.
CREATE TABLE meeting_audio_chunk (
    tenant_id UUID NOT NULL,
    segment_id UUID NOT NULL,
    seq INT NOT NULL CHECK (seq >= 0),
    first_byte BIGINT NOT NULL CHECK (first_byte >= 0),
    size_bytes INT NOT NULL CHECK (size_bytes > 0),
    stored_object_id UUID NOT NULL,
    object_key VARCHAR(512) NOT NULL,
    PRIMARY KEY (tenant_id, segment_id, seq),
    UNIQUE (tenant_id, segment_id, first_byte),
    FOREIGN KEY (tenant_id, segment_id) REFERENCES meeting_audio_segment(tenant_id, id) ON DELETE CASCADE
);
