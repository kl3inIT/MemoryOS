import { Crop, RotateCcw, RotateCw, ZoomIn, ZoomOut } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { IconButton } from "@/components/ui/icon-button";
import { useAppTranslation } from "@/i18n/use-app-translation";
import { cn } from "@/lib/utils";
import type { CitationConfidence } from "@/features/preview/paint/citation-highlight";
import { CitationRegion } from "@/features/preview/scan-marks/citation-region";
import { placedInkLines, placedWordSpans } from "@/features/preview/scan-marks/ink-outline";
import { measurePrinted } from "@/features/preview/geometry/measure-text";
import {
  frameBoxRect,
  type PdfHighlight,
  type PlacedOutline,
} from "@/features/preview/geometry/pdf-pages";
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
import { useObjectUrl } from "@/features/preview/surface/use-object-url";

type Layout = { left: number; top: number; width: number; height: number };

/** A cited region as it is drawn on the picture. */
type DrawnRegion = {
  key: string;
  outline?: PlacedOutline;
  style: CSSProperties;
  variant: "fill" | "hidden" | "outline";
} & Partial<NarrowedRegion>;

const NO_BOXES: readonly PdfHighlight[] = [];
const NO_LINES: readonly ScanLine[] = [];

/** A region's place on the picture, which names it among the regions of one picture. */
const regionKey = (rect: { left: number; top: number; width: number; height: number }) =>
  `${rect.left}:${rect.top}:${rect.width}:${rect.height}`;

/**
 * Zoomed images are dragged rather than scrolled, as an image viewer does; at 100% there is nothing to pan.
 *
 * A cited region is drawn over the picture from the box the extraction recorded, in a layer that takes the
 * picture's own place and transform, so it follows zoom, pan and the reader's turn. The box is in pixels of
 * the picture the OCR read; it is drawn only on a picture of exactly that size, because a picture decoded
 * to another size or orientation is not known to be the one the box was measured in.
 *
 * Given the text lines the OCR located in the cited blocks and the reader's question, the question is marked
 * where it lies in its line, and only the lines that hold it take the light mark; where its words lie along the line
 * is read from the picture's ink once it has loaded. With a question a region is never filled whole: one that holds
 * none of it is not drawn, or only outlined when none of the citation's regions holds any.
 */
export function ImageView({
  blob,
  alt,
  zoom,
  rotation,
  onZoom,
  boxes = NO_BOXES,
  lines = NO_LINES,
  passage,
  linesPending = false,
  terms,
  kind,
  onMarked,
}: {
  blob: Blob;
  alt: string;
  zoom: number;
  rotation: number;
  onZoom?: (deltaY: number) => void;
  /** The recorded regions of the citation being read; only those on the picture's one page are drawn. */
  boxes?: readonly PdfHighlight[];
  /** The text lines the OCR located in the cited blocks, in the space of their boxes. */
  lines?: readonly ScanLine[];
  /** The text of the citation being read, which says what its lines' words are. */
  passage?: string;
  /** Those lines are still being read. */
  linesPending?: boolean;
  /** The reader's question, which narrows a region to the lines that hold it. */
  terms?: QueryTerms;
  /** How the citation being read answers the question; one that holds none of it is not searched for its words. */
  kind?: MatchKind;
  /**
   * What became of the regions, once the picture has loaded and, with a question, the lines are read: `exact` when
   * they were drawn and words of the question located in them, `unmatched` when none were and `outlined` when the
   * citation holds none, so they are only outlined, and `none` when the picture is not the one they were measured in.
   * Not called when there are none.
   */
  onMarked?: (found: CitationConfidence) => void;
}) {
  const ui = useAppTranslation();
  const frame = useRef<HTMLDivElement>(null);
  const picture = useRef<HTMLImageElement>(null);
  const src = useObjectUrl(blob);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const from = useRef<{ x: number; y: number } | null>(null);
  // The picture's decoded size and the place its untransformed box takes in the frame.
  const [loaded, setLoaded] = useState<{ src: string; width: number; height: number }>();
  const [layout, setLayout] = useState<Layout>();
  const pannable = zoom > 100;
  // At 100% there is nothing to pan, so the offset is derived away rather than reset in an effect.
  const offset = pannable ? pan : { x: 0, y: 0 };
  const transform = `translate(${offset.x}px, ${offset.y}px) scale(${zoom / 100}) rotate(${rotation}deg)`;
  const natural = loaded && loaded.src === src ? loaded : undefined;
  const cited = boxes.filter((box) => box.page === 1 && box.frame);
  const placed = natural
    ? cited
        .filter((box) => box.frame?.width === natural.width && box.frame.height === natural.height)
        .flatMap((box) => {
          const rect = frameBoxRect(box);
          return rect ? [{ box, rect }] : [];
        })
    : [];
  const regions = placed.map(({ rect }) => rect);
  const searching = Boolean(terms?.phrase.trim());
  // A citation whose label says it holds none of the question is not searched for its words.
  const sought = searching && wordsExpected(kind) ? terms : undefined;
  const questionLines = useMemo(() => lineMarks(lines, sought, passage), [lines, sought, passage]);
  // Words of the question are located in one of the citation's regions: the others are then not drawn.
  const located = placed.some(({ box }) =>
    linesInBox(box, lines).some((index) => questionLines.has(index)),
  );
  const reading = Boolean(sought) && linesPending;
  const found: CitationConfidence | undefined =
    !natural || !cited.length
      ? undefined
      : !regions.length
        ? "none"
        : !searching || located
          ? "exact"
          : !sought
            ? "outlined"
            : reading
              ? undefined
              : "unmatched";
  // A region with an outline is drawn around the ink of its lines once the picture's pixels have been read.
  const [inked, setInked] = useState<{ src: string; lines: Record<string, PlacedOutline[]> }>();
  const outlined = regions.filter((rect) => rect.outline);
  const outlinedKey = natural ? `${natural.src}|${outlined.map(regionKey).join(",")}` : "";
  const outlinedNow = useRef(outlined);
  useEffect(() => {
    outlinedNow.current = outlined;
  });
  useEffect(() => {
    const image = picture.current;
    if (!image || !natural || !outlinedNow.current.length) return undefined;
    // After the paint: the outline shows at once and the lines replace it.
    const timer = setTimeout(() => {
      const lines: Record<string, PlacedOutline[]> = {};
      for (const rect of outlinedNow.current) {
        const found =
          rect.outline &&
          placedInkLines(
            image,
            natural.width,
            natural.height,
            rect,
            rect.outline,
            natural.width,
            natural.height,
          );
        if (found) lines[regionKey(rect)] = found;
      }
      setInked({ src: natural.src, lines });
    }, 0);
    return () => clearTimeout(timer);
  }, [natural, outlinedKey]);
  // Where each marked line's words lie along it, read from the picture once it has loaded.
  const [words, setWords] = useState<{
    src: string;
    lines: readonly ScanLine[];
    spans: ReadonlyMap<number, [number, number][] | undefined>;
  }>();
  useEffect(() => {
    const image = picture.current;
    if (!image || !natural || !questionLines.size) return undefined;
    const timer = setTimeout(() => {
      const spans = new Map<number, [number, number][] | undefined>();
      for (const index of questionLines.keys()) {
        const line = lines[index]!;
        if (line.frame?.width !== natural.width || line.frame.height !== natural.height) continue;
        spans.set(
          index,
          placedWordSpans(image, natural.width, natural.height, line.points, wordCount(line.text)),
        );
      }
      setWords({ src: natural.src, lines, spans });
    }, 0);
    return () => clearTimeout(timer);
  }, [natural, questionLines, lines]);
  const spans = words && words.src === src && words.lines === lines ? words.spans : undefined;
  // Told again for every new callback, which a caller makes for each citation it reads.
  useEffect(() => {
    if (found) onMarked?.(found);
  }, [found, onMarked]);
  useEffect(() => {
    const node = frame.current;
    if (!node || !onZoom) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      onZoom(event.deltaY);
    };
    node.addEventListener("wheel", onWheel, { passive: false });
    return () => node.removeEventListener("wheel", onWheel);
  }, [onZoom]);
  useEffect(() => {
    const image = picture.current;
    const node = frame.current;
    if (!image || !node || !natural) return undefined;
    const measure = () =>
      setLayout((known) => {
        const next = {
          left: image.offsetLeft,
          top: image.offsetTop,
          width: image.offsetWidth,
          height: image.offsetHeight,
        };
        return known &&
          known.left === next.left &&
          known.top === next.top &&
          known.width === next.width &&
          known.height === next.height
          ? known
          : next;
      });
    const observer = new ResizeObserver(measure);
    observer.observe(image);
    observer.observe(node);
    measure();
    return () => observer.disconnect();
  }, [natural]);
  const drawn = placed.map(({ box, rect }, index) => {
    const bands = inked && inked.src === src ? inked.lines[regionKey(rect)] : undefined;
    const marked =
      questionLines.size && natural
        ? markedLinesOf(
            box,
            lines,
            questionLines,
            spans,
            (outlined) => frameBoxRect(outlined)?.outline,
            measurePrinted,
          )
        : [];
    const aspect = natural ? (rect.width * natural.width) / (rect.height * natural.height) : 1;
    const region: DrawnRegion = {
      key: `${rect.left}:${rect.top}:${index}`,
      outline: rect.outline,
      style: {
        left: `${rect.left * 100}%`,
        top: `${rect.top * 100}%`,
        width: `${rect.width * 100}%`,
        height: `${rect.height * 100}%`,
      },
      variant: "fill",
    };
    if (!searching) return { ...region, lines: bands };
    if (marked.length) return { ...region, ...narrowRegion(bands, marked, aspect) };
    const variant = located || reading ? "hidden" : "outline";
    return { ...region, variant } satisfies DrawnRegion;
  });
  const draw = ({ key, ...region }: DrawnRegion) => (
    <CitationRegion
      key={key}
      slot="image-citation-box"
      label={ui("Vùng được trích dẫn trên ảnh")}
      {...region}
    />
  );
  return (
    <div
      ref={frame}
      className={cn(
        "relative flex min-h-0 flex-1 items-center justify-center overflow-hidden p-4",
        pannable && (dragging ? "cursor-grabbing" : "cursor-grab"),
      )}
      onPointerDown={(event) => {
        if (!pannable) return;
        from.current = { x: event.clientX - offset.x, y: event.clientY - offset.y };
        setDragging(true);
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        if (!from.current) return;
        setPan({ x: event.clientX - from.current.x, y: event.clientY - from.current.y });
      }}
      onPointerUp={() => {
        from.current = null;
        setDragging(false);
      }}
      onPointerCancel={() => {
        from.current = null;
        setDragging(false);
      }}
    >
      {src && (
        <img
          ref={picture}
          src={src}
          alt={alt}
          draggable={false}
          className="max-h-full max-w-full object-contain transition-transform duration-300 ease-in-out"
          style={{ transform }}
          onLoad={(event) =>
            setLoaded({
              src,
              width: event.currentTarget.naturalWidth,
              height: event.currentTarget.naturalHeight,
            })
          }
        />
      )}
      {/*
        One multiplying layer for every region, as on a PDF page: overlapping regions stay one yellow. The outline of
        a region that is not filled sits at full strength over it.
      */}
      {regions.length && layout ? (
        <>
          <div
            data-slot="image-citation-layer"
            className="pointer-events-none absolute opacity-55 mix-blend-multiply transition-transform duration-300 ease-in-out"
            style={{ ...layout, transform }}
          >
            {drawn.map((region) => (region.variant === "fill" ? draw(region) : null))}
          </div>
          <div
            className="pointer-events-none absolute mix-blend-multiply transition-transform duration-300 ease-in-out"
            style={{ ...layout, transform }}
          >
            {drawn.map((region) => (region.variant !== "fill" ? draw(region) : null))}
          </div>
        </>
      ) : null}
    </div>
  );
}

export function ImageControls({
  zoom,
  cropping = false,
  crop,
  minZoom = 25,
  maxZoom = 200,
  zoomStep = 25,
  bare = false,
  onZoom,
  onRotate,
  onCrop,
}: {
  zoom: number;
  cropping?: boolean;
  crop?: { selected: boolean; width?: number; height?: number };
  minZoom?: number;
  maxZoom?: number;
  zoomStep?: number;
  bare?: boolean;
  onZoom: (zoom: number) => void;
  onRotate: (degrees: number) => void;
  onCrop?: () => void;
}) {
  const ui = useAppTranslation();
  return (
    <div
      className={cn(
        "flex items-center gap-1",
        !bare && "rounded-xl border border-border-subtle bg-surface-base p-1 shadow-lg",
      )}
    >
      {cropping ? (
        <span className="px-2 font-secondary-body tabular-nums">
          {!crop?.selected
            ? ui("Chưa chọn vùng")
            : crop.width && crop.height
              ? ui("{{width}} × {{height}} px", { width: crop.width, height: crop.height })
              : ui("Đã chọn vùng")}
        </span>
      ) : (
        <>
          <IconButton
            prominence="internal"
            size="sm"
            aria-label={ui("Thu nhỏ")}
            disabled={zoom <= minZoom}
            onClick={() => onZoom(Math.max(zoom - zoomStep, minZoom))}
          >
            <ZoomOut />
          </IconButton>
          <span className="w-12 text-center font-secondary-body tabular-nums">{zoom}%</span>
          <IconButton
            prominence="internal"
            size="sm"
            aria-label={ui("Phóng to")}
            disabled={zoom >= maxZoom}
            onClick={() => onZoom(Math.min(zoom + zoomStep, maxZoom))}
          >
            <ZoomIn />
          </IconButton>
          {onCrop ? (
            <>
              <IconButton
                prominence="internal"
                size="sm"
                aria-label={ui("Xoay trái")}
                onClick={() => onRotate(-90)}
              >
                <RotateCcw />
              </IconButton>
              <IconButton
                prominence="internal"
                size="sm"
                aria-label={ui("Xoay phải")}
                onClick={() => onRotate(90)}
              >
                <RotateCw />
              </IconButton>
            </>
          ) : (
            <IconButton
              prominence="internal"
              size="sm"
              aria-label={ui("Xoay phải")}
              onClick={() => onRotate(90)}
            >
              <RotateCw />
            </IconButton>
          )}
        </>
      )}
      {onCrop && (
        <IconButton
          prominence="internal"
          size="sm"
          aria-pressed={cropping}
          aria-label={cropping ? ui("Thoát cắt ảnh") : ui("Cắt ảnh")}
          onClick={onCrop}
        >
          <Crop />
        </IconButton>
      )}
    </div>
  );
}
