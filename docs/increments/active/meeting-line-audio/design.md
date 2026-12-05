# Design: play each transcript line from the stored recording

## Requirement

The owner (decided 2026-12-01, from the mockup `docx/docs/mockup-cuoc-hop/nghe-lai-ghi-am.html`, outside the repository)
wants only this: every transcript line has a round play button on its left; pressing it plays that line's audio from
its `startMs` to its `endMs` and stops. One line is one clip. Pressing again while it plays stops it, and starting
another line stops the first. The line being played is shown with a light blue background and a blue left border, as
in the mockup. The dashed mark of an uncertain stretch and its correction stay exactly as they are. Nothing else from
the mockup is wanted: no player bar, timeline, side panel, uncertain-only filter, download, speed or new popover
action. A line without audio shows no button.

Recordings are sensitive and are kept: an uploaded recording is no longer deleted after it is transcribed or fails,
and live meetings keep their audio too, per track. Audio is deleted only when the owner deletes the meeting. The
consent checkbox says that the recording is kept. Only people who read the meeting may fetch its audio, and every
read is recorded in the audit stream.

## What exists

- An uploaded recording is an adopted upload (`ObjectUploadService`, purpose `MEETING_AUDIO`) on the meeting row;
  `MeetingRecordingService.retireHeld` retires it once the transcription is done or given up on, and `delete` retires
  it with the meeting.
- A live track streams PCM16 24 kHz mono over `/api/meeting-stream`; `MeetingService.openTrack` hands the bytes to the
  provider stream and stores nothing. The socket's `offset` is the meeting time of its first sample, so every
  utterance time is `offset + samples received / 24`.
- Range serving exists for Document originals (`DocumentOriginalResponses`): one `bytes=first-last` range, `206`
  with `Content-Range`, `416` beyond the end, every range re-authorized.

## Live audio: where it is captured

| | Server keeps what the socket receives (chosen) | Browser records with MediaRecorder and uploads |
| --- | --- | --- |
| Alignment with `startMs`/`endMs` | Exact: utterance times are computed from the same samples | Approximate: a second clock that drifts from the PCM capture across reconnects, pauses and a muted microphone |
| Tab closed mid-meeting | Nothing lost: what reached the server is stored when the socket closes | The chunk not yet uploaded is lost; a presigned reservation per chunk (three requests each) |
| Seeking | Ogg pages carry granule positions; Chrome, Edge and Firefox seek an Ogg Opus file through byte ranges | MediaRecorder WebM has no cues and no duration (crbug 642012); seeking needs a remux the server cannot do without a native library |
| Server CPU | Opus encoding in pure Java: measured 66× real time per core at complexity 5 (Concentus 1.0.2, 600 s of 24 kHz input in 9.0 s on the development machine), so 32 tracks take about half a core | None |
| Module boundaries | One pure-Java codec jar (`io.github.jaredmdobson:concentus`, BSD-3-Clause, no dependencies, 420 KB) in `core`; no native code, nothing `checkRuntimeClasspathIsolation` forbids | The recorder and the upload flow grow a second path |

Raw PCM would be about 173 MB per hour per track; Opus at 24 kbps voice measured about 20 kbps, 9 MB per hour per
track. The server-side capture is chosen.

Concentus is used to encode only. Its own decoder returned near silence for the SILK frames its encoder writes in
voice mode, while FFmpeg's Opus decoder — the one Chrome plays Ogg Opus with — decoded the same file correctly and
placed a tone starting at 1.000 s at 1000.08 ms. The unit test therefore checks the stream's structure (pages, CRC,
granule positions, pre-skip equal to the encoder's lookahead), and the decoding was checked with FFmpeg 9.0.2.

## Live audio: how it is stored

- One open socket of one track is a **recording** (`meeting_audio_segment`): its meeting start time, the time it now
  reaches and its size. An utterance is produced by one socket's provider stream, so every live line lies inside one
  recording, and a pause, a reconnect or a muted microphone is a gap between two recordings rather than silence
  written into a file.
- The recording is one Ogg Opus stream (RFC 7845): 20 ms packets at 24 kHz mono, 24 kbps VBR, one second per page,
  pre-skip set to the encoder's lookahead, so time 0 of the file is the first sample the socket received.
- Its pages are stored a minute at a time as **chunks** (`meeting_audio_chunk`), each an object written through
  `ObjectWriteService` (staged, then adopted in the transaction that records the chunk): a process that dies between the
  two leaves a staged object the existing cleanup deletes, never an orphan. The concatenation of a recording's chunks
  is a valid Ogg file, served as one resource whose length grows by a chunk a minute while the socket is open. A
  process that dies loses at most the minute it still held; a socket that closes (end, pause, reconnect, the tab
  closing, a graceful shutdown) stores the rest.
- A chunk that cannot be stored (object storage down) is dropped and the recording ends there; the next audio starts a
  new recording, so its lines are playable and the lost minute shows no button. Storing audio never interrupts the
  transcription: every failure of this path is logged and swallowed by it.
- A meeting deleted while a socket still records refuses the next chunk (the chunk's transaction locks the meeting
  row), and the staged object is discarded.

## Uploaded recordings

The upload stays as it is and is kept: `retireHeld`, its sweep and the V129 index go. A transcribed upload is one
recording of the `MIC` track from time 0, under the media type it arrived with (MP3, M4A, WAV, WebM, OGG, FLAC, MP4
all play in an `<audio>` element).

## Reading

- `Meeting.Detail.recordings`: each recording with its id, track, start and end; the upload's id is its upload id and
  its end is the last line it carried. A line has audio when a recording of its track covers `[startMs, endMs]`.
- `GET /api/meetings/{meetingId}/recordings/{recordingId}` streams the bytes to the owner and to readers the meeting is
  shared with (`MEETING_NOT_FOUND` otherwise, as every meeting route). One `bytes=first-last` range gives `206` with
  `Content-Range`; a range past the end gives `416`; `Accept-Ranges: bytes`. `Cache-Control` and `nosniff` are left to
  Spring Security's defaults, as the conventions require. A live recording's chunks are read range by range from object
  storage, opening only the chunks the range touches.
- Audit: `meeting_audio.read` (new action, ADR 0013), recorded after the bytes are opened, at most once per person and
  recording every ten minutes on one API process. The browser fetches a recording in several ranges for one play
  (header, end of file for its length, the seek), so one event per range would bury the stream; once per listening
  session is the evidence an investigation needs. `meeting` gains `audit` as a dependency, which ADR 0013 already
  expects of a capability that records its own events.

## Deleting

`MeetingRecordingService.delete` retires the upload (unchanged), then hands every chunk object to the object write
cleanup (`ObjectWriteService.retireAdopted`) inside the meeting's transaction with the meeting row locked, so a chunk
written meanwhile is not left behind, and only then deletes the meeting; the chunk rows cascade with it. The API
deletes no object itself: its MinIO account has no `s3:DeleteObject` (`infrastructure/minio/bootstrap.sh`), which is
why the first version's direct delete was refused as a 409 on every attempt. The Worker's cleanup, whose account may
delete, removes the bytes at its next sweep. A failure to retire the upload refuses the delete as 503
`MEETING_DELETE_UNAVAILABLE` rather than a conflict, and deleting again finishes it, including pieces an earlier
delete marked `DELETE_PENDING` but could not delete.

## Web

- `TranscriptLine` gains a round `IconButton` on its left, before the speaker badge, shown only when a recording covers
  the line; muted until the line is hovered, focused or playing, always visible on touch.
- One `HTMLAudioElement` for the transcript plays one line at a time: it loads the recording, seeks to
  `startMs - recording.startMs`, plays, and stops at `endMs` (checked every animation frame and on `timeupdate`).
  Pressing the playing line stops it; pressing another stops the first. A failed load or play stops and says so.
- The playing line: `bg-status-info-surface` and a 2 px `border-status-info-strong` left border, kept transparent on
  the other lines so nothing moves. The button is named for its line (`Nghe câu lúc 01:23`) and is `aria-pressed`
  while it plays, as the star beside it is; its icon turns from play to stop.
- Reuse: the button is the registry `IconButton` (`secondary`, `sm`). The project has no round button and the
  `no-restyle` lint contract forbids a radius class on `IconButton`, so the MemoryOS-owned wrapper gains a `shape`
  variant (`square` by default, `round`) rather than a feature-local class; every existing call keeps its shape.
  A notification (`ActionNotifications`) says when a play fails. No player library is added: one `HTMLAudioElement`
  does what is needed.
- Consent, in the start dialog and the upload dialog: “Tôi đã thông báo cho mọi người rằng buổi họp được ghi âm và bản
  ghi âm sẽ được lưu.”

## Not changed

The uncertain-stretch marks, the correction field, search, stars, bookmarks, the timeline and the recorder's protocol.
No download of the audio, no player bar.
