import { fixtureModels, fixtureSource } from "./chat-data.ts";
import { documentCitationAnswer, documentCitationSources } from "./document-citations.ts";
import { randomUUID } from "node:crypto";
import { generatedFileMessages, handleGeneratedFile } from "./generated-files.ts";
import type { IncomingMessage, ServerResponse } from "node:http";
import type {
  ChatMessage,
  ChatSession,
  CurrentIdentity,
  ProjectView,
} from "../../src/lib/hey-api/types.gen.ts";

type Run = {
  id: string;
  packets: string[];
  listeners: Set<ServerResponse>;
  timer?: ReturnType<typeof setTimeout>;
};
type Session = {
  session: ChatSession;
  messages: ChatMessage[];
  runs: Map<string, Run>;
  sends: number;
  mode: string;
  selectedModels: Array<string | undefined>;
  allMessages: Map<string, ChatMessage>;
  sharing: { enabled: boolean; revision: number };
  feedback: Map<string, object>;
};
const sessions = new Map<string, Session>();
const projects = new Map<string, Required<ProjectView>>();
// The signed-in person of a browser opened on `pnpm mock-api`; the browser specs route their own identity.
const fixtureIdentity: CurrentIdentity = {
  actorId: "e62a621f-41d2-4853-aa76-b600dafd8e34",
  displayName: "Test user",
  authorizationVersion: 1,
  uiLanguage: "vi",
  tenant: { displayName: "Test tenant", role: "MEMBER" },
  capabilities: ["SYSTEM_BASIC", "SEARCH_READ", "CHAT_READ", "CHAT_WRITE"],
  scopedCapabilities: [],
};
const answer =
  'Hello 👋\n\nHere is an example:\n\n```java\nSystem.out.println("Hello");\n```\n\n[Reference](https://example.com)';
function json(response: ServerResponse, data: unknown, status = 200) {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(data));
}
async function body(request: IncomingMessage) {
  let text = "";
  for await (const chunk of request) text += chunk;
  return JSON.parse(text || "{}");
}
/** A saved Deep research answer: plan, two parallel agents in the first cycle and one in the second. */
function seedResearch(value: Session) {
  const now = new Date().toISOString();
  const userId = randomUUID();
  const assistantId = randomUUID();
  const step = (toolCallId: string, toolName: string, queries: string[], position: number) => ({
    position,
    toolCallId,
    toolName,
    status: "COMPLETED" as const,
    durationMs: 4200,
    textOffset: 0,
    queries,
    documents: [],
    citations: [],
  });
  const agent = (
    toolCallId: string,
    cycle: number,
    tabIndex: number,
    task: string,
    report: string,
    steps: ReturnType<typeof step>[],
    durationMs: number,
  ) => ({
    toolCallId,
    cycle,
    tabIndex,
    task,
    status: "COMPLETED" as const,
    durationMs,
    report,
    citations: [{ marker: 1, citationId: tabIndex + 1 }],
    activity: {
      steps,
      reasoning: [
        {
          position: steps.length,
          textOffset: 0,
          text: "Sổ tay nhân sự trả lời phần ngày phép, nhưng chưa nói quy trình duyệt, nên tôi đọc thêm quy chế nội bộ.",
        },
      ],
    },
  });
  const user: ChatMessage = {
    id: userId,
    sessionId: value.session.id,
    parentMessageId: value.session.rootMessageId,
    latestChildMessageId: assistantId,
    role: "USER",
    content: "Chính sách nghỉ phép hằng năm và quy trình duyệt của công ty thế nào?",
    status: "COMPLETED",
    createdAt: now,
    finishedAt: now,
    sources: [],
    artifacts: [],
    files: [],
    images: [],
    activity: { steps: [], reasoning: [] },
    generatedFiles: [],
    apps: [],
    research: { clarification: false, plan: null, agents: [] },
    failureCode: null,
    refusalReason: null,
    contextTokens: null,
    contextLimit: null,
  };
  const assistant: ChatMessage = {
    id: assistantId,
    sessionId: value.session.id,
    parentMessageId: userId,
    latestChildMessageId: null,
    role: "ASSISTANT",
    content:
      "## Nghỉ phép hằng năm\n\nNhân viên chính thức có **12 ngày phép** mỗi năm, cộng thêm một ngày cho mỗi 5 năm làm việc [1].\n\n## Quy trình duyệt\n\nĐơn phải gửi trước **3 ngày làm việc** và do quản lý trực tiếp duyệt; nghỉ liên tục quá 5 ngày cần thêm duyệt của trưởng bộ phận [2].",
    status: "COMPLETED",
    createdAt: now,
    finishedAt: now,
    sources: [fixtureSource, { ...fixtureSource, citationId: 2, title: "Quy chế nội bộ 2026" }],
    artifacts: [],
    files: [],
    images: [],
    activity: { steps: [], reasoning: [] },
    generatedFiles: [],
    apps: [],
    failureCode: null,
    refusalReason: null,
    contextTokens: null,
    contextLimit: null,
    research: {
      clarification: false,
      plan: "1. Xác định số ngày phép hằng năm theo thâm niên trong sổ tay nhân sự.\n2. Tìm quy trình duyệt đơn, ai duyệt và thời hạn báo trước.\n3. Đối chiếu với quy chế nội bộ mới nhất và ghi rõ khác biệt.\n4. Kiểm tra cách tính phép chưa dùng khi chuyển sang năm sau.\n5. Xem quy định nghỉ phép nửa ngày và nghỉ gộp nhiều ngày.\n6. Ghi lại các trường hợp ngoại lệ cần trưởng bộ phận phê duyệt.",
      agents: [
        agent(
          "agent-1",
          0,
          0,
          "Tra sổ tay nhân sự để xác định số ngày phép hằng năm và cách cộng thêm theo thâm niên.",
          "Sổ tay nhân sự ghi **12 ngày phép** mỗi năm cho nhân viên chính thức, cộng một ngày cho mỗi 5 năm làm việc [1].\n\nNăm đầu tiên tính theo số tháng làm việc thực tế, nên người vào giữa năm nhận số ngày theo tỷ lệ [1].\n\nPhép chưa dùng được chuyển tối đa **5 ngày** sang quý I năm sau, phần còn lại hết hiệu lực [1].",
          [
            step("s1", "search_knowledge", ["nghỉ phép hằng năm", "ngày phép thâm niên"], 0),
            step("s2", "read_file", [], 1),
          ],
          92_000,
        ),
        agent(
          "agent-2",
          0,
          1,
          "Tìm quy trình duyệt đơn nghỉ phép, ai duyệt và cần báo trước bao lâu.",
          "Đơn nghỉ phép gửi trước **3 ngày làm việc**, quản lý trực tiếp duyệt [1].",
          [step("s3", "search_knowledge", ["quy trình duyệt nghỉ phép"], 0)],
          64_000,
        ),
        agent(
          "agent-3",
          1,
          0,
          "Đối chiếu quy chế nội bộ 2026 xem có thay đổi nào so với sổ tay nhân sự.",
          "Quy chế 2026 giữ nguyên 12 ngày phép nhưng yêu cầu **trưởng bộ phận duyệt** khi nghỉ liên tục quá 5 ngày [1].",
          [
            step("s4", "search_knowledge", ["quy chế nội bộ 2026 nghỉ phép"], 0),
            step("s5", "web_search", ["luật lao động ngày nghỉ hằng năm 2026"], 1),
          ],
          38_000,
        ),
      ],
    },
  };
  value.messages.push(user, assistant);
  value.allMessages.set(user.id, user);
  value.allMessages.set(assistant.id, assistant);
}

/** A saved answer citing one synthetic document of each kind the Chat reader opens (`document-citations.ts`). */
function seedDocumentCitations(value: Session) {
  const now = new Date().toISOString();
  const userId = randomUUID();
  const assistantId = randomUUID();
  const common = {
    sessionId: value.session.id,
    status: "COMPLETED" as const,
    createdAt: now,
    finishedAt: now,
    artifacts: [],
    files: [],
    images: [],
    activity: { steps: [], reasoning: [] },
    generatedFiles: [],
    apps: [],
    research: { clarification: false, plan: null, agents: [] },
    failureCode: null,
    refusalReason: null,
    contextTokens: null,
    contextLimit: null,
  };
  const user: ChatMessage = {
    ...common,
    id: userId,
    parentMessageId: value.session.rootMessageId,
    latestChildMessageId: assistantId,
    role: "USER",
    content: "Quy chế công tác phí quy định những mức chi nào?",
    sources: [],
  };
  const assistant: ChatMessage = {
    ...common,
    id: assistantId,
    parentMessageId: userId,
    latestChildMessageId: null,
    role: "ASSISTANT",
    content: documentCitationAnswer,
    sources: documentCitationSources,
  };
  value.messages.push(user, assistant);
  value.allMessages.set(user.id, user);
  value.allMessages.set(assistant.id, assistant);
}

/** A saved answer that used a connected MCP server, then was refused by it for authorization. */
function seedMcp(value: Session) {
  const now = new Date().toISOString();
  const userId = randomUUID();
  const assistantId = randomUUID();
  const base = { textOffset: 0, queries: [], documents: [], citations: [] };
  const user: ChatMessage = {
    id: userId,
    sessionId: value.session.id,
    parentMessageId: value.session.rootMessageId,
    latestChildMessageId: assistantId,
    role: "USER",
    content: "Tìm báo cáo doanh thu quý 3 trên Drive và tóm tắt giúp tôi.",
    status: "COMPLETED",
    createdAt: now,
    finishedAt: now,
    sources: [],
    artifacts: [],
    files: [],
    images: [],
    generatedFiles: [],
    apps: [],
    activity: { steps: [], reasoning: [] },
    research: { clarification: false, plan: null, agents: [] },
    failureCode: null,
    refusalReason: null,
    contextTokens: null,
    contextLimit: null,
  };
  const assistant: ChatMessage = {
    id: assistantId,
    sessionId: value.session.id,
    parentMessageId: userId,
    latestChildMessageId: null,
    role: "ASSISTANT",
    content:
      "Tôi tìm thấy **Báo cáo doanh thu Q3 2026** trên Drive, nhưng Google Drive đã từ chối khi tôi mở nội dung tệp. Bạn kết nối lại Google Drive rồi hỏi lại để tôi tóm tắt.",
    status: "COMPLETED",
    createdAt: now,
    finishedAt: now,
    sources: [],
    artifacts: [],
    files: [],
    images: [],
    generatedFiles: [],
    apps: [],
    activity: {
      steps: [
        {
          ...base,
          position: 0,
          toolCallId: "mcp-1",
          toolName: "mcp_drive_search_files",
          status: "COMPLETED",
          startedAt: now,
          durationMs: 1800,
        },
        {
          ...base,
          position: 1,
          toolCallId: "mcp-2",
          toolName: "mcp_drive_read_file_content",
          status: "FAILED",
          startedAt: now,
          durationMs: 420,
          failure: "AUTHORIZATION_REQUIRED",
        },
      ],
      reasoning: [],
    },
    research: { clarification: false, plan: null, agents: [] },
    failureCode: null,
    refusalReason: null,
    contextTokens: null,
    contextLimit: null,
  };
  value.messages.push(user, assistant);
  value.allMessages.set(user.id, user);
  value.allMessages.set(assistant.id, assistant);
}

/** One saved answer of a {@link seedSaved} conversation: what it said and the sources it cited. */
type SavedVersion = {
  content: string;
  sources: ChatMessage["sources"];
  activity?: ChatMessage["activity"];
};

/**
 * A conversation saved before the browser opened it: one question and its answer, as the API reads them back. More
 * than one version is the answer regenerated, the last one shown, so the reader can step back to the others.
 */
function seedSaved(value: Session, question: string, versions: SavedVersion[]) {
  const now = new Date().toISOString();
  const userId = randomUUID();
  const answers = versions.map(() => randomUUID());
  const base = {
    sessionId: value.session.id,
    status: "COMPLETED" as const,
    createdAt: now,
    finishedAt: now,
    artifacts: [],
    files: [],
    images: [],
    activity: { steps: [], reasoning: [] },
    generatedFiles: [],
    apps: [],
    research: { clarification: false, plan: null, agents: [] },
    failureCode: null,
    refusalReason: null,
    contextTokens: null,
    contextLimit: null,
  };
  const user: ChatMessage = {
    ...base,
    id: userId,
    parentMessageId: value.session.rootMessageId,
    latestChildMessageId: answers.at(-1)!,
    role: "USER",
    content: question,
    sources: [],
  };
  value.messages.push(user);
  value.allMessages.set(user.id, user);
  versions.forEach((version, index) => {
    const assistant: ChatMessage = {
      ...base,
      id: answers[index]!,
      parentMessageId: userId,
      latestChildMessageId: null,
      role: "ASSISTANT",
      content: version.content,
      sources: version.sources,
      activity: version.activity ?? base.activity,
    };
    value.allMessages.set(assistant.id, assistant);
    if (index === versions.length - 1) value.messages.push(assistant);
  });
}

// Like the real backend, every conversation starts with the builtin agent, which allows every tool.
const builtinPersonaId = "00000000-0000-4000-8000-00000000b017";
const builtinPersona = {
  id: builtinPersonaId,
  builtin: true,
  permissions: {},
  revision: 0,
  name: "MemoryOS",
  description: "",
  instructions: "",
  starterPrompts: [],
  sourceIds: [],
  tools: ["search", "web_search", "image_generation", "code_interpreter"],
  mcpServers: [],
};

function create(
  title = "Browser conversation",
  mode = "normal",
  personaId = builtinPersonaId,
): Session {
  const now = new Date().toISOString();
  const session = {
    id: randomUUID(),
    rootMessageId: randomUUID(),
    personaId,
    reasoningEffort: null,
    archivedAt: null,
    branchedFromSessionId: null,
    branchedFromMessageId: null,
    temporary: false,
    replyRunning: false,
    projectId: null,
    title,
    createdAt: now,
    updatedAt: now,
  };
  const value = {
    session,
    messages: [],
    runs: new Map(),
    sends: 0,
    mode,
    selectedModels: [],
    allMessages: new Map(),
    sharing: { enabled: false, revision: 0 },
    feedback: new Map(),
  };
  sessions.set(session.id, value);
  if (mode === "research") seedResearch(value);
  if (mode === "mcp") seedMcp(value);
  if (mode === "document-citations") seedDocumentCitations(value);
  return value;
}
const APPROVAL_CALL = { toolCallId: "call-send", toolName: "mcp_gmail_send_email" };
export const LINEAR_SERVER = "50000000-0000-4000-8000-0000000000a1";
function emit(run: Run, event: string, data: object) {
  const sequence = run.packets.length + 1;
  const packet = `id: ${run.id}:${sequence}\nevent: ${event}\ndata: ${JSON.stringify({ assistantMessageId: run.id, sequence, ...data })}\n\n`;
  run.packets.push(packet);
  for (const listener of run.listeners) listener.write(packet);
}
function finish(state: Session, run: Run, status: "COMPLETED" | "CANCELED" | "FAILED") {
  const message = state.allMessages.get(run.id)!;
  if (message.status !== "RUNNING") return;
  clearTimeout(run.timer);
  message.status = status;
  message.finishedAt = new Date().toISOString();
  // History serves the same code the stream announced, as the server stores it.
  message.failureCode =
    status !== "FAILED"
      ? null
      : state.mode === "rejected"
        ? "CHAT_PROVIDER_CREDENTIAL_REJECTED"
        : "CHAT_PROVIDER_FAILED";
  // MEM-267: a long conversation's answer reports how full the context was.
  if (status === "COMPLETED" && state.mode === "approval") {
    message.contextTokens = 96_400;
    message.contextLimit = 128_000;
  }
  emit(run, "outcome", {
    status,
    hasArtifacts: message.artifacts.length > 0,
    failureCode: message.failureCode,
    contextTokens: message.contextTokens,
    contextLimit: message.contextLimit,
  });
  for (const listener of run.listeners) listener.end();
  run.listeners.clear();
}

/** Test-only HTTP fixture: real incremental streams; no claims about model/IAM acceptance. */
/**
 * Adds Projects with their conversations, for `pnpm mock-api` only: the browser tests never call it, so they
 * start without any. The first seed is listed first, and each conversation is a little older than the one before.
 */
export function seedChatProjects(
  seeds: ReadonlyArray<{
    name: string;
    description: string;
    instructions: string;
    iconName: string;
    fileIds: string[];
    sessions: string[];
  }>,
) {
  seeds.forEach(({ sessions: titles, ...seed }, index) => {
    const project = {
      ...seed,
      id: randomUUID(),
      revision: 0,
      updatedAt: new Date(Date.now() - index * 86_400_000).toISOString(),
    };
    projects.set(project.id, project);
    titles.forEach((title, order) => {
      const { session } = create(title);
      session.projectId = project.id;
      session.updatedAt = new Date(
        Date.now() - (index * 24 + order * 5 + 1) * 3_600_000,
      ).toISOString();
    });
  });
}
export async function handleChatFixture(
  request: IncomingMessage,
  response: ServerResponse,
): Promise<boolean> {
  const url = new URL(request.url!, "http://localhost");
  if (url.pathname === "/api/identity/me" && request.method === "GET") {
    json(response, fixtureIdentity);
    return true;
  }
  if (url.pathname === "/api/chat/models") {
    json(response, fixtureModels);
    return true;
  }
  if (url.pathname === "/api/chat/personas" && request.method === "GET") {
    const q = (url.searchParams.get("q") ?? "").toLocaleLowerCase();
    json(response, builtinPersona.name.toLocaleLowerCase().includes(q) ? [builtinPersona] : []);
    return true;
  }
  if (url.pathname === "/api/chat/assistants" && request.method === "GET") {
    // The built-in assistant with the newest web topic, as the sidebar reads it; the fixture pins nothing.
    const latest = [...sessions.values()]
      .map((item) => item.session)
      .filter((item) => item.personaId === builtinPersonaId && !item.temporary && !item.archivedAt)
      .toSorted((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))[0];
    json(response, [
      {
        id: builtinPersonaId,
        name: builtinPersona.name,
        title: null,
        description: builtinPersona.description,
        avatarSeed: "memoryos",
        hasAvatar: false,
        builtin: true,
        ownerName: null,
        usable: true,
        latestTopic: latest
          ? {
              sessionId: latest.id,
              title: latest.title,
              lastMessageAt: latest.updatedAt,
              preview: "",
              replyRunning: latest.replyRunning,
            }
          : null,
      },
    ]);
    return true;
  }
  if (
    [
      "/api/chat/personas/sources",
      "/api/chat/persona-pins",
      "/api/chat/persona-labels",
      "/api/chat/prompt-shortcuts",
    ].includes(url.pathname) &&
    request.method === "GET"
  ) {
    json(response, []);
    return true;
  }
  if (url.pathname === "/api/chat/prompt-shortcuts/preferences") {
    json(response, { enabled: true });
    return true;
  }
  if (url.pathname === "/api/chat/test-fixture" && request.method === "POST") {
    const input = await body(request);
    const value = create(input.title, input.mode);
    if (input.mode === "saved") {
      seedSaved(value, input.question, input.versions);
      value.sharing = { enabled: input.shared === true, revision: 0 };
    }
    if (input.mode === "files")
      for (const message of await generatedFileMessages(
        value.session.id,
        value.session.rootMessageId,
      )) {
        value.messages.push(message);
        value.allMessages.set(message.id, message);
      }
    json(response, value.session);
    return true;
  }
  if (!url.pathname.startsWith("/api/chat/")) return false;
  if (await handleGeneratedFile(url.pathname, response)) return true;
  const segments = url.pathname.split("/");
  if (segments[3] === "projects") {
    const project = projects.get(segments[4]!);
    if (segments.length === 5 && segments[4] === "order" && request.method === "PUT") {
      // Every project of the actor exactly once; a stale list is a conflict, a malformed one a bad request.
      const { projectIds } = await body(request);
      if (!Array.isArray(projectIds) || projectIds.some((id) => typeof id !== "string"))
        json(response, {}, 400);
      else if (
        new Set(projectIds).size !== projectIds.length ||
        projectIds.length !== projects.size ||
        projectIds.some((id) => !projects.has(id))
      )
        json(response, {}, 409);
      else {
        const ordered = projectIds.map((id) => [id, projects.get(id)!] as const);
        projects.clear();
        for (const [id, value] of ordered) projects.set(id, value);
        json(response, null, 204);
      }
      return true;
    }
    if (segments.length === 4) {
      if (request.method === "POST") {
        const input = await body(request);
        const created = {
          ...input,
          id: randomUUID(),
          revision: 0,
          updatedAt: new Date().toISOString(),
        };
        // A new project takes the first place, as the API lists it.
        const others = [...projects];
        projects.clear();
        for (const [id, value] of [[created.id, created] as const, ...others])
          projects.set(id, value);
        json(response, created, 201);
      } else {
        const offset = Number(url.searchParams.get("offset") ?? 0);
        json(
          response,
          [...projects.values()].slice(
            offset,
            offset + Number(url.searchParams.get("limit") ?? 100),
          ),
        );
      }
    } else if (!project) json(response, {}, 404);
    else if (segments[5] === "sessions") {
      if (request.method === "POST") {
        const input = await body(request);
        const created = create(input.title).session;
        created.projectId = project.id;
        json(response, created, 201);
      } else if (request.method === "GET") {
        const offset = Number(url.searchParams.get("offset") ?? 0);
        json(
          response,
          [...sessions.values()]
            .map((item) => item.session)
            .filter((item) => item.projectId === project.id)
            .slice(offset, offset + Number(url.searchParams.get("limit") ?? 30)),
        );
      } else json(response, {}, 405);
    } else if (request.method === "PUT" || request.method === "DELETE") {
      if (Number(url.searchParams.get("revision")) !== project.revision) json(response, {}, 409);
      else if (request.method === "DELETE") {
        projects.delete(project.id);
        for (const item of sessions.values())
          if (item.session.projectId === project.id) item.session.projectId = null;
        json(response, null, 204);
      } else {
        const updated = {
          ...project,
          ...(await body(request)),
          revision: project.revision + 1,
          updatedAt: new Date().toISOString(),
        };
        projects.set(project.id, updated);
        json(response, updated);
      }
    } else json(response, project);
    return true;
  }
  if (segments.length === 5 && segments[3] === "sessions" && segments[4] === "search") {
    const query = (url.searchParams.get("query") ?? "").toLocaleLowerCase();
    const offset = Number(url.searchParams.get("offset") ?? 0);
    const limit = Number(url.searchParams.get("limit") ?? 20);
    const found = [...sessions.values()]
      .reverse()
      .map((item) => item.session)
      .filter(
        (session) =>
          !session.temporary &&
          session.title.toLocaleLowerCase().includes(query) &&
          (!url.searchParams.get("personaId") ||
            session.personaId === url.searchParams.get("personaId")),
      );
    json(response, {
      items: found.slice(offset, offset + limit).map((session) => ({ session, snippet: null })),
      hasMore: found.length > offset + limit,
    });
    return true;
  }
  if (segments.length === 4 && segments[3] === "sessions") {
    if (request.method === "POST") {
      const input = await body(request);
      if (input.projectId && !projects.has(input.projectId)) json(response, {}, 404);
      else {
        // A test may name a fixture mode (such as "grounded") on the request it lets through.
        const created = create(input.title, input.mode, input.personaId).session;
        created.projectId = input.projectId ?? null;
        created.temporary = input.temporary === true;
        json(response, created, 201);
      }
    } else {
      json(
        response,
        [...sessions.values()]
          .reverse()
          .map((item) => item.session)
          // A temporary conversation is listed nowhere.
          .filter(
            (session) =>
              !session.temporary &&
              (!url.searchParams.get("personaId") ||
                session.personaId === url.searchParams.get("personaId")),
          )
          .slice(
            Number(url.searchParams.get("offset") ?? 0),
            Number(url.searchParams.get("offset") ?? 0) +
              Number(url.searchParams.get("limit") ?? 30),
          ),
      );
    }
    return true;
  }
  const state = sessions.get(segments[4]!);
  if (!state) {
    json(response, {}, 404);
    return true;
  }
  if (segments[3] === "shared") {
    if (!state.sharing.enabled) json(response, {}, 404);
    else if (segments.length === 5)
      json(response, {
        id: state.session.id,
        title: state.session.title,
        rootMessageId: state.session.rootMessageId,
      });
    else {
      const after = url.searchParams.get("after");
      const offset = after ? state.messages.findIndex((m) => m.id === after) + 1 : 0;
      json(
        response,
        state.messages.slice(offset, offset + 100).filter((m) => m.status !== "RUNNING"),
      );
    }
    return true;
  }
  if (segments[5] === "branches") {
    json(response, [
      {
        id: state.session.rootMessageId,
        parentMessageId: null,
        latestChildMessageId: state.messages[0]?.id ?? null,
      },
      ...state.allMessages.values(),
    ]);
    return true;
  }
  if (segments[5] === "feedback") {
    json(response, [...state.feedback.values()]);
    return true;
  }
  if (segments[5] === "sharing") {
    if (request.method === "PUT") {
      const input = await body(request);
      // As ChatCollaborationService.share: a temporary conversation leaves no history to link to.
      if (input.enabled === true && state.session.temporary) {
        json(response, { status: 400, code: "CHAT_INVALID_REQUEST" }, 400);
        return true;
      }
      if (input.revision !== state.sharing.revision) {
        json(response, {}, 409);
        return true;
      }
      state.sharing = { enabled: input.enabled, revision: state.sharing.revision + 1 };
    }
    json(response, state.sharing);
    return true;
  }
  if (segments[7] === "feedback") {
    if (request.method === "DELETE") {
      state.feedback.delete(segments[6]!);
      response.writeHead(204).end();
    } else {
      const input = await body(request);
      const value = { assistantMessageId: segments[6], ...input };
      state.feedback.set(segments[6]!, value);
      json(response, value);
    }
    return true;
  }
  if (segments[5] === "title") {
    if (request.method === "POST") {
      if (state.mode === "naming") state.session.title = "Tiêu đề tự động";
      json(response, state.session);
      return true;
    }
    state.session.title = (await body(request)).title;
    json(response, state.session);
    return true;
  }
  if (segments[5] === "project") {
    const input = await body(request);
    if (input.projectId && !projects.has(input.projectId)) json(response, {}, 404);
    else {
      state.session.projectId = input.projectId ?? null;
      json(response, state.session);
    }
    return true;
  }
  if (segments[5] === "branch") {
    const input = await body(request);
    const target = state.allMessages.get(input.messageId);
    if (!target) {
      json(response, {}, 404);
      return true;
    }
    const parent = state.allMessages.get(target.parentMessageId!);
    const selectedChild =
      target.parentMessageId === state.session.rootMessageId
        ? state.messages[0]?.id
        : parent?.latestChildMessageId;
    if ((selectedChild ?? null) !== input.expectedChildId) {
      json(response, {}, 409);
      return true;
    }
    if (parent) parent.latestChildMessageId = target.id;
    const firstId =
      target.parentMessageId === state.session.rootMessageId ? target.id : state.messages[0]?.id;
    state.messages = [];
    let cursor: string | undefined = firstId;
    while (cursor) {
      const node: ChatMessage = state.allMessages.get(cursor)!;
      state.messages.push(node);
      cursor = node.latestChildMessageId ?? undefined;
    }
    response.writeHead(204).end();
    return true;
  }
  if (segments[7] === "branch" && request.method === "POST") {
    // As the API: the selected path up to that message (a question takes the answer after it) is copied into a new
    // conversation of the caller, which records where it was taken from.
    const input = await body(request);
    const index = state.messages.findIndex((message) => message.id === segments[6]);
    const last = state.messages[index]?.role === "USER" ? index + 1 : index;
    if (index < 0 || state.messages[last]?.status !== "COMPLETED") {
      json(response, {}, index < 0 ? 404 : 409);
      return true;
    }
    const branch = create(input.title ?? state.session.title, "normal", state.session.personaId);
    branch.session.branchedFromSessionId = state.session.id;
    branch.session.branchedFromMessageId = segments[6]!;
    const ids = new Map<string, string>([
      [state.session.rootMessageId, branch.session.rootMessageId],
    ]);
    for (const message of state.messages.slice(0, last + 1)) ids.set(message.id, randomUUID());
    state.messages.slice(0, last + 1).forEach((message, position, copied) => {
      const copy: ChatMessage = {
        ...structuredClone(message),
        id: ids.get(message.id)!,
        sessionId: branch.session.id,
        parentMessageId: ids.get(message.parentMessageId!) ?? null,
        latestChildMessageId: copied[position + 1] ? ids.get(copied[position + 1]!.id)! : null,
      };
      branch.messages.push(copy);
      branch.allMessages.set(copy.id, copy);
    });
    json(response, branch.session, 201);
    return true;
  }
  if (segments[5] === "stats") {
    json(response, {
      sends: state.sends,
      selectedModels: state.selectedModels,
      readers: [...state.runs.values()].reduce((n, run) => n + run.listeners.size, 0),
    });
    return true;
  }
  if (segments.length === 5) {
    if (request.method === "DELETE") {
      for (const run of state.runs.values()) finish(state, run, "CANCELED");
      sessions.delete(state.session.id);
      response.writeHead(204).end();
      return true;
    }
    json(response, state.session);
    return true;
  }
  if (segments.length === 6 && request.method === "GET") {
    const after = url.searchParams.get("after");
    const offset = after ? state.messages.findIndex((message) => message.id === after) + 1 : 0;
    json(
      response,
      state.messages.slice(offset, offset + Number(url.searchParams.get("limit") ?? 50)),
    );
    return true;
  }
  if (
    (segments.length === 6 || segments[7] === "edit" || segments[7] === "regenerate") &&
    request.method === "POST"
  ) {
    const input = await body(request);
    if (state.messages.some((message) => message.status === "RUNNING")) {
      json(response, {}, 409);
      return true;
    }
    const regeneration = segments[7] === "regenerate";
    if (segments[7] === "edit" || regeneration) {
      const index = state.messages.findIndex((m) => m.id === segments[6]);
      const target = state.messages[index];
      if (!target || target.role !== "USER") {
        json(response, {}, 404);
        return true;
      }
      input.text ??= target.content;
      state.messages = state.messages.slice(0, index);
      input.parentMessageId = target.parentMessageId;
    }
    if (
      input.parentMessageId !== (state.messages.at(-1)?.id ?? state.session.rootMessageId) ||
      !/^[0-9a-f-]{36}$/.test(input.clientRequestId)
    ) {
      json(response, {}, 400);
      return true;
    }
    const userId = regeneration ? segments[6]! : randomUUID();
    const assistantId = randomUUID();
    const createdAt = new Date().toISOString();
    state.messages.push(
      {
        id: userId,
        artifacts: [],
        sources: [],
        files: [],
        activity: { steps: [], reasoning: [] },
        images: [],
        generatedFiles: [],
        apps: [],
        research: { clarification: false, plan: null, agents: [] },
        failureCode: null,
        refusalReason: null,
        contextTokens: null,
        contextLimit: null,
        sessionId: state.session.id,
        role: "USER",
        content: input.text,
        parentMessageId: input.parentMessageId,
        latestChildMessageId: assistantId,
        status: "COMPLETED",
        createdAt,
        finishedAt: createdAt,
      },
      {
        id: assistantId,
        artifacts: [],
        sources: [],
        files: [],
        activity: { steps: [], reasoning: [] },
        images: [],
        generatedFiles: [],
        apps: [],
        research: { clarification: false, plan: null, agents: [] },
        failureCode: null,
        refusalReason: null,
        contextTokens: null,
        contextLimit: null,
        sessionId: state.session.id,
        role: "ASSISTANT",
        content: "",
        parentMessageId: userId,
        latestChildMessageId: null,
        status: "RUNNING",
        createdAt,
        finishedAt: null,
      },
    );
    if (regeneration) {
      const original = state.allMessages.get(userId)!;
      original.latestChildMessageId = assistantId;
      state.messages[state.messages.length - 2] = original;
    }
    for (const message of state.messages) state.allMessages.set(message.id, message);
    const parent = state.allMessages.get(input.parentMessageId);
    if (parent) parent.latestChildMessageId = userId;
    const run: Run = { id: assistantId, packets: [], listeners: new Set() };
    state.runs.set(assistantId, run);
    state.sends++;
    state.selectedModels.push(input.modelConfigurationId);
    const selected =
      fixtureModels.find((model) => model.id === input.modelConfigurationId) ?? fixtureModels[0]!;
    json(
      response,
      {
        userMessageId: userId,
        assistantMessageId: assistantId,
        modelConfigurationId: selected.id,
        ...(input.modelConfigurationId && selected.id !== input.modelConfigurationId
          ? { fallbackReason: "SELECTION_UNAVAILABLE" }
          : {}),
      },
      202,
    );
    const grounded = state.mode.startsWith("grounded");
    // MEM-280: an Agent Builder turn changes the editor's form through assistant_change events, then says what it did.
    const builder = input.builder === true;
    if (builder) {
      const instructions = [
        "Bạn là trợ lý chính sách nhân sự của công ty.",
        "- Chỉ trả lời từ tài liệu nội bộ, kèm nguồn.",
        "- Không tìm thấy thì nói rõ và gợi ý hỏi phòng Nhân sự.",
        "- Trả lời ngắn, tối đa 5 gạch đầu dòng.",
      ].join("\n");
      emit(run, "assistant_change", {
        toolCallId: "builder-identity",
        change: {
          title: "Chuyên viên chính sách nhân sự",
          greeting: "Chào bạn, mình giải đáp về nghỉ phép, công tác phí và bảo hiểm.",
          starterPrompts: [
            "Nghỉ phép năm bao nhiêu ngày?",
            "Thanh toán công tác phí thế nào?",
            "Đóng bảo hiểm ở đâu?",
          ],
          grounded: true,
        },
      });
      emit(run, "assistant_change", {
        toolCallId: "builder-instructions",
        change: { instructions },
      });
    }
    if (state.mode === "mcp-unavailable") {
      // MEM-273: the assistant's Linear is not connected yet, so the reply offers Connect under the answer.
      const apps = [
        { serverId: LINEAR_SERVER, serverName: "Linear", reason: "NOT_CONNECTED" as const },
      ];
      state.messages.at(-1)!.activity = { steps: [], reasoning: [], unavailableApps: apps };
      emit(run, "mcp_unavailable", { apps });
    }
    if (state.mode === "approval") {
      // MEM-253: a Gmail send that waits for the person; the decision endpoint finishes the reply.
      emit(run, "tool", { ...APPROVAL_CALL, stage: "STARTED", source: null });
      emit(run, "tool_approval", {
        toolCallId: APPROVAL_CALL.toolCallId,
        serverName: "Gmail",
        toolName: "send_email",
        arguments: JSON.stringify({
          to: "an.nguyen@example.test",
          subject: "Báo cáo doanh thu tháng 9",
          body: "Chào anh An,\n\nEm gửi báo cáo doanh thu tháng 9 của khu vực miền Bắc.\n\nTrân trọng,\nMinh Anh",
        }),
        decision: null,
        // MEM-267: the fixture's person manages MCP servers, so the card offers always allow.
        alwaysAllowable: true,
      });
      return true;
    }
    if (state.mode === "grounded-progress")
      emit(run, "reasoning", { text: "Checking the latest HR policy before answering." });
    if (grounded)
      emit(run, "tool", {
        toolCallId: "search-1",
        toolName: "search_knowledge",
        stage: "STARTED",
        source: null,
      });
    if (state.mode === "grounded-progress") {
      // Keep committed activity in step with the stream, so a Stop before completion restores it too.
      state.messages.at(-1)!.activity = {
        steps: [
          {
            position: 1,
            toolCallId: "search-1",
            toolName: "search_knowledge",
            status: "FAILED",
            startedAt: new Date().toISOString(),
            durationMs: 400,
            textOffset: 0,
            queries: ["annual leave policy", "HR-2026"],
            documents: [],
            citations: [],
          },
        ],
        reasoning: [
          { position: 0, textOffset: 0, text: "Checking the latest HR policy before answering." },
        ],
      };
      emit(run, "tool", {
        toolCallId: "search-1",
        toolName: "search_knowledge",
        stage: "SEARCHING",
        source: null,
        documents: [],
        search: {
          queries: ["annual leave policy", "HR-2026"],
          filters: {
            sources: ["FILE"],
            created: null,
            updated: { from: "2026-09-01T00:00:00Z", to: null },
          },
        },
      });
      emit(run, "tool", {
        toolCallId: "search-1",
        toolName: "search_knowledge",
        stage: "EXPANDING",
        source: null,
        search: null,
        documents: [
          {
            documentId: fixtureSource.documentId,
            generation: fixtureSource.generation,
            title: fixtureSource.title,
            startOrdinal: fixtureSource.startOrdinal,
            endOrdinal: fixtureSource.endOrdinal,
          },
        ],
      });
    }
    run.timer = setTimeout(
      () => {
        const content =
          state.mode === "long"
            ? Array.from(
                { length: 50 },
                (_, index) =>
                  `Paragraph ${index + 1}: This is a longer reply for reading while the assistant continues working.`,
              ).join("\n\n")
            : grounded
              ? "## Annual leave\n\nEmployees receive **17 days** of annual leave [1].\n\nUnverified [99] remains plain text. Inline code `[1]` is not a citation.\n\n```text\n[1] in a code block\n```"
              : builder
                ? "Mình đã sửa bản nháp: đặt chức danh, lời chào, ba câu gợi ý, bật chỉ trả lời có căn cứ và viết hướng dẫn. Bấm **Lưu** ở trên để áp dụng."
                : state.mode === "mcp-unavailable"
                  ? "Mình chưa xem được issue trên Linear vì bạn chưa kết nối Linear. Bấm **Kết nối** bên dưới rồi hỏi lại nhé."
                  : state.mode === "renderers"
                    ? answer +
                      "\n\n```mermaid\ngraph TD\n  Upload --> Parse\n  Parse --> Answer\n```"
                    : answer;
        if (state.mode === "renderers")
          state.messages.at(-1)!.artifacts = [
            {
              id: randomUUID(),
              title: "Revenue report — September / Báo cáo doanh thu tháng 9",
              spec: JSON.stringify({
                root: {
                  component: "Card",
                  props: { title: "Revenue / Doanh thu" },
                  children: [
                    {
                      component: "Metric",
                      props: { label: "September / Tháng 9", value: "125,000" },
                    },
                    {
                      component: "Text",
                      props: { text: "<script>alert('never execute')</script>" },
                    },
                    {
                      component: "Table",
                      children: [
                        {
                          component: "Row",
                          children: [
                            { component: "Cell", props: { text: "ORION" } },
                            { component: "Cell", props: { text: "125,000" } },
                          ],
                        },
                      ],
                    },
                  ],
                },
              }),
            },
          ];
        if (grounded) {
          state.messages.at(-1)!.sources = [fixtureSource];
          state.messages.at(-1)!.activity = {
            steps: [
              {
                position: 0,
                toolCallId: "search-1",
                toolName: "search_knowledge",
                status: "COMPLETED",
                startedAt: new Date().toISOString(),
                durationMs: 1200,
                textOffset: 0,
                queries: ["annual leave policy"],
                documents: [],
                citations: [1],
              },
            ],
            reasoning: [],
          };
          const tool = { toolCallId: "search-1", toolName: "search_knowledge" };
          emit(run, "tool", { ...tool, stage: "SOURCE", source: fixtureSource });
          emit(run, "tool", { ...tool, stage: "COMPLETED", source: null, durationMs: 1200 });
        }
        if (state.mode === "rejected") {
          // The provider refused the credential before any text: the turn fails with nothing to keep.
          finish(state, run, "FAILED");
          return;
        }
        state.messages.at(-1)!.content = content;
        if (state.mode === "grounded-split") {
          const split = content.indexOf("[1]") + 2;
          emit(run, "text", { text: content.slice(0, split) });
          emit(run, "text", { text: content.slice(split) });
        } else emit(run, "text", { text: content });
        if (state.mode === "long") {
          run.timer = setTimeout(() => {
            state.messages.at(-1)!.content += "\n\nThe final paragraph arrived.";
            emit(run, "text", { text: "\n\nThe final paragraph arrived." });
            finish(state, run, "COMPLETED");
          }, 3000);
          return;
        }
        if (state.mode === "disconnect" || state.mode === "grounded-disconnect") {
          for (const listener of run.listeners) listener.end();
          run.listeners.clear();
        }
        run.timer = setTimeout(
          () =>
            finish(
              state,
              run,
              state.mode === "failed" || state.mode === "grounded-failed" ? "FAILED" : "COMPLETED",
            ),
          state.mode === "slow" || state.mode === "grounded-slow" ? 20_000 : 1000,
        );
      },
      state.mode === "waiting" ||
        state.mode === "grounded-waiting" ||
        state.mode === "grounded-progress"
        ? 20_000
        : grounded
          ? 750
          : 250,
    );
    return true;
  }
  const run = state.runs.get(segments[6]!);
  if (!run) {
    json(response, {}, 404);
    return true;
  }
  if (segments[7] === "tool-calls" && segments[9] === "decision") {
    const { approved } = (await body(request)) as { approved: boolean };
    const decision = approved ? "APPROVED" : "DECLINED";
    emit(run, "tool_approval", {
      toolCallId: segments[8],
      serverName: "Gmail",
      toolName: "send_email",
      arguments: "{}",
      decision,
      alwaysAllowable: false,
    });
    emit(run, "tool", {
      ...APPROVAL_CALL,
      stage: approved ? "COMPLETED" : "FAILED",
      source: null,
      durationMs: 900,
      failure: approved ? null : "DECLINED",
    });
    const text = approved
      ? "Đã gửi email báo cáo cho anh An."
      : "Bạn đã từ chối nên email chưa được gửi.";
    state.messages.at(-1)!.content = text;
    emit(run, "text", { text });
    response.writeHead(204).end();
    setTimeout(() => finish(state, run, "COMPLETED"), 300);
    return true;
  }
  if (segments[7] === "cancel") {
    json(
      response,
      {
        assistantMessageId: run.id,
        status: state.messages.find((message) => message.id === run.id)!.status,
      },
      202,
    );
    setTimeout(() => finish(state, run, "CANCELED"), 500);
    return true;
  }
  if (segments[7] === "events") {
    response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    response.flushHeaders();
    if (state.mode === "gap" || state.mode === "grounded-gap") {
      response.end(
        `event: reset\ndata: ${JSON.stringify({ assistantMessageId: run.id, reason: "BUFFER_MISSING" })}\n\n`,
      );
      return true;
    }
    const cursor = url.searchParams.get("after") ?? request.headers["last-event-id"];
    const sequence = typeof cursor === "string" ? Number(cursor.split(":").at(-1)) : 0;
    for (const packet of run.packets.slice(sequence)) response.write(packet);
    if (state.messages.find((message) => message.id === run.id)!.status !== "RUNNING")
      response.end();
    else {
      run.listeners.add(response);
      response.on("close", () => run.listeners.delete(response));
    }
    return true;
  }
  json(response, {}, 404);
  return true;
}
