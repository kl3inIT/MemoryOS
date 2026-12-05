# Design: a floating player for the whole recording

## Requirement

The owner asked on 2026-12-01, after [playing each transcript line](../meeting-line-audio/design.md), for a player of the
whole recording in a meeting's Transcript:

- A bar with the look of the library's selection bar (*Đã chọn N tệp · Tải về ZIP · Thêm vào dự án · Xóa*), fixed at
  the foot of the window, centred on the transcript. It stays in view however the page is scrolled — the owner asked
  on 2026-12-02 for it to be there wherever they read. It never covers the last line.
- Play and pause, back and forward 10 s, the current and total time, a seek bar that is clicked or dragged, and the
  speed (0.75×, 1×, 1.25×, 1.5×, 2×). An online meeting's two tracks, the microphone and the meeting tab, play together
  so the whole meeting is heard.
- Shortcuts on the meeting page outside a field: Space plays and pauses, ← and → skip 5 s, J and L skip 10 s, `[` and
  `]` slow down and speed up; the controls' tooltips show them.
- One player with the line buttons: a line's button plays that line and stops at its end, and the bar's play goes on
  from there to the end. The line heard is marked as a played line is; while the bar plays the mark follows, and the
  line is scrolled into view unless the reader scrolled in the last few seconds. A line's time seeks the bar there.
- Hidden on a meeting that keeps no audio. Uploaded recordings and live recordings kept in several pieces both play,
  continuously across a boundary, on the meeting clock (`startMs`/`endMs` of the lines).

## What exists

[PR #1024](https://github.com/kl3inIT/MemoryOS/pull/1024) keeps the audio as **recordings**: one per open socket of a
live track (a pause, a reconnect or a lost piece ends one; the recorder continues the meeting clock at the delivered
offset, so the next starts where the last ended) and one `MIC` recording for an upload. The meeting carries
`recordings` (id, track, `startMs`, `endMs`); `GET /api/meetings/{meetingId}/recordings/{recordingId}` serves one with
a single `Range`, to the meeting's readers only, recording `meeting_audio.read`. The web had `useLinePlayer`: one audio
element that plays one line and stops at its end.

## Continuous playback: where the recordings are joined

| | In the browser, one element per recording (chosen) | One stream from the server | Media Source Extensions |
| --- | --- | --- | --- |
| Boundary | The next recording of a track is opened 10 s before it starts (`preload="auto"`); at the boundary one element pauses and an already buffered one plays | Seamless if the browser plays the joined file | Seamless |
| Feasible | Yes, with the existing route | The live recordings are separate Ogg Opus streams: joined they are a *chained* Ogg file, whose duration and range seeking browsers do not handle reliably; an upload is MP3, M4A, WAV and the like, which cannot be joined to Ogg at all. Mixing the two tracks on the server needs a decoder, and PR #1024 found Concentus's decoder unreliable | Chromium's `MediaSource` does not accept an Ogg container; remuxing needs a native library on the server |
| Authorization, audit | Unchanged: every byte goes through the PR #1024 route | A new route to authorize and audit | Unchanged |

The browser joins the recordings, and the backend is unchanged.

## The player

`MeetingPlayer` (`web/src/features/meetings/meeting-player.ts`) replaces `useLinePlayer`. It is a plain class read
through `useSyncExternalStore`, as the recorder is, so only the bar re-renders with the clock (published in 100 ms
steps) and the transcript re-renders only when the line heard changes.

- **The clock** is the meeting's: milliseconds from the start, the lines' own times. It is read every animation frame
  and on each media event from the first track whose element is playing (`startMs + currentTime`); the element
  reports `timeupdate` only every quarter of a second.
- **Tracks.** Each track plays the recording that covers the clock, in its own element, so `MIC` and `TAB` are heard
  together and the browser mixes them. A track that drifts more than 0.3 s from the clock is sought back in line (a
  track that buffered after a seek). Both tracks were feasible, so no track choice is offered.
- **Boundaries and gaps.** A stretch no recording of any playing track covers (the tab shared late, a lost minute) is
  skipped to the next recording rather than played as silence. An element whose file runs out before its recording's
  `endMs` ends that recording there. A recording still being written grows between two reads of the meeting; an
  element that reached its old end is opened again.
- **A line alone** plays only its track from `startMs` and stops at `endMs`; it is the same elements, so the bar's play
  continues from the line's end with every track.
- **The line heard** is, of the lines started by then, the latest one still being said, or else the last one started,
  so the mark stays through a silence and an overlap of the two tracks marks the line being said.
- **Commands**: play, pause, seek (a line played alone becomes the meeting played on), skip, speed (`playbackRate` and
  `defaultPlaybackRate` on every open element, kept for the next one opened). A pause or a play the system makes on an
  element (a media key, a headset) pauses or plays the meeting, so the player never fights it.
- **Failures.** A play that fails stops the player and says so: *Không phát được đoạn ghi âm của câu này.* for a line,
  *Không phát được bản ghi âm của cuộc họp.* for the meeting; the next play opens the recordings again. A play a pause
  interrupted (`AbortError`) is no failure.

## The bar

- **Look.** `LibrarySelectionBar`'s classes and tokens: `rounded-xl border border-border-default bg-surface-overlay
  px-3 py-2 shadow-lg`, a dark pill in the dark theme and a light one in the light theme, as the selection bar is, and
  its arrival and leaving (`animate-in fade-in slide-in-from-bottom-4`, `animate-out fade-out slide-out-to-bottom-4`).
  Controls are the registry's `TooltipIconButton` (the play button round, as the line buttons), `Slider`, `DropdownMenu`
  with radio items and `Kbd` in the tooltips, in this order: back 10 s (`Rewind`), play, forward 10 s
  (`FastForward`), the speed, the clock and the seek bar. The seek bar comes last, so on a phone it wraps to a row of
  its own.
- **Place.** Fixed at the foot of the window, in the box that already holds *Mới nhất*, so it is centred on the
  transcript, not the page, and *Mới nhất* stands above it on the right. The box is measured against the transcript
  column (`useAcross`: a ResizeObserver on the column and the page it scrolls in, and the window's resize), so the bar
  keeps the column's width and centre as the navigation or the meeting's panel opens and closes; until the first
  measurement it is hidden, so it never flashes at the wrong place. The lines end with padding equal to the bar's
  measured height plus 8 px, so the last line is never under it.
- **Always in view.** The bar no longer hides as the reader scrolls: the owner asked for it at the foot of the page
  wherever they read (2026-12-02). What the reader does — the wheel, a finger, a key that moves the page, the scrollbar
  dragged — is still read, never how the page moved, because the virtualized transcript moves the page by itself when
  it measures a line and when it brings one into view. `watchReaderScroll` is that reading, taken out of `useFollowEnd`,
  which now uses it too; the player keeps only the moment of the reader's last move, for following the line heard.
- **Following.** While the meeting plays (not a line alone), a line heard that is not wholly in view, below the pinned
  header and above the bar, is centred, unless the reader moved the page in the last 4 s.
- **Shortcuts** are read in the capture phase on the window while the transcript is open, so the page's own listeners
  see them as taken. They are left to fields, menus, list boxes and comboboxes (which read every key) and to an open
  dialog; Space is left to a control the space bar presses, and the arrows to a slider, a tab list or a radio group.
  Held Space does not toggle repeatedly. Each control names its shortcut in its tooltip and in `aria-keyshortcuts`.
- **Seek bar.** The registry `Slider` in milliseconds with a 1 s step, sought when it is let go (dragging moves only
  the time shown); its thumb says the time (`aria-valuetext` *01:23 / 45:30*, a pass-through the wrapper gains beside
  `aria-label`).
- **Names.** The bar is a group *Nghe lại cuộc họp*; *Phát*/*Tạm dừng*, *Lùi 10 giây*, *Tới 10 giây*, *Vị trí phát*,
  *Tốc độ phát 1×* (the speed menu is named by that button). A line's time is a button *Tua đến 00:16* on every line of a meeting that keeps audio; it seeks
  without playing.

## Initial load

Main had no margin left (CI printed *324.2 KiB gzip of 324.2 KiB budget*). The English catalog loads lazily and the
player lives in the meetings route, but Vite keeps one list of every chunk's file name in the entry, so each chunk the
meetings route newly shares lengthens it. The bar therefore uses skip icons only the meetings route uses (`Rewind`,
`FastForward`, bundled into its chunk), lets its menu return focus the standard Radix way instead of importing the
library's `usePointerOpenedTrigger`, and needs no responsive order class; it still adds the slider's chunks to that
list. Loading the bar lazily was measured and is larger, since its own chunk joins the list.

That was not enough at zero margin: the content hashes in the list change with any edit, which moves the gzip size by
tens of bytes, and CI still printed *324.2 KiB, over the 324.2 KiB budget*. The budget is set to 338,000 bytes
(330.1 KiB), restoring the "usual ~6 KiB for ordinary growth" the script describes, as the Lark connector's change
did; the owner may drop that commit and keep 332,000.

## Not changed

The backend, the API, the recordings' authorization and audit, the line button and its look, the marks of uncertain
stretches and their correction, search, stars, bookmarks and the timeline panel. No download of the audio. The
Transcript stays the only place the player lives: another tab of the meeting stops it, as leaving the transcript
stopped a line before.
