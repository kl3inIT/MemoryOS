import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { useEffect, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { i18n } from "@/i18n/index";
import { server } from "@/test/msw";
import { DocumentPreviewDialog } from "./document-preview-dialog";

// jsdom runs neither pdf.js nor its worker: the document opens, or fails as an original that cannot be read does.
const pdf = vi.hoisted(() => ({ opens: true }));
vi.mock("react-pdf", () => ({
  Document: ({
    children,
    error,
    onLoadError,
    onLoadSuccess,
  }: {
    children?: ReactNode;
    error?: ReactNode;
    onLoadError?: (failure: Error) => void;
    onLoadSuccess?: (document: { numPages: number }) => void;
  }) => {
    useEffect(() => {
      if (pdf.opens) onLoadSuccess?.({ numPages: 2 });
      else onLoadError?.(new Error("404"));
    }, [onLoadError, onLoadSuccess]);
    return pdf.opens ? children : error;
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
const region = (page: number) =>
  JSON.stringify({
    page_no: page,
    bbox: { l: 60, t: 100, r: 540, b: 160, coord_origin: "TOPLEFT" },
  });

beforeEach(async () => {
  await i18n.changeLanguage("vi");
  pdf.opens = true;
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  server.use(
    // As staging answered while the Source was syncing.
    http.get("*/api/search/documents/:id/original", () =>
      HttpResponse.json({ code: "SEARCH_DOCUMENT_UNAVAILABLE" }, { status: 404 }),
    ),
    http.get("*/api/search/documents/:id", () =>
      HttpResponse.json({
        documentId: DOCUMENT,
        generation: GENERATION,
        title: "Báo cáo tài chính.pdf",
        mediaType: "application/pdf",
        passages: [0, 1].map((ordinal) => ({
          ordinal,
          content: `Title: Báo cáo tài chính.pdf\nĐoạn ${ordinal + 1}.`,
          provenanceJson: "[]",
        })),
        firstOrdinal: 0,
        totalChunks: 2,
        hasMore: false,
      }),
    ),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function open() {
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <DocumentPreviewDialog
        selection={{
          documentId: DOCUMENT,
          generation: GENERATION,
          title: "Báo cáo tài chính.pdf",
          mediaType: "application/pdf",
          matches: [
            { from: 0, matchingOrdinal: 0, provenance: [region(1)] },
            { from: 0, matchingOrdinal: 1, provenance: [region(2)] },
          ],
          activeMatchIndex: 0,
        }}
        returnFocusRef={{ current: null }}
        fallbackFocusRef={{ current: null }}
        onClose={vi.fn()}
      />
    </QueryClientProvider>,
  );
  return screen.getByRole("complementary", { name: "2 đoạn khớp nhất" });
}

it("says no citation is marked when the PDF original cannot be opened", async () => {
  pdf.opens = false;
  const rail = open();

  // The readers' code is a chunk of its own, loaded when the original is first shown.
  await screen.findByText(
    "Không mở được bản PDF gốc. Hãy xem đoạn trích.",
    {},
    { timeout: 20_000 },
  );
  await waitFor(() => expect(within(rail).getAllByText("Không tìm thấy")).toHaveLength(2));
  expect(within(rail).queryByText("Đã đánh dấu")).toBeNull();
}, 30_000);

it("says only the citation whose region is drawn is marked, and the other not viewed yet", async () => {
  // A range read that fails is read whole, which here opens.
  const rail = open();

  await within(rail).findByText("Đã đánh dấu", {}, { timeout: 20_000 });
  expect(within(rail).getAllByText("Đã đánh dấu")).toHaveLength(1);
  expect(within(rail).getByText("Chưa xem")).toBeVisible();
}, 30_000);

it.each([
  ["search", true],
  ["chat", false],
] as const)(
  "a %s dialog without a match or presentation metadata shows its description line: %s (#1011)",
  async (variant, described) => {
    server.use(
      http.get("*/api/:surface/documents/:id/original", () => new HttpResponse("Đoạn 1.")),
      http.get("*/api/chat/documents/:id", () =>
        HttpResponse.json({
          documentId: DOCUMENT,
          generation: GENERATION,
          title: "ghi-chu.txt",
          mediaType: "text/plain",
          passages: [],
          firstOrdinal: 0,
          totalChunks: 0,
          hasMore: false,
        }),
      ),
    );
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <DocumentPreviewDialog
          variant={variant}
          selection={{
            documentId: DOCUMENT,
            generation: GENERATION,
            title: "ghi-chu.txt",
            matches: [],
            activeMatchIndex: 0,
          }}
          returnFocusRef={{ current: null }}
          fallbackFocusRef={{ current: null }}
          onClose={vi.fn()}
        />
      </QueryClientProvider>,
    );
    const dialog = screen.getByRole("dialog", { name: "ghi-chu.txt" });
    const line = "Nội dung trích xuất từ tài liệu, có đánh dấu kết quả được chọn.";
    if (described) expect(within(dialog).getByText(line)).toBeVisible();
    else expect(within(dialog).queryByText(line)).toBeNull();
  },
);
