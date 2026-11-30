// @vitest-environment jsdom
import { afterEach, assert, describe, expect, it, vi } from "vitest";
import { MemoryOsChatTransport } from "./chat-transport";
import { loadChatHistory, newChatSession, toUiMessages } from "@/features/chat/chat-api";
import { mergedReport, type ResearchState } from "@/features/chat/research/chat-research";
import { fixtureSource } from "../../../../tests/fixtures/chat-data";
import type { ChatMessage, ChatSession } from "@/lib/hey-api/types.gen";
import type { UIMessageChunk } from "ai";
import { i18n } from "@/i18n/index";
import { historyParts } from "@/features/chat/activity/chat-activity";

const session: ChatSession = {
  id: "5230ab53-dab0-4441-acbf-840636b52953",
  rootMessageId: "49b9bc3c-5b2b-4560-a2cf-e69ce5dbe627",
  personaId: "cc9aa9f0-bcb7-4f28-ae4e-a43b5b44ce43",
  projectId: null,
  title: "Test",
  createdAt: "2026-09-09T00:00:00Z",
  updatedAt: "2026-09-09T00:00:00Z",
  reasoningEffort: null,
  archivedAt: null,
  branchedFromSessionId: null,
  branchedFromMessageId: null,
  temporary: false,
  replyRunning: false,
};
const runId = "7c6f01e4-a456-4157-bb67-3b9e3ae8e3a4";
const family = "👨‍👩‍👧‍👦";
/** A new conversation is titled from its first question: whole visible characters, inside the API's 200. */
it.each([
  ["normalizes whitespace", "  Phân tích\n  tài liệu  ", "Phân tích tài liệu"],
  ["falls back for a blank question", " ", "Hội thoại mới"],
  ["cuts after forty characters", "😀".repeat(45), "😀".repeat(40) + "…"],
  ...[family, "e\u0301", "a\u0306\u0301"].flatMap((grapheme) => [
    [
      "keeps a grapheme whole at the boundary",
      "A".repeat(39) + grapheme + "x",
      "A".repeat(39) + grapheme + "…",
    ],
    ["keeps a grapheme that ends the title", "A".repeat(39) + grapheme, "A".repeat(39) + grapheme],
  ]),
  ["stays inside the API length limit", family.repeat(40), family.repeat(18) + "…"],
])("titles a new conversation: %s", async (_, question, title) => {
  await i18n.changeLanguage("vi");
  const sent: { title: string }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const body = (await new Request(input, init).json()) as { title: string };
      sent.push(body);
      return json({ ...session, title: body.title }, 201);
    }),
  );
  await newChatSession(question, new AbortController().signal);
  expect(sent).toEqual([expect.objectContaining({ title })]);
  expect(title.length).toBeLessThanOrEqual(200);
});
it("places a question's attached files above its text", () => {
  const [question] = toUiMessages([
    {
      ...row,
      role: "USER",
      content: "Từ file dữ liệu đính kèm, hãy tổng hợp doanh thu.",
      files: [
        {
          id: "0f5a3c1e-2b7d-4e8a-9c61-7d2e4b5a6f10",
          filename: "doanh-thu-2026-theo-mien.xlsx",
          mediaType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        },
      ],
    } as ChatMessage,
  ]);
  expect(question?.parts.map((part) => part.type)).toEqual(["file", "text"]);
});
const userId = "9a1b5318-f15b-4e37-899a-0809354cda6f";
const requestId = "e7a05ee5-cfd5-470b-9641-f4c322a3b4bb";
const row: ChatMessage = {
  artifacts: [],
  files: [],
  sources: [],
  activity: { steps: [], reasoning: [] },
  research: { clarification: false, plan: null, agents: [] },
  failureCode: null,
  refusalReason: null,
  contextTokens: null,
  contextLimit: null,
  images: [],
  generatedFiles: [],
  apps: [],
  id: runId,
  sessionId: session.id,
  parentMessageId: userId,
  latestChildMessageId: null,
  role: "ASSISTANT",
  content: "Hello 👋",
  status: "COMPLETED",
  createdAt: session.createdAt,
  finishedAt: session.createdAt,
};
const json = (data: unknown, status = 200) => Response.json(data, { status });
function packet(sequence: number, event: string, data: object) {
  return `id: ${runId}:${sequence}\nevent: ${event}\ndata: ${JSON.stringify({ assistantMessageId: runId, sequence, ...data })}\n\n`;
}
const delta = packet(1, "text", { text: "Hello 👋" });
const terminal = (status = "COMPLETED") => packet(2, "outcome", { status, failureCode: null });
const sse = (body: string) =>
  new Response(body, { headers: { "content-type": "text/event-stream" } });
function fixture(
  stream: (request: Request) => Response | Promise<Response>,
  status: ChatMessage["status"] = "COMPLETED",
  sources: ChatMessage["sources"] = [],
  artifacts: ChatMessage["artifacts"] = [],
) {
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input.clone() : new Request(input, init);
    const path = new URL(request.url).pathname;
    if (path.endsWith("/events")) return stream(request);
    if (path.endsWith("/cancel"))
      return json({ assistantMessageId: runId, status: "RUNNING" }, 202);
    if (request.method === "POST")
      return json({ userMessageId: userId, assistantMessageId: runId }, 202);
    if (path.endsWith("/messages"))
      return json(
        new URL(request.url).searchParams.get("after") === runId
          ? []
          : [{ ...row, status, sources, artifacts }],
      );
    return json(session);
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}
async function send(transport: MemoryOsChatTransport) {
  return transport.sendMessages({
    chatId: session.id,
    messageId: undefined,
    abortSignal: undefined,
    trigger: "submit-message",
    messages: [{ id: requestId, role: "user", parts: [{ type: "text", text: "Question" }] }],
  });
}
async function collect(stream: ReadableStream<UIMessageChunk>) {
  const reader = stream.getReader();
  const chunks: UIMessageChunk[] = [];
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    chunks.push(value);
  }
  return chunks;
}
afterEach(() => vi.unstubAllGlobals());

describe("MemoryOS ChatTransport using the generated HTTP/SSE clients", () => {
  async function submitted(fetch: ReturnType<typeof fixture>) {
    const requests = fetch.mock.calls.map(([input, init]) =>
      input instanceof Request ? input : new Request(input, init),
    );
    const request = requests.findLast(
      (candidate) =>
        candidate.method === "POST" && new URL(candidate.url).pathname.endsWith("/messages"),
    );
    expect(request).toBeDefined();
    return (await request!.clone().json()) as Record<string, unknown>;
  }
  it("captures Web intent for one send and makes no choice of its own", async () => {
    const fetch = fixture(() => sse(delta + terminal()));
    const transport = new MemoryOsChatTransport(session);
    transport.selectWeb("auto");
    const pending = send(transport);
    transport.selectWeb("off");
    await collect(await pending);
    expect(await submitted(fetch)).toMatchObject({ webSearch: "auto" });
    expect(new MemoryOsChatTransport(session).webSearch).toBeUndefined();
  });
  it("sends every tool off until the conversation says which tools can be used", async () => {
    const fetch = fixture(() => sse(delta + terminal()));
    await collect(await send(new MemoryOsChatTransport(session)));
    expect(await submitted(fetch)).toMatchObject({
      webSearch: "off",
      image: "off",
      mcpServerIds: [],
    });
  });
  it("sends the conversation's defaults for the tools the person has not chosen", async () => {
    const fetch = fixture(() => sse(delta + terminal()));
    const server = crypto.randomUUID();
    const transport = new MemoryOsChatTransport(session);
    transport.defaultTools({ web: "auto", image: "auto", mcpServerIds: [server] });
    await collect(await send(transport));
    expect(await submitted(fetch)).toMatchObject({
      webSearch: "auto",
      image: "auto",
      mcpServerIds: [server],
    });
  });
  it("keeps a tool the person turned off against the default, and never sends one the agent forbids", async () => {
    const fetch = fixture(() => sse(delta + terminal()));
    const [allowed, forbidden] = [crypto.randomUUID(), crypto.randomUUID()];
    const transport = new MemoryOsChatTransport(session);
    transport.defaultTools({ web: "auto", image: "auto", mcpServerIds: [allowed, forbidden] });
    transport.restrictTools({ web: true, image: false, mcpServerIds: [allowed] });
    transport.selectWeb("off");
    await collect(await send(transport));
    expect(await submitted(fetch)).toMatchObject({
      webSearch: "off",
      image: "off",
      mcpServerIds: [allowed],
    });
    // Turning every server off is a choice too: the default does not bring them back.
    transport.selectMcpServers([]);
    await collect(await send(transport));
    expect(await submitted(fetch)).toMatchObject({ mcpServerIds: [] });
  });
  it("sends the editor's unsaved assistant as it stands at each send, and nothing without it", async () => {
    const fetch = fixture(() => sse(delta + terminal()));
    const transport = new MemoryOsChatTransport(session);
    await collect(await send(transport));
    expect(await submitted(fetch)).not.toHaveProperty("draftPersona");
    let instructions = "Trả lời ngắn gọn.";
    transport.draftPersona = () => ({
      name: "Kế toán thuế",
      description: "",
      instructions,
      starterPrompts: [],
      sourceIds: [],
    });
    await collect(await send(transport));
    expect(await submitted(fetch)).toMatchObject({ draftPersona: { instructions } });
    instructions = "Ghi rõ số hiệu văn bản.";
    await collect(await send(transport));
    expect(await submitted(fetch)).toMatchObject({
      draftPersona: { instructions: "Ghi rõ số hiệu văn bản." },
    });
  });
  it("runs the Agent Builder with no tool of the assistant, whatever the defaults", async () => {
    const fetch = fixture(() => sse(delta + terminal()));
    const transport = new MemoryOsChatTransport(session);
    transport.defaultTools({ web: "auto", image: "auto", mcpServerIds: [crypto.randomUUID()] });
    transport.builder = true;
    transport.draftPersona = () => ({
      name: "Chính sách nhân sự",
      description: "",
      instructions: "",
      starterPrompts: [],
      sourceIds: [],
    });
    await collect(await send(transport));
    expect(await submitted(fetch)).toMatchObject({
      builder: true,
      webSearch: "off",
      image: "off",
      mcpServerIds: [],
      deepResearch: false,
      draftPersona: { name: "Chính sách nhân sự" },
    });
  });
  it("hands each builder change to the editor once and lists it on the reply", async () => {
    const change = { toolCallId: "call_1", change: { title: "Chuyên viên chính sách nhân sự" } };
    fixture(() =>
      sse(
        packet(1, "assistant_change", change) +
          // A reconnect may replay the event; the form takes it once.
          packet(2, "assistant_change", change) +
          packet(3, "text", { text: "Đã đặt chức danh." }) +
          packet(4, "outcome", { status: "COMPLETED", failureCode: null }),
      ),
    );
    const transport = new MemoryOsChatTransport(session);
    const taken = vi.fn();
    transport.onAssistantChange = taken;
    const chunks = await collect(await send(transport));
    expect(taken).toHaveBeenCalledOnce();
    expect(taken).toHaveBeenCalledWith(expect.objectContaining(change));
    const listed = chunks.filter(
      (chunk) =>
        chunk.type === "message-metadata" &&
        (chunk as { messageMetadata: { assistantChanges?: string[] } }).messageMetadata
          .assistantChanges !== undefined,
    );
    expect(listed[0]).toEqual({
      type: "message-metadata",
      messageMetadata: { assistantChanges: ["call_1"] },
    });
    expect(listed.at(-1)).toMatchObject({ messageMetadata: { assistantChanges: ["call_1"] } });
  });
  it("takes a builder change shaped as the server sends it, unchanged fields left out", async () => {
    // As staging sent it (MEM-280 acceptance), with the unchanged fields omitted as the contract declares.
    const change = {
      toolCallId: "call_85298b2a493b446c9427f480a17d08c5",
      change: {
        title: "Chuyên viên nhân sự",
        greeting: "",
        starterPrompts: ["Nghỉ phép năm bao nhiêu ngày?"],
        grounded: true,
      },
    };
    fixture(() =>
      sse(
        packet(1, "assistant_change", change) +
          packet(2, "text", { text: "Đã dựng trợ lý trong biểu mẫu chưa lưu." }) +
          packet(3, "outcome", { status: "COMPLETED", failureCode: null }),
      ),
    );
    const transport = new MemoryOsChatTransport(session);
    const taken = vi.fn();
    transport.onAssistantChange = taken;
    await collect(await send(transport));
    expect(taken).toHaveBeenCalledWith(expect.objectContaining(change));
  });
  it("loads committed artifact metadata once after outcome without a second inference and restores it on reload", async () => {
    const artifacts = [
      {
        id: crypto.randomUUID(),
        title: "Revenue",
        spec: JSON.stringify({
          root: { component: "Metric", props: { label: "September", value: "125000" } },
        }),
      },
    ];
    const fetch = fixture(
      () => sse(delta + packet(2, "outcome", { status: "COMPLETED", hasArtifacts: true })),
      "COMPLETED",
      [],
      artifacts,
    );
    const chunks = await collect(await send(new MemoryOsChatTransport(session)));
    expect(chunks.find((c) => c.type === "message-metadata")).toMatchObject({
      messageMetadata: { artifacts, serverStatus: "COMPLETED" },
    });
    expect(
      fetch.mock.calls.filter(([input]) => input instanceof Request && input.method === "POST"),
    ).toHaveLength(1);
    const reads = fetch.mock.calls
      .map(([input]) => input as Request)
      .filter((r) => r.method === "GET" && new URL(r.url).pathname.endsWith("/messages"));
    const [read] = reads;
    expect(reads).toHaveLength(1);
    assert.isDefined(read);
    expect(new URL(read.url).searchParams.get("after")).toBe(userId);
    expect(new URL(read.url).searchParams.get("limit")).toBe("1");
    expect(toUiMessages([{ ...row, artifacts }])[0]?.metadata?.artifacts).toEqual(artifacts);
    // Files run_python generated survive a reload.
    const generated = {
      id: "6f1d2c3a-9b4e-4f77-8a21-5c0e7b8d9a10",
      filename: "báo cáo.xlsx",
      mediaType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      sizeBytes: 12_698,
      chart: false,
      deleted: false,
    };
    expect(
      toUiMessages([{ ...row, generatedFiles: [generated] }])[0]?.metadata?.generatedFiles,
    ).toEqual([generated]);
  });

  it("streams one server-executed tool part whose input carries progress and fails it on Stop", async () => {
    const search = {
      queries: ["HR-2026"],
      filters: { sources: ["FILE"], created: null, updated: null },
    };
    const documents = [
      {
        documentId: fixtureSource.documentId,
        generation: fixtureSource.generation,
        title: fixtureSource.title,
        startOrdinal: fixtureSource.startOrdinal,
        endOrdinal: fixtureSource.endOrdinal,
      },
    ];
    const tool = { toolCallId: "s1", toolName: "search_knowledge", source: null, durationMs: null };
    const plan = packet(1, "tool", { ...tool, stage: "SEARCHING", search, documents: [] });
    fixture(() =>
      sse(
        plan +
          plan +
          packet(2, "tool", { ...tool, stage: "EXPANDING", search: null, documents }) +
          packet(3, "outcome", { status: "CANCELED" }),
      ),
    );
    const chunks = await collect(await send(new MemoryOsChatTransport(session)));
    expect(chunks.filter((chunk) => chunk.type === "tool-input-start")).toEqual([
      {
        type: "tool-input-start",
        toolCallId: "s1",
        toolName: "search_knowledge",
        providerExecuted: true,
        dynamic: true,
      },
    ]);
    const inputs = chunks.filter((chunk) => chunk.type === "tool-input-available");
    expect(inputs).toHaveLength(2);
    expect(inputs[1]).toMatchObject({
      input: { stage: "EXPANDING", queries: ["HR-2026"], filters: search.filters, documents },
    });
    expect(chunks.find((chunk) => chunk.type === "tool-output-error")).toMatchObject({
      toolCallId: "s1",
      errorText: "TOOL_FAILED",
    });
    expect(chunks.some((chunk) => chunk.type === "text-start")).toBe(false);
    expect(chunks.filter((chunk) => chunk.type === "message-metadata").at(-1)).toMatchObject({
      messageMetadata: { serverStatus: "CANCELED" },
    });
  });

  it("keeps streaming when a search step names a source type this build does not know", async () => {
    // Staging 2026-09-20: a SharePoint filter failed the step's parse, ending the stream over a finished answer.
    const search = {
      queries: ["hợp đồng"],
      filters: {
        sources: ["SHAREPOINT", "FILE", "GOOGLE_DRIVE", "FUTURE_PROVIDER"],
        created: null,
        updated: null,
      },
    };
    const tool = { toolCallId: "s1", toolName: "search_knowledge", source: null, durationMs: null };
    fixture(() =>
      sse(
        packet(1, "tool", { ...tool, stage: "SEARCHING", search, documents: [] }) +
          delta +
          terminal(),
      ),
    );
    const chunks = await collect(await send(new MemoryOsChatTransport(session)));
    expect(chunks.filter((chunk) => chunk.type === "tool-input-available").at(-1)).toMatchObject({
      input: { filters: { sources: ["SHAREPOINT", "FILE", "GOOGLE_DRIVE"] } },
    });
    expect(chunks.filter((chunk) => chunk.type === "message-metadata").at(-1)).toMatchObject({
      messageMetadata: { serverStatus: "COMPLETED" },
    });
  });

  it("captures the configuration ID before sending and forwards the accepted selection", async () => {
    const fetch = fixture(() => sse(delta + terminal()));
    const transport = new MemoryOsChatTransport(session);
    transport.selectModel(fixtureSource.documentId!);
    const accepted = vi.fn();
    transport.listenModelSelection(accepted);
    const pending = send(transport);
    transport.selectModel(fixtureSource.generation!);
    await collect(await pending);
    const [input, init] = fetch.mock.calls[0] ?? [];
    assert.isDefined(input);
    const request = new Request(input, init);
    expect((await request.json()).modelConfigurationId).toBe(fixtureSource.documentId);
    expect(accepted).toHaveBeenCalledWith({ userMessageId: userId, assistantMessageId: runId });
  });

  it("pins a level chosen before the conversation existed before its first answer", async () => {
    const order: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = input instanceof Request ? input.clone() : new Request(input, init);
        const path = new URL(request.url).pathname;
        order.push(`${request.method} ${path}`);
        if (path === "/api/chat/sessions") return json(session, 201);
        if (path.endsWith("/reasoning"))
          return json({ ...session, reasoningEffort: (await request.json()).reasoningEffort });
        if (path.endsWith("/events")) return sse(delta + terminal());
        if (request.method === "POST")
          return json({ userMessageId: userId, assistantMessageId: runId }, 202);
        if (path.endsWith("/messages")) return json([row]);
        return json(session);
      }),
    );
    const transport = new MemoryOsChatTransport();
    const created = vi.fn();
    transport.onSessionCreated = created;
    transport.selectReasoning("HIGH");
    await collect(await send(transport));
    expect(order.slice(0, 3)).toEqual([
      "POST /api/chat/sessions",
      `PUT /api/chat/sessions/${session.id}/reasoning`,
      `POST /api/chat/sessions/${session.id}/messages`,
    ]);
    expect(created).toHaveBeenCalledWith(expect.objectContaining({ reasoningEffort: "HIGH" }));
  });

  it("still announces the conversation when its level cannot be pinned, and sends no question", async () => {
    const order: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = input instanceof Request ? input.clone() : new Request(input, init);
        const path = new URL(request.url).pathname;
        order.push(`${request.method} ${path}`);
        if (path === "/api/chat/sessions") return json(session, 201);
        if (path.endsWith("/reasoning")) return json({ title: "Unavailable" }, 503);
        return json(session);
      }),
    );
    const transport = new MemoryOsChatTransport();
    const created = vi.fn();
    const failed = vi.fn();
    transport.onSessionCreated = created;
    transport.onSessionFailed = failed;
    transport.selectReasoning("HIGH");
    await expect(send(transport)).rejects.toBeDefined();
    expect(created).toHaveBeenCalledExactlyOnceWith(session);
    expect(failed).not.toHaveBeenCalled();
    expect(order).not.toContain(`POST /api/chat/sessions/${session.id}/messages`);
  });

  it("sends a composer quote as a leading blockquote of the question", async () => {
    const fetch = fixture(() => sse(delta + terminal()));
    await collect(
      await new MemoryOsChatTransport(session).sendMessages({
        chatId: session.id,
        messageId: undefined,
        abortSignal: undefined,
        trigger: "submit-message",
        messages: [
          {
            id: requestId,
            role: "user",
            metadata: { custom: { quote: { text: "First line\nSecond", messageId: runId } } },
            parts: [{ type: "text", text: "Question" }],
          },
        ],
      }),
    );
    const [input, init] = fetch.mock.calls[0] ?? [];
    assert.isDefined(input);
    const request = new Request(input, init);
    expect((await request.json()).text).toBe("> First line\n> Second\n\nQuestion");
  });

  it("feeds sequenced sources into native message state once and retains them on Stop", async () => {
    const source = packet(2, "tool", {
      toolCallId: "s1",
      toolName: "search_knowledge",
      stage: "SOURCE",
      source: fixtureSource,
    });
    fixture(() => sse(delta + source + source + packet(3, "outcome", { status: "CANCELED" })));
    const chunks = await collect(await send(new MemoryOsChatTransport(session)));
    expect(chunks[0]).toMatchObject({
      type: "start",
      messageMetadata: { serverStatus: "RUNNING", createdAt: expect.any(String) },
    });
    expect(chunks.filter((chunk) => chunk.type === "message-metadata")).toEqual([
      {
        type: "message-metadata",
        messageMetadata: { sources: [fixtureSource] },
      },
      {
        type: "message-metadata",
        messageMetadata: {
          sources: [fixtureSource],
          artifacts: [],
          images: [],
          codeRuns: {},
          generatedFiles: [],
          imageGenerating: false,
          waiting: false,
          serverStatus: "CANCELED",
        },
      },
    ]);
  });

  it("restores source metadata from durable outcomes on replay gaps and history reload", async () => {
    fixture(() => sse(`event: reset\ndata: {}\n\n`), "COMPLETED", [fixtureSource]);
    const chunks = await collect(await send(new MemoryOsChatTransport(session)));
    expect(chunks.find((chunk) => chunk.type === "message-metadata")).toMatchObject({
      messageMetadata: { sources: [fixtureSource], serverStatus: "COMPLETED" },
    });
    expect(toUiMessages([{ ...row, sources: [fixtureSource] }])[0]?.metadata?.sources).toEqual([
      fixtureSource,
    ]);
    expect(toUiMessages([row])[0]?.metadata?.createdAt).toBe(row.createdAt);
  });
  it.each([
    ["reversed range", { endOrdinal: 2 }],
    ["start beyond document", { startOrdinal: 10000, endOrdinal: 10000 }],
    ["end beyond document", { endOrdinal: 10000 }],
    ["missing provenance", { provenance: [] }],
    [
      "too many passages",
      { provenance: Array.from({ length: 61 }, () => fixtureSource.provenance).flat() },
    ],
    ["provenance outside range", { provenance: [{ ordinal: 2, provenanceJson: "{}" }] }],
    ["oversized provenance", { provenance: [{ ordinal: 3, provenanceJson: "x".repeat(8193) }] }],
    ["matched passage outside range", { matchingOrdinal: 5 }],
    [
      "malformed fingerprint",
      { provenance: [{ ordinal: 3, provenanceJson: "{}", fingerprint: "F".repeat(64) }] },
    ],
  ])("rejects %s before exposing history citations", (_name, overrides) => {
    expect(() =>
      toUiMessages([{ ...row, sources: [{ ...fixtureSource, ...overrides }] }]),
    ).toThrow();
  });

  it("accepts the last supported passage and provenance size in history", () => {
    const source = {
      ...fixtureSource,
      startOrdinal: 9999,
      endOrdinal: 9999,
      matchingOrdinal: 9999,
      provenance: [
        { ordinal: 9999, provenanceJson: "x".repeat(8192), fingerprint: "f".repeat(64) },
      ],
    };
    expect(toUiMessages([{ ...row, sources: [source] }])[0]?.metadata?.sources).toEqual([source]);
  });

  it("advances over search progress events without losing the text stream or falling back to history", async () => {
    const fetch = fixture(() =>
      sse(
        packet(1, "tool", {
          toolCallId: "search-1",
          toolName: "search_knowledge",
          stage: "STARTED",
          source: null,
        }) +
          packet(2, "text", { text: "Answer [1]" }) +
          packet(3, "outcome", { status: "COMPLETED", failureCode: null }),
      ),
    );
    const chunks = await collect(await send(new MemoryOsChatTransport(session)));
    expect(chunks.filter((chunk) => chunk.type === "text-delta")).toEqual([
      { type: "text-delta", id: runId, delta: "Answer [1]" },
    ]);
    expect(chunks.at(-1)).toEqual({ type: "finish", finishReason: "stop" });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("orders reasoning, tool steps and answer text into separate parts and skips unknown events", async () => {
    const call = {
      toolCallId: "call_1",
      toolName: "web_search",
      source: null,
      search: null,
      documents: [],
      durationMs: null,
    };
    fixture(() =>
      sse(
        packet(1, "reasoning", { text: "Checking " }) +
          packet(2, "reasoning", { text: "sources" }) +
          packet(3, "tool", { ...call, stage: "STARTED" }) +
          packet(4, "future-event", { anything: true }) +
          packet(5, "tool", { ...call, stage: "COMPLETED", durationMs: 1200 }) +
          packet(6, "text", { text: "Answer" }) +
          packet(7, "outcome", { status: "COMPLETED", failureCode: null }),
      ),
    );
    const chunks = await collect(await send(new MemoryOsChatTransport(session)));
    expect(chunks.map((chunk) => chunk.type).filter((type) => type !== "message-metadata")).toEqual(
      [
        "start",
        "reasoning-start",
        "reasoning-delta",
        "reasoning-delta",
        "reasoning-end",
        "tool-input-start",
        "tool-input-available",
        "tool-input-available",
        "tool-output-available",
        "text-start",
        "text-delta",
        "text-end",
        "finish",
      ],
    );
    expect(chunks.find((chunk) => chunk.type === "tool-output-available")).toMatchObject({
      toolCallId: "call_1",
      output: { durationMs: 1200 },
    });
  });

  it("reports that the reply waits for a turn and when it has been given one", async () => {
    fixture(() =>
      sse(
        packet(1, "waiting", { waiting: true }) +
          packet(2, "waiting", { waiting: false }) +
          packet(3, "text", { text: "Answer" }) +
          packet(4, "outcome", { status: "COMPLETED", failureCode: null }),
      ),
    );
    const chunks = await collect(await send(new MemoryOsChatTransport(session)));
    const waiting = chunks
      .filter((chunk) => chunk.type === "message-metadata")
      .map((chunk) => (chunk as { messageMetadata: { waiting?: boolean } }).messageMetadata.waiting)
      .filter((value) => value !== undefined);
    expect(waiting).toEqual([true, false, false]);
  });

  it("carries the apps the person must connect, live and from the saved reply", async () => {
    const linear = {
      serverId: "11111111-1111-4111-8111-111111111111",
      serverName: "Linear",
      reason: "NOT_CONNECTED",
    } as const;
    fixture(() =>
      sse(
        packet(1, "mcp_unavailable", { apps: [linear] }) +
          packet(2, "text", { text: "Answer" }) +
          packet(3, "outcome", { status: "COMPLETED", failureCode: null }),
      ),
    );
    const chunks = await collect(await send(new MemoryOsChatTransport(session)));
    expect(chunks).toContainEqual({
      type: "message-metadata",
      messageMetadata: { unavailableApps: [linear] },
    });
    const saved = { ...row, activity: { steps: [], reasoning: [], unavailableApps: [linear] } };
    expect(toUiMessages([saved])[0]?.metadata?.unavailableApps).toEqual([linear]);
    expect(toUiMessages([row])[0]?.metadata?.unavailableApps).toEqual([]);
  });

  it("routes deep research progress into one data part and keeps agent steps off the timeline", async () => {
    const tool = {
      source: null,
      search: null,
      documents: [],
      durationMs: null,
      parentToolCallId: null,
      tabIndex: null,
    };
    const agent = { ...tool, toolCallId: "call_a", toolName: "research_agent", tabIndex: 0 };
    const step = {
      ...tool,
      toolCallId: "call_s",
      toolName: "search_knowledge",
      parentToolCallId: "call_a",
    };
    fixture(() =>
      sse(
        packet(1, "research_plan", { text: "1. Revenue" }) +
          packet(2, "tool", { ...agent, stage: "STARTED" }) +
          packet(3, "research_agent_start", {
            toolCallId: "call_a",
            tabIndex: 0,
            task: "Revenue in 2025",
          }) +
          packet(4, "tool", { ...step, stage: "STARTED" }) +
          packet(5, "tool", {
            ...step,
            stage: "SEARCHING",
            search: {
              queries: ["revenue"],
              filters: { sources: [], created: null, updated: null },
            },
          }) +
          packet(6, "tool", { ...step, stage: "COMPLETED", durationMs: 40 }) +
          packet(7, "reasoning", { text: "Check margins", parentToolCallId: "call_a" }) +
          packet(8, "intermediate_report", { toolCallId: "call_a", text: "Revenue grew [1]." }) +
          packet(9, "intermediate_report_citations", {
            toolCallId: "call_a",
            citations: [{ marker: 1, citationId: 3 }],
          }) +
          packet(10, "tool", { ...agent, stage: "COMPLETED", durationMs: 900 }) +
          packet(11, "text", { text: "Report [3]" }) +
          packet(12, "outcome", { status: "COMPLETED", failureCode: null }),
      ),
    );
    const chunks = await collect(await send(new MemoryOsChatTransport(session)));
    expect(
      chunks.some((chunk) => chunk.type.startsWith("tool-") || chunk.type.startsWith("reasoning-")),
    ).toBe(false);
    const parts = chunks.filter((chunk) => chunk.type === "data-research") as unknown as {
      id: string;
      data: ResearchState;
    }[];
    const last = parts.at(-1)!;
    expect(last.id).toBe(`${runId}:research`);
    expect(last.data.plan).toBe("1. Revenue");
    expect(last.data.agents).toMatchObject([
      {
        toolCallId: "call_a",
        cycle: 0,
        tabIndex: 0,
        task: "Revenue in 2025",
        status: "COMPLETED",
        durationMs: 900,
        report: "Revenue grew [1].",
      },
    ]);
    expect(last.data.agents[0]?.activity.steps[0]).toMatchObject({
      toolName: "search_knowledge",
      status: "COMPLETED",
      queries: ["revenue"],
    });
    expect(last.data.agents[0]?.activity.reasoning[0]?.text).toBe("Check margins");
    const [researchAgent] = last.data.agents;
    assert.isDefined(researchAgent);
    expect(mergedReport(researchAgent)).toBe("Revenue grew [3].");
    expect(chunks.findIndex((chunk) => chunk.type === "data-research")).toBeLessThan(
      chunks.findIndex((chunk) => chunk.type === "text-start"),
    );
  });

  it("restores saved research as the first part of the answer", () => {
    const [message] = toUiMessages([
      {
        ...row,
        research: {
          clarification: false,
          plan: "1. Revenue",
          agents: [
            {
              toolCallId: "call_a",
              cycle: 0,
              tabIndex: 1,
              task: "Revenue",
              status: "FAILED",
              durationMs: 5,
              report: null,
              citations: [],
              activity: { steps: [], reasoning: [] },
            },
          ],
        },
      },
    ]);
    expect(message!.parts[0]).toMatchObject({
      type: "data-research",
      id: `${runId}:research`,
      data: { plan: "1. Revenue", agents: [{ tabIndex: 1, status: "FAILED" }] },
    });
    expect(toUiMessages([row])[0]?.parts[0]).toMatchObject({ type: "text" });
  });

  it("keeps hosted-search citations that arrive after the step finished in message metadata", async () => {
    const call = { toolCallId: "ws_1", toolName: "web_search", search: null, documents: [] };
    fixture(() =>
      sse(
        packet(1, "tool", { ...call, stage: "STARTED", source: null, durationMs: null }) +
          packet(2, "tool", { ...call, stage: "COMPLETED", source: null, durationMs: 900 }) +
          packet(3, "tool", { ...call, stage: "SOURCE", source: fixtureSource, durationMs: null }) +
          packet(4, "outcome", { status: "COMPLETED", failureCode: null }),
      ),
    );
    const chunks = await collect(await send(new MemoryOsChatTransport(session)));
    expect(chunks.filter((chunk) => chunk.type === "tool-output-available")).toHaveLength(1);
    expect(chunks.filter((chunk) => chunk.type === "tool-input-available")).toHaveLength(2);
    expect(chunks.find((chunk) => chunk.type === "message-metadata")).toMatchObject({
      messageMetadata: { sources: [fixtureSource], toolCitations: { ws_1: [1] } },
    });
  });

  it("offers always allow when the server does, and settles the gate from the server's decision", async () => {
    const call = { serverName: "Linear", toolName: "save_issue", arguments: "{}" };
    fixture(() =>
      sse(
        packet(1, "tool_approval", {
          ...call,
          toolCallId: "c1",
          decision: null,
          alwaysAllowable: true,
        }) +
          packet(2, "tool_approval", {
            ...call,
            toolCallId: "c1",
            decision: "APPROVED",
            alwaysAllowable: false,
          }) +
          packet(3, "tool_approval", {
            ...call,
            toolCallId: "c2",
            decision: null,
            alwaysAllowable: false,
          }) +
          packet(4, "tool_approval", {
            ...call,
            toolCallId: "c2",
            decision: "NO_DECISION",
            alwaysAllowable: false,
          }) +
          packet(5, "outcome", {
            status: "COMPLETED",
            failureCode: null,
            contextTokens: 9000,
            contextLimit: 128000,
          }),
      ),
    );
    const chunks = await collect(await send(new MemoryOsChatTransport(session)));
    const gates = chunks.filter(
      (chunk) => chunk.type === "tool-approval-request" || chunk.type === "tool-approval-response",
    );
    expect(gates).toEqual([
      expect.objectContaining({
        type: "tool-approval-request",
        toolCallId: "c1",
        approvalDescriptor: expect.objectContaining({
          options: expect.arrayContaining([expect.objectContaining({ kind: "allow-always" })]),
        }),
      }),
      { type: "tool-approval-response", approvalId: "c1", approved: true },
      expect.objectContaining({ type: "tool-approval-request", toolCallId: "c2" }),
      expect.objectContaining({
        type: "tool-approval-request",
        toolCallId: "c2",
        approvalDescriptor: expect.objectContaining({ resolution: "expired" }),
      }),
    ]);
    expect(
      (gates[2] as { approvalDescriptor: Record<string, unknown> }).approvalDescriptor,
    ).not.toHaveProperty("options");
    expect(chunks.findLast((chunk) => chunk.type === "message-metadata")).toMatchObject({
      messageMetadata: { context: { tokens: 9000, limit: 128000 } },
    });
  });

  it("brings back a declined or unanswered call as its settled approval gate", () => {
    const step = (toolCallId: string, failure: "DECLINED" | "NO_DECISION") => ({
      toolCallId,
      toolName: "mcp_linear_save_issue",
      status: "FAILED" as const,
      queries: [],
      filters: null,
      documents: [],
      citations: [],
      durationMs: null,
      failure,
      position: toolCallId === "d" ? 0 : 1,
      textOffset: 0,
    });
    const parts = historyParts("", {
      reasoning: [],
      steps: [step("d", "DECLINED"), step("n", "NO_DECISION")],
    } as unknown as Parameters<typeof historyParts>[1]);
    expect(parts.filter((part) => part.type === "dynamic-tool")).toEqual([
      expect.objectContaining({ state: "output-denied", approval: { id: "d", approved: false } }),
      expect.objectContaining({
        state: "output-denied",
        approval: { id: "n", approved: false, descriptor: { resolution: "expired" } },
      }),
    ]);
  });

  it("rebuilds saved reasoning, tool steps and text in streamed order", () => {
    const [message] = toUiMessages([
      {
        ...row,
        content: "Before. After.",
        activity: {
          steps: [
            {
              position: 1,
              toolCallId: "call_1",
              toolName: "search_knowledge",
              status: "COMPLETED",
              startedAt: row.createdAt,
              durationMs: 800,
              textOffset: 7,
              queries: ["leave"],
              documents: [],
              citations: [1],
            },
            {
              position: 2,
              toolCallId: "call_2",
              toolName: "read_file",
              status: "FAILED",
              startedAt: row.createdAt,
              durationMs: 20,
              textOffset: 14,
              queries: [],
              documents: [],
              citations: [],
            },
          ],
          reasoning: [{ position: 0, textOffset: 0, text: "Plan" }],
        },
      },
    ]);
    expect(message!.parts.map((part) => part.type)).toEqual([
      "reasoning",
      "text",
      "dynamic-tool",
      "text",
      "dynamic-tool",
      "text",
    ]);
    expect(message!.parts[1]).toEqual({ type: "text", text: "Before." });
    expect(message!.parts[2]).toMatchObject({
      state: "output-available",
      input: { queries: ["leave"], citations: [1], durationMs: 800 },
    });
    expect(message!.parts[3]).toEqual({ type: "text", text: " After." });
    expect(message!.parts[4]).toMatchObject({ state: "output-error", errorText: "TOOL_FAILED" });
    expect(toUiMessages([row])[0]?.parts.map((part) => part.type)).toEqual(["text"]);
  });

  it("uses server IDs and stable request identity, ignores duplicate replay and finishes only on outcome", async () => {
    const fetch = fixture(() => sse(delta + delta + terminal()));
    const transport = new MemoryOsChatTransport(session);
    const accepted = vi.fn();
    transport.callbacks.accepted = accepted;
    const chunks = await collect(await send(transport));
    expect(accepted).toHaveBeenCalledWith(session, userId, requestId);
    expect(chunks.filter((chunk) => chunk.type === "text-delta")).toEqual([
      { type: "text-delta", id: runId, delta: "Hello 👋" },
    ]);
    expect(chunks.at(-1)).toEqual({ type: "finish", finishReason: "stop" });
    const [input, init] = fetch.mock.calls[0] ?? [];
    assert.isDefined(input);
    const request = new Request(input, init);
    expect(await request.json()).toMatchObject({
      clientRequestId: requestId,
      parentMessageId: session.rootMessageId,
    });
    expect(request.headers.get("X-MemoryOS-CSRF")).toBe("1");
  });

  it("reconnects after clean EOF with a cursor and never sends a second inference", async () => {
    let streams = 0;
    const fetch = fixture((request) => {
      streams++;
      if (streams === 1) return sse(delta);
      expect(new URL(request.url).searchParams.get("after")).toBe(`${runId}:1`);
      return sse(terminal());
    });
    expect((await collect(await send(new MemoryOsChatTransport(session)))).at(-1)?.type).toBe(
      "finish",
    );
    expect(
      fetch.mock.calls.filter(([input, init]) => new Request(input, init).method === "POST"),
    ).toHaveLength(1);
  });

  it.each(["reset", "gap"])(
    "uses durable history on %s without duplicating partial text",
    async (mode) => {
      fixture(() =>
        sse(
          delta +
            (mode === "reset"
              ? `event: reset\ndata: ${JSON.stringify({ assistantMessageId: runId, reason: "BUFFER_MISSING" })}\n\n`
              : packet(4, "outcome", { status: "COMPLETED" })),
        ),
      );
      const chunks = await collect(await send(new MemoryOsChatTransport(session)));
      expect(chunks.filter((chunk) => chunk.type === "text-delta")).toHaveLength(1);
      expect(chunks.at(-1)?.type).toBe("finish");
    },
  );

  it("resumes a research-length stream past three disconnects while it keeps producing events", async () => {
    // Deep research runs for minutes and each connection is capped, so only a silent stream may fall back to history.
    let call = 0;
    const fetch = fixture(() => {
      call += 1;
      return call <= 5
        ? sse(packet(call, "text", { text: `part ${call} ` }))
        : sse(packet(6, "outcome", { status: "COMPLETED", failureCode: null }));
    });
    const chunks = await collect(await send(new MemoryOsChatTransport(session)));
    expect(chunks.filter((chunk) => chunk.type === "text-delta")).toHaveLength(5);
    expect(chunks.at(-1)?.type).toBe("finish");
    expect(
      fetch.mock.calls.filter(([input, init]) =>
        new URL(new Request(input, init).url).pathname.endsWith("/events"),
      ),
    ).toHaveLength(6);
  });

  it("keeps resuming connections that deliver nothing until the outcome, without polling history or showing recovery", async () => {
    // A research agent can work for minutes without an event; the server ends every live stream with an outcome or a reset.
    let call = 0;
    const fetch = fixture(() => {
      call += 1;
      return call <= 4 ? sse(": heartbeat\n\n") : sse(delta + terminal());
    });
    const transport = new MemoryOsChatTransport(session);
    const states: string[] = [];
    transport.callbacks.state = (state) => states.push(state);
    const chunks = await collect(await send(transport));
    expect(chunks.at(-1)?.type).toBe("finish");
    const requests = fetch.mock.calls.map(([input, init]) => new Request(input, init));
    expect(
      requests.filter((request) => new URL(request.url).pathname.endsWith("/events")),
    ).toHaveLength(5);
    expect(
      requests.filter(
        (request) =>
          request.method === "GET" && new URL(request.url).pathname.endsWith("/messages"),
      ),
    ).toHaveLength(0);
    expect(states).not.toContain("recovering");
  });

  it("backs off failed connections, shows recovery and returns to streaming on the next event", async () => {
    let call = 0;
    fixture(() => {
      call += 1;
      return call <= 2 ? json({}, 503) : sse(delta + terminal());
    });
    const transport = new MemoryOsChatTransport(session);
    const states: string[] = [];
    transport.callbacks.state = (state) => states.push(state);
    const chunks = await collect(await send(transport));
    expect(chunks.at(-1)?.type).toBe("finish");
    expect(call).toBe(3);
    expect(states.slice(states.indexOf("recovering"))).toEqual([
      "recovering",
      "recovering",
      "streaming",
      "ready",
    ]);
  });

  it("waits for the browser to come back online before reconnecting", async () => {
    let call = 0;
    const onLine = vi.spyOn(globalThis.navigator, "onLine", "get").mockReturnValue(false);
    fixture(() => {
      call += 1;
      return call === 1 ? json({}, 503) : sse(delta + terminal());
    });
    const transport = new MemoryOsChatTransport(session);
    const collected = send(transport).then(collect);
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    expect(call).toBe(1);
    onLine.mockReturnValue(true);
    globalThis.dispatchEvent(new Event("online"));
    expect((await collected).at(-1)?.type).toBe("finish");
    expect(call).toBe(2);
    onLine.mockRestore();
  });

  it("keeps a failed partial reply and never emits finish", async () => {
    fixture(() => sse(delta + terminal("FAILED")));
    const chunks = await collect(await send(new MemoryOsChatTransport(session)));
    expect(chunks.some((chunk) => chunk.type === "text-delta")).toBe(true);
    expect(chunks.at(-1)?.type).toBe("error");
    expect(chunks.some((chunk) => chunk.type === "finish")).toBe(false);
  });

  it("does not mark Stop complete at the 202 response; committed cancellation triggers native cancel", async () => {
    fixture(() => sse(delta + terminal("CANCELED")));
    const transport = new MemoryOsChatTransport(session);
    const canceled = vi.fn();
    transport.callbacks.canceled = canceled;
    const stream = await send(transport);
    await transport.stop();
    expect(canceled).not.toHaveBeenCalled();
    const chunks = await collect(stream);
    expect(canceled).toHaveBeenCalledOnce();
    expect(chunks.some((chunk) => chunk.type === "finish")).toBe(false);
  });

  it("keeps a completed winner when Stop races with completion", async () => {
    fixture(() => sse(delta + terminal()));
    const transport = new MemoryOsChatTransport(session);
    const canceled = vi.fn();
    transport.callbacks.canceled = canceled;
    const stream = await send(transport);
    await transport.stop();
    expect((await collect(stream)).at(-1)?.type).toBe("finish");
    expect(canceled).not.toHaveBeenCalled();
  });

  it("remembers Stop while the send reservation is pending", async () => {
    const fetch = fixture(() => sse(delta + terminal("CANCELED")));
    const acceptance = Promise.withResolvers<Response>();
    fetch.mockImplementationOnce(() => acceptance.promise);
    const transport = new MemoryOsChatTransport(session);
    const canceled = vi.fn();
    transport.callbacks.canceled = canceled;
    const sending = send(transport);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    await transport.stop();
    expect(canceled).not.toHaveBeenCalled();
    acceptance.resolve(json({ userMessageId: userId, assistantMessageId: runId }, 202));
    await collect(await sending);
    expect(fetch.mock.calls.some(([input]) => new Request(input).url.endsWith("/cancel"))).toBe(
      true,
    );
    expect(canceled).toHaveBeenCalledOnce();
  });

  it.each([401, 403, 404])(
    "fails closed on stream HTTP %s without retry or history",
    async (status) => {
      const fetch = fixture(() => json({}, status));
      const transport = new MemoryOsChatTransport(session);
      const error = vi.fn();
      transport.callbacks.error = error;
      await expect(collect(await send(transport))).rejects.toMatchObject({ status });
      expect(error).toHaveBeenCalled();
      expect(fetch).toHaveBeenCalledTimes(2);
    },
  );

  it("rejects foreign-run events and bounds history traversal", async () => {
    fixture(() => sse(delta.replaceAll(runId, userId)));
    await expect(collect(await send(new MemoryOsChatTransport(session)))).rejects.toThrow(
      "Unexpected reply event",
    );
    const fetch = vi.fn(async (input: RequestInfo | URL) =>
      new URL(new Request(input).url).pathname.endsWith("/messages") ? json([row]) : json(session),
    );
    vi.stubGlobal("fetch", fetch);
    await expect(loadChatHistory(session.id, new AbortController().signal)).rejects.toThrow(
      "cursor did not advance",
    );
    expect(fetch).toHaveBeenCalledTimes(3);
  });
});
