import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { i18n } from "@/i18n/index";
import { server } from "@/test/msw";
import type { ChatSource } from "./chat-evidence";
import { SourceExcerpt } from "./chat-source-excerpt";
import { ChatSourcePanel } from "./chat-source-panel";

// #1005: a saved citation is drawn only where the server establishes that the passage still holds the cited
// text. Every document, figure and name below is synthetic.
const DOCUMENT = "4f7f8a4e-8f43-4a8e-9b1f-0d6a1c2b3e4f";
const FILE = "7c3d4e5f-6a7b-4c8d-9e0f-1a2b3c4d5e6f";
const CITED = "5a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const CURRENT = "6b2c3d4e-5f60-4b7c-9d8e-0f1a2b3c4d5e";
const REVENUE = "Doanh thu thuần quý 3 đạt 120 tỷ đồng.";
const INCOME = "Thu nhập tài chính quý 3 đạt 7 tỷ đồng.";
const REVENUE_PRINT = "1".repeat(64);
const INCOME_PRINT = "2".repeat(64);
const TITLE = "bao-cao-quy-3.txt";

/** Ten passages; the one at ordinal 4 is the cited revenue line, or, after a rebuild, the income line. */
function bodies(atFour: string) {
  return Array.from({ length: 10 }, (_, ordinal) =>
    ordinal === 4 ? atFour : `Đoạn số ${ordinal} của báo cáo.`,
  );
}

type Served = { generation: string; bodies: string[]; prints: string[] } | "unavailable";
const asked: URLSearchParams[] = [];

/** What the Chat passage readers answer: the served generation's window and what it says of the cited passage. */
function answer(request: Request, served: Served) {
  const query = new URL(request.url).searchParams;
  asked.push(query);
  if (served === "unavailable")
    return HttpResponse.json({ code: "SEARCH_DOCUMENT_UNAVAILABLE" }, { status: 404 });
  const from = Number(query.get("from") ?? 0);
  const ordinal = query.get("ordinal");
  const window = served.bodies.slice(from, from + 20);
  let citation: string | null = null;
  if (query.get("generation") !== served.generation) citation = "DOCUMENT_CHANGED";
  else if (ordinal !== null && Number(ordinal) >= from && Number(ordinal) < from + window.length)
    citation =
      query.get("fingerprint") === served.prints[Number(ordinal)] ? "CITED" : "UNCONFIRMED";
  return HttpResponse.json({
    documentId: DOCUMENT,
    generation: served.generation,
    title: TITLE,
    mediaType: "text/plain",
    passages: window.map((body, index) => ({
      ordinal: from + index,
      content: `Title: ${TITLE}\nSection: Kết quả kinh doanh\n${body}`,
      provenanceJson: "[]",
    })),
    firstOrdinal: from,
    totalChunks: served.bodies.length,
    hasMore: from + window.length < served.bodies.length,
    citation,
  });
}

function serve(served: Served) {
  server.use(
    http.get("*/api/chat/documents/:id", ({ request }) => answer(request, served)),
    http.get("*/api/chat/files/:id/passages", ({ request }) => answer(request, served)),
  );
}

const unchanged: Served = {
  generation: CITED,
  bodies: bodies(REVENUE),
  prints: bodies(REVENUE).map((_, ordinal) => (ordinal === 4 ? REVENUE_PRINT : "3".repeat(64))),
};
// Rebuilt under another chunk convention: the same generation, the revenue line moved, income at ordinal 4.
const renumbered: Served = {
  generation: CITED,
  bodies: bodies(INCOME),
  prints: bodies(INCOME).map((_, ordinal) => (ordinal === 4 ? INCOME_PRINT : "3".repeat(64))),
};
const replaced: Served = { ...unchanged, generation: CURRENT };

function documentSource(overrides: Partial<ChatSource> = {}): ChatSource {
  return {
    citationId: 1,
    documentId: DOCUMENT,
    generation: CITED,
    title: TITLE,
    startOrdinal: 3,
    endOrdinal: 5,
    matchingOrdinal: 4,
    provenance: [3, 4, 5].map((ordinal) => ({
      ordinal,
      provenanceJson: "[]",
      fingerprint: ordinal === 4 ? REVENUE_PRINT : "3".repeat(64),
    })),
    mediaType: "text/plain",
    sourceTypes: [],
    providerUrl: null,
    fileId: null,
    fileLocation: null,
    web: null,
    ...overrides,
  } as ChatSource;
}

const legacySource = documentSource({
  matchingOrdinal: null,
  provenance: [3, 4, 5].map((ordinal) => ({ ordinal, provenanceJson: "[]" })),
} as Partial<ChatSource>);

const fileSource = {
  citationId: 1,
  documentId: null,
  generation: null,
  title: TITLE,
  startOrdinal: 0,
  endOrdinal: 0,
  matchingOrdinal: null,
  provenance: [],
  fileId: FILE,
  fileLocation: {
    offset: null,
    count: null,
    generation: CITED,
    ordinal: 4,
    fingerprint: REVENUE_PRINT,
  },
  web: null,
  mediaType: "text/plain",
  sourceTypes: [],
  providerUrl: null,
} as ChatSource;

function client() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

function openPanel(source: ChatSource) {
  render(
    <QueryClientProvider client={client()}>
      <ChatSourcePanel
        id="sources"
        sources={[source]}
        citationId={1}
        roomy
        onSelect={vi.fn()}
        onClose={vi.fn()}
        restoreFocus={vi.fn()}
      />
    </QueryClientProvider>,
  );
  return screen.getByRole("complementary", { name: "Nguồn" });
}

const marked = () => screen.queryAllByRole("article", { name: "Đoạn được chọn" });
const NOTE = "Tài liệu đã thay đổi sau câu trả lời này.";

beforeEach(async () => {
  await i18n.changeLanguage("vi");
  asked.length = 0;
  // A wide screen, so the panel docks beside the conversation and offers the expanded dialog.
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: true,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("a saved Document citation", () => {
  it("opens a confirmed citation from its start with nothing marked without verified evidence (#1006)", async () => {
    serve(unchanged);
    openPanel(documentSource());

    expect(await screen.findByText("Đoạn số 0 của báo cáo.")).toBeVisible();
    expect(marked()).toHaveLength(0);
    expect(screen.queryByRole("button", { name: "Về đoạn trích dẫn" })).toBeNull();
    expect(screen.queryByText(NOTE)).toBeNull();
    // The server is still asked whether the passage holds the cited text.
    expect(asked[0]?.get("ordinal")).toBe("4");
    expect(asked[0]?.get("fingerprint")).toBe(REVENUE_PRINT);
  });

  it("opens the document unmarked from its start when a rebuild moved another passage to the ordinal", async () => {
    serve(renumbered);
    openPanel(documentSource());

    expect(await screen.findByText("Đoạn số 0 của báo cáo.")).toBeVisible();
    expect(screen.getByText(INCOME)).toBeVisible();
    expect(marked()).toHaveLength(0);
    expect(screen.queryByRole("button", { name: "Về đoạn trích dẫn" })).toBeNull();
    expect(screen.queryByText(NOTE)).toBeNull();
  });

  it("opens an answer saved before fingerprints unmarked, as the server cannot confirm it", async () => {
    serve(unchanged);
    openPanel(legacySource);

    expect(await screen.findByText("Đoạn số 0 của báo cáo.")).toBeVisible();
    expect(marked()).toHaveLength(0);
    expect(asked[0]?.get("ordinal")).toBe("3");
    expect(asked[0]?.has("fingerprint")).toBe(false);
  });

  it("opens the current version with a note, unmarked, when the file changed since the answer", async () => {
    serve(replaced);
    const panel = openPanel(documentSource());

    expect(await within(panel).findByText(NOTE)).toBeVisible();
    expect(await screen.findByText("Đoạn số 0 của báo cáo.")).toBeVisible();
    expect(marked()).toHaveLength(0);
    await waitFor(() => expect(asked.at(-1)?.get("generation")).toBe(CURRENT));

    fireEvent.click(within(panel).getByRole("button", { name: "Mở rộng" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(NOTE)).toBeVisible();
    // The original is the current generation's, the only one the server serves.
    expect(within(dialog).getByRole("link", { name: "Tải xuống" })).toHaveAttribute(
      "href",
      expect.stringContaining(`generation=${CURRENT}`),
    );
    expect(within(dialog).queryAllByRole("article", { name: "Đoạn được chọn" })).toHaveLength(0);
  });

  it("is unavailable, as before, when the person can no longer read the document", async () => {
    serve("unavailable");
    openPanel(documentSource());

    expect(
      await screen.findByText(
        "Tài liệu không còn khả dụng hoặc đã thay đổi. Hãy tìm lại phiên bản hiện tại.",
      ),
    ).toBeVisible();
    expect(marked()).toHaveLength(0);
  });

  it("marks nothing and shows no citation rail in the expanded dialog when the text moved", async () => {
    serve(renumbered);
    const panel = openPanel(documentSource());
    await screen.findByText("Đoạn số 0 của báo cáo.");

    fireEvent.click(within(panel).getByRole("button", { name: "Mở rộng" }));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("Đoạn số 0 của báo cáo.")).toBeVisible();
    expect(within(dialog).queryAllByRole("article", { name: "Đoạn được chọn" })).toHaveLength(0);
    expect(within(dialog).queryByRole("complementary")).toBeNull();
  });

  it("marks nothing and shows no citation rail in the expanded dialog when the text is still there", async () => {
    serve(unchanged);
    const panel = openPanel(documentSource());
    await screen.findByText("Đoạn số 0 của báo cáo.");

    fireEvent.click(within(panel).getByRole("button", { name: "Mở rộng" }));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("Đoạn số 0 của báo cáo.")).toBeVisible();
    expect(within(dialog).queryAllByRole("article", { name: "Đoạn được chọn" })).toHaveLength(0);
    expect(within(dialog).queryByRole("complementary")).toBeNull();
  });
});

describe("a saved Document citation's details", () => {
  // #1011's rule, which #1005 keeps: the details show no page or sheet that came from the cited passage or its
  // window, since the reader opens at the document's start (the stored provenance and the API keep them).
  const onPage = documentSource({
    citationId: 1,
    title: "bao-cao.pdf",
    mediaType: "application/pdf",
    provenance: [3, 4, 5].map((ordinal) => ({
      ordinal,
      provenanceJson: `[{"page_no":2,"bbox":{"l":72,"t":700,"r":300,"b":680,"coord_origin":"BOTTOMLEFT"}}]`,
      fingerprint: ordinal === 4 ? REVENUE_PRINT : "3".repeat(64),
    })),
  } as Partial<ChatSource>);
  const onSheet = documentSource({
    citationId: 2,
    title: "bao-cao.xlsx",
    mediaType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    provenance: [3, 4, 5].map((ordinal) => ({
      ordinal,
      provenanceJson: `{"source":{"sheetIndex":0,"sheetName":"Kết quả"},"tableRow":${ordinal}}`,
      fingerprint: ordinal === 4 ? REVENUE_PRINT : "3".repeat(64),
    })),
  } as Partial<ChatSource>);

  it("show no saved page or sheet in the source list or the panel's header", async () => {
    serve(unchanged);
    const onSelect = vi.fn();
    const { rerender } = render(
      <QueryClientProvider client={client()}>
        <ChatSourcePanel
          id="sources"
          sources={[onPage, onSheet]}
          roomy
          onSelect={onSelect}
          onClose={vi.fn()}
          restoreFocus={vi.fn()}
        />
      </QueryClientProvider>,
    );
    for (const [name, type] of [
      ["Đọc nguồn 1: bao-cao.pdf", "PDF"],
      ["Đọc nguồn 2: bao-cao.xlsx", "Excel"],
    ]) {
      const row = screen.getByRole("button", { name });
      expect(row).toHaveTextContent(type!);
      expect(row).not.toHaveTextContent("Trang");
    }
    for (const citationId of [1, 2]) {
      rerender(
        <QueryClientProvider client={client()}>
          <ChatSourcePanel
            id="sources"
            sources={[onPage, onSheet]}
            citationId={citationId}
            roomy
            onSelect={onSelect}
            onClose={vi.fn()}
            restoreFocus={vi.fn()}
          />
        </QueryClientProvider>,
      );
      const details = (await screen.findByRole("heading", { level: 3 })).nextElementSibling;
      expect(details).toHaveTextContent(`Nguồn ${citationId}`);
      expect(details).not.toHaveTextContent("Trang");
    }
  });
});

describe("a saved conversation file citation", () => {
  it("marks nothing when a rebuild moved another passage to its ordinal", async () => {
    serve(renumbered);
    openPanel(fileSource);

    expect(await screen.findByText("Đoạn số 0 của báo cáo.")).toBeVisible();
    expect(marked()).toHaveLength(0);
    expect(asked[0]?.get("fingerprint")).toBe(REVENUE_PRINT);
  });

  it("marks nothing when it was saved before fingerprints", async () => {
    serve(unchanged);
    openPanel({
      ...fileSource,
      fileLocation: { ...fileSource.fileLocation!, fingerprint: undefined },
    } as ChatSource);

    expect(await screen.findByText("Đoạn số 0 của báo cáo.")).toBeVisible();
    expect(marked()).toHaveLength(0);
    expect(asked[0]?.has("fingerprint")).toBe(false);
  });

  it("still marks its passage when the text is there", async () => {
    serve(unchanged);
    openPanel(fileSource);

    expect(await screen.findByRole("article", { name: "Đoạn được chọn" })).toHaveTextContent(
      REVENUE,
    );
  });
});

describe("the excerpt of a saved citation", () => {
  // Without an occurrence's verified evidence (#1006), a Document citation's hover card and source row keep its title
  // and details and quote nothing, so nothing is read to build an excerpt (#1011's rule, kept by #1005).
  function excerpt(source: ChatSource) {
    return render(
      <QueryClientProvider client={client()}>
        <SourceExcerpt source={source} />
      </QueryClientProvider>,
    ).container;
  }

  it.each([
    ["a confirmed citation", unchanged, documentSource()],
    ["a moved passage", renumbered, documentSource()],
    ["a legacy citation", unchanged, legacySource],
    ["a newer version", replaced, documentSource()],
  ] as const)("quotes nothing and reads nothing for %s", async (_case, served, source) => {
    serve(served);
    const container = excerpt(source);
    await new Promise((settle) => setTimeout(settle, 50));
    expect(container).toBeEmptyDOMElement();
    expect(asked).toHaveLength(0);
  });
});
