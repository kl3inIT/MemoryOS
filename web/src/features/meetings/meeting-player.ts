import { useEffect, useState, useSyncExternalStore } from "react";
import { useActionNotifications } from "@/components/ui/action-notifications";
import { useAppTranslation } from "@/i18n/use-app-translation";
import { client } from "@/lib/hey-api/client.gen";
import type { MeetingDetail } from "./meetings-api";

type Utterance = MeetingDetail["utterances"][number];
type Recording = MeetingDetail["recordings"][number];
type Track = Recording["track"];

/** An online meeting keeps the owner's microphone and the meeting tab; both are heard together. */
const TRACKS: readonly Track[] = ["MIC", "TAB"];
/** The speeds offered, slowest first. */
export const PLAYBACK_RATES = [0.75, 1, 1.25, 1.5, 2] as const;
/** How far, in seconds, a track may drift from the meeting clock before it is sought back in line. */
const DRIFT = 0.3;
/** How long before a track's next recording starts it is opened, so the switch is not heard. */
const LOOKAHEAD_MS = 10_000;
/** The clock is published in steps this long; the audio itself is followed every frame. */
const PUBLISH_MS = 100;
const MEDIA_EVENTS = ["timeupdate", "play", "pause", "ended", "error"] as const;

/** The kept audio a line can be played from: a recording of its track that holds the whole line. */
export function recordingOf(recordings: Recording[], line: Utterance) {
  return recordings.find(
    (recording) =>
      recording.track === line.track &&
      recording.startMs <= line.startMs &&
      line.endMs <= recording.endMs,
  );
}

export type PlayerSnapshot = {
  playing: boolean;
  /** Where the meeting clock stands, in milliseconds from the start of the meeting. */
  at: number;
  /** Where the last recording ends: the length of the timeline. */
  end: number;
  rate: number;
  /** The line played on its own, from its start to its end; absent while the meeting plays on. */
  solo: string | undefined;
  /** Counts what the listener asked for, so the bar comes back into view on each request. */
  asked: number;
};

/** What failed to play: one line, or the meeting. */
export type PlaybackFailure = "line" | "meeting";

/**
 * Plays the audio a meeting keeps on the meeting's own clock: the time of its transcript lines. Each recording is
 * one audio element, opened when it is needed. The tracks of an online meeting play together, so the whole meeting
 * is heard, and a track's next recording is opened a few seconds before it starts, so a boundary between two
 * recordings is not heard; a stretch no recording covers is skipped. One line can be played on its own, from its
 * start to its end, through the same elements, and playing on from there plays the meeting.
 *
 * The clock is read from the element being heard every animation frame and on each of its events, since an element
 * reports its time only every quarter of a second; the other track is sought back in line when it drifts. A pause
 * or a play that does not come from here (a media key, a headset) pauses or plays the meeting.
 */
export class MeetingPlayer {
  private snapshot: PlayerSnapshot = {
    playing: false,
    at: 0,
    end: 0,
    rate: 1,
    solo: undefined,
    asked: 0,
  };
  private readonly listeners = new Set<() => void>();
  private meetingId: string | undefined;
  private recordings: Recording[] = [];
  /** The clock, precise; the snapshot carries it in steps. */
  private at = 0;
  /** The line played alone: its track and where it stops. */
  private alone: { track: Track; endMs: number } | undefined;
  private readonly elements = new Map<string, HTMLAudioElement>();
  /** The recording each track is playing. */
  private readonly heard = new Map<Track, Recording>();
  /** Where a recording's file ran out when it ended before the recording did. */
  private readonly ranOut = new Map<string, number>();
  /** Events this player caused by playing or pausing an element; any other came from the browser or the system. */
  private readonly expected = new Map<HTMLAudioElement, number>();
  private frame: number | undefined;
  /** Each request is numbered, so a play that fails after a later request says nothing. */
  private turn = 0;

  private readonly failureListeners = new Set<(failure: PlaybackFailure) => void>();

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly getSnapshot = () => this.snapshot;

  /** Tells `listener` when a play fails, after the player has stopped; returns what stops telling it. */
  onFailure(listener: (failure: PlaybackFailure) => void) {
    this.failureListeners.add(listener);
    return () => {
      this.failureListeners.delete(listener);
    };
  }

  /** The meeting and the recordings it keeps; a recording still being written grows between two loads. */
  load(meetingId: string, recordings: Recording[]) {
    if (meetingId !== this.meetingId) {
      this.close();
      this.meetingId = meetingId;
      this.at = 0;
      this.publish({ at: 0 });
    }
    for (const recording of recordings) {
      const before = this.recordings.find((known) => known.id === recording.id);
      // An element that reached the old end of a file knows only that length; it is opened again.
      if (before && before.endMs < recording.endMs && this.ranOut.delete(recording.id))
        this.release(recording.id);
    }
    this.recordings = recordings;
    this.publish({ end: recordings.reduce((end, recording) => Math.max(end, recording.endMs), 0) });
  }

  /** Plays the meeting from where the clock stands, or from the start once it has reached the end. */
  play() {
    if (this.recordings.length === 0) return;
    this.ask();
    if (this.at >= this.snapshot.end) this.at = 0;
    this.alone = undefined;
    this.publish({ playing: true, solo: undefined, at: this.stepped() });
    this.settle();
  }

  pause() {
    this.ask();
    this.halt();
  }

  toggle() {
    if (this.snapshot.playing) this.pause();
    else this.play();
  }

  /** Plays one line from its start to its end, then stops there. */
  playLine(line: Utterance) {
    if (!recordingOf(this.recordings, line)) return;
    this.ask();
    this.halt();
    this.alone = { track: line.track, endMs: line.endMs };
    this.at = line.startMs;
    this.ranOut.clear();
    this.publish({ playing: true, solo: line.id, at: this.stepped() });
    this.settle();
  }

  /** Moves the clock; a line played alone becomes the meeting played on from there. */
  seek(ms: number) {
    this.ask();
    this.at = Math.min(Math.max(ms, 0), this.snapshot.end);
    this.ranOut.clear();
    this.alone = undefined;
    this.publish({ solo: undefined, at: this.stepped() });
    if (this.snapshot.playing) this.settle();
  }

  skip(deltaMs: number) {
    const heard = this.snapshot.playing ? this.clock() : undefined;
    this.seek((heard ?? this.at) + deltaMs);
  }

  setRate(rate: number) {
    this.ask();
    this.publish({ rate });
    for (const audio of this.elements.values()) {
      audio.defaultPlaybackRate = rate;
      audio.playbackRate = rate;
    }
  }

  /** One speed slower (`-1`) or faster (`1`) than now, within the speeds offered. */
  shiftRate(step: -1 | 1) {
    const index = PLAYBACK_RATES.findIndex((rate) => rate === this.snapshot.rate);
    const next = PLAYBACK_RATES[Math.min(Math.max(index + step, 0), PLAYBACK_RATES.length - 1)];
    if (next !== undefined) this.setRate(next);
  }

  /** Stops and lets the browser drop every connection it holds, as leaving the transcript does. */
  close() {
    this.halt();
    for (const id of [...this.elements.keys()]) this.release(id);
  }

  private ask() {
    this.turn += 1;
    this.publish({ asked: this.snapshot.asked + 1 });
  }

  /** Stops every element, and the clock where it stands or at `stop`. */
  private halt(stop?: number) {
    if (this.frame !== undefined) cancelAnimationFrame(this.frame);
    this.frame = undefined;
    const heard = this.snapshot.playing ? this.clock() : undefined;
    this.at = stop ?? heard ?? this.at;
    for (const audio of this.elements.values()) this.silence(audio);
    this.heard.clear();
    this.alone = undefined;
    this.publish({ playing: false, solo: undefined, at: this.stepped() });
  }

  /** The time of the element being heard: the first track whose element plays. */
  private clock() {
    for (const track of this.lanes()) {
      const recording = this.heard.get(track);
      const audio = recording && this.elements.get(recording.id);
      if (recording && audio && !audio.paused) return recording.startMs + audio.currentTime * 1000;
    }
    return undefined;
  }

  /** Follows the audio, every frame and on each event of an element. */
  private readonly follow = () => {
    this.frame = undefined;
    if (!this.snapshot.playing) return;
    const heard = this.clock();
    if (heard !== undefined) this.at = heard;
    this.settle();
  };

  /** Stops at the end, skips a stretch no recording covers, and keeps every track in line with the clock. */
  private settle() {
    const stop = this.alone?.endMs ?? this.snapshot.end;
    if (this.at >= stop) {
      this.halt(stop);
      return;
    }
    if (!this.lanes().some((track) => this.covering(track, this.at))) {
      const next = this.nextStart(this.at);
      if (next === undefined || next >= stop) {
        this.halt(stop);
        return;
      }
      this.at = next;
    }
    this.sync();
    this.publish({ at: this.stepped() });
    this.frame ??= requestAnimationFrame(this.follow);
  }

  private sync() {
    const lanes = this.lanes();
    const open = new Set<string>();
    for (const track of TRACKS) {
      const playing = lanes.includes(track);
      const recording = playing ? this.covering(track, this.at) : undefined;
      const before = this.heard.get(track);
      if (before && before.id !== recording?.id) {
        const audio = this.elements.get(before.id);
        if (audio) this.silence(audio);
      }
      if (recording) {
        this.heard.set(track, recording);
        open.add(recording.id);
        const audio = this.element(recording);
        const position = (this.at - recording.startMs) / 1000;
        if (Math.abs(audio.currentTime - position) > DRIFT) audio.currentTime = position;
        // An element at the end of its file stays there: playing it again would start it over.
        if (audio.paused && !audio.ended) this.start(audio);
      } else {
        this.heard.delete(track);
      }
      const next = playing ? this.following(track, recording) : undefined;
      if (next && next.startMs - this.at <= LOOKAHEAD_MS) {
        open.add(next.id);
        this.element(next);
      }
    }
    for (const id of [...this.elements.keys()]) if (!open.has(id)) this.release(id);
  }

  private lanes(): readonly Track[] {
    return this.alone ? [this.alone.track] : TRACKS;
  }

  /** The recording of a track that holds this moment, while its file lasts. */
  private covering(track: Track, at: number) {
    return this.recordings.find(
      (recording) =>
        recording.track === track &&
        recording.startMs <= at &&
        at < Math.min(recording.endMs, this.ranOut.get(recording.id) ?? Infinity),
    );
  }

  /** The recording a track plays after this one, or after the clock in a stretch it has none. */
  private following(track: Track, current: Recording | undefined) {
    const from = current?.endMs ?? this.at;
    let next: Recording | undefined;
    for (const recording of this.recordings)
      if (
        recording.track === track &&
        recording !== current &&
        recording.startMs >= from &&
        (!next || recording.startMs < next.startMs)
      )
        next = recording;
    return next;
  }

  /** Where the next recording of a track being played starts. */
  private nextStart(at: number) {
    const lanes = this.lanes();
    let next: number | undefined;
    for (const recording of this.recordings)
      if (lanes.includes(recording.track) && recording.startMs > at)
        next = Math.min(next ?? Infinity, recording.startMs);
    return next;
  }

  private element(recording: Recording) {
    const open = this.elements.get(recording.id);
    if (open) return open;
    const audio = document.createElement("audio");
    audio.preload = "auto";
    audio.defaultPlaybackRate = this.snapshot.rate;
    audio.playbackRate = this.snapshot.rate;
    for (const type of MEDIA_EVENTS) audio.addEventListener(type, this.onMedia);
    audio.src = client.buildUrl({
      url: "/api/meetings/{meetingId}/recordings/{recordingId}",
      path: { meetingId: this.meetingId ?? "", recordingId: recording.id },
    });
    this.elements.set(recording.id, audio);
    return audio;
  }

  private release(id: string) {
    const audio = this.elements.get(id);
    if (!audio) return;
    this.elements.delete(id);
    for (const type of MEDIA_EVENTS) audio.removeEventListener(type, this.onMedia);
    this.expected.delete(audio);
    if (!audio.paused) audio.pause();
    audio.removeAttribute("src");
    audio.load();
  }

  private start(audio: HTMLAudioElement) {
    const turn = this.turn;
    this.expect(audio);
    audio.play().catch((error: unknown) => {
      // A pause before the audio arrived interrupts the play, which is no failure.
      if (turn !== this.turn || (error instanceof DOMException && error.name === "AbortError"))
        return;
      this.fail();
    });
  }

  private silence(audio: HTMLAudioElement) {
    if (audio.paused) return;
    this.expect(audio);
    audio.pause();
  }

  private expect(audio: HTMLAudioElement) {
    this.expected.set(audio, (this.expected.get(audio) ?? 0) + 1);
  }

  /** Whether this player caused the event; each play or pause it makes accounts for one. */
  private caused(audio: HTMLAudioElement) {
    const count = this.expected.get(audio) ?? 0;
    if (count === 0) return false;
    if (count === 1) this.expected.delete(audio);
    else this.expected.set(audio, count - 1);
    return true;
  }

  private fail() {
    const failure: PlaybackFailure = this.alone ? "line" : "meeting";
    this.ask();
    this.halt();
    // The next play opens the recordings again.
    for (const id of [...this.elements.keys()]) this.release(id);
    for (const listener of this.failureListeners) listener(failure);
  }

  private readonly onMedia = (event: Event) => {
    const audio = event.currentTarget;
    if (!(audio instanceof HTMLAudioElement)) return;
    const recording = this.recordings.find((known) => this.elements.get(known.id) === audio);
    if (!recording) return;
    const current = this.heard.get(recording.track)?.id === recording.id;
    switch (event.type) {
      case "play":
        // The system played it, a media key or a headset: the meeting plays on from here.
        if (!this.caused(audio) && !this.snapshot.playing) this.play();
        return;
      case "pause":
        // The end of the file pauses it too; `ended` follows.
        if (this.caused(audio) || audio.ended) return;
        if (this.snapshot.playing && current) this.pause();
        return;
      case "ended": {
        const ranOut = recording.startMs + audio.currentTime * 1000;
        if (ranOut < recording.endMs) this.ranOut.set(recording.id, ranOut);
        if (current) this.at = Math.max(this.at, Math.min(ranOut, recording.endMs));
        this.follow();
        return;
      }
      case "error":
        if (this.snapshot.playing && current) this.fail();
        return;
      default:
        this.follow();
    }
  };

  private stepped() {
    return Math.round(this.at / PUBLISH_MS) * PUBLISH_MS;
  }

  private publish(changes: Partial<PlayerSnapshot>) {
    const next = { ...this.snapshot, ...changes };
    const keys = Object.keys(changes) as (keyof PlayerSnapshot)[];
    if (keys.every((key) => next[key] === this.snapshot[key])) return;
    this.snapshot = next;
    for (const listener of this.listeners) listener();
  }
}

/**
 * One value from the player. The clock moves ten times a second while it plays, so a component subscribes only to
 * what it shows and `select` returns a primitive.
 */
export function usePlayerValue<T>(player: MeetingPlayer, select: (snapshot: PlayerSnapshot) => T) {
  return useSyncExternalStore(player.subscribe, () => select(player.getSnapshot()));
}

/** The player of one meeting's kept audio, for as long as its transcript is open. A play that fails says so. */
export function useMeetingPlayer(meeting: MeetingDetail) {
  const ui = useAppTranslation();
  const notify = useActionNotifications();
  const [player] = useState(() => new MeetingPlayer());
  useEffect(
    () =>
      player.onFailure((failure) =>
        notify({
          title:
            failure === "line"
              ? ui("Không phát được đoạn ghi âm của câu này.")
              : ui("Không phát được bản ghi âm của cuộc họp."),
          tone: "error",
        }),
      ),
    [player, notify, ui],
  );
  useEffect(() => {
    player.load(meeting.id, meeting.recordings);
  }, [player, meeting.id, meeting.recordings]);
  // Leaving the transcript stops what it plays and lets the browser drop the connections it holds.
  useEffect(() => () => player.close(), [player]);
  return player;
}
