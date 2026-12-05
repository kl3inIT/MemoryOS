import { act, cleanup, render, waitFor } from "@testing-library/react";
import { useEffect, useRef, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { i18n } from "@/i18n/index";
import { FilePreview } from "@/features/preview/file-preview";

/*
 * A PDF citation that recorded its page and no region is found in that page's text. jsdom runs neither pdf.js nor its
 * worker, so a document stands in for them: each opening of the original is a document of its own, whose pages carry
 * one line of text, "Requests need manager approval.", and are drawn at once unless told to fail.
 */
const pdf = vi.hoisted(() => ({
  /** Documents opened so far. */
  opened: 0,
  /** The first document's text never arrives, as when a range read under it failed. */
  stalled: false,
  /** The first document's text arrives only when these are called, and holds no line then. */
  late: undefined as (() => void)[] | undefined,
  /** Every page's canvas fails to draw. */
  unrendered: false,
  /** The range read's failure, which makes the reader read the original whole. */
  fail: undefined as (() => void) | undefined,
}));
vi.mock("react-pdf", () => {
  const line = {
    str: "Requests need manager approval.",
    transform: [11, 0, 0, 11, 72, 700],
    width: 31 * 5.5,
    fontName: "F1",
    hasEOL: true,
  };
  const page = (document: number) => ({
    view: [0, 0, 600, 800],
    rotate: 0,
    getViewport: ({ scale }: { scale: number }) => ({
      transform: [scale, 0, 0, -scale, 0, 800 * scale],
      width: 600 * scale,
      height: 800 * scale,
    }),
    getTextContent: () => {
      const styles = { F1: { fontFamily: "serif", ascent: 0.8 } };
      if (document === 1 && pdf.stalled) return new Promise<never>(() => {});
      const late = pdf.late;
      if (document === 1 && late)
        return new Promise((resolve) => late.push(() => resolve({ items: [], styles })));
      return Promise.resolve({ items: [line], styles });
    },
  });
  return {
    Document: ({
      children,
      onLoadError,
      onLoadSuccess,
    }: {
      children?: ReactNode;
      onLoadError?: (failure: Error) => void;
      onLoadSuccess?: (document: object) => void;
    }) => {
      const opening = useRef(0);
      if (!opening.current) opening.current = ++pdf.opened;
      useEffect(() => {
        const document = opening.current;
        if (document === 1) pdf.fail = () => onLoadError?.(new Error("HTTP 500 on a range"));
        onLoadSuccess?.({ numPages: 2, getPage: async () => page(document) });
      }, [onLoadError, onLoadSuccess]);
      return children;
    },
    Page: ({
      onLoadSuccess,
      onRenderSuccess,
      onRenderError,
    }: {
      onLoadSuccess?: (page: unknown) => void;
      onRenderSuccess?: () => void;
      onRenderError?: (failure: Error) => void;
    }) => {
      useEffect(() => {
        onLoadSuccess?.(page(pdf.opened));
        if (pdf.unrendered) onRenderError?.(new Error("canvas"));
        else onRenderSuccess?.();
      }, [onLoadSuccess, onRenderSuccess, onRenderError]);
      return <canvas />;
    },
    pdfjs: { version: "0", PDFDataRangeTransport: class {} },
  };
});
vi.mock("@/features/preview/readers/pdf/loading/pdf-reader-worker", () => ({
  useReaderWorker: () => ({}),
}));

const file = new Blob(["%PDF-"], { type: "application/pdf" });

/** The original with one citation, recorded on page 1 with no region. */
function preview(
  onPlaced: (found: readonly string[]) => void,
  text = "Requests need manager approval.",
  pending?: boolean,
) {
  return (
    <FilePreview
      content={{ kind: "pdf", file }}
      filename="handbook.pdf"
      download="/api/search/documents/1/original"
      citations={{
        texts: [text],
        pending: pending === undefined ? undefined : [pending],
        pages: [1],
        boxes: [],
        onPlaced,
      }}
    />
  );
}

const drawnRegions = () => document.querySelectorAll('[data-slot="pdf-citation-box"]').length;

beforeEach(async () => {
  await i18n.changeLanguage("vi");
  pdf.opened = 0;
  pdf.stalled = false;
  pdf.late = undefined;
  pdf.unrendered = false;
  pdf.fail = undefined;
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("places the passage from its page's text, approximately", async () => {
  const onPlaced = vi.fn();
  render(preview(onPlaced));
  await waitFor(() => expect(onPlaced).toHaveBeenLastCalledWith(["approximate"]));
  expect(drawnRegions()).toBeGreaterThan(0);
});

it("reads the page's text again from the whole original when a range read fails while it is read", async () => {
  pdf.stalled = true;
  const onPlaced = vi.fn();
  render(preview(onPlaced));
  // The text of the first opening never arrives; its range read then fails and the original is read whole.
  await waitFor(() => expect(pdf.fail).toBeDefined());
  act(() => pdf.fail?.());
  await waitFor(() => expect(pdf.opened).toBe(2));
  await waitFor(() => expect(onPlaced).toHaveBeenLastCalledWith(["approximate"]));
  expect(drawnRegions()).toBeGreaterThan(0);
});

it("keeps the whole read's text when the failed opening's text arrives after it", async () => {
  pdf.late = [];
  const onPlaced = vi.fn();
  render(preview(onPlaced));
  await waitFor(() => expect(pdf.late?.length).toBeGreaterThan(0));
  act(() => pdf.fail?.());
  await waitFor(() => expect(onPlaced).toHaveBeenLastCalledWith(["approximate"]));
  // The first opening's text, which holds no line, arrives last; it belongs to an opening that was replaced.
  await act(async () => {
    for (const settle of pdf.late ?? []) settle();
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
  expect(onPlaced).toHaveBeenLastCalledWith(["approximate"]);
  expect(drawnRegions()).toBeGreaterThan(0);
});

it("ends the read when the passage's text could not be read, drawing nothing", async () => {
  const onPlaced = vi.fn();
  const view = render(preview(onPlaced, "", true));
  // While the passage is on its way, nothing is said of it.
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(onPlaced).not.toHaveBeenCalled();
  // The passages could not be read (a 503, a 404): the citation is placed nowhere.
  view.rerender(preview(onPlaced, "", false));
  await waitFor(() => expect(onPlaced).toHaveBeenLastCalledWith(["none"]));
  expect(drawnRegions()).toBe(0);
});

it("draws nothing on a page whose canvas could not be drawn, as it reports", async () => {
  pdf.unrendered = true;
  const onPlaced = vi.fn();
  render(preview(onPlaced));
  await waitFor(() => expect(onPlaced).toHaveBeenLastCalledWith(["none"]));
  // The page's text was read and holds the passage; its page is broken, so no region of it is drawn.
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(drawnRegions()).toBe(0);
});
