import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ActionNotifications } from "@/components/ui/action-notifications";
import { i18n } from "@/i18n/index";
import type { MeetingRecorder, RecorderSnapshot } from "./meeting-recorder";
import { Transcript } from "./meeting-transcript";
import type { MeetingCorrection, MeetingDetail } from "./meetings-api";

const LAID_OUT = { offsetHeight: 600, offsetWidth: 800, clientHeight: 600, clientWidth: 800 };

// Only the lines inside the scrolling window are rendered, and jsdom lays nothing out, so the window would be
// zero high and the transcript would come out empty. TanStack Virtual sizes the window by its client box and the lines by their offset box (virtual-core 3.19.6).
beforeEach(async () => {
  await i18n.changeLanguage("vi");
  for (const [property, value] of Object.entries(LAID_OUT))
    Object.defineProperty(HTMLElement.prototype, property, { configurable: true, value });
});

afterEach(() => {
  for (const property of Object.keys(LAID_OUT))
    Reflect.deleteProperty(HTMLElement.prototype, property);
  // Unmounting releases the audio element, so the fake media stays in place until the transcript is gone.
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function meeting(
  lines: number,
  starred: string[] = [],
  recordings: MeetingDetail["recordings"] = [],
): MeetingDetail {
  return {
    id: "meeting-1",
    title: "Giao ban",
    kind: "IN_PERSON",
    owned: false,
    status: "ENDED",
    participants: [],
    speakers: [{ track: "MIC", label: "1", name: null }],
    starred,
    recordings,
    minutes: { topics: [] },
    utterances: Array.from({ length: lines }, (_, index) => ({
      id: `line-${index}`,
      track: "MIC",
      speaker: "1",
      startMs: index * 5_000,
      endMs: index * 5_000 + 4_000,
      text: index % 100 === 7 ? `Doanh thu quý ${index}` : `Câu số ${index}`,
      confidence: 1,
      spans: [],
    })),
  } as unknown as MeetingDetail;
}

function show(
  detail: MeetingDetail,
  recorder?: MeetingRecorder,
  corrections: MeetingCorrection[] = [],
) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ActionNotifications>
        <Transcript
          meeting={detail}
          recorder={recorder}
          timeline={[]}
          corrections={corrections}
          toolsSlot={document.body}
          onReading={vi.fn()}
          onStar={vi.fn()}
        />
      </ActionNotifications>
    </QueryClientProvider>,
  );
  return screen.getByRole("region", { name: "Transcript" });
}

it("renders only the lines in view of a long transcript, each saying where it sits", () => {
  const list = show(meeting(2_000));

  const lines = within(list).getAllByRole("listitem");
  expect(lines.length).toBeGreaterThan(0);
  expect(lines.length).toBeLessThan(50);
  expect(lines[0]).toHaveTextContent("Câu số 0");
  expect(lines[0]).toHaveAttribute("aria-setsize", "2000");
  expect(lines[0]).toHaveAttribute("aria-posinset", "1");
});
it("follows server transcript updates while a shared meeting is recording", () => {
  // jsdom lays nothing out, so the growth the browser would report is reported by hand.
  const grown = new Map<Element, () => void>();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      private readonly report: () => void;
      constructor(report: () => void) {
        this.report = report;
      }
      observe(target: Element) {
        grown.set(target, this.report);
      }
      unobserve() {}
      disconnect() {}
    },
  );
  const active = { ...meeting(1), status: "RECORDING" as const };
  const first = active.utterances[0];
  if (!first) throw new Error("Live transcript fixture needs an utterance.");
  const client = new QueryClient();
  const view = render(
    <QueryClientProvider client={client}>
      <ActionNotifications>
        <Transcript
          meeting={active}
          recorder={undefined}
          timeline={[]}
          corrections={[]}
          toolsSlot={document.body}
          onReading={vi.fn()}
          onStar={vi.fn()}
        />
      </ActionNotifications>
    </QueryClientProvider>,
  );
  const lines = screen.getByRole("region", { name: "Transcript" }).firstElementChild;
  if (!(lines instanceof HTMLElement)) throw new Error("The transcript renders its lines.");
  // The lines end below the window of the page, whose own box jsdom leaves at zero.
  lines.getBoundingClientRect = () => ({ bottom: 1_200 }) as DOMRect;
  const shown = vi.fn();
  lines.scrollIntoView = shown;
  // Opening the page reports its size once, and moves nothing.
  grown.get(lines)?.();
  expect(shown).not.toHaveBeenCalled();

  view.rerender(
    <QueryClientProvider client={client}>
      <ActionNotifications>
        <Transcript
          meeting={{
            ...active,
            utterances: [
              ...active.utterances,
              {
                ...first,
                id: "line-1",
                startMs: 5_000,
                endMs: 9_000,
                text: "Câu số 1",
              },
            ],
          }}
          recorder={undefined}
          timeline={[]}
          corrections={[]}
          toolsSlot={document.body}
          onReading={vi.fn()}
          onStar={vi.fn()}
        />
      </ActionNotifications>
    </QueryClientProvider>,
  );
  grown.get(lines)?.();

  expect(shown).toHaveBeenCalledWith({ block: "end" });
  client.clear();
  vi.unstubAllGlobals();
});

it("shows only the starred lines when asked, and counts search hits across the transcript", async () => {
  const user = userEvent.setup();
  const list = show(meeting(300, ["line-107", "line-250"]));

  await user.type(screen.getByRole("textbox", { name: "Tìm trong transcript" }), "doanh thu");
  expect(screen.getByText("1/3")).toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "Câu đã gắn sao (2)" }));
  const lines = within(list).getAllByRole("listitem");
  expect(lines.map((line) => line.id)).toEqual(["line-107", "line-250"]);
  // Only the starred line holding a hit is counted now.
  expect(screen.getByText("1/1")).toBeInTheDocument();
});

it("opens the search from the browser's find shortcut and walks the hits with Enter", async () => {
  const user = userEvent.setup();
  show(meeting(300));
  const find = screen.getByRole("textbox", { name: "Tìm trong transcript" });

  // Only the lines in view are rendered, so the browser's own find would miss most of the meeting.
  await user.keyboard("{Control>}f{/Control}");
  expect(find).toHaveFocus();

  await user.keyboard("doanh thu");
  expect(screen.getByText("1/3")).toBeInTheDocument();
  await user.keyboard("{Enter}");
  expect(screen.getByText("2/3")).toBeInTheDocument();
  await user.keyboard("{Shift>}{Enter}{/Shift}");
  expect(screen.getByText("1/3")).toBeInTheDocument();

  await user.keyboard("{Escape}");
  expect(find).toHaveValue("");
});

it("ends a transcript being recorded with the sentences still being said", () => {
  const snapshot: RecorderSnapshot = {
    phase: "recording",
    elapsedMs: 12_000,
    tracks: [],
    previews: { MIC: { speaker: "1", text: "Chúng ta bắt đầu" } },
    micMuted: false,
  };
  const recorder = {
    subscribe: () => () => undefined,
    getSnapshot: () => snapshot,
  } as unknown as MeetingRecorder;

  const list = show(meeting(0), recorder);

  expect(within(list).getByText("Chúng ta bắt đầu…")).toBeInTheDocument();
  expect(within(list).getByText("đang nói")).toBeInTheDocument();
});

it("marks a change in the line it changed, with what was heard there and the way back", async () => {
  const change = {
    id: "correction-1",
    utteranceId: "line-1",
    start: 0,
    before: "Cau",
    after: "Câu",
    status: "ACCEPTED",
  } as MeetingCorrection;
  // A change whose line no longer reads as it left it is not marked anywhere.
  const stale = { ...change, id: "correction-2", utteranceId: "line-2", after: "Đoạn" };

  const list = show(meeting(3), undefined, [change, stale]);

  expect(within(list).getAllByRole("button", { name: /^Đã sửa/ })).toHaveLength(1);
  const line = within(list).getAllByRole("listitem")[1];
  if (!line) throw new Error("the changed line is not rendered");
  await userEvent.click(within(line).getByRole("button", { name: "Đã sửa “Cau” thành “Câu”" }));
  const heard = screen.getByRole("dialog");
  expect(within(heard).getByText("Cau")).toBeVisible();
  expect(within(heard).getByRole("button", { name: "Hoàn tác" })).toBeEnabled();
});

/**
 * jsdom loads and plays no media, so the audio element is driven by hand: `play` and `pause` move it, and the test
 * moves its clock and reports the time updates the browser would. Animation frames never fire, so the end is
 * caught on the time update, the browser's own fallback when a tab is hidden.
 */
function fakeAudio(play: (audio: HTMLMediaElement) => Promise<void> = () => Promise.resolve()) {
  const state = new WeakMap<HTMLMediaElement, { time: number; paused: boolean }>();
  const of = (audio: HTMLMediaElement) => {
    let current = state.get(audio);
    if (!current) state.set(audio, (current = { time: 0, paused: true }));
    return current;
  };
  const played: HTMLMediaElement[] = [];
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
  });
  vi.spyOn(HTMLMediaElement.prototype, "paused", "get").mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    return of(this).paused;
  });
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    played.push(this);
    of(this).paused = false;
    return play(this);
  });
  const pause = vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    of(this).paused = true;
    this.dispatchEvent(new Event("pause"));
  });
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => undefined);
  vi.stubGlobal("requestAnimationFrame", () => 0);
  vi.stubGlobal("cancelAnimationFrame", () => undefined);
  /** Moves the clock of the element playing and reports it, as the browser does a few times a second. */
  const reach = (seconds: number) => {
    const audio = played.at(-1);
    if (!audio) throw new Error("nothing is playing");
    act(() => {
      of(audio).time = seconds;
      fireEvent(audio, new Event("timeupdate"));
    });
  };
  return { played, pause, reach };
}

function lineOf(list: HTMLElement, id: string) {
  const line = within(list)
    .getAllByRole("listitem")
    .find((item) => item.id === id);
  if (!line) throw new Error(`${id} is not rendered`);
  return line;
}

const RECORDED: MeetingDetail["recordings"] = [
  { id: "recording-1", track: "MIC", startMs: 0, endMs: 15_000 },
];

it("plays one line from its start to its end, and stops there", async () => {
  const user = userEvent.setup();
  const audio = fakeAudio();
  const list = show(meeting(4, [], RECORDED));
  const second = lineOf(list, "line-1");

  await user.click(within(second).getByRole("button", { name: "Nghe câu lúc 00:05" }));

  const playing = audio.played[0];
  expect(playing?.src).toMatch(/\/api\/meetings\/meeting-1\/recordings\/recording-1$/);
  expect(playing?.currentTime).toBe(5);
  expect(within(second).getByRole("button", { name: "Nghe câu lúc 00:05" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect(second.firstElementChild).toHaveAttribute("data-playing", "true");

  audio.reach(8.75);
  expect(audio.pause).not.toHaveBeenCalled();
  audio.reach(9);
  expect(audio.pause).toHaveBeenCalledOnce();
  expect(within(second).getByRole("button", { name: "Nghe câu lúc 00:05" })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  expect(second.firstElementChild).not.toHaveAttribute("data-playing");
});

it("plays one line at a time, and stops the one playing when it is pressed again", async () => {
  const user = userEvent.setup();
  const audio = fakeAudio();
  const list = show(meeting(4, [], RECORDED));
  const first = within(lineOf(list, "line-0")).getByRole("button", { name: "Nghe câu lúc 00:00" });
  const third = within(lineOf(list, "line-2")).getByRole("button", { name: "Nghe câu lúc 00:10" });

  await user.click(first);
  await user.click(third);

  expect(first).toHaveAttribute("aria-pressed", "false");
  expect(third).toHaveAttribute("aria-pressed", "true");
  expect(audio.played).toHaveLength(2);
  expect(audio.played[1]).toBe(audio.played[0]);
  expect(audio.played[1]?.currentTime).toBe(10);

  await user.click(third);
  expect(third).toHaveAttribute("aria-pressed", "false");
  expect(audio.played[1]?.paused).toBe(true);
});

it("offers no button on a line no recording of its own track holds", () => {
  const list = show(
    meeting(
      4,
      [],
      [...RECORDED, { id: "recording-2", track: "TAB", startMs: 15_000, endMs: 60_000 }],
    ),
  );

  expect(within(lineOf(list, "line-2")).getByRole("button", { name: /^Nghe câu/ })).toBeVisible();
  // The microphone's recording ends at 15 s and the shared tab's holds no microphone line.
  expect(within(lineOf(list, "line-3")).queryByRole("button", { name: /^Nghe câu/ })).toBeNull();
});

it("offers no button at all on a meeting that kept no audio", () => {
  const list = show(meeting(3));

  expect(within(list).queryAllByRole("button", { name: /^Nghe câu/ })).toHaveLength(0);
});

it("says so when a line's recording cannot be played", async () => {
  const user = userEvent.setup();
  fakeAudio(() => Promise.reject(new DOMException("unsupported", "NotSupportedError")));
  const list = show(meeting(2, [], RECORDED));
  const button = within(lineOf(list, "line-0")).getByRole("button", { name: "Nghe câu lúc 00:00" });

  await user.click(button);

  expect(await screen.findByText("Không phát được đoạn ghi âm của câu này.")).toBeInTheDocument();
  expect(button).toHaveAttribute("aria-pressed", "false");
});
