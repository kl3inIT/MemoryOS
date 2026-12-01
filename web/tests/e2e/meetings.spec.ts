import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, test } from "./deployment-policy";
import type {
  CurrentIdentity,
  MeetingDetail,
  MeetingSummary,
} from "../../src/lib/hey-api/types.gen";
import { expectNoSeriousA11yViolations } from "./axe";

// Chromium's fake capture device plays a tone, so the real AudioWorklet produces voiced PCM16 frames.
test.use({
  permissions: ["microphone"],
  launchOptions: {
    args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
  },
});

const member: CurrentIdentity = {
  actorId: "e62a621f-41d2-4853-aa76-b600dafd8e34",
  authorizationVersion: 1,
  uiLanguage: "vi",
  tenant: { displayName: "Công ty Mẫu", role: "MEMBER" },
  capabilities: ["SYSTEM_BASIC", "SEARCH_READ", "CHAT_READ", "CHAT_WRITE"],
  scopedCapabilities: [],
};

const now = Date.now();
const earlier: MeetingSummary[] = [
  {
    id: "5a8f1c52-4b8e-4a3c-9d36-0f1d8f2d8a11",
    title: "Họp dự án Vinaconex 9 Tower 3",
    kind: "ONLINE",
    status: "ENDED",
    owned: true,
    participants: 3,
    durationMs: 2_268_000,
    createdAt: new Date(now - 3 * 86_400_000).toISOString(),
    endedAt: new Date(now - 3 * 86_400_000 + 2_268_000).toISOString(),
  },
  {
    id: "7c2e9b10-1d2f-4e6a-8b5c-3a9d0e4f7b22",
    title: "Review OKR quý 3 · Khối Kinh doanh",
    kind: "IN_PERSON",
    status: "ENDED",
    owned: true,
    participants: 7,
    durationMs: 4_320_000,
    createdAt: new Date(now - 12 * 86_400_000).toISOString(),
    endedAt: new Date(now - 12 * 86_400_000 + 4_320_000).toISOString(),
  },
];

const MEETING_ID = "0f6b3c1e-9a7d-4d5e-8c2b-6e1f4a9b3d77";
/** A biên bản rendered by the API's own PDF renderer from the minutes this fixture writes. */
const MINUTES_PDF = new URL("../fixtures/meeting-minutes.pdf", import.meta.url);

async function mockMeetings(page: Page) {
  let meeting: MeetingDetail | undefined;
  const audio = {
    bytes: 0,
    ended: false,
    offset: "",
    sockets: [] as { track: string; offset: string }[],
  };
  const exported: {
    heading?: Record<string, unknown>;
    saved?: Record<string, unknown>;
    previews?: number;
  } = {};
  const uploaded: { request?: Record<string, unknown>; bytes?: number } = {};
  const shared: { request?: { members: string[]; groups: string[] } } = {};
  await page.route("**/api/identity/me", (route) => route.fulfill({ json: member }));
  await page.route("**/api/chat/sessions?*", (route) => route.fulfill({ json: [] }));
  await page.route("**/api/chat/projects?*", (route) => route.fulfill({ json: [] }));
  await page.route("**/api/meetings", async (route) => {
    if (route.request().method() === "POST") {
      expect(route.request().headers()["x-memoryos-csrf"]).toBe("1");
      const body = route.request().postDataJSON() as {
        title: string;
        kind?: "ONLINE" | "IN_PERSON";
        participants: string[];
        terms: string[];
      };
      meeting = {
        id: MEETING_ID,
        title: body.title,
        kind: body.kind ?? "IN_PERSON",
        language: "vi",
        participants: body.participants,
        terms: body.terms,
        notes: "",
        status: "RECORDING",
        provider: null,
        diarized: false,
        createdAt: new Date().toISOString(),
        endedAt: null,
        revision: 0,
        speakers: [],
        utterances: [],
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
        recordings: [],
      };
      await route.fulfill({ status: 201, json: meeting });
      return;
    }
    const current: MeetingSummary[] = meeting
      ? [
          {
            id: meeting.id,
            title: meeting.title,
            kind: meeting.kind,
            status: meeting.status,
            owned: true,
            participants: meeting.participants.length,
            durationMs: 0,
            createdAt: meeting.createdAt,
            endedAt: meeting.endedAt,
          },
        ]
      : [];
    await route.fulfill({ json: [...current, ...earlier] });
  });
  await page.route(`**/api/meetings/${MEETING_ID}`, async (route) => {
    if (route.request().method() === "PUT") {
      const body = route.request().postDataJSON() as { title: string; participants: string[] };
      meeting = {
        ...meeting!,
        title: body.title.trim(),
        participants: body.participants,
        revision: meeting!.revision + 1,
      };
      const { title, participants, revision } = meeting;
      return route.fulfill({ json: { title, participants, revision } });
    }
    await route.fulfill({ json: meeting });
  });
  await page.route(`**/api/meetings/${MEETING_ID}/utterances/*/star`, async (route) => {
    const line = new URL(route.request().url()).pathname.split("/").at(-2)!;
    const starred = route.request().method() === "PUT" ? [line] : [];
    meeting = { ...meeting!, starred };
    await route.fulfill({ json: starred });
  });
  await page.route(`**/api/meetings/${MEETING_ID}/bookmarks`, async (route) => {
    const body = route.request().postDataJSON() as { atMs: number };
    meeting = {
      ...meeting!,
      bookmarks: [
        ...meeting!.bookmarks,
        { id: "b1", atMs: body.atMs, label: `Đánh dấu ${meeting!.bookmarks.length + 1}` },
      ],
    };
    await route.fulfill({ json: meeting!.bookmarks });
  });
  await page.route(`**/api/meetings/${MEETING_ID}/corrections`, (route) =>
    route.fulfill({
      json:
        route.request().method() === "POST"
          ? { runId: "r2", corrections: [PROPOSAL] }
          : [
              {
                id: "c1",
                utteranceId: "u2",
                runId: "r1",
                start: 59,
                end: 70,
                before: "Vinaconex 9",
                after: "Vinaconex 09",
                reason: "Mã dự án đọc rõ ở câu sau là 09.",
                confidence: 0.82,
                contextFit: 0.74,
                meaningSafe: 0.96,
                matchedGlossary: true,
                status: "PENDING",
              },
              {
                id: "c2",
                utteranceId: "u1",
                runId: "r1",
                // The line already reads as the change left it: "quý 4" stands where "quý tư" was heard.
                start: 38,
                end: 44,
                before: "quý tư",
                after: "quý 4",
                reason: "Văn bản của công ty viết quý bằng chữ số.",
                confidence: 0.71,
                contextFit: 0.8,
                meaningSafe: 0.99,
                matchedGlossary: false,
                status: "ACCEPTED",
              },
            ],
    }),
  );
  await page.route(`**/api/meetings/${MEETING_ID}/tickets`, (route) =>
    route.fulfill({
      json: { ticket: "synthetic-ticket", expiresAt: new Date(Date.now() + 60_000).toISOString() },
    }),
  );
  const written: { body?: unknown } = {};
  await page.route(`**/api/meetings/${MEETING_ID}/utterances/u2/corrections`, async (route) => {
    const body = route.request().postDataJSON() as { start: number; end: number; text: string };
    written.body = body;
    const heard = meeting!.utterances
      .find((utterance) => utterance.id === "u2")!
      .text.slice(body.start, body.end);
    meeting = {
      ...meeting!,
      utterances: meeting!.utterances.map((utterance) =>
        utterance.id === "u2"
          ? {
              ...utterance,
              text:
                utterance.text.slice(0, body.start) + body.text + utterance.text.slice(body.end),
              spans: [],
              editSource: "HUMAN" as const,
            }
          : utterance,
      ),
    };
    const line = meeting!.utterances.find((utterance) => utterance.id === "u2")!;
    await route.fulfill({
      json: {
        utterance: line,
        correction: {
          id: "c3",
          utteranceId: "u2",
          runId: "r3",
          start: body.start,
          end: body.end,
          before: heard,
          after: body.text,
          reason: "",
          confidence: 0.4,
          contextFit: 1,
          meaningSafe: 1,
          matchedGlossary: false,
          status: "ACCEPTED",
        },
      },
    });
  });
  await page.route(`**/api/meetings/${MEETING_ID}/speakers/MIC/1/suggestion`, async (route) => {
    meeting = {
      ...meeting!,
      speakers: meeting!.speakers.map((speaker) =>
        speaker.label === "1" ? { ...speaker, suggestion: null } : speaker,
      ),
    };
    await route.fulfill({ json: meeting!.speakers.find((speaker) => speaker.label === "1") });
  });
  await page.route(`**/api/meetings/${MEETING_ID}/speakers/MIC/1`, async (route) => {
    const { name } = route.request().postDataJSON() as { name: string };
    meeting = {
      ...meeting!,
      speakers: meeting!.speakers.map((speaker) =>
        speaker.label === "1" ? { ...speaker, name, suggestion: null } : speaker,
      ),
    };
    await route.fulfill({ json: meeting!.speakers.find((speaker) => speaker.label === "1") });
  });
  await page.route(`**/api/meetings/${MEETING_ID}/speakers/MIC/2`, async (route) => {
    const { name } = route.request().postDataJSON() as { name: string };
    meeting = {
      ...meeting!,
      speakers: meeting!.speakers.map((speaker) =>
        speaker.label === "2" ? { ...speaker, name } : speaker,
      ),
    };
    await route.fulfill({ json: meeting!.speakers.find((speaker) => speaker.label === "2") });
  });
  await page.route(`**/api/meetings/${MEETING_ID}/end`, async (route) => {
    meeting = {
      ...meeting!,
      status: "ENDED",
      endedAt: new Date().toISOString(),
      // The API reads the name a voice gave itself out of the transcript and offers it to the owner.
      speakers: meeting!.speakers.map((speaker) =>
        speaker.label === "1"
          ? { ...speaker, suggestion: { name: "Thanh", utteranceId: "u1", confidence: 0.97 } }
          : speaker,
      ),
      // The API queues the minutes when a meeting ends; this fixture answers with them already written.
      minutes: {
        status: "READY",
        failure: null,
        summary: "Cuộc họp chốt ngân sách quý 4 trước thứ Năm và giao bổ sung số liệu KPI.",
        kind: "Giao ban tuần",
        generatedAt: new Date().toISOString(),
        decisions: [
          {
            id: "d1",
            text: "Chốt ngân sách quý 4 trước thứ Năm",
            owner: null,
            due: null,
            quote: "Tuần này bên mình phải chốt ngân sách quý 4 trước thứ Năm, không lùi nữa.",
            sourceUtteranceId: "u1",
            done: false,
            edited: false,
          },
        ],
        actions: [
          {
            id: "a1",
            text: "Kiểm tra lại các bảng cân đối",
            owner: "Anh Minh",
            due: "thứ Tư",
            quote: "Vậy anh Minh kiểm tra lại các bảng cân đối, xong trước thứ Tư nhé.",
            sourceUtteranceId: "u3",
            done: false,
            edited: false,
          },
        ],
        edited: false,
        topics: [topic("t1", "Ngân sách quý 4", "u1"), topic("t2", "Số liệu KPI tháng 9", "u2")],
      },
    };
    await route.fulfill({ json: meeting });
  });
  await page.route(`**/api/meetings/${MEETING_ID}/minutes/*`, async (route) => {
    const { done } = route.request().postDataJSON() as { done: boolean };
    const id = new URL(route.request().url()).pathname.split("/").at(-1);
    meeting = {
      ...meeting!,
      minutes: {
        ...meeting!.minutes,
        actions: meeting!.minutes.actions.map((item) =>
          item.id === id ? { ...item, done } : item,
        ),
      },
    };
    await route.fulfill({ json: meeting!.minutes.actions.find((item) => item.id === id) });
  });
  await page.route("**/api/identity/principals*", (route) =>
    route.fulfill({
      json: {
        people: [
          {
            actorId: "b1f0c4a2-3e5d-4a7b-9c81-2d6f8a0e4b73",
            name: "Chị Lan",
            email: "lan@example.test",
          },
          {
            actorId: "d4b8e2a6-7c19-4f35-b0d8-6e2a4c81f593",
            name: "Anh Minh",
            email: "minh@example.test",
          },
        ],
        groups: [{ id: "c9d3e7f1-5a2b-4c6d-8e90-1f3a5b7c9d02", name: "Khối Tài chính" }],
      },
    }),
  );
  await page.route(`**/api/meetings/${MEETING_ID}/shares`, async (route) => {
    const body = route.request().postDataJSON() as { members: string[]; groups: string[] };
    shared.request = body;
    meeting = {
      ...meeting!,
      readers: [
        ...body.members.map((id) => ({ kind: "MEMBER" as const, id, name: "Chị Lan" })),
        ...body.groups.map((id) => ({ kind: "GROUP" as const, id, name: "Khối Tài chính" })),
      ],
    };
    await route.fulfill({ json: meeting!.readers });
  });
  await page.route("**/api/meetings/transcribers", (route) =>
    route.fulfill({
      json: [
        {
          provider: "SONIOX",
          model: "stt-rt-v5",
          diarizes: true,
          maxBytes: 524_288_000,
          selected: true,
        },
        {
          provider: "OPENAI",
          model: "whisper-1",
          diarizes: false,
          maxBytes: 26_214_400,
          selected: false,
        },
      ],
    }),
  );
  await page.route(`**/api/meetings/${MEETING_ID}/recording`, async (route) => {
    uploaded.request = route.request().postDataJSON() as Record<string, unknown>;
    meeting = {
      ...meeting!,
      status: "TRANSCRIBING",
      audio: { ...meeting!.audio, status: "WAITING" },
    };
    await route.fulfill({
      json: {
        meeting,
        method: "PUT",
        uploadUrl: "https://storage.invalid/recording",
        requiredHeaders: { "Content-Type": "audio/mpeg" },
        expiresAt: new Date(Date.now() + 300_000).toISOString(),
      },
    });
  });
  await page.route("https://storage.invalid/recording", async (route) => {
    uploaded.bytes = (route.request().postDataBuffer()?.length ?? 0) || 1;
    await route.fulfill({ status: 200, body: "" });
  });
  await page.route(`**/api/meetings/${MEETING_ID}/recording/finalize`, async (route) => {
    meeting = {
      ...meeting!,
      status: "TRANSCRIBING",
      audio: {
        ...meeting!.audio,
        status: "PENDING",
        filename: "giao-ban.mp3",
        sizeBytes: 12,
        provider: "SONIOX",
      },
    };
    await route.fulfill({ json: meeting });
  });
  await page.route(`**/api/meetings/${MEETING_ID}/minutes/export?*`, async (route) => {
    if (new URL(route.request().url()).searchParams.get("format") === "PDF") {
      // The preview: a biên bản drawn by the API's own PDF renderer from this fixture's minutes.
      exported.previews = (exported.previews ?? 0) + 1;
      await route.fulfill({ contentType: "application/pdf", body: readFileSync(MINUTES_PDF) });
      return;
    }
    exported.heading = route.request().postDataJSON() as Record<string, unknown>;
    await route.fulfill({
      // The real endpoint answers with a Word document; the browser only has to save it.
      contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      headers: { "content-disposition": 'attachment; filename="bien-ban.docx"' },
      body: Buffer.from("PK"),
    });
  });
  await page.routeWebSocket(/\/api\/meeting-stream/, (socket) => {
    const url = new URL(socket.url());
    audio.offset = url.searchParams.get("offset") ?? "";
    audio.sockets.push({ track: url.searchParams.get("track") ?? "", offset: audio.offset });
    socket.send(JSON.stringify({ type: "ready" }));
    let sentWords = false;
    socket.onMessage((message) => {
      if (typeof message !== "string") {
        audio.bytes += message.length;
        // The words come from the microphone; a shared tab only adds audio.
        if (!sentWords && url.searchParams.get("track") !== "TAB" && audio.bytes > 48_000) {
          sentWords = true;
          const utterances = [
            {
              id: "u1",
              speaker: "1",
              startMs: 2_000,
              endMs: 6_400,
              text: "Tuần này bên mình phải chốt ngân sách quý 4 trước thứ Năm, không lùi nữa.",
            },
            {
              id: "u2",
              speaker: "2",
              startMs: 7_100,
              endMs: 12_300,
              text: "Bên nhân sự đã gửi bảng KPI tháng 9, còn thiếu số liệu của Vinaconex 9 và Tower 3.",
              // Soniox was unsure of the company name; the transcript marks exactly those characters.
              spans: [{ start: 59, end: 70, confidence: 0.41 }],
            },
            {
              id: "u3",
              speaker: "1",
              startMs: 13_000,
              endMs: 16_800,
              text: "Vậy anh Minh kiểm tra lại các bảng cân đối, xong trước thứ Tư nhé.",
            },
          ];
          for (const utterance of utterances) {
            // Online, the microphone is the member and everyone else speaks through the shared tab.
            const track: "MIC" | "TAB" =
              meeting!.kind === "ONLINE" && utterance.speaker !== "1" ? "TAB" : "MIC";
            const speaker = { track, label: utterance.speaker, name: null };
            if (
              !meeting!.speakers.some(
                (item) => item.track === track && item.label === utterance.speaker,
              )
            )
              meeting = { ...meeting!, speakers: [...meeting!.speakers, speaker] };
            const stored = {
              spans: [] as { start: number; end: number; confidence: number }[],
              ...utterance,
              track,
              confidence: 0.92,
            };
            meeting = { ...meeting!, utterances: [...meeting!.utterances, stored] };
            socket.send(JSON.stringify({ type: "utterance", utterance: stored }));
          }
          socket.send(
            JSON.stringify({
              type: "preview",
              track: "MIC",
              speaker: "3",
              text: "Em sẽ gửi báo giá gói MemoryOS",
            }),
          );
        }
        return;
      }
      if (JSON.parse(message).type === "end") {
        audio.ended = true;
        socket.send(JSON.stringify({ type: "finished" }));
        socket.close();
      }
    });
  });
  // Registered after the item route above so these are not taken for ticking an item off.
  await page.route(`**/api/meetings/${MEETING_ID}/minutes/items`, async (route) => {
    const body = route.request().postDataJSON() as {
      kind: "ACTION" | "DECISION";
      text: string;
      owner: string | null;
      due: string | null;
    };
    const item = {
      id: `added-${Date.now()}`,
      text: body.text.trim(),
      owner: body.owner,
      due: body.due,
      quote: null,
      sourceUtteranceId: null,
      done: false,
      edited: true,
    };
    const minutes = meeting!.minutes;
    meeting = {
      ...meeting!,
      minutes:
        body.kind === "ACTION"
          ? { ...minutes, actions: [...minutes.actions, item], edited: true }
          : { ...minutes, decisions: [...minutes.decisions, item], edited: true },
    };
    await route.fulfill({ json: item });
  });
  await page.route(`**/api/meetings/${MEETING_ID}/minutes/items/*`, async (route) => {
    if (route.request().method() !== "DELETE") return route.fallback();
    const id = new URL(route.request().url()).pathname.split("/").at(-1);
    const minutes = meeting!.minutes;
    meeting = {
      ...meeting!,
      minutes: {
        ...minutes,
        actions: minutes.actions.filter((item) => item.id !== id),
        decisions: minutes.decisions.filter((item) => item.id !== id),
        edited: true,
      },
    };
    await route.fulfill({ status: 204 });
  });
  // Registered after the item route above so the heading is not taken for a minutes item.
  await page.route(`**/api/meetings/${MEETING_ID}/minutes/heading`, async (route) => {
    if (route.request().method() === "PUT")
      exported.saved = route.request().postDataJSON() as Record<string, unknown>;
    await route.fulfill({
      json: exported.saved
        ? { saved: true, ...exported.saved }
        : {
            saved: false,
            organization: "",
            parentOrganization: "",
            number: "",
            about: "",
            place: "",
            opened: "",
            closed: "",
            chair: "",
            chairRole: "",
            secretary: "",
            secretaryRole: "",
            attendees: [],
            font: "",
          },
    });
  });
  /** Whether the server says a correction pass holds the meeting, as a reopened page would find it. */
  const correcting = (value: boolean) => {
    meeting = { ...meeting!, correcting: value };
  };
  return { audio, exported, uploaded, shared, correcting, written };
}

test("the list's search keeps a row of its own on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockMeetings(page);
  await page.goto("/meetings");
  const search = page.getByRole("textbox", { name: "Tìm theo tên cuộc họp" });
  await expect(search).toBeVisible({ timeout: 30_000 });
  const status = page.getByRole("combobox", { name: "Trạng thái" });
  const [searchBox, statusBox] = [(await search.boundingBox())!, (await status.boundingBox())!];
  expect(searchBox.width).toBeGreaterThan(280);
  expect(statusBox.y).toBeGreaterThanOrEqual(searchBox.y + searchBox.height);
  await page.screenshot({ path: "../output/playwright/meetings-list-phone.png" });
});

test("the list's filters live in the address, so a reload or Back keeps them", async ({ page }) => {
  await mockMeetings(page);
  await page.goto("/meetings?status=ENDED");
  const status = page.getByRole("combobox", { name: "Trạng thái" });
  await expect(status).toHaveText("Đã kết thúc", { timeout: 30_000 });
  const period = page.getByRole("combobox", { name: "Thời gian" });
  // The list opens with every meeting: no period is chosen until the person chooses one.
  await expect(period).toHaveText("Mọi thời gian");

  await period.click();
  await page.getByRole("option", { name: "90 ngày qua" }).click();
  await expect(page).toHaveURL(/status=ENDED&period=90d/);
  await page.reload();
  await expect(period).toHaveText("90 ngày qua", { timeout: 30_000 });
});

test("a member uploads a recording and watches it being transcribed", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { uploaded } = await mockMeetings(page);

  await page.goto("/meetings");
  await expect(page.getByRole("heading", { name: "Cuộc họp", level: 1 })).toBeVisible({
    timeout: 30_000,
  });
  await page.getByRole("button", { name: "Tải file ghi âm" }).click();
  const dialog = page.getByRole("dialog", { name: "Tải file ghi âm" });
  await dialog.getByLabel("File ghi âm").setInputFiles({
    name: "giao-ban.mp3",
    mimeType: "audio/mpeg",
    buffer: Buffer.from("fake-mp3-bytes"),
  });
  await dialog.getByLabel("Tên cuộc họp").fill("Giao ban tuần · Khối Tài chính");
  await dialog.getByLabel("Thành phần").fill("Anh Thanh, Chị Lan");
  // The provider's limits are stated before the file is sent, not after it fails.
  await expect(dialog.getByText("Tách được người nói")).toBeVisible();
  await expect(dialog.getByText("Tối đa 500 MB")).toBeVisible();
  // A recording made elsewhere still needs the statement that everyone in it knew.
  await expect(dialog.getByRole("button", { name: "Tải lên và nhận dạng" })).toBeDisabled();
  await dialog
    .getByLabel("Những người trong bản ghi đã biết buổi họp được ghi âm và bản ghi âm sẽ được lưu.")
    .click();
  await page.screenshot({ path: "../output/playwright/meetings-upload-1440.png" });

  await dialog.getByRole("button", { name: "Tải lên và nhận dạng" }).click();
  await expect(
    page.getByRole("heading", { name: "Giao ban tuần · Khối Tài chính", level: 1 }),
  ).toBeVisible();
  await expect(page.getByText("Đang nhận dạng bản ghi giao-ban.mp3…")).toBeVisible();
  await page.screenshot({
    path: "../output/playwright/meetings-transcribing-1440.png",
    fullPage: true,
  });

  expect(uploaded.request).toMatchObject({
    filename: "giao-ban.mp3",
    mediaType: "audio/mpeg",
    sizeBytes: 14,
    provider: "SONIOX",
  });
  expect(String(uploaded.request?.sha256)).toMatch(/^[0-9a-f]{64}$/);
  expect(uploaded.bytes).toBeGreaterThan(0);
  // A recording is not recording: the meeting offers no stop control while the provider reads it.
  await expect(page.getByRole("button", { name: "Dừng", exact: true })).toHaveCount(0);
});

test("a member turns the microphone off while the meeting tab keeps recording", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  // The share picker cannot be driven, so the tab is a tone made in the page, as Chromium's fake microphone is.
  await page.addInitScript(() => {
    navigator.mediaDevices.getDisplayMedia = async () => {
      const context = new AudioContext();
      const tone = context.createOscillator();
      const destination = context.createMediaStreamDestination();
      tone.connect(destination);
      tone.start();
      return destination.stream;
    };
  });
  const { audio } = await mockMeetings(page);

  await page.goto("/meetings");
  await page.getByRole("button", { name: "Ghi cuộc họp mới" }).click();
  const dialog = page.getByRole("dialog", { name: "Ghi cuộc họp mới" });
  await dialog.getByRole("radio", { name: "Họp online" }).click();
  await dialog
    .getByLabel(
      "Tôi đã thông báo cho mọi người rằng buổi họp được ghi âm và bản ghi âm sẽ được lưu.",
    )
    .check();
  await dialog.getByRole("button", { name: "Bắt đầu ghi" }).click();

  const mute = page.getByRole("button", { name: "Tắt mic" });
  await expect(mute).toBeVisible({ timeout: 15_000 });
  await expect
    .poll(() => audio.sockets.map((socket) => socket.track).sort())
    .toEqual(["MIC", "TAB"]);
  // Let the meters show the voices before the picture is taken.
  await page.waitForTimeout(1_000);
  await page.screenshot({ path: "../output/playwright/meeting-mic-on-1440.png" });

  await mute.click();
  const unmute = page.getByRole("button", { name: "Bật mic" });
  await expect(unmute).toHaveAttribute("aria-pressed", "true");
  await page.screenshot({ path: "../output/playwright/meeting-mic-off-1440.png" });
  await page.setViewportSize({ width: 390, height: 900 });
  await page.screenshot({ path: "../output/playwright/meeting-mic-off-390.png" });
  await page.setViewportSize({ width: 1440, height: 900 });
  // The tab still records while the microphone is off; no new microphone socket opens until it is turned back on.
  await page.waitForTimeout(1_500);
  expect(audio.sockets.filter((socket) => socket.track === "MIC")).toHaveLength(1);

  await unmute.click();
  await expect(page.getByRole("button", { name: "Tắt mic" })).toBeVisible();
  await expect.poll(() => audio.sockets.filter((socket) => socket.track === "MIC").length).toBe(2);
  // The microphone resumes at the meeting's time, past the stretch it was off.
  expect(
    Number(audio.sockets.filter((socket) => socket.track === "MIC")[1]!.offset),
  ).toBeGreaterThanOrEqual(1_500);
});

for (const width of [1440, 390]) {
  test(`a member records an in-person meeting, names a speaker and ends it at ${width}px`, async ({
    page,
  }) => {
    // One meeting from the start form to the edited biên bản: longer than a single-screen test.
    test.setTimeout(60_000);
    await page.setViewportSize({ width, height: 900 });
    const { audio, exported, shared, correcting, written } = await mockMeetings(page);

    await page.goto("/meetings");
    // A phone names the page in the shell bar, so the heading is there for a screen reader but not on screen.
    await expect(page.getByRole("heading", { name: "Cuộc họp", level: 1 })).toBeAttached({
      timeout: 30_000,
    });
    await expect(page.getByText("Họp dự án Vinaconex 9 Tower 3")).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    await page.screenshot({
      path: `../output/playwright/meetings-list-${width}.png`,
      fullPage: true,
    });

    await page.getByRole("button", { name: "Ghi cuộc họp mới" }).click();
    const dialog = page.getByRole("dialog", { name: "Ghi cuộc họp mới" });
    // Only what the recording needs is asked up front; the rest waits behind "Thêm chi tiết" or on the page.
    await expect(dialog.getByLabel("Tên cuộc họp")).toBeHidden();
    await dialog.getByRole("radio", { name: "Họp trực tiếp" }).click();
    await expectNoSeriousA11yViolations(page);
    await page.screenshot({ path: `../output/playwright/meetings-new-short-${width}.png` });
    await dialog.getByRole("button", { name: "Thêm chi tiết" }).click();
    await dialog.getByLabel("Tên cuộc họp").fill("Giao ban tuần · Khối Tài chính");
    await dialog.getByLabel("Thành phần").fill("Anh Thanh, Chị Lan, Anh Minh");
    await dialog.getByLabel("Thuật ngữ riêng").fill("OKR, KPI, Mã dự án");
    await dialog.getByPlaceholder("Thêm người hoặc Group").fill("Lan");
    await dialog.getByRole("option", { name: /Chị Lan/ }).click();
    await expect(
      dialog.getByRole("list", { name: "Đã chia sẻ với" }).getByText("Chị Lan"),
    ).toBeVisible();
    await dialog.getByText("Họp trực tiếp", { exact: true }).click();
    await expect(dialog.getByRole("button", { name: "Bắt đầu ghi" })).toBeDisabled();
    await dialog
      .getByLabel(
        "Tôi đã thông báo cho mọi người rằng buổi họp được ghi âm và bản ghi âm sẽ được lưu.",
      )
      .check();
    expect(
      await dialog.evaluate((element) => {
        const bounds = element.getBoundingClientRect();
        return bounds.left >= 0 && bounds.right <= window.innerWidth;
      }),
    ).toBe(true);
    await page.screenshot({ path: `../output/playwright/meetings-new-${width}.png` });
    await dialog.getByRole("button", { name: "Bắt đầu ghi" }).click();

    await expect(
      page.getByRole("heading", { name: "Giao ban tuần · Khối Tài chính", level: 1 }),
    ).toBeVisible();
    await expect(page.getByRole("timer")).toBeVisible();
    // The newest line is also announced in a screen-reader live region, so the check reads the transcript list.
    await expect(
      page
        .getByRole("region", { name: "Transcript" })
        .getByText("Bên nhân sự đã gửi bảng KPI tháng 9", { exact: false }),
    ).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("Em sẽ gửi báo giá gói MemoryOS…")).toBeVisible();
    expect(audio.offset).toBe("0");
    await page.screenshot({
      path: `../output/playwright/meetings-live-${width}.png`,
      fullPage: true,
    });

    // The voices are named in the meeting's panel, which a narrow page keeps closed until asked.
    if (width < 1280)
      await page.getByRole("button", { name: "Chi tiết cuộc họp", exact: true }).click();
    await page.getByRole("button", { name: "Đặt tên cho Người nói 2" }).click();
    // The meeting is already shared with Chị Lan, so her chip carries a button of her name too.
    await page.getByRole("button", { name: "Chị Lan", exact: true }).click();
    await expect(page.getByRole("button", { name: "Đặt tên cho Chị Lan" })).toBeVisible();
    if (width < 1280)
      await page
        .getByRole("dialog", { name: "Chi tiết cuộc họp" })
        .getByRole("button", { name: "Đóng" })
        .click();

    await page.getByRole("button", { name: "Dừng", exact: true }).click();
    const confirm = page.getByRole("alertdialog");
    await confirm.getByRole("button", { name: "Dừng và kết thúc" }).click();
    // The confirmation closes at once; the last words are stored behind the recording bar.
    await expect(confirm).toBeHidden({ timeout: 1_000 });
    // The recording bar leaves with the recording.
    await expect(page.getByRole("timer")).toBeHidden();
    // The minutes open on their own tab once they are written.
    await expect(
      page.getByText("Cuộc họp chốt ngân sách quý 4 trước thứ Năm", { exact: false }),
    ).toBeVisible();
    await page.screenshot({
      path: `../output/playwright/meetings-minutes-${width}.png`,
      fullPage: true,
    });
    await page.getByRole("tab", { name: /Việc cần làm/ }).click();
    const action = page.getByRole("tabpanel").getByRole("listitem").first();
    await expect(action.getByText("Kiểm tra lại các bảng cân đối", { exact: true })).toBeVisible();
    await expect(action.getByText("Anh Minh", { exact: true })).toBeVisible();
    await expect(action.getByText("thứ Tư", { exact: true })).toBeVisible();
    await expect(
      action.getByText("Vậy anh Minh kiểm tra lại các bảng cân đối", { exact: false }),
    ).toBeVisible();
    // The tick is stored before it shows, so the assertion waits rather than check() asserting at once.
    await page.getByRole("checkbox", { name: /Đánh dấu xong/ }).click();
    await expect(page.getByRole("checkbox", { name: /Đánh dấu xong/ })).toBeChecked();
    // What the model missed is written in; what should not be there comes out.
    await page.getByRole("button", { name: "Thêm việc" }).click();
    await page.getByRole("textbox", { name: "Nội dung" }).fill("Đặt phòng họp cho quý 4");
    await page.getByLabel("Người nhận").fill("Chị Hoa");
    await page.getByLabel("Hạn", { exact: true }).fill("thứ Hai");
    await page.getByRole("button", { name: "Thêm", exact: true }).click();
    const added = page.getByRole("tabpanel").getByRole("listitem").filter({
      hasText: "Đặt phòng họp cho quý 4",
    });
    await expect(added.getByText("Chị Hoa", { exact: true })).toBeVisible();
    await added.hover();
    await page.screenshot({ path: `../output/playwright/meetings-added-${width}.png` });
    await added.getByRole("button", { name: "Sửa" }).click();
    // Removing an item asks first: the minutes keep no copy of it.
    await page.getByRole("button", { name: "Xóa", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Xóa", exact: true }).click();
    await expect(page.getByText("Đặt phòng họp cho quý 4", { exact: true })).toHaveCount(0);
    await page.getByRole("tab", { name: /Quyết định/ }).click();
    await expect(
      page.getByRole("tabpanel").getByText("Chốt ngân sách quý 4 trước thứ Năm", { exact: true }),
    ).toBeVisible();
    await page.getByRole("tab", { name: /Việc cần làm/ }).click();
    await page.screenshot({
      path: `../output/playwright/meetings-actions-${width}.png`,
      fullPage: true,
    });
    await page.getByRole("tab", { name: "Tóm tắt" }).click();
    await expect(page.getByRole("button", { name: "Mở trong Chat" })).toBeVisible();
    // Sharing opens from the header, wherever the page has been scrolled to.
    await page.getByRole("button", { name: "Chia sẻ", exact: true }).click();
    const sharing = page.getByRole("dialog", { name: "Chia sẻ cuộc họp" });
    await sharing.getByPlaceholder("Thêm người hoặc Group").fill("Khối");
    await page.getByRole("option", { name: /Khối Tài chính/ }).click();
    await expect(
      sharing.getByRole("list", { name: "Đã chia sẻ với" }).getByText("Khối Tài chính"),
    ).toBeVisible();
    expect(shared.request?.groups).toEqual(["c9d3e7f1-5a2b-4c6d-8e90-1f3a5b7c9d02"]);
    await page.screenshot({
      path: `../output/playwright/meetings-sharing-${width}.png`,
      fullPage: true,
    });
    await page.keyboard.press("Escape");
    await expect(sharing).toBeHidden();
    // The name and the people are filled in on the page, after the recording started.
    await page.getByRole("button", { name: /^Thao tác khác cho/ }).click();
    await page.getByRole("menuitem", { name: "Sửa thông tin" }).click();
    const details = page.getByRole("dialog", { name: "Thông tin cuộc họp" });
    await details.getByLabel("Thành phần").fill("Anh Thanh, Chị Lan, Anh Minh, Chị Hoa");
    await page.screenshot({ path: `../output/playwright/meetings-details-${width}.png` });
    await details.getByRole("button", { name: "Lưu" }).click();
    await expect(details).toHaveCount(0);
    // Who was in the meeting is read in its panel, which a narrow page keeps closed until asked.
    if (width < 1280) {
      await page.getByRole("button", { name: "Chi tiết cuộc họp", exact: true }).click();
      await expect(page.getByText("Anh Thanh, Chị Lan, Anh Minh, Chị Hoa")).toBeVisible();
      await page.keyboard.press("Escape");
    } else await expect(page.getByText("Anh Thanh, Chị Lan, Anh Minh, Chị Hoa")).toBeVisible();

    await page.getByRole("button", { name: "Xuất biên bản" }).click();
    const bienBan = page.getByRole("dialog", { name: "Biên bản cuộc họp" });
    // The heading the transcript cannot know is the owner's; the meeting fills the rest.
    await expect(bienBan.getByLabel("Về việc")).toHaveValue("Giao ban tuần · Khối Tài chính");
    await expect(bienBan.getByLabel("Bắt đầu")).toHaveValue(
      /^\d{2} giờ \d{2} ngày \d+ tháng \d+ năm \d{4}$/,
    );
    await expect(bienBan.getByLabel("Người dự")).toHaveValue(
      "Anh Thanh, Chị Lan, Anh Minh, Chị Hoa",
    );
    // The first biên bản opens the issuing organization, since there is nothing to carry over yet.
    await expect(bienBan.getByLabel("Cơ quan, tổ chức")).toBeVisible();
    await bienBan.getByLabel("Cơ quan, tổ chức").fill("Công ty Mẫu");
    await bienBan.getByLabel("Cơ quan cấp trên").fill("Tập đoàn Mẫu");
    await bienBan.getByLabel("Số biên bản").fill("12");
    await bienBan.getByLabel("Địa điểm").fill("Phòng họp A, Hà Nội");
    await bienBan.getByLabel("Chủ trì", { exact: true }).fill("Nguyễn Văn An");
    await bienBan.getByLabel("Thư ký", { exact: true }).fill("Trần Thị Lan");
    // The page beside the form is the PDF the API renders, drawn once typing pauses.
    await expect(bienBan.locator('[data-slot="pdf-page"][data-rendered]').first()).toBeVisible({
      timeout: 15_000,
    });
    await page.waitForTimeout(1_200);
    await page.screenshot({ path: `../output/playwright/meetings-export-${width}.png` });
    // Only the owner keeps a heading; it is waiting for them the next time.
    await expect.poll(() => exported.saved?.chair).toBe("Nguyễn Văn An");
    expect(exported.previews).toBeGreaterThan(0);
    await expect(bienBan.getByLabel("Phông chữ")).toHaveValue("Times New Roman");
    await bienBan.getByLabel("Phông chữ").selectOption("Arial");
    const download = page.waitForEvent("download");
    await bienBan.getByRole("button", { name: "Tải Word" }).click();
    expect((await download).suggestedFilename()).toBe("bien-ban-giao-ban-tuan-khoi-tai-chinh.docx");
    expect(exported.heading).toMatchObject({
      organization: "Công ty Mẫu",
      place: "Phòng họp A, Hà Nội",
      chair: "Nguyễn Văn An",
      attendees: ["Anh Thanh", "Chị Lan", "Anh Minh", "Chị Hoa"],
      font: "Arial",
    });
    await expect(bienBan).toHaveCount(0);

    // What the model would change waits above the transcript; what it already changed is marked in the lines.
    await page.getByRole("tab", { name: "Transcript" }).click();
    // The timeline is a table of contents: each subject jumps to the line it began on.
    // It stays beside a wide page, in the meeting's panel; a narrow one opens the panel from the shell header.
    if (width < 1280)
      await page.getByRole("button", { name: "Chi tiết cuộc họp", exact: true }).click();
    const timeline = page.getByRole("navigation", { name: "Dòng thời gian" });
    await expect(timeline.getByRole("button", { name: /Ngân sách quý 4/ })).toBeVisible();
    await timeline.getByRole("button", { name: /Số liệu KPI tháng 9/ }).click();
    await expect(page.locator("#u2")).toBeInViewport();

    // Searching the transcript, and keeping one line for later.
    const find = page.getByRole("textbox", { name: "Tìm trong transcript" });
    await find.fill("KPI");
    await expect(page.getByText("1/1")).toBeVisible();
    await find.fill("");

    await page
      .getByRole("listitem")
      .filter({ hasText: "Bên nhân sự đã gửi bảng KPI" })
      .getByRole("button", { name: /^Gắn sao câu lúc/ })
      .click();
    await page.getByRole("button", { name: "Câu đã gắn sao (1)" }).click();
    await expect(
      page.getByRole("region", { name: "Transcript" }).getByText("Tuần này bên mình phải chốt"),
    ).toHaveCount(0);
    await page.getByRole("button", { name: "Câu đã gắn sao (1)" }).click();

    // The name a voice gave itself is offered once in the meeting's panel, with the line it said it in, and
    // renames only when pressed.
    if (width < 1280)
      await page.getByRole("button", { name: "Chi tiết cuộc họp", exact: true }).click();
    await expect(page.getByText("Người nói 1 tự giới thiệu là Thanh")).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({
      path: `../output/playwright/meetings-speaker-names-${width}.png`,
      fullPage: true,
    });
    await page.getByRole("button", { name: "Đặt tên Thanh" }).click();
    await expect(page.getByText("Người nói 1 tự giới thiệu là Thanh")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Đặt tên cho Thanh" }).first()).toBeVisible();
    if (width < 1280) await page.keyboard.press("Escape");

    // What a pass proposed waits folded above the transcript, and opens to each proposal and its reason.
    await page.getByRole("button", { name: /^Đề xuất \(\d+\)$/ }).click();
    await expect(page.getByText("Mã dự án đọc rõ ở câu sau là 09.")).toBeVisible();
    // The button says what it does to what: one stretch was marked unclear on this transcript.
    await page.getByRole("button", { name: "Hiệu chỉnh 1 đoạn khó nghe" }).click();
    await expect(
      page.getByRole("status").filter({ hasText: "Tìm được 1 chỗ cần sửa." }),
    ).toBeVisible();
    // A pass started before the page was reopened is still running on the server: the button stays shut.
    correcting(true);
    await page.reload();
    await page.getByRole("tab", { name: "Transcript" }).click();
    await expect(page.getByRole("button", { name: "Đang hiệu chỉnh…" })).toBeDisabled();
    await page.screenshot({ path: `../output/playwright/meetings-correcting-${width}.png` });
    expect(
      await page.evaluate(() => window.scrollX),
      "choosing a tab never scrolls the whole page sideways",
    ).toBe(0);
    correcting(false);
    await expect(page.getByRole("button", { name: "Hiệu chỉnh 1 đoạn khó nghe" })).toBeEnabled({
      timeout: 10_000,
    });
    // The proposals wait folded above the transcript; a change already made is marked in the line it changed,
    // and opens to what was heard there and the way back.
    await page.getByRole("button", { name: /^Đề xuất \(\d+\)$/ }).click();
    await expect(page.getByRole("button", { name: "Nhận", exact: true })).toBeVisible();
    await expect(page.getByText(/đã sửa 1 chỗ/)).toBeVisible();
    await page
      .getByRole("region", { name: "Transcript" })
      .getByRole("button", { name: /^Đã sửa “/ })
      .first()
      .click();
    await expect(page.getByRole("button", { name: "Hoàn tác", exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "Hoàn tác tất cả" })).toBeVisible();
    await page.screenshot({
      path: `../output/playwright/meetings-corrections-${width}.png`,
      fullPage: true,
    });

    // The owner opens a word the provider was unsure of and writes what was said.
    await page.getByRole("button", { name: "Sửa “Vinaconex 9”" }).click();
    const word = page.getByRole("textbox", { name: "Từ đúng" });
    await expect(word).toHaveValue("Vinaconex 9");
    await page.screenshot({ path: `../output/playwright/meetings-word-${width}.png` });
    await word.fill("Vinaconex 09");
    await word.press("Enter");
    expect(written.body).toEqual({ start: 59, end: 70, text: "Vinaconex 09" });
    await expect(
      page
        .getByRole("region", { name: "Transcript" })
        .getByText("còn thiếu số liệu của Vinaconex 09 và Tower 3."),
    ).toBeVisible();
    // The answer carries the correction, so it joins the applied ones without reading them again.
    await expect(page.getByText(/đã sửa 2 chỗ/)).toBeVisible();

    expect(audio.ended).toBe(true);
    await expect(page.getByRole("timer")).toHaveCount(0);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    await page.screenshot({
      path: `../output/playwright/meetings-ended-${width}.png`,
      fullPage: true,
    });
  });
}

function topic(id: string, text: string, sourceUtteranceId: string) {
  return {
    id,
    text,
    owner: null,
    due: null,
    quote: null,
    sourceUtteranceId,
    done: false,
    edited: false,
  };
}

/** A proposal one pass would answer, for the pass the flow starts itself. */
const PROPOSAL = {
  id: "c3",
  utteranceId: "u2",
  runId: "r2",
  start: 59,
  end: 70,
  before: "Vinaconex 9",
  after: "Vinaconex 09",
  reason: "Mã dự án đọc rõ ở câu sau là 09.",
  confidence: 0.82,
  contextFit: 0.74,
  meaningSafe: 0.96,
  matchedGlossary: true,
  status: "PENDING",
};
