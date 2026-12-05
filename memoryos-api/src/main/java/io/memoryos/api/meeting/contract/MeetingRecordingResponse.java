package io.memoryos.api.meeting.contract;

import io.memoryos.meeting.Meeting;
import io.swagger.v3.oas.annotations.media.Schema;
import java.util.UUID;

@Schema(name = "MeetingRecording", description = """
        Audio the meeting keeps for one track, from startMs to endMs of the meeting: one live socket's, or the \
        uploaded recording's. A line can be played when a recording of its track covers it; its bytes are read from \
        /api/meetings/{meetingId}/recordings/{id}, where time 0 is startMs.""")
public record MeetingRecordingResponse(@Schema(requiredMode = Schema.RequiredMode.REQUIRED) UUID id,
                                       @Schema(requiredMode = Schema.RequiredMode.REQUIRED) Meeting.Track track,
                                       @Schema(requiredMode = Schema.RequiredMode.REQUIRED) long startMs,
                                       @Schema(requiredMode = Schema.RequiredMode.REQUIRED) long endMs) {
    public static MeetingRecordingResponse from(Meeting.Recording recording) {
        return new MeetingRecordingResponse(recording.id(), recording.track(), recording.startMs(), recording.endMs());
    }
}
