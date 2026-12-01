# Verification: play each transcript line from the stored recording

## Automated

| What | Where | Result (2026-12-01, local) |
| --- | --- | --- |
| Ogg Opus pages, CRC, granule positions, end at the last sample, pre-skip equal to the encoder's lookahead | `OggOpusStreamTest` | 4 passed |
| Live audio stored a minute at a time and on close, ranges across pieces, 416, audit once, other Tenant 404, a failed piece leaves a gap, a meeting deleted while recording, delete with retry | `MeetingAudioRetentionTest` (PostgreSQL 18, real `DefaultObjectWriteService`) | 6 passed |
| Upload kept and its recording reaches the end of its last line; failed recording keeps its upload | `MeetingRepositoryTest` | 11 passed |
| Module boundaries with `meeting → audit` | `ModulithArchitectureTest`, `CoreDependencyRulesTest` | passed |
| Upload kept, 206/200/416, `no-store` and `nosniff`, stranger 404 then reader after sharing, audit count, delete retires the upload | `ChatSessionApiIntegrationTest.uploadingARecordingTranscribesItAndKeepsItSoItsLinesCanBePlayedByItsReaders` | passed |
| A live socket's audio kept from its offset and read back as Ogg | `ChatSessionApiIntegrationTest.meetingsAreOwnerPrivateAndStoreUtterancesFromATicketedTrackSocket` | passed (after the fix below) |
| Contract drift | `OpenApiContractTest` | passed |
| The play button, stop at the end, one at a time, hidden without audio, failure notice | `meeting-transcript.test.tsx` and the meetings Vitest suite | 62 passed |
| Whole gates on this Windows machine | `./gradlew clean check`; Vitest, oxlint, oxfmt, `tsc -b`, knip, i18n audit | see below |

`clean check` (Windows 11, JDK 25, PostgreSQL 18 in Docker): core 1,839 tests with one failure and sources 324 with one,
both the citation fixture comparisons (`CitationFixtureChunksTest`, `LarkCitationChunksTest`), which compare Jackson's
pretty-printed JSON, written with this platform's `
`, against the committed `
` file; nothing in this change
touches them, and CI runs them on Linux. `memoryos-api:test` stopped at its 10-minute task timeout on this machine; its
meeting tests and the contract test were run on their own and pass (table above), and CI runs the whole suite. The web
Vitest suite passed 1,570 of 1,572 under the same load; the two agent-editor tests that timed out pass on their own.

The live-socket test first failed: the socket closes on the thread that finished the provider stream, and closing that
stream interrupts it, so the final piece's database write was cut ("Closed by interrupt"). The audio is now stored
before the provider stream is closed.

## Browser (Edge, Playwright, headless, outside the repository)

Files written by `OggOpusStream` were served by a local server with single-range support and played in Microsoft Edge
through an `<audio>` element and an `AnalyserNode`:

- 40 s file with a tone from 10.000 s: played from 9.5 s, the tone was heard at 10.0013 s; stopped by the frame check
  at 10.609 s for an end of 10.6 s. Duration reported 40.0065 s.
- 20-minute file (3.3 MB, about 22 kbps) with a tone at 18:00: seeking to 17:59.5 asked for `bytes=0-`, then
  `bytes=3244032-` (the end, for the length) and `bytes=2981888-` (the seek); the tone was heard at 1080.0013 s.
- FFmpeg 9.0.2 decoded the same stream with the tone onset at 1000.08 ms for a tone at 1.000 s; Concentus's own decoder
  returns near silence for its encoder's SILK frames, so it is not used to check the stream.
- Encoding 20 minutes took 23.5 s on one core including JVM start, in line with the 66× real-time benchmark.

## Staging

To do after merge: upload a short recording to a new meeting, play a line (206 for its range, stops at its end), a
second account without access gets 404.
