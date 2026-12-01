import { useCallback, useEffect, useRef, useState } from "react";
import { useActionNotifications } from "@/components/ui/action-notifications";
import { useAppTranslation } from "@/i18n/use-app-translation";
import { client } from "@/lib/hey-api/client.gen";
import type { MeetingDetail } from "./meetings-api";

type Utterance = MeetingDetail["utterances"][number];
type Recording = MeetingDetail["recordings"][number];

/** The kept audio a line can be played from: a recording of its track that holds the whole line. */
function recordingOf(recordings: Recording[], line: Utterance) {
  return recordings.find(
    (recording) =>
      recording.track === line.track &&
      recording.startMs <= line.startMs &&
      line.endMs <= recording.endMs,
  );
}

/**
 * Plays one transcript line at a time from the audio the meeting keeps: from the line's start to its end, then
 * stops. Pressing the line being played stops it; pressing another stops the first. One audio element serves the
 * whole transcript, so a recording already loaded is only sought within, and the server is asked for the byte range
 * the browser needs. The end is checked every frame and on each time update, since the element reports its time
 * only every quarter of a second.
 */
export function useLinePlayer(meeting: MeetingDetail) {
  const ui = useAppTranslation();
  const notify = useActionNotifications();
  const element = useRef<HTMLAudioElement>(undefined);
  const loaded = useRef<string>(undefined);
  /** Each press is numbered, so a play that resolves after a later press does nothing. */
  const press = useRef(0);
  const frame = useRef<number>(undefined);
  const watching = useRef<() => void>(undefined);
  const [playing, setPlaying] = useState<string>();
  const { recordings } = meeting;

  const unwatch = useCallback(() => {
    if (frame.current !== undefined) cancelAnimationFrame(frame.current);
    frame.current = undefined;
    const audio = element.current;
    const check = watching.current;
    watching.current = undefined;
    if (audio && check) {
      audio.removeEventListener("timeupdate", check);
      audio.removeEventListener("pause", check);
      audio.removeEventListener("ended", check);
    }
  }, []);

  const stop = useCallback(() => {
    press.current += 1;
    unwatch();
    const audio = element.current;
    if (audio && !audio.paused) audio.pause();
    setPlaying(undefined);
  }, [unwatch]);

  // Leaving the transcript stops what it plays and lets the browser drop the connection it holds.
  useEffect(
    () => () => {
      stop();
      const audio = element.current;
      if (audio) {
        audio.removeAttribute("src");
        audio.load();
      }
    },
    [stop],
  );

  const playable = useCallback(
    (line: Utterance) => recordingOf(recordings, line) !== undefined,
    [recordings],
  );

  const toggle = useCallback(
    async (line: Utterance) => {
      if (playing === line.id) {
        stop();
        return;
      }
      const recording = recordingOf(recordings, line);
      if (!recording) return;
      stop();
      const turn = press.current;
      const audio = (element.current ??= document.createElement("audio"));
      audio.preload = "metadata";
      if (loaded.current !== recording.id) {
        audio.src = client.buildUrl({
          url: "/api/meetings/{meetingId}/recordings/{recordingId}",
          path: { meetingId: meeting.id, recordingId: recording.id },
        });
        loaded.current = recording.id;
      }
      const end = (line.endMs - recording.startMs) / 1000;
      // Before the recording's length is known the browser keeps this as where playing starts.
      audio.currentTime = (line.startMs - recording.startMs) / 1000;
      setPlaying(line.id);
      try {
        await audio.play();
      } catch {
        if (press.current !== turn) return;
        // A failed load also leaves the next press to load the recording again.
        loaded.current = undefined;
        setPlaying(undefined);
        notify({ title: ui("Không phát được đoạn ghi âm của câu này."), tone: "error" });
        return;
      }
      if (press.current !== turn) return;
      const done = () => audio.currentTime >= end || audio.paused || audio.ended;
      const check = () => {
        if (press.current === turn && done()) stop();
      };
      const tick = () => {
        frame.current = undefined;
        if (press.current !== turn) return;
        if (done()) stop();
        else frame.current = requestAnimationFrame(tick);
      };
      watching.current = check;
      audio.addEventListener("timeupdate", check);
      audio.addEventListener("pause", check);
      audio.addEventListener("ended", check);
      frame.current = requestAnimationFrame(tick);
    },
    [meeting.id, notify, playing, recordings, stop, ui],
  );

  return { playing, playable, toggle };
}
