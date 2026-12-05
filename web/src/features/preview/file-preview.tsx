import { ChevronLeft, ChevronRight } from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { IconButton } from "@/components/ui/icon-button";
import { useAppTranslation } from "@/i18n/use-app-translation";
import {
  firstDrawn,
  paintCitations,
  placeCitations,
  placementStatus,
  placeQuery,
  revealRange,
  type CitationConfidence,
} from "@/features/preview/paint/citation-highlight";
import { CsvView } from "@/features/preview/readers/sheet/csv-view";
import { DocxView } from "@/features/preview/readers/text/docx-view";
import { DownloadView } from "@/features/preview/surface/download-view";
import { HighlightLegend } from "@/features/preview/legend/highlight-legend";
import { ImageControls, ImageView } from "@/features/preview/readers/image/image-view";
import { LazyPdfView } from "./lazy-pdf-view";
import { MarkdownView } from "@/features/preview/readers/text/markdown-view";
import type { PdfHighlight } from "@/features/preview/geometry/pdf-pages";
import type { PreviewContent } from "@/features/preview/content/preview-content";
import {
  wordsExpected,
  type MatchKind,
  type QueryTerms,
} from "@/features/preview/matching/preview-highlight";
import type { ScanLine } from "@/features/preview/scan-marks/scan-line-marks";
import { parseCsv, type Sheets } from "@/features/preview/content/preview-kind";
import { PreviewCanvas } from "@/features/preview/surface/preview-surface";
import { PreviewToolbar, ToolbarGroup } from "@/features/preview/surface/preview-toolbar";
import {
  placeCsvCitations,
  placeSheetCitations,
  renderedRows,
  sheetStatus,
  type SheetCitation,
} from "@/features/preview/plan/sheet-citations";
import { SheetView } from "@/features/preview/readers/sheet/sheet-view";
import { TextView } from "@/features/preview/readers/text/text-view";

export type { CitationConfidence } from "@/features/preview/paint/citation-highlight";

/** The cited passages to show in the file, in the order the citation rail lists them. */
export type PreviewCitations = {
  texts: readonly string[];
  /**
   * Whether each citation's text is still being read. An empty text that is not is one that could not be read (its
   * passages answered an error), which a PDF passage without a region then cannot be looked for by.
   */
  pending?: readonly boolean[];
  /** The heading each citation was read under, which tells two identical passages apart. */
  sections?: readonly (string | undefined)[];
  /**
   * The reader's question, marked inside a located passage of a text original or a PDF's cited region. Without
   * citations (a `/search?doc=…&q=…` link) it is marked wherever a text original holds it.
   */
  terms?: QueryTerms;
  /** How each citation answers the question, so a passage that holds none of it is not searched for its words. */
  kinds?: readonly (MatchKind | undefined)[];
  /**
   * The sentences of the active citation closest in meaning to the question, for a passage that holds none of
   * its words; a text original paints them lightly instead of the whole passage.
   */
  meaning?: readonly string[];
  /** Pages and regions the extraction recorded; a PDF or a picture, empty when none were recorded. */
  pages?: readonly number[];
  boxes?: readonly PdfHighlight[];
  /**
   * The text lines the OCR located in the active citation's blocks of a scan or a picture; with `terms`, its
   * regions are narrowed to the lines that hold the question.
   */
  lines?: readonly ScanLine[];
  /** Those lines are still being read, so it is not known yet whether they hold the question. */
  linesPending?: boolean;
  /** The sheet and row recorded for each citation; workbooks only. */
  rows?: readonly (SheetCitation | undefined)[];
  /**
   * Draw a citation only where it is placed exactly, its text found once in the original, and nothing where it would
   * be placed approximately (Chat's verified evidence, #1006): a PDF is then searched in its pages' own text, never
   * filled by a recorded region.
   */
  exactOnly?: boolean;
  active?: number;
  /**
   * Where each citation ended up, in citation order, so the rail can say which ones were located. A format
   * with no text to search reports nothing, and the rail keeps saying it does not know.
   */
  onPlaced?: (confidence: readonly CitationConfidence[]) => void;
  /** Steps the reader between citations from the toolbar. */
  onActive?: (index: number) => void;
  /**
   * Opened with no citation on purpose: a Chat citation of a document draws nothing until #1006 (#1011), so a PDF
   * offers no way back to a cited page it does not have. Search, its linked documents and the Library leave it unset.
   */
  uncited?: boolean;
};

/** An image transform the surface controls, because its own tools (a crop) must agree with it. */
export type ImageTransform = {
  zoom: number;
  rotation: number;
  /** Wheel over the picture; the same callback on every render, so its listener is attached once. */
  onZoom?: (deltaY: number) => void;
};

/** What a view reports once it has rendered; `DocxView` measures its own text while it does. */
type Rendered = (result: { words: number; text: string }) => void;

// Shared empties: a fresh array per render would re-run the highlight and re-scroll to the citation each time.
const NONE: readonly never[] = [];
const NO_CITATIONS: PreviewCitations = { texts: NONE };

/**
 * The one file preview every surface renders through — the library, Search and Chat. It picks the view by the
 * file's kind, loads pdf.js only when a PDF is shown, and, given citations, paints them where the locator finds
 * them. A passage the locator will not commit to is left undrawn: an unlocated citation is never drawn
 * somewhere merely plausible. The surface keeps its own chrome — the dialog, the header, its actions.
 */
export function FilePreview({
  content,
  filename,
  download,
  citations = NO_CITATIONS,
  image,
  thumbnails = false,
  onDocx,
}: {
  content: PreviewContent;
  filename: string;
  /** The authorized route of the whole file, offered where the file cannot be shown. */
  download: string;
  citations?: PreviewCitations;
  /** Leaves the image's zoom and turn to the surface; without it the preview offers its own controls. */
  image?: ImageTransform;
  /** A page rail beside a paged original, for a reader wide enough to hold one. */
  thumbnails?: boolean;
  /** The words of a Word file, once it has rendered, for a surface that describes or copies them. */
  onDocx?: Rendered;
}) {
  const ui = useAppTranslation();
  const {
    texts,
    pending: textsPending = NONE,
    sections = NONE,
    terms,
    kinds = NONE,
    meaning = NONE,
    pages = NONE,
    boxes = NONE,
    lines = NONE,
    linesPending = false,
    rows = NONE,
    active = 0,
    exactOnly = false,
  } = citations;
  const highlighted = (
    children: (onRendered: Rendered) => ReactNode,
    rendered?: boolean,
    replaced?: boolean,
  ) => (
    <HighlightedText
      citations={texts}
      sections={sections}
      terms={terms}
      kinds={kinds}
      meaning={meaning}
      active={active}
      exactOnly={exactOnly}
      onPlaced={citations.onPlaced}
      onActive={citations.onActive}
      rendered={rendered}
      replaced={replaced}
    >
      {children}
    </HighlightedText>
  );

  switch (content.kind) {
    case "pdf":
      // PDF citations are drawn from the regions provenance recorded, or found in their pages' text when it recorded
      // none; the question is marked in their text.
      return (
        <PdfOriginal
          file={content.file}
          pages={pages}
          boxes={boxes}
          passage={
            texts.length
              ? {
                  text: texts[active] ?? "",
                  section: sections[active],
                  pending: textsPending[active] ?? false,
                }
              : undefined
          }
          terms={terms}
          kind={kinds[active]}
          lines={lines}
          linesPending={linesPending}
          thumbnails={thumbnails}
          exact={exactOnly}
          uncited={citations.uncited ?? false}
          total={texts.length}
          active={active}
          onActive={citations.onActive}
          onPlaced={citations.onPlaced}
        />
      );
    case "image":
      // A picture's citations are drawn from the regions provenance recorded, as a PDF's are.
      return (
        <ImageOriginal
          blob={content.blob}
          alt={filename}
          image={image}
          boxes={boxes}
          lines={lines}
          passage={texts[active]}
          linesPending={linesPending}
          terms={terms}
          kind={kinds[active]}
          total={texts.length}
          active={active}
          onPlaced={citations.onPlaced}
        />
      );
    case "docx":
      return highlighted((onRendered) => (
        <DocxView
          blob={content.blob}
          onLoad={(result) => {
            onRendered(result);
            onDocx?.(result);
          }}
        />
      ));
    case "xlsx":
      // Without citations there is nothing to place, so the workbook is not read for rows.
      if (!texts.length)
        return (
          <PreviewCanvas>
            <SheetView sheets={content.sheets} />
          </PreviewCanvas>
        );
      return (
        <CitationSteps active={active} total={texts.length} onActive={citations.onActive}>
          <WorkbookOriginal
            sheets={content.sheets}
            rows={rows}
            active={active}
            terms={terms}
            kinds={kinds}
            onPlaced={citations.onPlaced}
          />
        </CitationSteps>
      );
    case "csv":
      return (
        <CsvOriginal
          csv={content.text}
          truncated={content.truncated}
          texts={texts}
          active={active}
          terms={terms}
          kinds={kinds}
          onPlaced={citations.onPlaced}
          onActive={citations.onActive}
        />
      );
    case "markdown":
      return highlighted(
        () => (
          <PreviewCanvas>
            <MarkdownView text={content.text} truncated={content.truncated} />
          </PreviewCanvas>
        ),
        true,
      );
    case "code":
    case "text":
      return highlighted(
        () => (
          <TextView
            text={content.text}
            filename={filename}
            kind={content.kind}
            truncated={content.truncated}
          />
        ),
        true,
        true,
      );
    case "doc":
      return (
        <DownloadView
          href={download}
          filename={filename}
          message={ui("Không xem trước được tệp .doc cũ. Hãy tải tệp xuống để mở.")}
        />
      );
    default:
      return (
        <DownloadView
          href={download}
          filename={filename}
          message={ui(
            "Tệp này không xem trực tiếp được. Hãy tải xuống để mở bằng ứng dụng phù hợp.",
          )}
        />
      );
  }
}

/** What each citation of an original was found to be, and whether the original could be marked at all. */
type ReadCitations = {
  file: string | Blob;
  opened: boolean;
  read: ReadonlyMap<number, CitationConfidence>;
};

/**
 * Where the citations of an original ended up, for a view that draws only the one being read: each keeps what its
 * drawing was found to be when it was read, and one not read yet is `unread`. Nothing is reported until the citation
 * being read is drawn or could not be, and an original that cannot be opened has none of its citations marked. The
 * callback returned is a new one for each citation read, so the view tells what it drew of this one even when it drew
 * the same.
 */
function useReadCitations({
  file,
  active,
  total,
  unread,
  onPlaced,
}: {
  file: string | Blob;
  active: number;
  total: number;
  /** What is said of a citation that has not been read. */
  unread: CitationConfidence;
  onPlaced?: (confidence: readonly CitationConfidence[]) => void;
}) {
  const [found, setFound] = useState<ReadCitations>();
  const onMarked = useCallback(
    (marked: CitationConfidence, opened: boolean) =>
      setFound((known) => {
        const read = known?.file === file ? known.read : new Map<number, CitationConfidence>();
        if (known?.file === file && known.opened === opened && read.get(active) === marked)
          return known;
        return { file, opened, read: new Map(read).set(active, marked) };
      }),
    [file, active],
  );
  const report = useRef(onPlaced);
  useEffect(() => {
    report.current = onPlaced;
  }, [onPlaced]);
  useEffect(() => {
    if (found?.file !== file) return;
    report.current?.(
      Array.from({ length: total }, (_, index) =>
        found.opened ? (found.read.get(index) ?? unread) : "none",
      ),
    );
  }, [found, file, total, unread]);
  return onMarked;
}

/** A PDF and where its citations ended up: a citation not read yet is neither drawn nor placed on its page. */
function PdfOriginal({
  file,
  total,
  active,
  onActive,
  onPlaced,
  ...view
}: {
  file: string | Blob;
  pages: readonly number[];
  boxes: readonly PdfHighlight[];
  passage?: { text: string; section?: string; pending?: boolean };
  terms?: QueryTerms;
  kind?: MatchKind;
  lines: readonly ScanLine[];
  linesPending: boolean;
  thumbnails: boolean;
  exact: boolean;
  uncited: boolean;
  total: number;
  active: number;
  onActive?: (index: number) => void;
  onPlaced?: (confidence: readonly CitationConfidence[]) => void;
}) {
  const onMarked = useReadCitations({ file, active, total, unread: "unread", onPlaced });
  return (
    <LazyPdfView
      url={file}
      {...view}
      onMarked={onMarked}
      steps={<CitationStepControls active={active} total={total} onActive={onActive} />}
    />
  );
}

type CitedImage = {
  blob: Blob;
  alt: string;
  boxes: readonly PdfHighlight[];
  lines: readonly ScanLine[];
  passage?: string;
  linesPending: boolean;
  terms?: QueryTerms;
  kind?: MatchKind;
};

/**
 * A picture and where its citations ended up. Every region of one picture is measured in the same frame, so what the
 * view says of the picture's size holds for all of its citations; whether the question is in a citation is known only
 * once that one is read.
 */
function ImageOriginal({
  image,
  total,
  active,
  onPlaced,
  ...view
}: CitedImage & {
  image?: ImageTransform;
  total: number;
  active: number;
  onPlaced?: (confidence: readonly CitationConfidence[]) => void;
}) {
  const searched = Boolean(view.terms?.phrase.trim());
  const tell = useReadCitations({
    file: view.blob,
    active,
    total,
    unread: searched ? "unread" : "exact",
    onPlaced,
  });
  const onMarked = useCallback(
    (found: CitationConfidence) => tell(found, found !== "none"),
    [tell],
  );
  return image ? (
    <ImageView
      {...view}
      zoom={image.zoom}
      rotation={image.rotation}
      onZoom={image.onZoom}
      onMarked={onMarked}
    />
  ) : (
    <ControlledImage {...view} onMarked={onMarked} />
  );
}

/** An image with its own zoom and turn, for a surface that has no tools of its own for it. */
function ControlledImage({
  onMarked,
  ...view
}: CitedImage & { onMarked: (found: CitationConfidence) => void }) {
  const [zoom, setZoom] = useState(100);
  const [rotation, setRotation] = useState(0);
  return (
    <div
      className="relative flex min-h-0 flex-1 flex-col bg-surface-sunken"
      data-highlight-scope=""
    >
      <ImageView {...view} zoom={zoom} rotation={rotation} onMarked={onMarked} />
      <div className="pointer-events-none absolute inset-x-0 bottom-4 flex justify-center px-4">
        <div className="pointer-events-auto flex items-center gap-1 rounded-xl border border-border-subtle bg-surface-base p-1 shadow-lg">
          <ImageControls
            bare
            zoom={zoom}
            onZoom={setZoom}
            onRotate={(degrees) => setRotation((turn) => (turn + degrees + 360) % 360)}
          />
          {view.boxes.length ? (
            <div className="border-l border-border-subtle pl-1">
              <HighlightLegend searched={Boolean(view.terms?.phrase.trim())} surface="region" />
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/**
 * Paints the citations over whatever its child renders, once the child says it has rendered. The highlight
 * is drawn with the CSS Custom Highlight API, so the original's own markup and layout are never touched.
 */
function HighlightedText({
  citations,
  sections,
  terms,
  kinds,
  meaning,
  active,
  exactOnly,
  rendered = false,
  replaced = false,
  onPlaced,
  onActive,
  children,
}: {
  citations: readonly string[];
  sections: readonly (string | undefined)[];
  terms?: QueryTerms;
  kinds: readonly (MatchKind | undefined)[];
  meaning: readonly string[];
  active: number;
  /** Draws only a passage placed exactly; one placed approximately is left undrawn and reported unplaced. */
  exactOnly: boolean;
  /** A view that renders synchronously is ready as soon as it is in the tree. */
  rendered?: boolean;
  /**
   * The view swaps its text for another rendering of it after mounting, as source does once its highlighter
   * has loaded. The passages are then placed again, in the text that took its place.
   */
  replaced?: boolean;
  onPlaced?: (confidence: readonly CitationConfidence[]) => void;
  onActive?: (index: number) => void;
  children: (onRendered: Rendered) => ReactNode;
}) {
  const container = useRef<HTMLDivElement>(null);
  // How many times the view has drawn its text. Each drawing is new text, so the citations are placed in it again.
  const [drawing, onRendered] = useReducer((times: number) => times + 1, rendered ? 1 : 0);
  const shown = useRef(0);
  const report = useRef(onPlaced);
  // What a match by meaning was found to be when it was read: its sentences are asked for only then.
  const read = useRef({ citations, found: new Map<number, CitationConfidence>() });
  const [placed, placeAgain] = useReducer((times: number) => times + 1, 0);
  useEffect(() => {
    report.current = onPlaced;
  }, [onPlaced]);
  useEffect(() => {
    const root = container.current;
    if (!root || !drawing) return undefined;
    // A view that draws the same citation again leaves the reader where they have scrolled to.
    const redrawn = shown.current > 0 && shown.current !== drawing;
    const open = (range: Range | undefined) => {
      shown.current = drawing;
      if (!redrawn && range) revealRange(range);
    };
    if (!citations.length) {
      // A link that carries the question and no citation: its words and their sentences, never the whole text.
      if (!terms?.phrase.trim()) return undefined;
      const { marks = [], focus = [] } = placeQuery(root, terms);
      if (!marks.length) return undefined;
      const release = paintCitations([{ confidence: "exact", marks, focus }], 0);
      open(marks[0]?.range);
      return release;
    }
    const located = placeCitations(
      root,
      citations,
      sections,
      terms,
      { index: active, sentences: meaning },
      kinds,
    );
    const placements = exactOnly
      ? located.map((placement) =>
          placement.confidence === "exact" ? placement : { confidence: "none" as const },
        )
      : located;
    // A range whose text left the document collapses onto where it was, and paints nothing.
    const swapped = replaced
      ? new MutationObserver(() => {
          if (placements.some(({ range, heading }) => (range ?? heading)?.collapsed)) placeAgain();
        })
      : undefined;
    swapped?.observe(root, { childList: true, subtree: true });
    const release = paintCitations(placements, active);
    if (read.current.citations !== citations) read.current = { citations, found: new Map() };
    const { found } = read.current;
    report.current?.(
      placements.map((placement, index) => {
        const status = placementStatus(placement, kinds[index]);
        if (index === active) found.set(index, status);
        return status === "outlined" ? (found.get(index) ?? "unread") : status;
      }),
    );
    const chosen = placements[active];
    open(
      (chosen && firstDrawn(chosen)) ??
        chosen?.range ??
        chosen?.heading ??
        placements.find((found) => found.range)?.range,
    );
    return () => {
      swapped?.disconnect();
      release();
    };
  }, [citations, sections, terms, kinds, meaning, active, exactOnly, drawing, replaced, placed]);
  return (
    <CitationSteps
      active={active}
      total={citations.length}
      onActive={onActive}
      legend={
        citations.length ? (
          <HighlightLegend searched={Boolean(terms?.phrase.trim())} surface="text" />
        ) : null
      }
    >
      <div ref={container} className="flex min-h-0 flex-1 flex-col">
        {children(onRendered)}
      </div>
    </CitationSteps>
  );
}

/**
 * A workbook shows its citations on the rows the extraction recorded. The row is not searched for: the
 * extraction and this preview format numbers and dates differently, and a row number says exactly where the
 * passage came from. Inside the row being read, the question is marked in the cells that hold it.
 */
function WorkbookOriginal({
  sheets,
  rows,
  active,
  terms,
  kinds,
  onPlaced,
}: {
  sheets: Sheets;
  rows: readonly (SheetCitation | undefined)[];
  active: number;
  terms?: QueryTerms;
  kinds: readonly (MatchKind | undefined)[];
  onPlaced?: (confidence: readonly CitationConfidence[]) => void;
}) {
  // Parsing the workbook is the expensive part, so it happens once per workbook rather than once per citation.
  const parsed = useMemo(() => sheets.map((sheet) => parseCsv(sheet.csv)), [sheets]);
  const rendered = useMemo(() => renderedRows(parsed), [parsed]);
  const placements = placeSheetCitations(sheets, rendered, rows);
  const report = useRef(onPlaced);
  useEffect(() => {
    report.current = onPlaced;
  });
  useEffect(() => {
    report.current?.(
      placements.map((placement, index) =>
        sheetStatus(parsed[placement?.sheetIndex ?? -1], placement?.row, terms, kinds[index]),
      ),
    );
  });
  return (
    <PreviewCanvas>
      <SheetView
        sheets={sheets}
        placements={placements}
        active={active}
        terms={terms}
        unsought={unsoughtCitations(kinds)}
      />
    </PreviewCanvas>
  );
}

/** The citations whose passage holds none of the question. */
const unsoughtCitations = (kinds: readonly (MatchKind | undefined)[]) =>
  kinds.flatMap((kind, index) => (wordsExpected(kind) ? [] : [index]));

/**
 * A CSV shows its citations on their rows, as a workbook does, wherever in the file they are. Its rows are drawn as
 * they come into view, so the sheet marks the question in each of them itself.
 */
function CsvOriginal({
  csv,
  truncated,
  texts,
  active,
  terms,
  kinds,
  onPlaced,
  onActive,
}: {
  csv: string;
  truncated: boolean;
  texts: readonly string[];
  active: number;
  terms?: QueryTerms;
  kinds: readonly (MatchKind | undefined)[];
  onPlaced?: (confidence: readonly CitationConfidence[]) => void;
  onActive?: (index: number) => void;
}) {
  const parsed = useMemo(() => (texts.length ? parseCsv(csv) : NONE), [csv, texts]);
  const rows = useMemo(
    () => (texts.length ? placeCsvCitations(parsed, texts) : NONE),
    [parsed, texts],
  );
  const cited = useMemo(
    () => (texts.length ? rows.filter((row) => row !== undefined) : undefined),
    [rows, texts],
  );
  const report = useRef(onPlaced);
  useEffect(() => {
    report.current = onPlaced;
  }, [onPlaced]);
  useEffect(() => {
    if (rows.length)
      report.current?.(rows.map((row, index) => sheetStatus(parsed, row, terms, kinds[index])));
  }, [rows, parsed, terms, kinds]);
  return (
    <CitationSteps
      active={active}
      total={texts.length}
      onActive={onActive}
      legend={
        texts.length ? (
          <HighlightLegend searched={Boolean(terms?.phrase.trim())} surface="text" />
        ) : null
      }
    >
      <PreviewCanvas>
        <CsvView
          csv={csv}
          truncated={truncated}
          cited={cited}
          active={rows[active]}
          terms={terms}
          unsought={unsoughtCitations(kinds).flatMap((index) => rows[index] ?? [])}
        />
      </PreviewCanvas>
    </CitationSteps>
  );
}

/**
 * The floating toolbar over an original drawn with citations: previous/next to step through them, and the
 * legend of its marks when the original has one.
 */
function CitationSteps({
  active,
  total,
  onActive,
  legend,
  children,
}: {
  active: number;
  total: number;
  onActive?: (index: number) => void;
  legend?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col" data-highlight-scope="">
      {children}
      {(onActive && total > 1) || legend ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-3 z-10 flex justify-center px-4">
          <PreviewToolbar>
            <CitationStepControls active={active} total={total} onActive={onActive} />
            {legend ? <ToolbarGroup>{legend}</ToolbarGroup> : null}
          </PreviewToolbar>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Previous, the position and next, as one toolbar group; nothing when there is one citation or no one to
 * tell. A PDF takes the group into the toolbar it already has.
 */
function CitationStepControls({
  active,
  total,
  onActive,
}: {
  active: number;
  total: number;
  onActive?: (index: number) => void;
}) {
  const ui = useAppTranslation();
  if (!onActive || total <= 1) return null;
  return (
    <ToolbarGroup>
      <IconButton
        prominence="internal"
        size="sm"
        aria-label={ui("Đoạn trước")}
        disabled={active <= 0}
        onClick={() => onActive(active - 1)}
      >
        <ChevronLeft />
      </IconButton>
      <span className="min-w-14 text-center font-secondary-action text-content-secondary tabular-nums">
        {active + 1} / {total}
      </span>
      <IconButton
        prominence="internal"
        size="sm"
        aria-label={ui("Đoạn sau")}
        disabled={active >= total - 1}
        onClick={() => onActive(active + 1)}
      >
        <ChevronRight />
      </IconButton>
    </ToolbarGroup>
  );
}
