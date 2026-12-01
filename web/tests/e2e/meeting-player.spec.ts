import type { Page } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "./axe";
import { expect, test } from "./deployment-policy";
import type { CurrentIdentity, MeetingDetail } from "../../src/lib/hey-api/types.gen";

const member: CurrentIdentity = {
  actorId: "e62a621f-41d2-4853-aa76-b600dafd8e34",
  authorizationVersion: 1,
  uiLanguage: "vi",
  tenant: { displayName: "Công ty Mẫu", role: "MEMBER" },
  capabilities: ["SYSTEM_BASIC", "SEARCH_READ", "CHAT_READ", "CHAT_WRITE"],
  scopedCapabilities: [],
};

const MEETING_ID = "8c0f4b52-1d3e-4a7b-9f26-3e5d7a9c1b40";
const SECOND = 1_000;
/** The microphone reconnected at 20 s, so it kept two recordings; the meeting tab was shared from 5 s. */
const RECORDINGS: MeetingDetail["recordings"] = [
  { id: "mic-1", track: "MIC", startMs: 0, endMs: 20 * SECOND },
  { id: "mic-2", track: "MIC", startMs: 20 * SECOND, endMs: 40 * SECOND },
  { id: "meeting-tab", track: "TAB", startMs: 5 * SECOND, endMs: 40 * SECOND },
];

/** A tone as a 16-bit mono WAV file, which every browser plays and seeks by byte range. */
function tone(seconds: number, hertz: number) {
  const rate = 8_000;
  const samples = Math.round(seconds * rate);
  const file = Buffer.alloc(44 + samples * 2);
  file.write("RIFF", 0);
  file.writeUInt32LE(36 + samples * 2, 4);
  file.write("WAVE", 8);
  file.write("fmt ", 12);
  file.writeUInt32LE(16, 16);
  file.writeUInt16LE(1, 20);
  file.writeUInt16LE(1, 22);
  file.writeUInt32LE(rate, 24);
  file.writeUInt32LE(rate * 2, 28);
  file.writeUInt16LE(2, 32);
  file.writeUInt16LE(16, 34);
  file.write("data", 36);
  file.writeUInt32LE(samples * 2, 40);
  for (let sample = 0; sample < samples; sample += 1)
    file.writeInt16LE(
      Math.round(Math.sin((2 * Math.PI * hertz * sample) / rate) * 3_000),
      44 + sample * 2,
    );
  return file;
}

const FILES: Record<string, Buffer> = {
  "mic-1": tone(20, 440),
  "mic-2": tone(20, 440),
  "meeting-tab": tone(35, 660),
};

/** The owner says something every even second, and someone in the meeting tab every odd one from 5 s. */
function utterances(): MeetingDetail["utterances"] {
  const lines: MeetingDetail["utterances"] = [];
  for (let second = 0; second < 40; second += 1) {
    const track = second % 2 === 0 ? "MIC" : "TAB";
    if (track === "TAB" && second < 5) continue;
    lines.push({
      id: `u${second}`,
      track,
      speaker: "1",
      startMs: second * SECOND,
      endMs: second * SECOND + 900,
      text: `${track === "MIC" ? "Tôi nói" : "Khách nói"} ở giây thứ ${second} của cuộc họp.`,
      confidence: 0.95,
      spans: [],
    });
  }
  return lines;
}

function meetingOf(): MeetingDetail {
  return {
    id: MEETING_ID,
    title: "Họp trực tuyến với khách hàng",
    kind: "ONLINE",
    language: "vi",
    participants: [],
    terms: [],
    notes: "",
    status: "ENDED",
    provider: "SONIOX",
    diarized: true,
    createdAt: new Date().toISOString(),
    endedAt: new Date().toISOString(),
    revision: 0,
    speakers: [
      { track: "MIC", label: "1", name: "Tôi" },
      { track: "TAB", label: "1", name: "Khách" },
    ],
    utterances: utterances(),
    minutes: {
      status: "NONE",
      failure: null,
      summary: "",
      kind: "",
      generatedAt: null,
      decisions: [],
      actions: [],
      edited: false,
      topics: [],
    },
    audio: { status: "NONE", failure: null, filename: null, sizeBytes: 0, provider: null },
    owned: true,
    readers: [],
    starred: [],
    bookmarks: [],
    recordings: RECORDINGS,
  } as MeetingDetail;
}

/** Serves the meeting and its recordings by byte range, as the API does; returns the recordings asked for. */
async function mockMeeting(page: Page) {
  const asked: string[] = [];
  await page.route("**/api/identity/me", (route) => route.fulfill({ json: member }));
  await page.route("**/api/chat/sessions?*", (route) => route.fulfill({ json: [] }));
  await page.route("**/api/chat/projects?*", (route) => route.fulfill({ json: [] }));
  await page.route("**/api/meetings", (route) => route.fulfill({ json: [] }));
  await page.route(`**/api/meetings/${MEETING_ID}`, (route) =>
    route.fulfill({ json: meetingOf() }),
  );
  await page.route(`**/api/meetings/${MEETING_ID}/corrections`, (route) =>
    route.fulfill({ json: [] }),
  );
  await page.route(`**/api/meetings/${MEETING_ID}/recordings/*`, (route) => {
    const id = new URL(route.request().url()).pathname.split("/").at(-1) ?? "";
    const file = FILES[id];
    if (!file) return route.fulfill({ status: 404 });
    asked.push(id);
    const headers = { "Content-Type": "audio/wav", "Accept-Ranges": "bytes" };
    const range = /^bytes=(\d+)-(\d*)$/.exec(route.request().headers()["range"] ?? "");
    if (!range) return route.fulfill({ status: 200, headers, body: file });
    const first = Number(range[1]);
    if (first >= file.length)
      return route.fulfill({ status: 416, headers: { "Content-Range": `bytes */${file.length}` } });
    const last = Math.min(range[2] ? Number(range[2]) : file.length - 1, file.length - 1);
    return route.fulfill({
      status: 206,
      headers: { ...headers, "Content-Range": `bytes ${first}-${last}/${file.length}` },
      body: file.subarray(first, last + 1),
    });
  });
  return asked;
}

test("the whole meeting plays from a floating bar, across a recording's end and on both tracks", async ({
  page,
}) => {
  // It listens to several seconds of real audio on top of opening the page.
  test.slow();
  await page.setViewportSize({ width: 1440, height: 900 });
  const asked = await mockMeeting(page);
  await page.goto(`/meetings/${MEETING_ID}`);
  await page.getByRole("tab", { name: "Transcript" }).click({ timeout: 30_000 });
  // Hidden, the bar leaves the accessibility tree, so it is found by its name rather than its role.
  const bar = page.locator('[role="group"][aria-label="Nghe lại cuộc họp"]');
  await expect(bar).toBeVisible();
  await expect(bar.getByText("00:00 / 00:40")).toBeVisible();
  await expectNoSeriousA11yViolations(page, '[aria-label="Nghe lại cuộc họp"]');

  // A line's time moves the bar there; playing goes on through the microphone's second recording, opened before
  // the first ends, with the meeting tab heard alongside.
  await page.getByRole("button", { name: "Tua đến 00:16" }).click();
  await expect(bar.getByText("00:16 / 00:40")).toBeVisible();
  const pressed = Date.now();
  await bar.getByRole("button", { name: "Phát", exact: true }).click();
  await expect(bar.getByRole("button", { name: "Tạm dừng" })).toBeVisible();
  await expect(bar.getByText(/^00:2[2-9] \/ 00:40$/)).toBeVisible({ timeout: 12_000 });
  // Six seconds of audio, a boundary included, took about six seconds: nothing stalled at the boundary.
  expect(Date.now() - pressed).toBeLessThan(10_000);
  expect(new Set(asked)).toEqual(new Set(["mic-1", "mic-2", "meeting-tab"]));
  // The line being heard is marked, and the mark follows the playback.
  await expect(page.locator("[data-playing]")).toHaveCount(1);
  await expect(page.locator("[data-playing]")).toContainText(/giây thứ 2\d/);
  await page.screenshot({ path: "../output/playwright/meeting-player-playing-1440.png" });

  // The shortcuts: the space bar pauses, `]` speeds up, J goes back ten seconds.
  await page.keyboard.press("Space");
  await expect(bar.getByRole("button", { name: "Phát", exact: true })).toBeVisible();
  await page.keyboard.press("]");
  await expect(bar.getByRole("button", { name: "Tốc độ phát 1.25×" })).toBeVisible();
  const before = await bar.getByText(/ \/ 00:40$/).textContent();
  await page.keyboard.press("j");
  await expect(bar.getByText(/ \/ 00:40$/)).not.toHaveText(before ?? "");

  // Scrolling back up slides the bar out of the way; scrolling down brings it back.
  await page.mouse.move(700, 450);
  await page.mouse.wheel(0, 2_000);
  await page.mouse.wheel(0, -300);
  await expect(bar).toHaveAttribute("data-hidden", "true");
  await page.waitForTimeout(300);
  await page.screenshot({ path: "../output/playwright/meeting-player-hidden-1440.png" });
  await page.mouse.wheel(0, 300);
  await expect(bar).not.toHaveAttribute("data-hidden");

  // At the end of the transcript the last line stays clear of the bar.
  await page.mouse.wheel(0, 5_000);
  const last = page.locator("#u39");
  await expect(last).toBeInViewport();
  await page.waitForTimeout(300);
  const lineBox = await last.boundingBox();
  const barBox = await bar.boundingBox();
  expect(lineBox && barBox && lineBox.y + lineBox.height).toBeLessThanOrEqual(barBox?.y ?? 0);
  await page.screenshot({ path: "../output/playwright/meeting-player-end-1440.png" });
});

/** The WCAG contrast ratio of two opaque `rgb()` colours as `getComputedStyle` reports them. */
function contrast(first: string, second: string) {
  const luminance = (colour: string) => {
    const [red = 0, green = 0, blue = 0] = (colour.match(/\d+(\.\d+)?/g) ?? []).map((part) => {
      const channel = Number(part) / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  };
  const [lighter, darker] = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return ((lighter ?? 0) + 0.05) / ((darker ?? 0) + 0.05);
}

for (const scheme of ["light", "dark"] as const) {
  test(`the seek bar's unplayed track shows on the bar in the ${scheme} theme`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width: 1440, height: 900 });
    await mockMeeting(page);
    await page.goto(`/meetings/${MEETING_ID}`);
    await page.getByRole("tab", { name: "Transcript" }).click({ timeout: 30_000 });
    const bar = page.locator('[role="group"][aria-label="Nghe lại cuộc họp"]');
    await expect(bar).toBeVisible();
    // Partway in, so the bar shows the part heard and the part still to come.
    await page.getByRole("button", { name: "Tua đến 00:16" }).click();
    await expect(bar.getByText("00:16 / 00:40")).toBeVisible();

    const colours = await bar.evaluate((element) => {
      const track = element.querySelector('[data-slot="slider-track"]');
      const probe = document.createElement("span");
      probe.style.backgroundColor = "var(--surface-subtle)";
      document.body.append(probe);
      const subtle = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return {
        bar: getComputedStyle(element).backgroundColor,
        track: track ? getComputedStyle(track).backgroundColor : "",
        subtle,
      };
    });
    if (scheme === "dark") {
      // A non-text part of a control reaches 3:1 against what is behind it (WCAG 1.4.11).
      expect(contrast(colours.track, colours.bar)).toBeGreaterThanOrEqual(3);
    } else {
      // The light theme keeps its quiet track.
      expect(colours.track).toBe(colours.subtle);
    }
    await page.waitForTimeout(300);
    await bar.screenshot({ path: `../output/playwright/meeting-player-seek-${scheme}.png` });
  });
}

test("on a phone the bar keeps every control, with the seek bar on a row of its own", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockMeeting(page);
  await page.goto(`/meetings/${MEETING_ID}`);
  await page.getByRole("tab", { name: "Transcript" }).click({ timeout: 30_000 });
  const bar = page.getByRole("group", { name: "Nghe lại cuộc họp" });
  await expect(bar).toBeVisible();
  for (const name of ["Lùi 10 giây", "Phát", "Tới 10 giây", "Tốc độ phát 1×"])
    await expect(bar.getByRole("button", { name, exact: true })).toBeInViewport();
  await expect(bar.getByRole("slider", { name: "Vị trí phát" })).toBeInViewport();
  const box = await bar.boundingBox();
  expect(box && box.x >= 0 && box.x + box.width <= 390).toBe(true);
  await page.screenshot({ path: "../output/playwright/meeting-player-390.png" });
});
