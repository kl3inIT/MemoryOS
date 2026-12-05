import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { useEffect, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { i18n } from "@/i18n/index";
import { FilePreview } from "@/features/preview/file-preview";
import type { PdfHighlight } from "@/features/preview/geometry/pdf-pages";
import type { MatchKind } from "@/features/preview/matching/preview-highlight";
import type { ScanLine } from "@/features/preview/scan-marks/scan-line-marks";

// jsdom runs neither pdf.js nor its worker, so the document and its pages stand in for them: the document opens with
// two pages, or fails to open however it is read, and each page loads at 600 × 800 and is drawn at once.
const pdf = vi.hoisted(() => ({
  opens: true,
  items: [] as unknown[],
  // Pages that are loaded but not drawn yet, by page: called to draw one.
  held: undefined as Map<number, () => void> | undefined,
  // Settled before a page's text is answered.
  textRead: undefined as Promise<void> | undefined,
}));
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
    pageNumber,
    onLoadSuccess,
    onRenderSuccess,
  }: {
    pageNumber: number;
    onLoadSuccess?: (page: unknown) => void;
    onRenderSuccess?: () => void;
  }) => {
    useEffect(() => {
      onLoadSuccess?.({
        view: [0, 0, 600, 800],
        rotate: 0,
        getTextContent: async () => {
          await pdf.textRead;
          return { items: pdf.items, styles: {} };
        },
        getViewport: () => ({ transform: [1, 0, 0, -1, 0, 800], width: 600 }),
      });
      if (pdf.held) pdf.held.set(pageNumber, () => onRenderSuccess?.());
      else onRenderSuccess?.();
    }, [pageNumber, onLoadSuccess, onRenderSuccess]);
    return <canvas />;
  },
  pdfjs: { version: "0", PDFDataRangeTransport: class {} },
}));
vi.mock("@/features/preview/readers/pdf/loading/pdf-reader-worker", () => ({
  useReaderWorker: () => ({}),
}));
// jsdom draws no pixels: what a block's canvas would be read as, one stroke a line, is given here.
const ink = vi.hoisted(() => ({ strokes: undefined as [number, number][][] | undefined }));
vi.mock("@/features/preview/scan-marks/ink-outline", () => ({
  placedInkLines: () => ink.strokes,
  placedWordSpans: () => undefined,
}));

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
  pdf.held = undefined;
  pdf.textRead = undefined;
  ink.strokes = undefined;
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
  vi.restoreAllMocks();
});

/** What the reader is scrolled to, in order. */
function watchScroll() {
  const scrolled: Element[] = [];
  for (const prototype of [HTMLElement.prototype, SVGElement.prototype])
    vi.spyOn(prototype, "scrollIntoView").mockImplementation(function (this: Element) {
      scrolled.push(this);
    });
  return scrolled;
}

const file = new Blob(["%PDF-"], { type: "application/pdf" });

function preview(onPlaced: (found: readonly string[]) => void, active = 0) {
  return (
    <FilePreview
      content={{ kind: "pdf", file }}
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

it("reports a PDF citation as marked only once its region is drawn, and one not read yet as not viewed", async () => {
  pdf.held = new Map();
  const onPlaced = vi.fn();
  const view = render(preview(onPlaced));

  // The page has loaded and is not drawn: nothing is said of either citation.
  await waitFor(() => expect(pdf.held?.has(1)).toBe(true));
  expect(onPlaced).not.toHaveBeenCalled();

  act(() => pdf.held?.get(1)?.());
  await waitFor(() => expect(onPlaced).toHaveBeenLastCalledWith(["exact", "unread"]));
  expect(onPlaced).not.toHaveBeenCalledWith(["exact", "exact"]);

  // Reading the second draws it; the first keeps what its own drawing was found to be.
  view.rerender(preview(onPlaced, 1));
  await waitFor(() => expect(onPlaced).toHaveBeenLastCalledWith(["exact", "exact"]));
});

it("waits for the first page that holds a region when the first cited page holds none", async () => {
  const onPlaced = vi.fn();
  render(
    <FilePreview
      content={{ kind: "pdf", file: new Blob(["%PDF-"], { type: "application/pdf" }) }}
      filename="bao-cao.pdf"
      download="/api/search/documents/1/original"
      citations={{
        texts: ["Một đoạn nối sang trang sau."],
        pages: [1, 2],
        boxes: [{ ...region, page: 2 }],
        onPlaced,
      }}
    />,
  );

  // Page 1 is drawn and holds no region of the citation; page 2 has not been reached, so it is not "not found".
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  expect(onPlaced).not.toHaveBeenCalledWith(["none"]);
  expect(onPlaced).not.toHaveBeenCalledWith(["exact"]);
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

it("says the words are not located when its page has text but none of the question, so its region is only outlined", async () => {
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

  await waitFor(() => expect(onPlaced).toHaveBeenLastCalledWith(["unmatched"]));
  expect(onPlaced).not.toHaveBeenCalledWith(["exact"]);
});

describe("a region of a page whose text holds the question", () => {
  // Two lines of the region; the question lies in the second.
  const lineAt = (str: string, baseline: number) => ({
    str,
    transform: [12, 0, 0, 12, 62, baseline],
    width: str.length * 6,
    fontName: "f",
    hasEOL: true,
  });
  const show = () =>
    render(
      <FilePreview
        content={{ kind: "pdf", file }}
        filename="bao-cao.pdf"
        download="/api/search/documents/1/original"
        citations={{
          texts: ["Nợ ngắn hạn. Phải trả người bán."],
          pages: [1],
          boxes: [region],
          kinds: ["exact"],
          terms: { phrase: "người bán", words: ["người", "bán"] },
        }}
      />,
    );
  const marks = (container: Element) =>
    container.querySelectorAll('[data-slot="pdf-citation-mark"]');

  beforeEach(() => {
    pdf.items = [lineAt("Nợ ngắn hạn.", 685), lineAt("Phải trả người bán.", 650)];
  });

  it("marks the sentence faintly, in a layer of its own, and draws nothing of the region itself", async () => {
    const { container } = show();
    await waitFor(() => expect(marks(container)).toHaveLength(1));
    const focus = container.querySelector('[data-slot="pdf-citation-focus"]');
    expect(focus?.parentElement?.className).toContain("opacity-25");
    expect(focus?.parentElement?.className).not.toContain("opacity-55");
    expect(marks(container)[0]?.parentElement?.className).not.toContain("opacity");
    const drawn = container.querySelector('[data-slot="pdf-citation-box"]');
    expect(drawn).toHaveAttribute("data-variant", "hidden");
    expect(drawn).toBeEmptyDOMElement();
    expect(container.querySelector('[data-variant="bar"]')).toBeNull();
  });

  it("opens at the first marked word, not at the head of the region", async () => {
    const scrolled = watchScroll();
    const { container } = show();
    await waitFor(() => expect(marks(container)).toHaveLength(1));
    await waitFor(() => expect(scrolled.at(-1)).toBe(marks(container)[0]));
  });

  it("leaves a reader who scrolled away where they are when the words are found", async () => {
    let read = () => {};
    pdf.textRead = new Promise((resolve) => {
      read = resolve;
    });
    const scrolled = watchScroll();
    const { container } = show();
    await waitFor(() =>
      expect(scrolled.at(-1)).toBe(container.querySelector('[data-slot="pdf-citation-box"]')),
    );
    const before = scrolled.length;
    fireEvent.wheel(container.querySelector('[data-slot="preview-canvas"]')!);
    read();
    await waitFor(() => expect(marks(container)).toHaveLength(1));
    expect(scrolled).toHaveLength(before);
  });
});

describe("a scan's passage of three blocks on two pages", () => {
  // Blocks A (page 1) and B and C (page 2), 60 points high; the OCR located two lines in each.
  const top = { A: 100, B: 100, C: 300 };
  type Name = keyof typeof top;
  const pageOf = (name: Name) => (name === "A" ? 1 : 2);
  const block = (name: Name, outlined: boolean): PdfHighlight => ({
    page: pageOf(name),
    left: 60,
    top: top[name],
    right: 540,
    bottom: top[name] + 60,
    origin: "TOPLEFT",
    ...(outlined
      ? {
          outline: [
            [60, top[name]],
            [540, top[name] + 2],
            [540, top[name] + 60],
            [60, top[name] + 58],
          ] as const,
        }
      : {}),
  });
  const lineAt = (name: Name, row: number, text: string): ScanLine => ({
    page: pageOf(name),
    text,
    origin: "TOPLEFT",
    points: [
      [62, top[name] + row * 30 + 4],
      [538, top[name] + row * 30 + 4],
      [538, top[name] + row * 30 + 26],
      [62, top[name] + row * 30 + 26],
    ],
  });
  // One stroke along each of a block's two lines, as fractions of the block.
  const strokes = [0, 0.5].map((from): [number, number][] => [
    [0.01, from + 0.1],
    [0.99, from + 0.1],
    [0.99, from + 0.4],
    [0.01, from + 0.4],
  ]);
  const lines = [
    lineAt("A", 0, "5. Hai bên thống nhất về nguyên tắc."),
    lineAt("A", 1, "Công ty thông báo bằng văn bản."),
    lineAt("B", 0, "Trong thời hạn 06 tháng được chấp thuận về"),
    lineAt("B", 1, "nguyên tắc, hai bên ký hợp đồng."),
    lineAt("C", 0, "6. Công ty chịu trách nhiệm"),
    lineAt("C", 1, "trước pháp luật."),
  ];

  beforeEach(() => {
    // Every page is near the viewport, so the second is drawn once the first is.
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        tell: (entries: unknown[]) => void;
        constructor(tell: (entries: unknown[]) => void) {
          this.tell = tell;
        }
        observe(target: Element) {
          this.tell([{ target, isIntersecting: true, intersectionRatio: 0 }]);
        }
        unobserve() {}
        disconnect() {}
      },
    );
  });

  function show(
    question: string,
    {
      outlined = false,
      kind,
      located = lines,
      linesPending = false,
    }: {
      outlined?: boolean;
      kind?: MatchKind;
      located?: readonly ScanLine[];
      linesPending?: boolean;
    } = {},
  ) {
    const onPlaced = vi.fn<(found: readonly string[]) => void>();
    const view = render(
      <FilePreview
        content={{ kind: "pdf", file }}
        filename="bien-ban.pdf"
        download="/api/search/documents/1/original"
        citations={{
          texts: ["5. Hai bên thống nhất về nguyên tắc."],
          pages: [1, 2],
          boxes: [block("A", outlined), block("B", outlined), block("C", outlined)],
          lines: located,
          linesPending,
          kinds: [kind],
          terms: question ? { phrase: question, words: question.split(" ") } : undefined,
          onPlaced,
        }}
      />,
    );
    const { container } = view;
    const regions = () => [
      ...container.querySelectorAll<HTMLElement>('[data-slot="pdf-citation-box"]'),
    ];
    return {
      view,
      onPlaced,
      regions,
      /** The region drawn for a block, told apart by its page and its place on it. */
      region: (name: Name) =>
        regions().find(
          (one) =>
            one.closest("[data-page]")?.getAttribute("data-page") === String(pageOf(name)) &&
            // Blocks B and C lie 100 and 300 points down a page drawn 0.6 pixels to the point.
            parseFloat(one.style.top) < 120 === (name !== "C"),
        ),
      filled: () => [
        ...container.querySelectorAll(
          '[data-slot="pdf-citation-box"].bg-pdf-highlight, [data-slot="pdf-citation-box"] .fill-pdf-highlight',
        ),
      ],
    };
  }

  const bands = (region: HTMLElement | undefined) => region?.querySelectorAll("polygon[data-band]");
  const phrases = (region: HTMLElement | undefined) =>
    region?.querySelectorAll('[data-mark="whole"]');
  /** The strokes are read, and the pages after the first drawn, after the paint. */
  const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 60)));

  it.each([
    ["an outline whose strokes were read", true, true],
    ["an outline whose strokes were not read", true, false],
    ["no outline", false, false],
  ])(
    "marks only the lines that hold the question, and draws nothing of a block holding none: %s",
    async (_, outlined, read) => {
      ink.strokes = read ? strokes : undefined;
      const { region, regions, filled, onPlaced } = show("về nguyên tắc", {
        outlined,
        kind: "exact",
      });

      await waitFor(() => expect(regions()).toHaveLength(3));
      await waitFor(() => expect(onPlaced).toHaveBeenLastCalledWith(["exact"]));
      await settle();
      for (const name of ["A", "B"] as const)
        expect(region(name)?.querySelector("g[data-faint] polygon[data-band]")).not.toBeNull();
      // Block A: the first line alone, with the phrase over it.
      expect(bands(region("A"))).toHaveLength(1);
      expect(phrases(region("A"))).toHaveLength(1);
      // Block B: the phrase is broken over its two lines, so each has its part.
      expect(bands(region("B"))).toHaveLength(2);
      expect(phrases(region("B"))).toHaveLength(2);
      // Block C holds none of it: it only keeps its place.
      expect(region("C")).toHaveAttribute("data-variant", "hidden");
      expect(region("C")).toBeEmptyDOMElement();
      expect(filled()).toHaveLength(3);
    },
  );

  it("opens at the first marked word, on whichever page of the citation holds one", async () => {
    const scrolled = watchScroll();
    const { container } = show("hợp đồng", { kind: "exact" }).view;
    await waitFor(() => expect(scrolled.at(-1)).toHaveAttribute("data-mark", "whole"));
    expect(scrolled.at(-1)).toBe(container.querySelector('[data-page="2"] [data-mark]'));
  });

  it.each([true, false])(
    "fills nothing and says the words are not located when no line holds any of them (outlines: %s)",
    async (outlined) => {
      ink.strokes = strokes;
      const { regions, filled, onPlaced } = show("đặt cọc", { outlined, kind: "partial" });

      await waitFor(() => expect(regions()).toHaveLength(3));
      await waitFor(() => expect(onPlaced).toHaveBeenLastCalledWith(["unmatched"]));
      await settle();
      for (const region of regions()) expect(region).toHaveAttribute("data-variant", "outline");
      expect(filled()).toHaveLength(0);
      expect(onPlaced).not.toHaveBeenCalledWith(["exact"]);
    },
  );

  it("waits for the OCR's lines before saying what became of the citation", async () => {
    const { regions, filled, onPlaced } = show("về nguyên tắc", {
      kind: "exact",
      located: [],
      linesPending: true,
    });

    await waitFor(() => expect(regions()).toHaveLength(3));
    await settle();
    for (const region of regions()) expect(region).toHaveAttribute("data-variant", "hidden");
    expect(filled()).toHaveLength(0);
    expect(onPlaced).not.toHaveBeenCalled();
  });

  it("fills nothing and says the words are not located when the OCR located no line", async () => {
    const { regions, filled, onPlaced } = show("về nguyên tắc", { kind: "exact", located: [] });

    await waitFor(() => expect(regions()).toHaveLength(3));
    await waitFor(() => expect(onPlaced).toHaveBeenLastCalledWith(["unmatched"]));
    for (const region of regions()) expect(region).toHaveAttribute("data-variant", "outline");
    expect(filled()).toHaveLength(0);
    expect(onPlaced).not.toHaveBeenCalledWith(["exact"]);
  });

  it.each(["none", "title"] as const)(
    "only outlines a passage that holds none of the question (%s), and never says it is marked",
    async (kind) => {
      const { regions, filled, onPlaced } = show("đặt cọc", { kind });

      await waitFor(() => expect(regions()).toHaveLength(3));
      await waitFor(() => expect(onPlaced).toHaveBeenLastCalledWith(["outlined"]));
      for (const region of regions()) expect(region).toHaveAttribute("data-variant", "outline");
      expect(filled()).toHaveLength(0);
      expect(onPlaced).not.toHaveBeenCalledWith(["exact"]);
    },
  );

  it("fills the recorded blocks when no question was asked, as Chat cites them", async () => {
    const { regions, filled, onPlaced } = show("");
    await waitFor(() => expect(regions()).toHaveLength(3));
    await waitFor(() => expect(onPlaced).toHaveBeenLastCalledWith(["exact"]));
    expect(filled()).toHaveLength(3);
  });

  it("marks the lines of a page whose own text holds none of the question", async () => {
    // A scan's page may carry a text layer read wrongly, or a header typed over the picture.
    pdf.items = [{ str: "Bi3n b4n", transform: [12, 0, 0, 12, 70, 690], width: 60, fontName: "f" }];
    const { region, onPlaced } = show("về nguyên tắc", { kind: "exact" });
    await waitFor(() => expect(onPlaced).toHaveBeenLastCalledWith(["exact"]));
    await waitFor(() => expect(phrases(region("A"))).toHaveLength(1));
  });
});

it("does not fill a region whose own text holds none of the question", async () => {
  pdf.items = [
    {
      str: "Tổng cộng tài sản ngắn hạn",
      transform: [12, 0, 0, 12, 62, 660],
      width: 240,
      fontName: "f",
    },
  ];
  const onPlaced = vi.fn();
  const { container } = render(
    <FilePreview
      content={{ kind: "pdf", file }}
      filename="bao-cao.pdf"
      download="/api/search/documents/1/original"
      citations={{
        texts: ["Phải trả người bán ngắn hạn."],
        pages: [1],
        boxes: [region],
        kinds: ["partial"],
        terms: { phrase: "người bán", words: ["người", "bán"] },
        onPlaced,
      }}
    />,
  );

  await waitFor(() => expect(onPlaced).toHaveBeenLastCalledWith(["unmatched"]));
  const drawn = container.querySelector('[data-slot="pdf-citation-box"]');
  expect(drawn).toHaveAttribute("data-variant", "outline");
  expect(drawn?.className).not.toContain("bg-pdf-highlight");
});

describe("a PDF opened with no cited page, read on its second page", () => {
  /** Opens the two-page PDF and reports page 2 as the one in view, as scrolling there would. */
  async function onPageTwo(uncited?: boolean) {
    const observers: IntersectionObserverCallback[] = [];
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(callback: IntersectionObserverCallback) {
          observers.push(callback);
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    const view = render(
      <FilePreview
        content={{ kind: "pdf", file }}
        filename="bao-cao.pdf"
        download="/api/search/documents/1/original"
        citations={{ texts: [], ...(uncited === undefined ? {} : { uncited }) }}
      />,
    );
    const second = await waitFor(() => {
      const page = view.container.querySelector<HTMLElement>(
        '[data-slot="pdf-page"][data-page="2"]',
      );
      expect(page).not.toBeNull();
      return page!;
    });
    await waitFor(() => expect(observers.length).toBeGreaterThan(0));
    act(() => {
      for (const callback of observers)
        callback(
          [
            {
              target: second,
              isIntersecting: true,
              intersectionRatio: 1,
            } as unknown as IntersectionObserverEntry,
          ],
          {} as IntersectionObserver,
        );
    });
    return view;
  }

  it("keeps the way back to page 1 for Search, a /search?doc= link and the Library, as before #1011", async () => {
    const view = await onPageTwo();
    expect(await view.findByRole("button", { name: "Về đoạn trích dẫn" })).toBeVisible();
  });

  it("offers no way back to a cited page a Chat document citation does not have (#1011)", async () => {
    const view = await onPageTwo(true);
    await waitFor(() => expect(view.getByRole("spinbutton", { name: "Số trang" })).toHaveValue(2));
    expect(view.queryByRole("button", { name: "Về đoạn trích dẫn" })).toBeNull();
  });
});
