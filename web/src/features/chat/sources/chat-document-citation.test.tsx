import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { useEffect, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatPanelContext } from "@/features/chat/thread/chat-panel-context";
import { i18n } from "@/i18n/index";
import { recordHighlights } from "@/test/search-reader";
import { server } from "@/test/msw";
import { citationSelection } from "./chat-citation-selection";
import { sourceSchema, type ChatSource } from "./chat-evidence";
import { EvidenceContext } from "./chat-evidence-context";
import { ChatSourcePanel } from "./chat-source-panel";
import { ChatMarkdownLink } from "./chat-sources";

/*
 * #1011: until #1006 can show which text supports a cited statement, a Chat citation of an indexed document opens
 * its document and draws nothing: no marked passage, no jump to the matched passage, no excerpt. Web and
 * conversation-file citations keep what they show.
 */

// jsdom runs neither pdf.js nor its worker: the document opens with two pages that render at once.
vi.mock("react-pdf", () => ({
  Document: ({
    children,
    onLoadSuccess,
  }: {
    children?: ReactNode;
    onLoadSuccess?: (document: { numPages: number }) => void;
  }) => {
    useEffect(() => {
      onLoadSuccess?.({ numPages: 2 });
    }, [onLoadSuccess]);
    return children;
  },
  Page: ({
    onLoadSuccess,
    onRenderSuccess,
  }: {
    onLoadSuccess?: (page: unknown) => void;
    onRenderSuccess?: () => void;
  }) => {
    useEffect(() => {
      onLoadSuccess?.({
        view: [0, 0, 600, 800],
        rotate: 0,
        getTextContent: () => Promise.resolve({ items: [], styles: {} }),
        getViewport: () => ({ transform: [1, 0, 0, -1, 0, 800], width: 600 }),
      });
      onRenderSuccess?.();
    }, [onLoadSuccess, onRenderSuccess]);
    return <canvas />;
  },
  pdfjs: { version: "0", PDFDataRangeTransport: class {} },
}));
vi.mock("@/features/preview/readers/pdf/loading/pdf-reader-worker", () => ({
  useReaderWorker: () => ({}),
}));

const DOCUMENT = "4f7f8a4e-8f43-4a8e-9b1f-0d6a1c2b3e4f";
const GENERATION = "5a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const PDF_DOCUMENT = "6b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d";
const FILE = "7c3d4e5f-6071-4b8c-9d0e-1f2a3b4c5d6e";
const MESSAGE = "8d4e5f60-7182-4c9d-8e1f-2a3b4c5d6e7f";

// A synthetic Markdown policy of 30 passages; the answer cited 20–24, and search matched 22.
const passage = (ordinal: number) =>
  ordinal === 22 ? "Phụ cấp lưu trú là 350.000 đồng một ngày." : `Nội dung mục ${ordinal}.`;
const region = (page: number) =>
  JSON.stringify([
    { page_no: page, bbox: { l: 72, t: 700, r: 520, b: 660, coord_origin: "BOTTOMLEFT" } },
  ]);

function documentSource(
  overrides: Partial<Record<string, unknown>> & { matchingOrdinal?: number } = {},
): ChatSource {
  return sourceSchema.parse({
    citationId: 1,
    documentId: DOCUMENT,
    generation: GENERATION,
    fileId: null,
    fileLocation: null,
    web: null,
    title: "Quy chế công tác phí.md",
    startOrdinal: 20,
    endOrdinal: 24,
    provenance: [20, 21, 22, 23, 24].map((ordinal) => ({
      ordinal,
      provenanceJson: region(ordinal === 22 ? 2 : 1),
    })),
    mediaType: "text/markdown",
    sourceTypes: ["GOOGLE_DRIVE"],
    providerUrl: "https://drive.google.com/open?id=1AbCdEfGhIjKlMnOp",
    ...overrides,
  });
}

const pdfSource = (matchingOrdinal?: number) =>
  documentSource({
    citationId: 2,
    documentId: PDF_DOCUMENT,
    title: "Quy chế công tác phí.pdf",
    mediaType: "application/pdf",
    ...(matchingOrdinal === undefined ? {} : { matchingOrdinal }),
  });

const webSource = sourceSchema.parse({
  citationId: 3,
  title: "Trang Web",
  documentId: null,
  generation: null,
  fileId: null,
  startOrdinal: 0,
  endOrdinal: 0,
  provenance: [],
  web: {
    url: "https://example.com/cong-tac-phi",
    excerpt: "Trích đoạn trang Web đã lưu.",
    retrievedAt: "2026-11-30T00:00:00Z",
  },
});

const fileSource = sourceSchema.parse({
  citationId: 4,
  fileId: FILE,
  fileLocation: { offset: null, count: null, generation: GENERATION, ordinal: 7 },
  title: "ghi-chu.txt",
  documentId: null,
  generation: null,
  startOrdinal: 0,
  endOrdinal: 0,
  provenance: [],
  mediaType: "text/plain",
});

let passageReads: URL[];

beforeEach(async () => {
  await i18n.changeLanguage("vi");
  passageReads = [];
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  server.use(
    http.get("*/api/chat/documents/:id/original", ({ params }) =>
      params.id === PDF_DOCUMENT
        ? new HttpResponse(new Uint8Array([37, 80, 68, 70]), {
            headers: { "content-type": "application/pdf" },
          })
        : new HttpResponse(
            Array.from({ length: 30 }, (_, ordinal) => passage(ordinal)).join("\n\n"),
            { headers: { "content-type": "text/markdown" } },
          ),
    ),
    http.get("*/api/chat/documents/:id", ({ request, params }) => {
      const url = new URL(request.url);
      passageReads.push(url);
      const from = Number(url.searchParams.get("from") ?? 0);
      return HttpResponse.json({
        documentId: params.id,
        generation: GENERATION,
        title: "Quy chế công tác phí",
        mediaType: "text/markdown",
        passages: Array.from({ length: 20 }, (_, index) => from + index)
          .filter((ordinal) => ordinal < 30)
          .map((ordinal) => ({
            ordinal,
            content: `Title: Quy chế công tác phí\n${passage(ordinal)}`,
            provenanceJson: "[]",
          })),
        firstOrdinal: from,
        totalChunks: 30,
        hasMore: from + 20 < 30,
      });
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function client() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

function wide() {
  vi.spyOn(window, "matchMedia").mockImplementation(
    (query: string) =>
      ({
        matches: true,
        media: query,
        onchange: null,
        addEventListener() {},
        removeEventListener() {},
        addListener() {},
        removeListener() {},
        dispatchEvent: () => false,
      }) as MediaQueryList,
  );
}

function openPanel(sources: ChatSource[], citationId?: number) {
  const onSelect = vi.fn();
  const view = render(
    <QueryClientProvider client={client()}>
      <ChatSourcePanel
        id="sources"
        sources={sources}
        citationId={citationId}
        roomy
        onSelect={onSelect}
        onClose={vi.fn()}
        restoreFocus={vi.fn()}
      />
    </QueryClientProvider>,
  );
  return { ...view, onSelect };
}

const withAndWithoutMatch = [
  ["with matchingOrdinal", 22],
  ["without matchingOrdinal (saved before it existed)", undefined],
] as const;

describe("a Chat citation of an indexed document", () => {
  it.each(withAndWithoutMatch)(
    "opens its passages in the side panel at the start, with nothing marked, %s",
    async (_, matchingOrdinal) => {
      const highlights = recordHighlights();
      openPanel([documentSource(matchingOrdinal === undefined ? {} : { matchingOrdinal })], 1);
      const panel = await screen.findByRole("dialog");
      // The passages of a Markdown file open first, from the document's first passage.
      expect(await within(panel).findByText("Nội dung mục 0.")).toBeVisible();
      // The reader reads from the first window; the one read naming the cited passage is #1005's check, whose
      // answer is not shown (only a changed file's note is).
      expect(
        passageReads
          .filter((url) => !url.searchParams.has("ordinal"))
          .map((url) => url.searchParams.get("from")),
      ).toEqual(["0"]);
      expect(passageReads.filter((url) => url.searchParams.has("ordinal"))).toHaveLength(1);
      expect(within(panel).queryByText(/Phụ cấp lưu trú/)).toBeNull();
      expect(within(panel).queryByRole("article", { name: "Đoạn được chọn" })).toBeNull();
      expect(panel.querySelector("[aria-current]")).toBeNull();
      expect(within(panel).queryByRole("button", { name: "Về đoạn trích dẫn" })).toBeNull();
      // Same title, details and provider link as before; no page taken from the cited window.
      expect(within(panel).getByText("Quy chế công tác phí.md")).toBeVisible();
      expect(within(panel).getByRole("link", { name: /Google Drive/ })).toHaveAttribute(
        "href",
        "https://drive.google.com/open?id=1AbCdEfGhIjKlMnOp",
      );
      expect(panel.textContent).not.toMatch(/Trang \d/);
      // Both tabs stay; the original draws nothing either.
      fireEvent.mouseDown(within(panel).getByRole("tab", { name: "Tệp gốc" }));
      await within(panel).findByText("Nội dung mục 29.", {}, { timeout: 20_000 });
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
      expect(highlights.filled()).toEqual([]);
      expect(highlights.edged()).toEqual([]);
      expect(within(panel).queryByRole("button", { name: /Chú thích|Giải thích/ })).toBeNull();
    },
    30_000,
  );

  it.each(withAndWithoutMatch)(
    "opens a PDF on its first page with no region drawn and no cited page, %s",
    async (_, matchingOrdinal) => {
      openPanel([pdfSource(matchingOrdinal)], 2);
      const panel = await screen.findByRole("dialog");
      await waitFor(
        () => expect(panel.querySelector('[data-slot="pdf-page"][data-page="1"]')).not.toBeNull(),
        { timeout: 20_000 },
      );
      expect(panel.querySelector('[data-slot="pdf-citation-box"]')).toBeNull();
      expect(within(panel).getByRole("spinbutton", { name: "Số trang" })).toHaveValue(1);
      expect(within(panel).queryByRole("button", { name: "Về đoạn trích dẫn" })).toBeNull();
      expect(panel.textContent).not.toMatch(/Trang \d/);
    },
    30_000,
  );

  it.each(withAndWithoutMatch)(
    "keeps both views in the enlarged dialog, with no cited-passage list or mark, %s",
    async (_, matchingOrdinal) => {
      wide();
      const highlights = recordHighlights();
      openPanel([documentSource(matchingOrdinal === undefined ? {} : { matchingOrdinal })], 1);
      const panel = screen.getByRole("complementary", { name: "Nguồn" });
      await within(panel).findByText("Nội dung mục 0.");
      fireEvent.click(within(panel).getByRole("button", { name: "Mở rộng" }));
      const dialog = await screen.findByRole("dialog");
      expect(await within(dialog).findByText("Nội dung mục 0.")).toBeVisible();
      expect(within(dialog).queryByRole("article", { name: "Đoạn được chọn" })).toBeNull();
      expect(dialog.querySelector('[data-slot="citation-rail"]')).toBeNull();
      expect(within(dialog).queryByText("Các đoạn được trích dẫn")).toBeNull();
      expect(within(dialog).queryByText(/Đã đánh dấu|Không tìm thấy|Đang tìm/)).toBeNull();
      expect(
        passageReads
          .filter((url) => !url.searchParams.has("ordinal"))
          .every((url) => url.searchParams.get("from") === "0"),
      ).toBe(true);
      // The original is one click away, as before, and marks nothing.
      fireEvent.click(within(dialog).getByRole("button", { name: "Tệp gốc" }));
      await within(dialog).findByText("Nội dung mục 29.", {}, { timeout: 20_000 });
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
      expect(highlights.filled()).toEqual([]);
      expect(highlights.edged()).toEqual([]);
      fireEvent.click(within(dialog).getByRole("button", { name: "Toàn bộ đoạn trích" }));
      expect(await within(dialog).findByText("Nội dung mục 0.")).toBeVisible();
    },
    30_000,
  );

  it.each(withAndWithoutMatch)(
    "lists the source by title and details only, reading no passages, %s",
    async (_, matchingOrdinal) => {
      openPanel([pdfSource(matchingOrdinal), webSource, fileSource]);
      const panel = await screen.findByRole("dialog");
      const row = within(panel).getByRole("button", {
        name: "Đọc nguồn 2: Quy chế công tác phí.pdf",
      });
      expect(row).toHaveTextContent("Quy chế công tác phí.pdf");
      expect(row).toHaveTextContent("PDF · Google Drive");
      expect(row.textContent).not.toMatch(/Trang \d|Đang tải trích đoạn|Mở tài liệu để đọc/);
      // Web and conversation-file sources keep their excerpt lines.
      expect(
        within(panel).getByRole("button", { name: "Đọc nguồn 3: Trang Web" }),
      ).toHaveTextContent("Trích đoạn trang Web đã lưu.");
      expect(
        within(panel).getByRole("button", { name: "Đọc nguồn 4: ghi-chu.txt" }),
      ).toHaveTextContent("Tệp đính kèm · Mở đoạn trích dẫn.");
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
      expect(passageReads).toEqual([]);
    },
  );

  it.each(withAndWithoutMatch)(
    "shows title and details in the hover card without an excerpt or a passage read, %s",
    async (_, matchingOrdinal) => {
      const sources = [pdfSource(matchingOrdinal), webSource];
      render(
        <QueryClientProvider client={client()}>
          <ChatPanelContext
            value={{
              open: () => {},
              previewFile: () => {},
              openArtifact: () => {},
              close: () => {},
            }}
          >
            <EvidenceContext value={{ messageId: MESSAGE, sources }}>
              <ChatMarkdownLink href="#citation-2">[2]</ChatMarkdownLink>
              <ChatMarkdownLink href="#citation-3">[3]</ChatMarkdownLink>
            </EvidenceContext>
          </ChatPanelContext>
        </QueryClientProvider>,
      );
      act(() => screen.getByRole("button", { name: /Mở nguồn 2/ }).focus());
      const card = await screen.findByText("Nguồn 2", { exact: false });
      const preview = card.closest("[data-radix-popper-content-wrapper]") as HTMLElement;
      expect(preview).toHaveTextContent("Quy chế công tác phí.pdf");
      expect(preview).toHaveTextContent("PDF");
      expect(preview.textContent).not.toMatch(
        /Trang \d|Đang tải trích đoạn|Mở tài liệu để đọc|Nội dung mục|Phụ cấp lưu trú/,
      );
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
      expect(passageReads).toEqual([]);
      // A Web citation's hover card keeps its saved excerpt.
      act(() => screen.getByRole("button", { name: /Mở nguồn 3/ }).focus());
      expect(await screen.findByText("Trích đoạn trang Web đã lưu.")).toBeVisible();
    },
  );
});

describe("a conversation-file citation", () => {
  it("keeps the passage its search matched", () => {
    expect(citationSelection(fileSource).matches).toEqual([
      { from: 5, matchingOrdinal: 7, matchingEndOrdinal: 7, provenance: [] },
    ]);
  });
});
