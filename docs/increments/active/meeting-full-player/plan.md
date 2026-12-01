# Plan: a floating player for the whole recording

- [x] Web: `MeetingPlayer` replaces `useLinePlayer` (one element per recording, the meeting clock, both tracks, the next
      recording opened ahead, gaps skipped, a line alone, speed, system pauses, failures).
- [x] Web: `MeetingPlayerBar` in the transcript's sticky foot (the selection bar's look), the padding under the last
      line, the shortcuts, the line heard marked and followed, a line's time seeking the bar.
- [x] Web: `watchReaderScroll` taken out of `useFollowEnd` and shared; the `Slider` wrapper passes `aria-valuetext`;
      the axe helper can narrow its check to a selector.
- [x] Copy: Vietnamese keys and the English catalog.
- [x] Tests: `meeting-player.test.ts` (boundaries, a file that runs out, two tracks and drift, gaps, the end, a line
      alone then the meeting, seek and skip, speed, system pause and play, failures); `meeting-transcript.test.tsx`
      (the bar and its padding, play and the line heard, one player with the line buttons, a line's time, the seek bar
      and the speed menu, the shortcuts and where they are left alone, hiding on scroll, following the line heard);
      `tests/e2e/meeting-player.spec.ts` (real audio on two tracks and three recordings, by byte range).
- [x] Spec, test matrix, roadmap.
- [x] Gates run locally: `pnpm check`'s steps; the player spec on Microsoft Edge.
- [ ] PR, CI. Not merged until the owner asks; then staging: an uploaded and a live meeting play end to end.

## Log

- 2026-12-01: opened from the owner's request; joining recordings in the browser chosen (see design); both tracks
  play together, so no track choice.
- 2026-12-01: PR #1026. The first CI run passed Vitest and all Playwright shards but failed the initial-load budget;
  the bar stopped adding shared chunks, and the budget's growth margin was restored (see design, Initial load).
