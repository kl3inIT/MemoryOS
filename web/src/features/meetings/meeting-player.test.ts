// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MeetingPlayer } from "./meeting-player";
import type { MeetingDetail } from "./meetings-api";

type Recording = MeetingDetail["recordings"][number];
type Utterance = MeetingDetail["utterances"][number];

type Media = { time: number; paused: boolean; ended: boolean };

/**
 * jsdom plays nothing, so each audio element keeps its time, whether it is paused and whether it reached its end, and
 * fires the events a browser fires; a test moves the time and runs the animation frames itself.
 */
function fakeMedia(play: (audio: HTMLMediaElement) => Promise<void> = () => Promise.resolve()) {
  const state = new Map<HTMLMediaElement, Media>();
  const of = (audio: HTMLMediaElement) => {
    let media = state.get(audio);
    if (!media) state.set(audio, (media = { time: 0, paused: true, ended: false }));
    return media;
  };
  const created: HTMLAudioElement[] = [];
  const create = document.createElement.bind(document);
  vi.spyOn(document, "createElement").mockImplementation(
    (name: string, options?: ElementCreationOptions) => {
      const element = create(name, options);
      if (element instanceof HTMLAudioElement) created.push(element);
      return element;
    },
  );
  vi.spyOn(HTMLMediaElement.prototype, "currentTime", "get").mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    return of(this).time;
  });
  vi.spyOn(HTMLMediaElement.prototype, "currentTime", "set").mockImplementation(function (
    this: HTMLMediaElement,
    time: number,
  ) {
    of(this).time = time;
    of(this).ended = false;
  });
  vi.spyOn(HTMLMediaElement.prototype, "paused", "get").mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    return of(this).paused;
  });
  vi.spyOn(HTMLMediaElement.prototype, "ended", "get").mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    return of(this).ended;
  });
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    if (of(this).paused) {
      of(this).paused = false;
      this.dispatchEvent(new Event("play"));
    }
    return play(this);
  });
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    if (of(this).paused) return;
    of(this).paused = true;
    this.dispatchEvent(new Event("pause"));
  });
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => undefined);
  let frames: FrameRequestCallback[] = [];
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.push(callback);
    return frames.length;
  });
  vi.stubGlobal("cancelAnimationFrame", () => {
    frames = [];
  });
  return {
    /** The element opened for a recording. */
    of(recordingId: string) {
      const audio = created.find((element) => element.src.endsWith(`/recordings/${recordingId}`));
      if (!audio) throw new Error(`${recordingId} was never opened`);
      return audio;
    },
    opened: (recordingId: string) =>
      created.some((element) => element.src.endsWith(`/recordings/${recordingId}`)),
    time: (audio: HTMLMediaElement) => of(audio).time,
    playing: (audio: HTMLMediaElement) => !of(audio).paused,
    /** The element's clock reaches `seconds`, and the next animation frame reads it. */
    reach(audio: HTMLMediaElement, seconds: number) {
      of(audio).time = seconds;
      const pending = frames;
      frames = [];
      for (const frame of pending) frame(0);
    },
    /** The file runs out at `seconds`, as the browser ends it. */
    end(audio: HTMLMediaElement, seconds: number) {
      Object.assign(of(audio), { time: seconds, paused: true, ended: true });
      audio.dispatchEvent(new Event("pause"));
      audio.dispatchEvent(new Event("ended"));
    },
    /** The system pauses or plays the element: a media key, a headset. */
    system(audio: HTMLMediaElement, action: "pause" | "play") {
      of(audio).paused = action === "pause";
      audio.dispatchEvent(new Event(action));
    },
  };
}

function line(id: string, track: Utterance["track"], startMs: number, endMs: number) {
  return { id, track, speaker: "1", startMs, endMs, text: id, confidence: 1, spans: [] };
}

function playerOf(recordings: Recording[]) {
  const player = new MeetingPlayer();
  player.load("meeting-1", recordings);
  return player;
}

let player: MeetingPlayer | undefined;

beforeEach(() => {
  player = undefined;
});

afterEach(() => {
  player?.close();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("plays on from one recording into the next of the same track, opened ahead of time", () => {
  const media = fakeMedia();
  player = playerOf([
    { id: "first", track: "MIC", startMs: 0, endMs: 60_000 },
    { id: "second", track: "MIC", startMs: 60_000, endMs: 120_000 },
  ]);

  player.play();
  const first = media.of("first");
  expect(first.src).toMatch(/\/api\/meetings\/meeting-1\/recordings\/first$/);
  expect(media.playing(first)).toBe(true);
  expect(media.opened("second")).toBe(false);

  media.reach(first, 52);
  // Eight seconds before it starts, the next recording is already loading.
  const second = media.of("second");
  expect(second.preload).toBe("auto");
  expect(media.playing(second)).toBe(false);

  media.reach(first, 60.02);
  expect(media.playing(first)).toBe(false);
  expect(media.playing(second)).toBe(true);
  // It starts where it was opened: from its first sample, without a seek.
  expect(media.time(second)).toBe(0);
  expect(player.getSnapshot()).toMatchObject({ playing: true, at: 60_000 });
});

it("plays on into the next recording when a file runs out before its recording ends", () => {
  const media = fakeMedia();
  player = playerOf([
    { id: "first", track: "MIC", startMs: 0, endMs: 60_000 },
    { id: "second", track: "MIC", startMs: 60_000, endMs: 120_000 },
  ]);

  player.play();
  const first = media.of("first");
  media.reach(first, 55);
  media.end(first, 59.5);

  expect(media.playing(media.of("second"))).toBe(true);
  expect(player.getSnapshot().at).toBe(60_000);
});

it("plays both tracks of an online meeting together, on one clock", () => {
  const media = fakeMedia();
  player = playerOf([
    { id: "mic", track: "MIC", startMs: 0, endMs: 100_000 },
    { id: "tab", track: "TAB", startMs: 20_000, endMs: 100_000 },
  ]);

  player.play();
  const mic = media.of("mic");
  media.reach(mic, 15);
  const tab = media.of("tab");
  expect(media.playing(tab)).toBe(false);

  media.reach(mic, 20.1);
  expect(media.playing(mic)).toBe(true);
  expect(media.playing(tab)).toBe(true);

  // The tab fell behind while it loaded; it is sought back in line with the microphone.
  media.reach(mic, 25);
  expect(media.time(tab)).toBe(5);
});

it("skips a stretch no recording covers", () => {
  const media = fakeMedia();
  player = playerOf([
    { id: "before", track: "MIC", startMs: 0, endMs: 10_000 },
    { id: "after", track: "MIC", startMs: 30_000, endMs: 40_000 },
  ]);

  player.play();
  media.reach(media.of("before"), 10.01);

  expect(player.getSnapshot()).toMatchObject({ playing: true, at: 30_000 });
  expect(media.playing(media.of("after"))).toBe(true);
});

it("stops at the end of the meeting, and plays it again from the start", () => {
  const media = fakeMedia();
  player = playerOf([{ id: "only", track: "MIC", startMs: 0, endMs: 10_000 }]);

  player.play();
  const only = media.of("only");
  media.reach(only, 10.02);
  expect(player.getSnapshot()).toMatchObject({ playing: false, at: 10_000 });
  expect(media.playing(only)).toBe(false);

  player.play();
  expect(media.time(only)).toBe(0);
  expect(media.playing(only)).toBe(true);
});

it("plays one line alone to its end, and playing on from there plays the whole meeting", () => {
  const media = fakeMedia();
  player = playerOf([
    { id: "mic", track: "MIC", startMs: 0, endMs: 60_000 },
    { id: "tab", track: "TAB", startMs: 0, endMs: 60_000 },
  ]);

  player.playLine(line("said", "MIC", 5_000, 9_000));
  const mic = media.of("mic");
  expect(media.time(mic)).toBe(5);
  expect(media.opened("tab")).toBe(false);
  expect(player.getSnapshot()).toMatchObject({ playing: true, solo: "said" });

  media.reach(mic, 9);
  expect(player.getSnapshot()).toMatchObject({ playing: false, solo: undefined, at: 9_000 });

  player.play();
  expect(media.playing(mic)).toBe(true);
  expect(media.time(media.of("tab"))).toBe(9);
  expect(media.playing(media.of("tab"))).toBe(true);
});

it("seeks the clock and skips from where it stands, within the meeting", () => {
  const media = fakeMedia();
  player = playerOf([{ id: "only", track: "MIC", startMs: 0, endMs: 60_000 }]);

  player.seek(42_000);
  expect(player.getSnapshot()).toMatchObject({ playing: false, at: 42_000 });

  player.play();
  const only = media.of("only");
  expect(media.time(only)).toBe(42);

  media.reach(only, 43);
  player.skip(-10_000);
  expect(media.time(only)).toBe(33);
  player.skip(-60_000);
  expect(media.time(only)).toBe(0);
  player.skip(90_000);
  expect(player.getSnapshot()).toMatchObject({ playing: false, at: 60_000 });
});

it("plays every open element at the chosen speed, and opens the next one at it", () => {
  const media = fakeMedia();
  player = playerOf([
    { id: "first", track: "MIC", startMs: 0, endMs: 60_000 },
    { id: "second", track: "MIC", startMs: 60_000, endMs: 120_000 },
  ]);

  player.play();
  player.setRate(1.5);
  expect(media.of("first").playbackRate).toBe(1.5);
  player.shiftRate(1);
  player.shiftRate(1);
  expect(player.getSnapshot().rate).toBe(2);
  player.shiftRate(-1);
  player.shiftRate(-1);
  player.shiftRate(-1);
  player.shiftRate(-1);
  expect(player.getSnapshot().rate).toBe(0.75);
  player.shiftRate(1);
  player.shiftRate(1);
  expect(media.of("first").playbackRate).toBe(1.25);

  media.reach(media.of("first"), 55);
  expect(media.of("second").playbackRate).toBe(1.25);
  expect(media.of("second").defaultPlaybackRate).toBe(1.25);
});

it("pauses and plays the meeting when the system pauses or plays its audio", () => {
  const media = fakeMedia();
  player = playerOf([{ id: "only", track: "MIC", startMs: 0, endMs: 60_000 }]);

  player.play();
  const only = media.of("only");
  media.reach(only, 12);
  media.system(only, "pause");
  expect(player.getSnapshot()).toMatchObject({ playing: false, at: 12_000 });

  media.system(only, "play");
  expect(player.getSnapshot().playing).toBe(true);
});

it("says what failed to play and opens the recording again on the next play", async () => {
  let refuse = true;
  const media = fakeMedia(() =>
    refuse
      ? Promise.reject(new DOMException("unsupported", "NotSupportedError"))
      : Promise.resolve(),
  );
  player = playerOf([{ id: "only", track: "MIC", startMs: 0, endMs: 60_000 }]);
  const failures: string[] = [];
  player.onFailure((failure) => failures.push(failure));

  player.play();
  const broken = media.of("only");
  await vi.waitFor(() => expect(failures).toEqual(["meeting"]));
  expect(player.getSnapshot().playing).toBe(false);
  expect(broken.hasAttribute("src")).toBe(false);

  player.playLine(line("said", "MIC", 1_000, 2_000));
  await vi.waitFor(() => expect(failures).toEqual(["meeting", "line"]));

  refuse = false;
  player.play();
  await Promise.resolve();
  expect(failures).toHaveLength(2);
  expect(player.getSnapshot().playing).toBe(true);
});

it("takes a play a pause interrupted for no failure", async () => {
  const media = fakeMedia(() => Promise.reject(new DOMException("interrupted", "AbortError")));
  player = playerOf([{ id: "only", track: "MIC", startMs: 0, endMs: 60_000 }]);
  const failures: string[] = [];
  player.onFailure((failure) => failures.push(failure));

  player.play();
  expect(media.opened("only")).toBe(true);
  await Promise.resolve();
  await Promise.resolve();

  expect(failures).toEqual([]);
});
