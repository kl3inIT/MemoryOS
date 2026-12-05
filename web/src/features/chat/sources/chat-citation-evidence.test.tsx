import {
  AssistantRuntimeProvider,
  ThreadPrimitive,
  useExternalStoreRuntime,
  type ThreadMessageLike,
} from "@assistant-ui/react";
import { AssistantMessage } from "@/features/chat/thread/chat-thread-messages";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatPanelContext } from "@/features/chat/thread/chat-panel-context";
import { i18n } from "@/i18n/index";
import type { ChatCitationEvidence } from "@/lib/hey-api/types.gen";
import { server } from "@/test/msw";
import {
  evidenceSelection,
  occurrenceEvidence,
  type OccurrenceEvidence,
} from "./chat-citation-evidence";
import { ChatMarkdownLink } from "./chat-citation";
import { citationMarks, numberCitationMarks, type ChatSource } from "./chat-evidence";
import { EvidenceContext } from "./chat-evidence-context";
import { SourceExcerpt } from "./chat-source-excerpt";
import { ChatSourcePanel } from "./chat-source-panel";

// #1006: a citation highlights only the sentence or row its check verified; everything else opens unmarked.
// Every document, figure and name below is synthetic.
const DOCUMENT = "4f7f8a4e-8f43-4a8e-9b1f-0d6a1c2b3e4f";
const OTHER = "8a9b0c1d-2e3f-4a5b-8c6d-7e8f9a0b1c2d";
const GENERATION = "5a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const TITLE = "bao-cao-quy-3.txt";
const REVENUE = "Doanh thu thuần quý 3 đạt 120 tỷ đồng.";
const PROFIT = "Lợi nhuận quý 3 đạt 9 tỷ đồng.";
const PASSAGE = `${REVENUE} ${PROFIT}`;
const PRINT = "4".repeat(64);
const SEGMENT = {
  ordinal: 4,
  fingerprint: PRINT,
  start: REVENUE.length + 1,
  end: PASSAGE.length,
  kind: "SENTENCE" as const,
};

const asked: URLSearchParams[] = [];
let atFour = PASSAGE;

function serve() {
  server.use(
    http.get("*/api/chat/documents/:id", ({ request }) => {
      const query = new URL(request.url).searchParams;
      asked.push(query);
      const from = Number(query.get("from") ?? 0);
      const ordinal = query.get("ordinal");
      const bodies = Array.from({ length: 10 }, (_, index) =>
        index === 4 ? atFour : `Đoạn số ${index}.`,
      );
      const window = bodies.slice(from, from + 20);
      const citation =
        ordinal === null
          ? null
          : query.get("fingerprint") === PRINT && atFour === PASSAGE && Number(ordinal) === 4
            ? "CITED"
            : "UNCONFIRMED";
      return HttpResponse.json({
        documentId: DOCUMENT,
        generation: GENERATION,
        title: TITLE,
        mediaType: "text/plain",
        passages: window.map((body, index) => ({
          ordinal: from + index,
          content: `Title: ${TITLE}\nSection: Kết quả\n${body}`,
          provenanceJson: '[{"page_no":2,"bbox":{"l":1,"t":2,"r":3,"b":4}}]',
        })),
        firstOrdinal: from,
        totalChunks: bodies.length,
        hasMore: false,
        citation,
      });
    }),
  );
}

function source(citationId = 1, documentId = DOCUMENT, title = TITLE): ChatSource {
  return {
    citationId,
    documentId,
    generation: GENERATION,
    title,
    startOrdinal: 3,
    endOrdinal: 5,
    matchingOrdinal: 3,
    provenance: [3, 4, 5].map((ordinal) => ({
      ordinal,
      provenanceJson: '[{"page_no":2,"bbox":{"l":1,"t":2,"r":3,"b":4}}]',
      fingerprint: ordinal === 4 ? PRINT : "3".repeat(64),
    })),
    mediaType: "text/plain",
    sourceTypes: [],
    providerUrl: null,
    fileId: null,
    fileLocation: null,
    web: null,
  } as ChatSource;
}

const found: OccurrenceEvidence = {
  state: "found",
  sourceCitationId: 1,
  moved: false,
  segments: [SEGMENT],
};

function client() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

function panel(evidence?: OccurrenceEvidence) {
  return (
    <ChatSourcePanel
      id="sources"
      sources={[source()]}
      citationId={1}
      evidence={evidence}
      roomy
      onSelect={vi.fn()}
      onClose={vi.fn()}
      restoreFocus={vi.fn()}
    />
  );
}

let registry: Map<string, { ranges: Range[] }>;
const painted = (name = "memoryos-citation-passage") =>
  registry.get(name)?.ranges.map((range) => range.toString()) ?? [];
const selected = () => screen.queryAllByRole("article", { name: "Đoạn được chọn" });

beforeEach(async () => {
  await i18n.changeLanguage("vi");
  asked.length = 0;
  atFour = PASSAGE;
  registry = new Map();
  vi.stubGlobal(
    "Highlight",
    class {
      priority = 0;
      ranges: Range[];
      constructor(...ranges: Range[]) {
        this.ranges = ranges;
      }
    },
  );
  vi.stubGlobal("CSS", { highlights: registry });
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: true,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  Element.prototype.scrollIntoView = vi.fn();
  serve();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("an occurrence's evidence", () => {
  const checked = (occurrences: ChatCitationEvidence["occurrences"]): ChatCitationEvidence => ({
    status: "CHECKED",
    occurrences,
  });
  const occurrence = (
    outcome: ChatCitationEvidence["occurrences"][number]["outcome"],
    sourceCitationId: number | null = 1,
  ) => ({ index: 0, citationId: 1, outcome, sourceCitationId, segments: [SEGMENT] });

  it("is used for each row of the result table only when it is verified and in order", () => {
    expect(occurrenceEvidence(checked([occurrence("SUPPORTED")]), 0, "1")).toEqual(found);
    expect(occurrenceEvidence(checked([occurrence("MOVED", 2)]), 0, "1")).toEqual({
      state: "found",
      sourceCitationId: 2,
      moved: true,
      segments: [SEGMENT],
    });
    for (const outcome of ["SEVERAL", "NONE", "UNCHECKED"] as const)
      expect(occurrenceEvidence(checked([occurrence(outcome)]), 0, "1")).toEqual({ state: "none" });
    expect(occurrenceEvidence({ status: "CHECKING", occurrences: [] }, 0, "1")).toEqual({
      state: "checking",
    });
    for (const status of ["FAILED", "NOT_CHECKED"] as const)
      expect(occurrenceEvidence({ status, occurrences: [] }, 0, "1")).toEqual({ state: "none" });
    expect(occurrenceEvidence(undefined, 0, "1")).toEqual({ state: "none" });
    // The browser found other marks than the server numbered: nothing of that answer is drawn.
    expect(occurrenceEvidence(checked([occurrence("SUPPORTED")]), 0, "1,1")).toEqual({
      state: "none",
    });
  });

  it("opens on the segment's passage with its pages and never its recorded region", () => {
    const selection = evidenceSelection(source() as Extract<ChatSource, { documentId: string }>, [
      SEGMENT,
    ]);
    expect(selection.matches).toEqual([
      expect.objectContaining({
        from: 2,
        matchingOrdinal: 4,
        cited: { ordinal: 4, fingerprint: PRINT },
        range: { start: SEGMENT.start, end: SEGMENT.end },
        provenance: ['[{"page_no":2}]'],
      }),
    ]);
  });
});

describe("the marks of an answer", () => {
  it("opens the second occurrence even when a search step splits the answer text", async () => {
    const opened: unknown[] = [];
    function Thread() {
      const message: ThreadMessageLike = {
        id: "answer",
        role: "assistant",
        content: [
          { type: "text", text: "Doanh thu thuần khu vực Nam là 120 tỷ đồng [1]. " },
          {
            type: "tool-call",
            toolCallId: "search",
            toolName: "search_knowledge",
            args: {},
            result: "{}",
          },
          { type: "text", text: "Khu vực Tây chưa có số liệu [1]." },
        ],
        metadata: { custom: { sources: [source()] } },
      };
      const runtime = useExternalStoreRuntime({
        messages: [message],
        isRunning: false,
        convertMessage: (value: ThreadMessageLike) => value,
        onNew: async () => {},
      });
      return (
        <AssistantRuntimeProvider runtime={runtime}>
          <ThreadPrimitive.Messages
            components={{
              AssistantMessage: () => <AssistantMessage readOnly />,
              UserMessage: () => null,
            }}
          />
        </AssistantRuntimeProvider>
      );
    }

    render(
      <QueryClientProvider client={client()}>
        <ChatPanelContext
          value={{
            open: (...args) => opened.push(args.slice(2)),
            previewFile: () => {},
            openArtifact: () => {},
            close: () => {},
          }}
        >
          <Thread />
        </ChatPanelContext>
      </QueryClientProvider>,
    );
    const marks = await screen.findAllByRole("button", { name: /^Mở nguồn 1:/ });
    expect(marks).toHaveLength(2);
    fireEvent.click(marks[0]!);
    fireEvent.click(marks[1]!);
    expect(opened).toEqual([
      [1, { index: 0, marks: "1,1" }],
      [1, { index: 1, marks: "1,1" }],
    ]);
  });

  it("are numbered in order in prose, as the server numbers them, before the answer is cut into blocks", () => {
    const answer = [
      "Doanh thu [1] và lợi nhuận [2]. Sai [0], liên kết [3](https://example.test), `mã [4]`.",
      "```",
      "[5]",
      "```",
      "",
      "| Chỉ tiêu | 2025 |",
      "|---|---|",
      "| Thu nhập | 41 [1] |",
    ].join("\n");
    expect(citationMarks(answer).map((mark) => mark.id)).toEqual([1, 2, 1]);
    const {
      numbered: [numbered],
    } = numberCitationMarks([answer]);
    expect(numbered).toContain("Doanh thu [[1]](#citation-1-0) và lợi nhuận [[2]](#citation-2-1).");
    expect(numbered).toContain("| Thu nhập | 41 [[1]](#citation-1-2) |");
    // Code, links and a zero stay as written.
    expect(numbered).toContain("Sai [0], liên kết [3](https://example.test), `mã [4]`.");
    expect(numbered).toContain("```\n[5]\n```");
  });

  it("show and open the source the evidence was found in when the answer wrote another number", () => {
    const opened: unknown[] = [];
    const evidence: ChatCitationEvidence = {
      status: "CHECKED",
      occurrences: [
        { index: 0, citationId: 1, outcome: "MOVED", sourceCitationId: 2, segments: [SEGMENT] },
      ],
    };
    render(
      <QueryClientProvider client={client()}>
        <ChatPanelContext
          value={{
            open: (...args) => opened.push(args.slice(2)),
            previewFile: () => {},
            openArtifact: () => {},
            close: () => {},
          }}
        >
          <EvidenceContext
            value={{
              messageId: "m1",
              sources: [source(1), source(2, OTHER, "bao-cao-tai-chinh.txt")],
              evidence,
              marks: "1",
            }}
          >
            <ChatMarkdownLink href="#citation-1-0">[1]</ChatMarkdownLink>
          </EvidenceContext>
        </ChatPanelContext>
      </QueryClientProvider>,
    );
    const chip = screen.getByRole("button", { name: /Mở nguồn 2: bao-cao-tai-chinh.txt/ });
    fireEvent.click(chip);
    // The panel is told the number written and the occurrence; it resolves the evidence to source 2 itself.
    expect(opened).toEqual([[1, { index: 0, marks: "1" }]]);
  });
});

describe("the panel opened from an occurrence", () => {
  it("selects the evidence passage and marks only the supporting sentence", async () => {
    render(<QueryClientProvider client={client()}>{panel(found)}</QueryClientProvider>);
    fireEvent.click(await screen.findByRole("tab", { name: "Đoạn trích" }));
    await waitFor(() => expect(painted()).toEqual([PROFIT]));
    expect(selected()).toHaveLength(1);
    expect(selected()[0]).toHaveTextContent(PASSAGE);
    const window = asked.find((query) => query.get("ordinal") === "4");
    expect(window?.get("fingerprint")).toBe(PRINT);
  });

  it("marks nothing and quotes nothing when the evidence passage changed since the check", async () => {
    atFour = "Một đoạn khác ở cùng vị trí.";
    render(<QueryClientProvider client={client()}>{panel(found)}</QueryClientProvider>);
    fireEvent.click(await screen.findByRole("tab", { name: "Đoạn trích" }));
    expect(await screen.findByText("Một đoạn khác ở cùng vị trí.")).toBeVisible();
    // It opens from the start, not at the passage the evidence was in.
    expect(screen.getByText("Đoạn số 0.")).toBeVisible();
    expect(selected()).toHaveLength(0);
    expect(painted()).toEqual([]);
    expect(document.querySelector("[data-slot='evidence-quote']")).toBeNull();
  });

  for (const [name, evidence] of [
    ["none was found", { state: "none" } as OccurrenceEvidence],
    ["it was opened from the source list", undefined],
  ] as const)
    it(`opens unmarked from the start when ${name}`, async () => {
      render(<QueryClientProvider client={client()}>{panel(evidence)}</QueryClientProvider>);
      fireEvent.click(await screen.findByRole("tab", { name: "Đoạn trích" }));
      expect(await screen.findByText("Đoạn số 0.")).toBeVisible();
      expect(selected()).toHaveLength(0);
      expect(painted()).toEqual([]);
    });

  it("says it is checking, marks nothing, then shows the evidence when the check settles", async () => {
    const view = render(
      <QueryClientProvider client={client()}>{panel({ state: "checking" })}</QueryClientProvider>,
    );
    expect(await screen.findByText("Đang tìm bằng chứng…")).toBeVisible();
    fireEvent.click(await screen.findByRole("tab", { name: "Đoạn trích" }));
    expect(await screen.findByText("Đoạn số 0.")).toBeVisible();
    expect(selected()).toHaveLength(0);

    view.rerender(<QueryClientProvider client={client()}>{panel(found)}</QueryClientProvider>);
    fireEvent.click(await screen.findByRole("tab", { name: "Đoạn trích" }));
    await waitFor(() => expect(painted()).toEqual([PROFIT]));
    expect(screen.queryByText("Đang tìm bằng chứng…")).toBeNull();
  });

  it("names the number the answer wrote when the evidence is in another source", async () => {
    render(
      <QueryClientProvider client={client()}>
        <ChatSourcePanel
          id="sources"
          sources={[source()]}
          citationId={1}
          evidence={{ ...found, moved: true }}
          written={3}
          roomy
          onSelect={vi.fn()}
          onClose={vi.fn()}
          restoreFocus={vi.fn()}
        />
      </QueryClientProvider>,
    );
    const aside = screen.getByRole("complementary", { name: "Nguồn" });
    expect(within(aside).getByText("Câu trả lời ghi là nguồn 3")).toBeVisible();
  });
});

describe("the hover card of an occurrence", () => {
  it("quotes only its supporting sentence", async () => {
    const view = render(
      <QueryClientProvider client={client()}>
        <SourceExcerpt source={source()} evidence={found} />
      </QueryClientProvider>,
    );
    expect(await screen.findByText(PROFIT)).toBeVisible();
    expect(view.container).not.toHaveTextContent(REVENUE);
  });

  it("quotes nothing while the check runs", () => {
    const view = render(
      <QueryClientProvider client={client()}>
        <SourceExcerpt source={source()} evidence={{ state: "checking" }} />
      </QueryClientProvider>,
    );
    expect(view.container).toBeEmptyDOMElement();
    expect(asked).toHaveLength(0);
  });
});
