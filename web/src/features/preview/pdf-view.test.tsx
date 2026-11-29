import { render, waitFor } from "@testing-library/react";
import { useEffect, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { i18n } from "@/i18n/index";
import { FilePreview } from "./file-preview";
import type { PdfHighlight } from "./pdf-pages";

// jsdom runs neither pdf.js nor its worker, so the document and its pages stand in for them: the document opens with
// two pages, or fails to open however it is read, and each page loads at 600 × 800 and is drawn at once.
const pdf = vi.hoisted(() => ({ opens: true, items: [] as unknown[] }));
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
        getTextContent: () => Promise.resolve({ items: pdf.items, styles: {} }),
        getViewport: () => ({ transform: [1, 0, 0, -1, 0, 800], width: 600 }),
      });
      onRenderSuccess?.();
    }, [onLoadSuccess, onRenderSuccess]);
    return <canvas />;
  },
  pdfjs: { version: "0", PDFDataRangeTransport: class {} },
}));
vi.mock("./pdf-reader-worker", () => ({ useReaderWorker: () => ({}) }));

const region: PdfHighlight = {
  page: 1,
  left: 60,
  top: 100,
  right: 540,
  bottom: 160,
  origin: "TOPLEFT",
};

beforeEach(async () => {
  await i18n.changeLanguage("vi");
  pdf.opens = true;
  pdf.items = [];
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function preview(onPlaced: (found: readonly string[]) => void, active = 0) {
  return (
    <FilePreview
      content={{ kind: "pdf", file: new Blob(["%PDF-"], { type: "application/pdf" }) }}
      filename="bao-cao.pdf"
      download="/api/search/documents/1/original"
      citations={{
        texts: ["Phải trả người bán ngắn hạn.", "Chi phí bán hàng."],
        pages: [1],
        boxes: [region],
        active,
        onPlaced,
      }}
    />
  );
}

it("reports the citations of a PDF as marked only once their region is drawn on the opened original", async () => {
  const onPlaced = vi.fn();
  render(preview(onPlaced));

  await waitFor(() => expect(onPlaced).toHaveBeenLastCalledWith(["exact", "exact"]));
  // Nothing is claimed before the page is drawn: every report says what was drawn.
  expect(onPlaced.mock.calls.every(([found]) => found.length === 2)).toBe(true);
});

it("marks none of the citations of a PDF whose original cannot be opened", async () => {
  pdf.opens = false;
  const onPlaced = vi.fn();
  const view = render(preview(onPlaced));

  await waitFor(() => expect(onPlaced).toHaveBeenLastCalledWith(["none", "none"]));
  expect(onPlaced).not.toHaveBeenCalledWith(expect.arrayContaining(["exact"]));
  expect(view.getByRole("alert")).toHaveTextContent("Không mở được bản PDF gốc");
});

it("marks no citation whose recorded region lies on no page of the opened original", async () => {
  const onPlaced = vi.fn();
  render(
    <FilePreview
      content={{ kind: "pdf", file: new Blob(["%PDF-"], { type: "application/pdf" }) }}
      filename="bao-cao.pdf"
      download="/api/search/documents/1/original"
      citations={{
        texts: ["Một đoạn ở trang không có."],
        pages: [7],
        boxes: [{ ...region, page: 7 }],
        onPlaced,
      }}
    />,
  );

  await waitFor(() => expect(onPlaced).toHaveBeenLastCalledWith(["none"]));
});

it("reports a citation as near when its page has text but none of the question, so its region is only outlined", async () => {
  // The page's one line lies far below the cited region and does not hold the question.
  pdf.items = [
    { str: "Tổng cộng tài sản", transform: [12, 0, 0, 12, 60, 100], width: 120, fontName: "f" },
  ];
  const onPlaced = vi.fn();
  render(
    <FilePreview
      content={{ kind: "pdf", file: new Blob(["%PDF-"], { type: "application/pdf" }) }}
      filename="bao-cao.pdf"
      download="/api/search/documents/1/original"
      citations={{
        texts: ["Phải trả người bán ngắn hạn."],
        pages: [1],
        boxes: [region],
        terms: { phrase: "người bán", words: ["người", "bán"] },
        onPlaced,
      }}
    />,
  );

  await waitFor(() => expect(onPlaced).toHaveBeenLastCalledWith(["approximate"]));
  expect(onPlaced).not.toHaveBeenCalledWith(["exact"]);
});
