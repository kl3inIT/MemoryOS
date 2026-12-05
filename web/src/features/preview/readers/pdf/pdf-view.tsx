import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Document, Page, pdfjs } from "react-pdf";
import { Button } from "@/components/ui/button";
import { useAppTranslation } from "@/i18n/use-app-translation";
import { cn } from "@/lib/utils";
import { PreviewCanvas, PreviewSkeleton } from "@/features/preview/surface/preview-surface";
import {
  PageField,
  PreviewToolbar,
  ToolbarGroup,
  ZoomControl,
} from "@/features/preview/surface/preview-toolbar";
import {
  formatPages,
  mostVisiblePage,
  nearestPage,
  pageHeight,
  pagesToRender,
  pdfBoxRect,
  type PdfHighlight,
  type PdfPageView,
  type PlacedOutline,
} from "@/features/preview/geometry/pdf-pages";
import { CitationRegion } from "@/features/preview/scan-marks/citation-region";
import { HighlightLegend } from "@/features/preview/legend/highlight-legend";
import { measurePrinted, measureText } from "@/features/preview/geometry/measure-text";
import { placedInkLines, placedWordSpans } from "@/features/preview/scan-marks/ink-outline";
import {
  locatePdfPassage,
  markPdfPage,
  markPdfRegions,
  placeTextItems,
  type PageText,
  type PdfMarks,
  type Rect,
} from "./pdf-text-marks";
import type { CitationConfidence } from "@/features/preview/paint/citation-highlight";
import {
  wordsExpected,
  type MatchKind,
  type QueryTerms,
} from "@/features/preview/matching/preview-highlight";
import {
  lineMarks,
  linesInBox,
  markedLinesOf,
  narrowRegion,
  wordCount,
  type NarrowedRegion,
  type ScanLine,
} from "@/features/preview/scan-marks/scan-line-marks";
import { BLOCK } from "@/features/preview/readers/pdf/loading/pdf-range-plan";
import {
  openPdfOriginal,
  PdfReading,
} from "@/features/preview/readers/pdf/loading/pdf-range-source";
import { useReaderWorker } from "@/features/preview/readers/pdf/loading/pdf-reader-worker";

// A same-origin original is read by HTTP range through `PdfReading`, which answers the blocks pdf.js asks for.
// Image decoders (JBIG2, JPEG 2000) for scanned originals, copied from pdfjs-dist by vite.config.ts. The CSP does not
// allow WebAssembly, so pdf.js uses their JavaScript fallbacks.
const wasmUrl = `/assets/pdfjs-${pdfjs.version}/`;

/** A recorded box's own coordinates, which name it whatever the zoom. */
const boxKey = (box: PdfHighlight) =>
  `${box.page}:${box.left}:${box.top}:${box.right}:${box.bottom}`;
const RANGE_OPTIONS = {
  disableStream: true,
  disableAutoFetch: true,
  rangeChunkSize: BLOCK,
  wasmUrl,
};
// When range loading fails, one whole read, as before range support; the failure is reported.
const WHOLE_OPTIONS = { disableRange: true, wasmUrl };
// Multiples of the fit-to-width size: a Letter page in a 400px panel needs 2–3× for body text.
const ZOOM_STEPS = [1, 1.5, 2, 3] as const;
/** Shared so a document without located lines does not mark its regions again on every render. */
const NO_LINES: readonly ScanLine[] = [];

/** What the reader needs of a pdf.js page to place its text; react-pdf hands it over once the page loads. */
type TextPage = {
  getTextContent: () => Promise<{ items: unknown[]; styles: Record<string, object> }>;
  getViewport: (parameters: { scale: number }) => {
    transform: number[];
    width: number;
    height: number;
  };
};

/** What the reader needs of a pdf.js document to read the text of a page it has not drawn. */
type TextDocument = { getPage: (pageNumber: number) => Promise<TextPage> };

/** No regions: shared, so a citation without any does not draw again on every render. */
const NO_BOXES: readonly PdfHighlight[] = [];

/**
 * Where a page's cited regions look for the question: not yet, while the page's text or the OCR's lines are read; in
 * the page's text, which holds it; or in the OCR's lines, when the page's text holds none of it or it has none (a
 * scan).
 */
type PageMarking = { kind: "pending" } | { kind: "text"; marks: PdfMarks } | { kind: "lines" };

/** Hands pdf.js the bytes a `PdfReading` fetched, in the blocks pdf.js asked for. */
class OriginalTransport extends pdfjs.PDFDataRangeTransport {
  readonly #reading: PdfReading;

  constructor(reading: PdfReading) {
    super(reading.length, reading.head());
    this.#reading = reading;
  }

  override requestDataRange(begin: number, end: number) {
    this.#reading.request(begin, end, (bytes) => this.onDataRange(begin, bytes));
  }

  override abort() {
    this.#reading.close();
  }
}

/**
 * What `Document` loads: the file itself, a URL read whole, or a range transport once its original is opened.
 * A URL is opened by range first; a read that fails is told through `onFailure` and the caller reads it whole.
 */
function useOriginal(url: string | Blob, whole: boolean, onFailure: () => void) {
  const [ranged, setRanged] = useState<{ url: string; range: OriginalTransport }>();
  useEffect(() => {
    if (typeof url !== "string" || whole) return undefined;
    let reading: PdfReading | undefined;
    let left = false;
    openPdfOriginal(url).then(
      (held) => {
        if (left) return;
        reading = new PdfReading(url, held, onFailure);
        setRanged({ url, range: new OriginalTransport(reading) });
      },
      () => {
        if (!left) onFailure();
      },
    );
    return () => {
      left = true;
      reading?.close();
    };
  }, [url, whole, onFailure]);
  // A new object per opening: react-pdf releases the document on unmount and never shares it across readers.
  return useMemo(() => {
    if (typeof url !== "string") return url;
    if (whole) return { url };
    return ranged?.url === url ? { range: ranged.range } : undefined;
  }, [url, whole, ranged]);
}

/**
 * Shows the whole authorized original PDF, opened at the first cited page with the cited regions highlighted
 * from extraction provenance. The cited page is drawn first and alone; then the pages near the viewport, and
 * the page rail once those are drawn. Every other page stays a sized placeholder.
 */
export function PdfView({
  url,
  pages,
  boxes: recorded,
  passage,
  terms,
  kind,
  lines = NO_LINES,
  linesPending = false,
  thumbnails = false,
  exact = false,
  steps,
  uncited = false,
  onReady,
  onMarked,
}: {
  /** A same-origin URL, or the file itself: the CSP (connect-src 'self') does not let pdf.js fetch blob: URLs. */
  url: string | Blob;
  pages: readonly number[];
  boxes: readonly PdfHighlight[];
  /**
   * The text of the citation being read and the heading it was read under. When it recorded its pages but no region
   * (`boxes` empty), it is looked for in those pages' own text, and where it is found its lines are drawn as its
   * regions and it is reported `approximate`; a page without text (a scan) gives `none`. An empty text is waited for
   * while `pending`, and is otherwise a text that could not be read: the citation is then placed nowhere (`none`).
   * The text also says what the words of its OCR lines are.
   */
  passage?: { text: string; section?: string; pending?: boolean };
  /**
   * The reader's question. Given one, a cited region is never filled whole: the sentences of it that hold the
   * question are lit with the question marked over them, and a region holding none of it is not drawn.
   */
  terms?: QueryTerms;
  /** How the citation being read answers the question; one that holds none of it is not searched for its words. */
  kind?: MatchKind;
  /**
   * The text lines the OCR located in the cited blocks of a scanned page. With a question, a region of a page whose
   * text layer does not hold it, or that has none, has the question marked in the lines that do.
   */
  lines?: readonly ScanLine[];
  /** Those lines are still being read, so a page without text of its own cannot tell yet. */
  linesPending?: boolean;
  /** A page rail beside the document, for a reader wide enough to hold one. */
  thumbnails?: boolean;
  /**
   * A passage looked for in its pages' text is drawn only where that text holds it once, and is then reported
   * `exact` (#1006: verified evidence draws nothing it is not sure of).
   */
  exact?: boolean;
  /** Opened with no citation on purpose (a Chat document citation, #1011): no way back to a cited page. */
  uncited?: boolean;
  /** A group for the toolbar that steps between cited passages; the caller moves `pages` and `boxes`. */
  steps?: ReactNode;
  /** Called once the page it opens at is drawn, so a caller can swap it in without a blank frame. */
  onReady?: () => void;
  /**
   * What became of the citation being read, once it is known, and whether the original opened at all: `exact` when
   * a region of it was drawn on the first page that holds one and, with a question, words of it were located in one of
   * its regions; `unmatched` when none were and `outlined` when the citation holds none, so its regions are only
   * outlined; and `none` when the original or that page could not be drawn, or no region could be placed on it. Not
   * called while the original, the page's text or the OCR's lines are being read or that page has not been drawn.
   */
  onMarked?: (found: CitationConfidence, opened: boolean) => void;
}) {
  const ui = useAppTranslation();
  const container = useRef<HTMLDivElement>(null);
  const [pageCount, setPageCount] = useState<number>();
  // The canvas is only mounted once the document has loaded, so it is measured again then.
  const fitWidth = Math.max(240, useWidth(container, pageCount));
  const [zoom, setZoom] = useState(0);
  const [wholeFile, setWholeFile] = useState(false);
  const scale = ZOOM_STEPS[zoom] ?? 1;
  const renderedWidth = Math.round(fitWidth * scale);
  const [pageViews, setPageViews] = useState<Record<number, PdfPageView>>({});
  const [nearPages, setNearPages] = useState<ReadonlySet<number>>(() => new Set());
  const [visiblePage, setVisiblePage] = useState<number>();
  // Pages whose canvas has been drawn, or could not be: what the reader is no longer waiting for.
  const [drawn, setDrawn] = useState<ReadonlySet<number>>(() => new Set());
  // Pages that could not be loaded or drawn, and whether the original could not be opened even when read whole.
  const [broken, setBroken] = useState<ReadonlySet<number>>(() => new Set());
  const [unopened, setUnopened] = useState(false);
  // The reader scrolled, typed or picked a page, so the cited page no longer goes first.
  const [moved, setMoved] = useState(false);
  // The text of each cited page, read once its page has loaded or, for a passage found in its pages' text, from the
  // document: `null` when it could not be read. What was read, and what is being read, belongs to one opening of the
  // original, which `textOpening` counts.
  const [pageTexts, setPageTexts] = useState<Record<number, PageText | null>>({});
  const loadedDocument = useRef<TextDocument>(undefined);
  const loadedPages = useRef(new Map<number, TextPage>());
  const readingText = useRef(new Set<number>());
  const textOpening = useRef(0);
  // The whole read mounts the document again, pages and canvas with it: what was counted, drawn and read starts over,
  // so the observers and the opening scroll are set up on the new canvas, and a page's text that the failed read held
  // up is read again from the new document.
  const readWhole = useCallback(() => {
    setWholeFile(true);
    setPageCount(undefined);
    setDrawn((known) => (known.size ? new Set() : known));
    setBroken((known) => (known.size ? new Set() : known));
    textOpening.current += 1;
    loadedDocument.current = undefined;
    loadedPages.current = new Map();
    readingText.current = new Set();
    setPageTexts((known) => (Object.keys(known).length ? {} : known));
  }, []);
  const file = useOriginal(url, wholeFile, readWhole);
  const worker = useReaderWorker();
  const options = useMemo(
    () => ({ ...(wholeFile ? WHOLE_OPTIONS : RANGE_OPTIONS), worker }),
    [wholeFile, worker],
  );
  const cited = pages.length ? pages : [1];
  const [firstCited = 1] = cited;
  const anchor = Math.min(firstCited, pageCount ?? firstCited);
  const currentPage = visiblePage ?? anchor;
  const searching = Boolean(terms?.phrase.trim());
  // A citation whose label says it holds none of the question is not searched for its words.
  const sought = searching && wordsExpected(kind) ? terms : undefined;
  const readText = useCallback((pageNumber: number, fromDocument = false) => {
    if (readingText.current.has(pageNumber)) return;
    const opening = textOpening.current;
    const loaded = loadedPages.current.get(pageNumber);
    const page = loaded
      ? Promise.resolve(loaded)
      : fromDocument
        ? loadedDocument.current?.getPage(pageNumber)
        : undefined;
    if (!page) return;
    readingText.current.add(pageNumber);
    page
      .then(async (read): Promise<PageText> => {
        const viewport = read.getViewport({ scale: 1 });
        const content = await read.getTextContent();
        return {
          items: placeTextItems(content.items, content.styles, viewport.transform),
          width: viewport.width,
          height: viewport.height,
        };
      })
      .then(
        (text) => {
          // A text read from an opening that has since been replaced is stale: the new opening reads it again.
          if (opening === textOpening.current)
            setPageTexts((known) => ({ ...known, [pageNumber]: text }));
        },
        () => {
          if (opening === textOpening.current)
            setPageTexts((known) => ({ ...known, [pageNumber]: null }));
        },
      );
  }, []);
  // A citation that recorded its pages and no region is looked for in their text: still being read, not found
  // (`null`), or the regions of the lines it was found in. Undefined for a citation drawn from its regions.
  const fromText = !recorded.length && pages.length > 0 && passage !== undefined;
  const pagesKey = pages.join(",");
  useEffect(() => {
    if (!fromText || !pageCount) return;
    for (const page of pagesKey.split(",").map(Number)) if (page <= pageCount) readText(page, true);
  }, [fromText, pageCount, pagesKey, readText]);
  const passageText = passage?.text;
  const passageSection = passage?.section;
  const passagePending = passage?.pending ?? false;
  const textPlace = useMemo((): "pending" | readonly PdfHighlight[] | null | undefined => {
    if (!fromText) return undefined;
    // A passage whose text is still on its way waits for it; one whose text could not be read is placed nowhere.
    if (!passageText) return passagePending ? "pending" : null;
    if (!pageCount) return "pending";
    const read = pagesKey
      .split(",")
      .map(Number)
      .filter((page) => page <= pageCount)
      .map((page) => ({ page, text: pageTexts[page] }));
    if (read.some(({ text }) => text === undefined)) return "pending";
    return (
      locatePdfPassage(
        read.flatMap(({ page, text }) => (text ? [{ ...text, page }] : [])),
        passageText,
        passageSection,
        measureText,
        exact,
      ) ?? null
    );
  }, [
    fromText,
    pageCount,
    passageText,
    passagePending,
    passageSection,
    pagesKey,
    pageTexts,
    exact,
  ]);
  const boxes = useMemo(
    () =>
      recorded.length ? recorded : textPlace && textPlace !== "pending" ? textPlace : NO_BOXES,
    [recorded, textPlace],
  );
  const figures = useRef(new Map<number, HTMLElement>());
  // A box with an outline is drawn around the ink of its lines once its page's canvas has been drawn and read.
  const [inked, setInked] = useState<Record<string, PlacedOutline[]>>({});
  const viewsNow = useRef(pageViews);
  useEffect(() => {
    viewsNow.current = pageViews;
  });
  const readInk = (pageNumber: number, width: number) => {
    const outlined = boxes.filter((box) => box.page === pageNumber && box.outline);
    if (!outlined.length) return;
    // After the paint: the outline shows at once and the lines replace it.
    setTimeout(() => {
      const view = viewsNow.current[pageNumber];
      const canvas = figures.current.get(pageNumber)?.querySelector("canvas");
      if (!view || !canvas?.width || !canvas.height) return;
      const scale = canvas.width / width;
      const found: Record<string, PlacedOutline[]> = {};
      for (const box of outlined) {
        const rect = pdfBoxRect(box, view, width);
        const lines =
          rect?.outline &&
          placedInkLines(canvas, canvas.width, canvas.height, rect, rect.outline, scale, scale);
        if (lines) found[boxKey(box)] = lines;
      }
      if (Object.keys(found).length) setInked((current) => ({ ...current, ...found }));
    }, 0);
  };
  // Another cited passage may be on a page already loaded, whose text has not been read yet.
  useEffect(() => {
    if (!searching) return;
    for (const box of boxes) readText(box.page);
  }, [searching, boxes, readText]);
  const markings = useMemo(() => {
    const found: Record<number, PageMarking> = {};
    if (!sought) return found;
    for (const pageNumber of new Set(boxes.map((box) => box.page))) {
      const view = pageViews[pageNumber];
      const text = pageTexts[pageNumber];
      if (text === undefined || !view) {
        found[pageNumber] = { kind: "pending" };
        continue;
      }
      const regions = boxes
        .filter((box) => box.page === pageNumber)
        .flatMap((box): Rect[] => {
          const rect = pdfBoxRect(box, view, renderedWidth);
          return rect ? [rect] : [];
        });
      const scale = text ? renderedWidth / text.width : 1;
      // Regions that hold no text of the page send the question to the whole page.
      const marks =
        text &&
        (markPdfRegions(text, regions, scale, sought, measureText) ??
          markPdfPage(text, scale, sought, measureText));
      found[pageNumber] = marks?.marks.length
        ? { kind: "text", marks }
        : linesPending
          ? { kind: "pending" }
          : { kind: "lines" };
    }
    return found;
  }, [sought, boxes, pageViews, pageTexts, renderedWidth, linesPending]);
  const questionLines = useMemo(
    () => lineMarks(lines, sought, passageText),
    [lines, sought, passageText],
  );
  // Words of the question are located in the citation, on whichever of its pages: its other regions, which hold none,
  // are then not drawn.
  const holds = (box: PdfHighlight) => {
    const marking = markings[box.page];
    if (!marking || broken.has(box.page)) return false;
    if (marking.kind === "text") return true;
    const view = pageViews[box.page];
    if (view && !pdfBoxRect(box, view, renderedWidth)) return false;
    return linesInBox(box, lines).some((index) => questionLines.has(index));
  };
  const located = boxes.some(holds);
  // Where each marked line's words lie along it, read from its page's canvas once the page is drawn.
  const [words, setWords] = useState<{
    lines: readonly ScanLine[];
    spans: ReadonlyMap<number, [number, number][] | undefined>;
  }>();
  useEffect(() => {
    if (!questionLines.size) return undefined;
    const timer = setTimeout(() => {
      const spans = new Map<number, [number, number][] | undefined>();
      for (const index of questionLines.keys()) {
        const line = lines[index]!;
        const view = viewsNow.current[line.page];
        const canvas = figures.current.get(line.page)?.querySelector("canvas");
        if (!view || !drawn.has(line.page) || !canvas?.width || !canvas.height) continue;
        const xs = line.points.map(([x]) => x);
        const ys = line.points.map(([, y]) => y);
        const placed = pdfBoxRect(
          {
            page: line.page,
            left: Math.min(...xs),
            top: Math.min(...ys),
            right: Math.max(...xs),
            bottom: Math.max(...ys),
            origin: line.origin,
            ...(line.frame ? { frame: line.frame } : {}),
            outline: line.points,
          },
          view,
          renderedWidth,
        );
        if (!placed?.outline) continue;
        const scale = canvas.width / renderedWidth;
        const quad = placed.outline.map(([x, y]): [number, number] => [
          (placed.left + x * placed.width) * scale,
          (placed.top + y * placed.height) * scale,
        ]);
        spans.set(
          index,
          placedWordSpans(canvas, canvas.width, canvas.height, quad, wordCount(line.text)),
        );
      }
      setWords({ lines, spans });
    }, 0);
    return () => clearTimeout(timer);
  }, [questionLines, lines, drawn, pageViews, renderedWidth]);
  const spans = words?.lines === lines ? words.spans : undefined;
  const firstBox = useRef<Element | null>(null);
  const firstMark = useRef<Element | null>(null);
  // The reader scrolled or went elsewhere since this citation was opened.
  const strayed = useRef(false);
  const currentPageRef = useRef(currentPage);
  const lastWidth = useRef(renderedWidth);
  const anchorView = pageViews[anchor];

  useEffect(() => {
    const root = container.current;
    if (!root || !pageCount) return undefined;
    const pageOf = (entry: IntersectionObserverEntry) =>
      Number((entry.target as HTMLElement).dataset.page);
    const near = new Set<number>();
    const ratios = new Map<number, number>();
    const nearObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) near.add(pageOf(entry));
          else near.delete(pageOf(entry));
        }
        setNearPages((known) => (sameSet(known, near) ? known : new Set(near)));
      },
      { root, rootMargin: "100% 0px" },
    );
    // Any of these is the reader taking over from the opening scroll to the cited page.
    const takeOver = () => {
      strayed.current = true;
      setMoved(true);
    };
    const gestures = ["wheel", "touchmove", "keydown", "pointerdown"] as const;
    for (const gesture of gestures) root.addEventListener(gesture, takeOver, { passive: true });
    const visibleObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.intersectionRatio > 0) ratios.set(pageOf(entry), entry.intersectionRatio);
          else ratios.delete(pageOf(entry));
        }
        const page = mostVisiblePage(ratios);
        if (page) setVisiblePage(page);
      },
      { root, threshold: [0, 0.25, 0.5, 0.75, 1] },
    );
    for (const figure of figures.current.values()) {
      nearObserver.observe(figure);
      visibleObserver.observe(figure);
    }
    return () => {
      nearObserver.disconnect();
      visibleObserver.disconnect();
      for (const gesture of gestures) root.removeEventListener(gesture, takeOver);
    };
  }, [pageCount]);

  useEffect(() => {
    currentPageRef.current = currentPage;
  }, [currentPage]);

  // The first cited region of the anchor page, as a value: it changes only when another passage is cited, so
  // a passage on the page already open is scrolled to as well and a repaint moves no one.
  const region = boxes.find((box) => box.page === anchor);
  const citedRegion = region && `${region.left}:${region.top}:${region.right}:${region.bottom}`;
  // The first page of the citation on which a word of the question is marked, once those before it have been read.
  const markedPage = [...new Set(boxes.map((box) => box.page))]
    .filter((page) => page <= (pageCount ?? 0) && !broken.has(page))
    .sort((first, second) => first - second)
    .find(
      (page) =>
        markings[page]?.kind === "pending" || boxes.some((box) => box.page === page && holds(box)),
    );
  const opensAt =
    markedPage !== undefined && markings[markedPage]?.kind !== "pending" && drawn.has(markedPage)
      ? markedPage
      : undefined;
  useEffect(() => {
    strayed.current = false;
  }, [anchor, citedRegion]);
  // Open at the cited region once its page is measured; a zoom keeps the reader on the page they were reading.
  useEffect(() => {
    if (!pageCount) return;
    const zoomed = lastWidth.current !== renderedWidth;
    lastWidth.current = renderedWidth;
    const page = zoomed ? currentPageRef.current : anchor;
    const mark = firstMark.current;
    const marked = figures.current.get(page)?.contains(mark) ? mark : undefined;
    const target = marked ?? (page === anchor ? firstBox.current : undefined);
    if (target) target.scrollIntoView({ block: "center", inline: "nearest" });
    else figures.current.get(page)?.scrollIntoView({ block: "start", inline: "nearest" });
  }, [pageCount, anchor, anchorView, renderedWidth, citedRegion]);
  // Then at its first marked word, once that is drawn, unless the reader has gone elsewhere since.
  useEffect(() => {
    if (opensAt === undefined || strayed.current) return;
    firstMark.current?.scrollIntoView({ block: "center", inline: "nearest" });
  }, [opensAt, anchor, citedRegion]);

  const goToPage = (page: number) => {
    strayed.current = true;
    setMoved(true);
    figures.current.get(page)?.scrollIntoView({ block: "start", inline: "nearest" });
  };
  const settle = (page: number) =>
    setDrawn((known) => (known.has(page) ? known : new Set(known).add(page)));
  const fail = (page: number) => {
    setBroken((known) => (known.has(page) ? known : new Set(known).add(page)));
    settle(page);
  };

  const returnToCitation = () => {
    const place = firstMark.current ?? firstBox.current;
    const target = place ?? figures.current.get(anchor);
    target?.scrollIntoView({ block: place ? "center" : "start", inline: "nearest" });
  };

  const loadingPages = (
    <PreviewCanvas>
      <PreviewSkeleton width={renderedWidth} />
    </PreviewCanvas>
  );
  const failed = (
    <PreviewCanvas>
      <p
        role="alert"
        className="rounded-xl bg-status-danger-surface p-4 text-status-danger-content"
      >
        {ui("Không mở được bản PDF gốc. Hãy xem đoạn trích.")}
      </p>
    </PreviewCanvas>
  );
  const near = pageCount ? pagesToRender(nearPages, anchor, pageCount) : [];
  // The cited page goes first and alone: its neighbours would share the link and the worker with it.
  const opened = moved || drawn.has(anchor);
  const rendered = new Set(opened ? near : near.filter((page) => page === anchor));
  const idle = opened && near.every((page) => drawn.has(page));
  const fallbackView = anchorView ?? Object.values(pageViews)[0];
  // The citation is drawn once a region of it is placed on a drawn page: the page it opens at, or, when that page
  // holds no region, the first that does, which is drawn when the reader reaches it.
  const regionPages = boxes.map((box) => box.page).filter((page) => page <= (pageCount ?? 0));
  const regionPage = regionPages.includes(anchor) ? anchor : Math.min(...regionPages);
  const regionView = pageViews[regionPage];
  const regionPlaced =
    regionView !== undefined &&
    boxes.some((box) => box.page === regionPage && pdfBoxRect(box, regionView, renderedWidth));
  // A page of the citation that is being drawn may hold the words the others do not.
  const reading = regionPages.some(
    (page) => rendered.has(page) && !broken.has(page) && markings[page]?.kind === "pending",
  );
  const drew: CitationConfidence | undefined = unopened
    ? "none"
    : !pageCount
      ? undefined
      : !regionPages.length
        ? "none"
        : !drawn.has(regionPage)
          ? undefined
          : broken.has(regionPage) || !regionPlaced
            ? "none"
            : !searching || located
              ? "exact"
              : !sought
                ? "outlined"
                : reading
                  ? undefined
                  : "unmatched";
  // A citation found in its pages' text is placed only approximately: nothing recorded where it is. One still looked
  // for is not told yet, and one not found, or on pages without text, was drawn nowhere.
  const found: CitationConfidence | undefined =
    textPlace === "pending" && !unopened
      ? undefined
      : textPlace === null
        ? "none"
        : textPlace && drew === "exact" && !exact
          ? "approximate"
          : drew;
  /** A cited region of a page, as it is drawn there; none when it cannot be placed on the page shown. */
  const placeRegion = (box: PdfHighlight, index: number, view: PdfPageView): PlacedRegion[] => {
    const rect = pdfBoxRect(box, view, renderedWidth);
    if (!rect) return [];
    const { outline, ...style } = rect;
    const region = {
      key: `${box.left}:${box.top}:${index}`,
      style,
      outline,
      anchor: box.page === anchor && index === 0,
    };
    const bands = inked[boxKey(box)];
    if (!searching) return [{ ...region, variant: "fill", lines: bands }];
    const marking = markings[box.page]?.kind;
    const marked =
      marking === "lines" && questionLines.size
        ? markedLinesOf(
            box,
            lines,
            questionLines,
            spans,
            (outlined) => pdfBoxRect(outlined, view, renderedWidth)?.outline,
            measurePrinted,
          )
        : [];
    if (marked.length)
      return [
        { ...region, variant: "fill", ...narrowRegion(bands, marked, rect.width / rect.height) },
      ];
    return [{ ...region, variant: marking === "pending" || located ? "hidden" : "outline" }];
  };
  // Told again for every new callback, which a caller makes for each citation it reads.
  useEffect(() => {
    if (found) onMarked?.(found, !unopened);
  }, [found, unopened, onMarked]);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col" data-highlight-scope="">
      <Document
        key={wholeFile ? "whole" : "range"}
        file={worker ? file : undefined}
        options={options}
        suspense={false}
        loading={loadingPages}
        noData={loadingPages}
        error={wholeFile ? failed : loadingPages}
        onLoadError={wholeFile ? () => setUnopened(true) : readWhole}
        onLoadSuccess={(document) => {
          loadedDocument.current = document;
          setPageCount(document.numPages);
        }}
        className="flex min-h-0 flex-1"
      >
        {thumbnails && pageCount ? (
          <PdfThumbnails total={pageCount} current={currentPage} idle={idle} onGo={goToPage} />
        ) : null}
        <PreviewCanvas ref={container} className="pb-16">
          <div className="flex w-fit min-w-full flex-col gap-5">
            {Array.from({ length: pageCount ?? 0 }, (_, index) => {
              const pageNumber = index + 1;
              const view = pageViews[pageNumber];
              const show = rendered.has(pageNumber);
              return (
                <figure
                  key={pageNumber}
                  ref={(element) => {
                    if (element) figures.current.set(pageNumber, element);
                    else figures.current.delete(pageNumber);
                  }}
                  data-slot="pdf-page"
                  data-page={pageNumber}
                  data-rendered={show || undefined}
                  aria-label={ui("Trang {{pages}}", { pages: pageNumber })}
                  className="mx-auto w-fit"
                >
                  {/* The canvas is always a white sheet, so the highlighter multiplies onto it in both themes. */}
                  <div
                    className="relative isolate bg-surface-document shadow-md ring-1 ring-border-subtle"
                    style={{
                      width: renderedWidth,
                      height: pageHeight(view, renderedWidth, fallbackView),
                    }}
                  >
                    {show ? (
                      <Page
                        pageNumber={pageNumber}
                        width={renderedWidth}
                        loading=""
                        renderTextLayer={false}
                        renderAnnotationLayer={false}
                        onRenderSuccess={() => {
                          settle(pageNumber);
                          readInk(pageNumber, renderedWidth);
                          if (pageNumber === anchor) onReady?.();
                        }}
                        onRenderError={() => fail(pageNumber)}
                        onLoadError={() => fail(pageNumber)}
                        onLoadSuccess={(page) => {
                          loadedPages.current.set(pageNumber, page);
                          if (searching && boxes.some((box) => box.page === pageNumber))
                            readText(pageNumber);
                          setPageViews((current) =>
                            current[pageNumber]
                              ? current
                              : {
                                  ...current,
                                  [pageNumber]: { view: [...page.view], rotate: page.rotate },
                                },
                          );
                        }}
                      />
                    ) : null}
                    {/*
                      One multiplying layer for the whole page. Regions overlap — a passage spanning two
                      lines of a table records a box for each — and multiplying each one onto the last
                      darkens the overlap towards red until the page is unreadable. Painted together and
                      multiplied once, an overlap is the same yellow as a single region.
                    */}
                    {/* A page whose canvas could not be drawn shows no citation, as the rail says. */}
                    {show && view && !broken.has(pageNumber) ? (
                      <PageCitations
                        regions={boxes
                          .filter((box) => box.page === pageNumber)
                          .flatMap((box, index) => placeRegion(box, index, view))}
                        text={textMarks(markings[pageNumber])}
                        anchorRef={firstBox}
                        markRef={pageNumber === opensAt ? firstMark : undefined}
                        label={ui("Vùng được trích dẫn trên trang {{page}}", { page: pageNumber })}
                      />
                    ) : null}
                  </div>
                </figure>
              );
            })}
          </div>
        </PreviewCanvas>
      </Document>
      <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center px-4">
        <PreviewToolbar>
          {pageCount ? (
            <PageField page={currentPage} total={pageCount} onPage={goToPage} />
          ) : (
            <ToolbarGroup>
              <span className="px-1.5 font-secondary-body text-content-muted tabular-nums">
                {ui("Trang {{pages}}", { pages: formatPages(cited) })}
              </span>
            </ToolbarGroup>
          )}
          {/* A Chat document citation, opened with no cited page since #1011, has nothing to return to. */}
          {pageCount && !uncited && !cited.includes(currentPage) ? (
            <ToolbarGroup>
              <Button size="sm" prominence="internal" onClick={returnToCitation}>
                {ui("Về đoạn trích dẫn")}
              </Button>
            </ToolbarGroup>
          ) : null}
          {steps}
          <ZoomControl
            label={zoom === 0 ? ui("Vừa khung") : ui("{{percent}}%", { percent: scale * 100 })}
            onOut={() => setZoom((value) => Math.max(0, value - 1))}
            onIn={() => setZoom((value) => Math.min(ZOOM_STEPS.length - 1, value + 1))}
            outDisabled={zoom === 0}
            inDisabled={zoom === ZOOM_STEPS.length - 1}
          />
          {boxes.length ? (
            <ToolbarGroup>
              <HighlightLegend searched={searching} surface="region" />
            </ToolbarGroup>
          ) : null}
        </PreviewToolbar>
      </div>
    </div>
  );
}

const THUMBNAIL_WIDTH = 96;

/**
 * The page rail: every page as a button. A thumbnail is a whole page to pdf.js — its bytes and its decode —
 * so the rail draws one at a time, only for buttons in view, nearest the current page first, and only while
 * the document canvas is `idle`. One that left the rail's surroundings is released.
 */
type PlacedRegion = {
  key: string;
  style: Rect;
  outline?: PlacedOutline;
  variant: "fill" | "hidden" | "outline";
  /** The first region of the page the reader opens at, which the opening scroll centres. */
  anchor: boolean;
} & Partial<NarrowedRegion>;

const textMarks = (marking: PageMarking | undefined) =>
  marking?.kind === "text" ? marking.marks : undefined;

/**
 * One page's cited regions, in the three marks every viewer shares. Without a question they are filled with the light
 * mark as recorded. With one, only what holds the question is: the sentences of the page's text, or the lines of a
 * scan, with the whole question (filled, underlined) and its lone words (underlined) over them; the regions are only
 * outlined when none of its words is located.
 */
function PageCitations({
  regions,
  text,
  anchorRef,
  markRef,
  label,
}: {
  regions: readonly PlacedRegion[];
  text: PdfMarks | undefined;
  anchorRef: React.RefObject<Element | null>;
  /** Takes the page's first mark, on the page the citation is opened at. */
  markRef: React.RefObject<Element | null> | undefined;
  label: string;
}) {
  const firstMarked = regions.find(({ marks }) => marks?.length)?.key;
  const draw = ({ key, anchor, ...region }: PlacedRegion) => (
    <CitationRegion
      key={key}
      regionRef={anchor ? anchorRef : undefined}
      markRef={key === firstMarked ? markRef : undefined}
      slot="pdf-citation-box"
      label={label}
      {...region}
    />
  );
  return (
    <>
      <div className="pointer-events-none absolute inset-0 opacity-55 mix-blend-multiply">
        {regions.filter(({ variant }) => variant === "fill").map(draw)}
      </div>
      {/* The sentences holding the question are faint, so the words stand out of them. */}
      <div className="pointer-events-none absolute inset-0 opacity-25 mix-blend-multiply">
        {text?.focus.map((rect, index) => (
          <span
            key={`focus:${index}`}
            data-slot="pdf-citation-focus"
            className="absolute rounded-sm bg-pdf-highlight"
            style={rect}
          />
        ))}
      </div>
      {/* The marks and a region's outline sit at full strength over the focus. */}
      <div className="pointer-events-none absolute inset-0 mix-blend-multiply">
        {regions.filter(({ variant }) => variant !== "fill").map(draw)}
        {text?.marks.map(({ whole, ...rect }, index) => (
          <span
            key={`mark:${index}`}
            ref={
              index === 0 && markRef
                ? (node) => {
                    markRef.current = node;
                  }
                : undefined
            }
            data-slot="pdf-citation-mark"
            data-whole={whole}
            className={cn(
              "absolute border-b-2 border-pdf-highlight-border",
              whole && "rounded-sm bg-pdf-highlight",
            )}
            style={rect}
          />
        ))}
      </div>
    </>
  );
}

function PdfThumbnails({
  total,
  current,
  idle,
  onGo,
}: {
  total: number;
  current: number;
  /** The pages on the document canvas are drawn, so the rail may use the link and the worker. */
  idle: boolean;
  onGo: (page: number) => void;
}) {
  const ui = useAppTranslation();
  const rail = useRef<HTMLDivElement>(null);
  const buttons = useRef(new Map<number, HTMLElement>());
  const [inView, setInView] = useState<ReadonlySet<number>>(() => new Set());
  // Thumbnails that are mounted, and the one of them still being drawn.
  const [made, setMade] = useState<ReadonlySet<number>>(() => new Set());
  const [drawing, setDrawing] = useState<number>();
  useEffect(() => {
    const root = rail.current;
    if (!root) return undefined;
    const pageOf = (entry: IntersectionObserverEntry) =>
      Number((entry.target as HTMLElement).dataset.page);
    const near = new Set<number>();
    const seen = new Set<number>();
    const nearObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) near.add(pageOf(entry));
          else near.delete(pageOf(entry));
        }
        setMade((known) => {
          const kept = new Set([...known].filter((page) => near.has(page)));
          return kept.size === known.size ? known : kept;
        });
        setDrawing((page) => (page !== undefined && !near.has(page) ? undefined : page));
      },
      { root, rootMargin: "200% 0px" },
    );
    const seenObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) seen.add(pageOf(entry));
          else seen.delete(pageOf(entry));
        }
        setInView((known) => (sameSet(known, seen) ? known : new Set(seen)));
      },
      { root },
    );
    for (const button of buttons.current.values()) {
      nearObserver.observe(button);
      seenObserver.observe(button);
    }
    return () => {
      nearObserver.disconnect();
      seenObserver.disconnect();
    };
  }, [total]);
  // The next thumbnail starts when the last one is drawn and the canvas has nothing left to draw. It is
  // chosen while rendering, from what is in view now, and held in state so a scroll does not unseat it.
  const next =
    idle && drawing === undefined
      ? nearestPage(
          [...inView].filter((page) => !made.has(page)),
          current,
        )
      : undefined;
  if (next !== undefined) {
    setDrawing(next);
    setMade(new Set(made).add(next));
  }
  const finish = (page: number) => setDrawing((active) => (active === page ? undefined : active));
  // The rail follows the document, so the page being read stays visible in it.
  useEffect(() => {
    buttons.current.get(current)?.scrollIntoView({ block: "nearest" });
  }, [current]);
  return (
    <nav
      ref={rail}
      aria-label={ui("Các trang")}
      className="hidden w-32 shrink-0 overflow-y-auto overscroll-contain border-r border-border-subtle bg-surface-base p-2 lg:block"
    >
      <ol className="flex flex-col gap-2">
        {Array.from({ length: total }, (_, index) => {
          const page = index + 1;
          return (
            <li key={page}>
              <button
                type="button"
                ref={(element) => {
                  if (element) buttons.current.set(page, element);
                  else buttons.current.delete(page);
                }}
                data-page={page}
                aria-current={page === current ? "true" : undefined}
                aria-label={ui("Trang {{pages}}", { pages: page })}
                onClick={() => onGo(page)}
                className="block w-full cursor-pointer rounded-md p-1 ring-1 ring-transparent transition-shadow outline-none focus-visible:ring-3 focus-visible:ring-focus-ring/40 aria-[current]:ring-pdf-highlight-border"
              >
                <span
                  className="flex items-center justify-center overflow-hidden bg-surface-document shadow-sm"
                  style={{ width: THUMBNAIL_WIDTH, height: Math.round(THUMBNAIL_WIDTH * 1.294) }}
                >
                  {made.has(page) ? (
                    <Page
                      pageNumber={page}
                      width={THUMBNAIL_WIDTH}
                      loading=""
                      renderTextLayer={false}
                      renderAnnotationLayer={false}
                      onRenderSuccess={() => finish(page)}
                      onRenderError={() => finish(page)}
                      onLoadError={() => finish(page)}
                    />
                  ) : null}
                </span>
                <span className="mt-1 block text-center font-secondary-body text-content-muted tabular-nums">
                  {page}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

function sameSet(first: ReadonlySet<number>, second: ReadonlySet<number>) {
  if (first.size !== second.size) return false;
  for (const value of first) if (!second.has(value)) return false;
  return true;
}

function useWidth(ref: React.RefObject<HTMLElement | null>, mounted: unknown) {
  const [width, setWidth] = useState(360);
  useEffect(() => {
    const element = ref.current;
    if (!element) return undefined;
    const observer = new ResizeObserver(([entry]) => {
      // A canvas taken out while the next document loads reports 0; the last real width still holds.
      if (entry && entry.contentRect.width > 0) setWidth(Math.floor(entry.contentRect.width));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref, mounted]);
  return width;
}
