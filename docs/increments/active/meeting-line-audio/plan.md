# Plan: play each transcript line from the stored recording

- [x] Migration V207: `meeting_audio_segment`, `meeting_audio_chunk`; drop the V129 held-recording index.
- [x] Core: Ogg Opus writer (Concentus), the live track's recording in `MeetingService.openTrack`, `MeetingAudioService`
      (recordings on the meeting, ranged read with the audit event, deleting with the meeting); uploads kept.
- [x] Audit: `meeting_audio.read`; `meeting` may depend on `audit`.
- [x] API: `GET /api/meetings/{meetingId}/recordings/{recordingId}` with Range; `recordings` on the meeting;
      `openapi.yml` and the Hey API client regenerated.
- [x] Web: the play button and the playing line; the consent text.
- [x] Tests: Ogg writer unit; repository and service integration (upload kept, live audio stored, deleted with the
      meeting); API integration (authorization, Range, audit); Vitest for the button.
- [x] Spec, test matrix, audit spec, architecture.
- [x] Gates run locally on Windows (WSL has no JDK and 3 GB): see verification.md for the two platform-only fixture
      failures and the API suite left to CI.
- [ ] PR, CI, merge, staging: upload a short recording, play a line (206 for its range, stops at its end), a second
      account gets 404.

## Log

- 2026-12-01: opened from the owner's decision on the mockup; server-side capture chosen (see design).
- 2026-12-01: the live-socket API test showed the final piece lost when the provider stream's close interrupted the
  thread storing it; the audio is now stored first.
- 2026-12-02: deleting a meeting with live audio was refused as 409 on every attempt: the API's MinIO account has no
  `s3:DeleteObject` (`infrastructure/minio/bootstrap.sh`). The delete now hands the audio to the Worker's object
  cleanup (`ObjectWriteService.retireAdopted`), whose account may delete, and a retire that cannot complete answers
  503 `MEETING_DELETE_UNAVAILABLE` instead of a conflict.
