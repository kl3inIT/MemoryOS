import { Download, Maximize2, Minimize2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type RefObject } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { IconButton } from "@/components/ui/icon-button";
import type { CitationConfidence } from "@/features/preview/file-preview";
import { LazyOriginalView } from "@/features/preview/lazy-original-view";
import type { MatchKind, QueryTerms } from "@/features/preview/matching/preview-highlight";
import { downloadOnly, previewKind, previewSize } from "@/features/preview/content/preview-kind";
import { warmOriginal } from "@/features/preview/warm-original";
import { useAppTranslation } from "@/i18n/use-app-translation";
import { CitationRail } from "./citation-rail";
import { DocumentPreviewContent } from "./document-preview-content";
import { documentOriginalReader } from "./document-original-reader";
import { useDocumentReading, type CitedPassage } from "./document-reading";
import { DocumentSourceIcon } from "./document-source-icon";
import type { DocumentSourceType } from "./document-source-presentation";
import type { EvidenceView } from "./evidence-order";
import { usePassageLines } from "./passage-lines";
import { usePassageSentences } from "./passage-sentences";
import { DocumentMeta } from "./provider-link";
import { readSourceLocation, type SourceLocation } from "./source-provenance";

export type DocumentSelection = {
  documentId: string;
  generation: string;
  title: string;
  mediaType?: string | null;
  sourceTypes?: readonly DocumentSourceType[];
  providerUrl?: string | null;
  matches: Array<{
    from: number;
    matchingOrdinal: number;
    matchingEndOrdinal?: number;
    /** Provenance of this citation, carrying its page, region or sheet when one was recorded. */
    provenance?: readonly string[];
    /** How this passage answers the search: the whole question, some of its words, or its meaning only. */
    kind?: MatchKind;
    /**
     * A Chat citation's verified evidence (#1006): the passage it is in, with the fingerprint its text had, whose
     * window is read with that passage named so its text is used only while the server confirms it.
     */
    cited?: CitedPassage;
    /** Only this part of the passage body is the citation: offsets into the body as the chunk stores it. */
    range?: { start: number; end: number };
  }>;
  activeMatchIndex: number;
  /** The question a search was asked with, marked inside the located passage or cited region of the original. */
  terms?: QueryTerms;
};

/** Kinds whose rendered text a citation can be searched in; elsewhere provenance is the only anchor. */
const SEARCHABLE = new Set(["docx", "xlsx", "csv", "markdown", "text", "code"]);

type DocumentPreviewDialogProps = {
  selection: DocumentSelection;
  returnFocusRef: RefObject<HTMLElement | null>;
  fallbackFocusRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  /** Chat citations read passages and originals with Chat authority; the Search page keeps Search authority. */
  variant?: "search" | "chat";
  /** Owner-private Chat file whose indexed passages are cited; it has no Document original. */
  fileId?: string;
  /** Which evidence the reader was on when they expanded; it chooses what the dialog opens showing. */
  view?: EvidenceView;
  /** A Chat citation's passage, whose text is drawn only where the server confirms it. */
  citedPassage?: CitedPassage;
  /** A short line under the header about what is shown, such as a document that changed since the answer. */
  notice?: string;
  /**
   * The matches are a Chat citation's verified evidence (#1006): drawn only where they are placed exactly, never as a
   * recorded region, and listed in the rail with their text where they are not.
   */
  exactOnly?: boolean;
};

/**
 * The reading surface: the stored original on the canvas and its cited passages beside it, so a reader sees
 * the citation in the file instead of choosing between the two. The whole extraction stays reachable for
 * paging, and a document with no original to show opens on the passages directly.
 */
export function DocumentPreviewDialog({
  selection,
  returnFocusRef,
  fallbackFocusRef,
  onClose,
  variant = "search",
  fileId,
  view,
  citedPassage,
  notice,
  exactOnly = false,
}: DocumentPreviewDialogProps) {
  const ui = useAppTranslation();
  const reading = useDocumentReading(selection, variant, fileId, citedPassage);
  const kind = previewKind(selection.title, selection.mediaType || "application/octet-stream");
  const size = previewSize(kind);
  const reader = fileId
    ? undefined
    : documentOriginalReader(variant, selection.documentId, selection.generation);
  const cited = readSourceLocation(reading.activeMatch?.provenance ?? []);
  const places = selection.matches.map((match) => readSourceLocation(match.provenance ?? []));
  const kinds = useMemo(() => selection.matches.map((match) => match.kind), [selection.matches]);
  const [placed, setPlaced] = useState<readonly CitationConfidence[]>([]);
  // A reader reports what it found on every repaint; only a different answer is worth another render.
  const onPlaced = useCallback((found: readonly CitationConfidence[]) => {
    setPlaced((known) =>
      known.length === found.length && known.every((one, index) => one === found[index])
        ? known
        : found,
    );
  }, []);
  // Read in its passages, a match is found to be something only once it is selected, and keeps it afterwards.
  const [read, setRead] = useState<ReadonlyMap<number, CitationConfidence>>(() => new Map());
  const { activeMatchIndex } = reading;
  const onListed = useCallback(
    (found: CitationConfidence) =>
      setRead((known) =>
        known.get(activeMatchIndex) === found ? known : new Map(known).set(activeMatchIndex, found),
      ),
    [activeMatchIndex],
  );
  const [full, setFull] = useState(false);
  // A Search match in a file that can only be downloaded (a Lark document, say) is read in its passages.
  const listed = variant === "search" && selection.matches.length > 0 && downloadOnly(kind);
  const [passages, setPassages] = useState(!reader || view === "passages" || listed);
  // The readers' code, and a PDF's first bytes, start with the dialog rather than after its own code has run.
  const originalUrl = passages ? undefined : reader?.url;
  useEffect(() => {
    if (originalUrl) warmOriginal(selection.title, selection.mediaType, originalUrl);
  }, [originalUrl, selection.title, selection.mediaType]);

  // A PDF citation is drawn from its recorded region, so its rail entry reports what the view drew of it: marked
  // only once the original opened and the region was placed on its page, never for an original that failed. One that
  // recorded its pages and no region is looked for in their text, and reports approximate where it was drawn.
  // A picture's is too, once the view has said whether the picture is the one the regions were measured
  // in; until the citation being read has a region to check, the others report what was recorded, or, with a
  // question, that they have not been read.
  const framed = (place: SourceLocation) => place.boxes.some((box) => box.frame);
  const confidence: readonly (CitationConfidence | undefined)[] = listed
    ? places.map((_, index) =>
        index === reading.activeMatchIndex ? read.get(index) : (read.get(index) ?? "unread"),
      )
    : kind === "pdf"
      ? places.map((place, index) =>
          place.boxes.length || place.pages.length ? placed[index] : "none",
        )
      : kind === "image"
        ? places.map((place, index) =>
            !framed(place)
              ? "none"
              : framed(cited)
                ? placed[index]
                : selection.terms?.phrase.trim()
                  ? (placed[index] ?? "unread")
                  : "exact",
          )
        : placed;
  // A scan's question is marked in the lines that hold it, which only the Search reader asks; a table's in the lines of
  // the rows its passage holds.
  const { lines, pending: linesPending } = usePassageLines({
    documentId: selection.documentId,
    generation: selection.generation,
    ordinal: reading.activeMatch?.matchingOrdinal,
    enabled:
      variant === "search" &&
      Boolean(reader) &&
      (kind === "pdf" || kind === "image") &&
      cited.boxes.length > 0 &&
      Boolean(selection.terms?.phrase.trim()),
    passage: reading.citations[reading.activeMatchIndex] ?? "",
    passagePending: reading.pending[reading.activeMatchIndex] ?? false,
    table: Boolean(cited.table),
  });
  // A passage that holds none of the question is pointed at by its sentences closest in meaning, when some are.
  const meaning = usePassageSentences({
    documentId: selection.documentId,
    generation: selection.generation,
    ordinal: reading.activeMatch?.matchingOrdinal,
    query: selection.terms?.phrase ?? "",
    enabled:
      variant === "search" &&
      !fileId &&
      (reading.activeMatch?.kind === "none" || reading.activeMatch?.kind === "title"),
  });
  const located =
    listed ||
    (kind === "pdf"
      ? cited.boxes.length > 0 || cited.pages.length > 0
      : kind === "image"
        ? places.some(framed)
        : SEARCHABLE.has(kind));

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        showCloseButton={false}
        layout="flush"
        phone="sheet"
        // Full screen leaves no margin, so the expand control changes something for the formats that already open
        // at the largest windowed size — a PDF, a Word file, a wide workbook.
        size={full ? "screen" : size}
        onCloseAutoFocus={(event) => {
          const target = returnFocusRef.current?.isConnected
            ? returnFocusRef.current
            : fallbackFocusRef.current;
          if (target?.isConnected) {
            event.preventDefault();
            target.focus();
          }
          returnFocusRef.current = null;
        }}
      >
        <DocumentPreviewHeader
          selection={selection}
          variant={variant}
          download={reader?.url}
          full={full}
          onFull={() => setFull((open) => !open)}
        />
        {/* A Chat citation whose document changed since the answer says so under the header (#1005). */}
        {notice ? (
          <p
            role="status"
            className="shrink-0 border-b border-border-subtle px-5 py-2 font-secondary-body text-content-secondary sm:px-6"
          >
            {notice}
          </p>
        ) : null}

        <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
          {/* min-w-0 keeps a wide original — a workbook with many columns — from pushing the rail out. */}
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            {/* A Chat citation of a document carries no match either (#1011), and keeps its passages one click away. */}
            {reader && selection.matches.length === 0 && variant === "chat" ? (
              <div className="flex shrink-0 justify-end border-b border-border-subtle px-5 py-2 sm:px-6">
                <Button
                  size="sm"
                  prominence="internal"
                  onClick={() => setPassages((shown) => !shown)}
                >
                  {passages ? ui("Tệp gốc") : ui("Toàn bộ đoạn trích")}
                </Button>
              </div>
            ) : null}
            {reader && !passages ? (
              <LazyOriginalView
                reader={reader}
                filename={selection.title}
                mediaType={selection.mediaType}
                pages={exactOnly && !reading.citations[reading.activeMatchIndex] ? [] : cited.pages}
                boxes={exactOnly ? [] : cited.boxes}
                exactOnly={exactOnly}
                lines={lines}
                linesPending={linesPending}
                rows={places.map((place) =>
                  place.row === undefined ? undefined : { sheet: place.sheet, row: place.row },
                )}
                texts={reading.citations}
                pending={reading.pending}
                sections={reading.sections}
                terms={selection.terms}
                kinds={kinds}
                meaning={meaning}
                active={reading.activeMatchIndex}
                onPlaced={onPlaced}
                onActive={reading.select}
                uncited={variant === "chat" && selection.matches.length === 0}
                thumbnails
              />
            ) : (
              <DocumentPreviewContent
                selection={selection}
                variant={variant}
                reading={reading}
                meaning={meaning}
                hideMatches={Boolean(reader)}
                onPlaced={listed ? onListed : undefined}
              />
            )}
          </div>
          {/* A document opened from the library carries no citation, so it shows the original alone. */}
          {reader && selection.matches.length > 0 ? (
            <CitationRail
              entries={selection.matches.map((match, index) => ({
                text: reading.citations[index] ?? "",
                section: reading.sections[index],
                provenance: match.provenance,
                kind: match.kind,
              }))}
              confidence={confidence}
              active={reading.activeMatchIndex}
              onActivate={reading.select}
              located={located}
              variant={variant}
            >
              <Button
                size="sm"
                prominence="internal"
                onClick={() => setPassages((shown) => !shown)}
              >
                {passages ? ui("Tệp gốc") : ui("Toàn bộ đoạn trích")}
              </Button>
            </CitationRail>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** What the document is and where it lives, and the commands on the whole dialog. */
function DocumentPreviewHeader({
  selection,
  variant,
  download,
  full,
  onFull,
}: {
  selection: DocumentSelection;
  /** A Chat citation of a document marks no match (#1011), so it does not say one is highlighted. */
  variant: "search" | "chat";
  /** Where the stored original is downloaded from; absent, there is no original. */
  download?: string;
  full: boolean;
  onFull: () => void;
}) {
  const ui = useAppTranslation();
  return (
    <header className="flex shrink-0 items-start justify-between gap-4 border-b border-border-subtle px-5 py-4 sm:px-6">
      <div className="flex min-w-0 items-start gap-3">
        <DocumentSourceIcon mediaType={selection.mediaType} sourceTypes={selection.sourceTypes} />
        <div className="min-w-0">
          <DialogTitle asChild>
            <h2 className="line-clamp-2 font-heading-h3 break-words text-content-primary">
              {selection.title}
            </h2>
          </DialogTitle>
          <DialogDescription asChild>
            <div className="mt-0.5 font-secondary-body text-content-muted">
              {selection.mediaType || selection.sourceTypes?.length ? (
                <DocumentMeta
                  mediaType={selection.mediaType}
                  sourceTypes={selection.sourceTypes}
                  providerUrl={selection.providerUrl}
                  title={selection.title}
                />
              ) : variant === "chat" && selection.matches.length === 0 ? null : (
                ui("Extracted document text with the selected match highlighted.")
              )}
            </div>
          </DialogDescription>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {download ? (
          <IconButton prominence="internal" size="sm" aria-label={ui("Tải xuống")} asChild>
            <a href={download} download={selection.title}>
              <Download />
            </a>
          </IconButton>
        ) : null}
        <IconButton
          prominence="internal"
          size="sm"
          aria-label={full ? ui("Thu nhỏ cửa sổ") : ui("Mở toàn màn hình")}
          className="hidden sm:inline-flex"
          onClick={onFull}
        >
          {full ? <Minimize2 /> : <Maximize2 />}
        </IconButton>
        <DialogClose asChild>
          <IconButton prominence="internal" size="sm" aria-label={ui("Close document preview")}>
            <X />
          </IconButton>
        </DialogClose>
      </div>
    </header>
  );
}
