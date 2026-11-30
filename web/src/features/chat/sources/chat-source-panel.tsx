import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { ArrowLeft, ChevronLeft, ChevronRight, Maximize2, X } from "lucide-react";
import { IconButton } from "@/components/ui/icon-button";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import type { ChatSource } from "./chat-evidence";
import { ChatFileReader } from "./chat-file-reader";
import { useTranslation } from "react-i18next";
import type { ChatArtifact } from "@/features/chat/thread/chat-artifacts";
import { ChatArtifactView } from "@/features/chat/thread/chat-artifact-view";
import { useAppTranslation } from "@/i18n/use-app-translation";
import { firstEvidenceView, type EvidenceView } from "@/features/documents/evidence-order";
import { DocumentPreviewDialog } from "@/features/documents/document-preview-dialog";
import { citationOpening, useCitationCheck } from "./chat-citation-check";
import { useEvidenceConfirmed, type OccurrenceEvidence } from "./chat-citation-evidence";
import { ChatDocumentEvidence } from "./chat-document-evidence";
import { ChatSourceHeader, ChatSourceRow } from "./chat-source-list";

/** An indexed document or indexed file citation, which the passages and original views read. */
function isDocumentCitation(source: ChatSource | undefined) {
  return !!source && !source.web && !(source.fileId != null && !source.fileLocation?.generation);
}

const wideQuery = "(min-width: 1024px)";
function subscribeWidth(notify: () => void) {
  const query = window.matchMedia(wideQuery);
  query.addEventListener("change", notify);
  return () => query.removeEventListener("change", notify);
}

export function ChatSourcePanel({
  id,
  sources,
  artifact,
  citationId,
  evidence,
  written,
  roomy,
  onSelect,
  onClose,
  restoreFocus,
}: {
  id: string;
  sources: ChatSource[];
  artifact?: ChatArtifact;
  citationId?: number;
  /** The opened occurrence's evidence; absent when the source was opened from the list or the arrows (#1006). */
  evidence?: OccurrenceEvidence;
  /** The number the answer wrote, when the occurrence's evidence is in this other source. */
  written?: number;
  /** The conversation is wide enough to keep the panel beside it. */
  roomy: boolean;
  onSelect: (citationId?: number) => void;
  onClose: () => void;
  restoreFocus: () => void;
}) {
  const ui = useAppTranslation();
  const { t, i18n } = useTranslation("reader");
  const { t: rendererText } = useTranslation("renderers");
  const wideScreen = useSyncExternalStore(
    subscribeWidth,
    () => window.matchMedia(wideQuery).matches,
    () => false,
  );
  // Docked beside the conversation on a wide screen with room for both; otherwise a sheet over it.
  const wide = wideScreen && roomy;
  const titleRef = useRef<HTMLHeadingElement>(null);
  const expandRef = useRef<HTMLButtonElement>(null);
  // Stepping between sources keeps focus on the pressed arrow instead of moving it to the title.
  const stepping = useRef(false);
  const [expanded, setExpanded] = useState(false);
  // The evidence tab chosen for each source, shared by the panel and its expanded dialog.
  const [views, setViews] = useState<Record<number, EvidenceView>>({});
  const selected = sources.find((source) => source.citationId === citationId);
  const index = selected ? sources.indexOf(selected) : -1;
  const format = (value: number) => new Intl.NumberFormat(i18n.resolvedLanguage).format(value);

  useEffect(() => {
    if (stepping.current) {
      stepping.current = false;
      if (document.activeElement instanceof HTMLButtonElement && !document.activeElement.disabled)
        return;
    }
    titleRef.current?.focus({ preventScroll: true });
  }, [citationId, artifact?.id, wide]);

  useEffect(() => {
    if (!wide || expanded) return undefined;
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) onClose();
    };
    document.addEventListener("keydown", handleEscape);
    return () => document.removeEventListener("keydown", handleEscape);
  }, [wide, expanded, onClose]);

  const step = (offset: number) => {
    const next = sources[index + offset];
    if (!next) return;
    stepping.current = true;
    onSelect(next.citationId);
  };
  const documentCitation = isDocumentCitation(selected);
  // The original is shown for an indexed document citation; an owner-private file keeps its own reader.
  const original = documentCitation && selected?.documentId ? selected : undefined;
  const view = selected
    ? (views[selected.citationId] ??
      (original ? firstEvidenceView(original.title, original.mediaType ?? "") : "passages"))
    : undefined;
  const changeView = (next: EvidenceView) => {
    if (selected) setViews((current) => ({ ...current, [selected.citationId]: next }));
  };

  const content = (
    <>
      <header className="flex shrink-0 items-center gap-2 border-b border-border-subtle px-4 py-3">
        {selected && (
          <IconButton
            prominence="internal"
            size="sm"
            aria-label={t("back")}
            onClick={() => onSelect()}
          >
            <ArrowLeft />
          </IconButton>
        )}
        <h2
          ref={titleRef}
          tabIndex={-1}
          className="min-w-0 flex-1 truncate font-main-ui-action outline-none"
        >
          {artifact ? (
            <span title={artifact.title}>{artifact.title}</span>
          ) : selected?.web ? (
            ui("Nội dung trang Web")
          ) : selected ? (
            t("content")
          ) : (
            t("sourcesCount", { total: format(sources.length) })
          )}
        </h2>
        {selected && !artifact && sources.length > 1 ? (
          <div className="flex shrink-0 items-center gap-0.5">
            <span className="px-1 font-secondary-body whitespace-nowrap text-content-muted tabular-nums">
              {t("sourcePosition", { index: format(index + 1), total: format(sources.length) })}
            </span>
            <IconButton
              prominence="internal"
              size="sm"
              aria-label={t("previousSource")}
              disabled={index <= 0}
              onClick={() => step(-1)}
            >
              <ChevronLeft />
            </IconButton>
            <IconButton
              prominence="internal"
              size="sm"
              aria-label={t("nextSource")}
              disabled={index >= sources.length - 1}
              onClick={() => step(1)}
            >
              <ChevronRight />
            </IconButton>
          </div>
        ) : null}
        {wide && documentCitation && !artifact ? (
          <IconButton
            ref={expandRef}
            prominence="internal"
            size="sm"
            aria-label={t("expand")}
            onClick={() => setExpanded(true)}
          >
            <Maximize2 />
          </IconButton>
        ) : null}
        <IconButton
          prominence="internal"
          size="sm"
          aria-label={artifact ? rendererText("closeArtifact") : t("closeSources")}
          onClick={onClose}
        >
          <X />
        </IconButton>
      </header>
      <SourcePanelBody
        sources={sources}
        artifact={artifact}
        selected={selected}
        view={view}
        expanded={expanded}
        evidence={evidence}
        written={written}
        expandRef={expandRef}
        titleRef={titleRef}
        onSelect={onSelect}
        onViewChange={changeView}
        onCollapse={() => setExpanded(false)}
      />
    </>
  );

  return wide ? (
    <aside
      id={id}
      aria-label={artifact ? rendererText("artifact") : t("sources")}
      className="flex h-full min-h-0 w-[min(25rem,44%)] shrink-0 flex-col border-l border-border-default bg-surface-base"
    >
      {content}
    </aside>
  ) : (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetContent
        id={id}
        side="right"
        showCloseButton={false}
        aria-describedby={undefined}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          restoreFocus();
        }}
        className="w-full max-w-md sm:max-w-md"
      >
        <SheetTitle className="sr-only">
          {artifact
            ? artifact.title
            : selected?.web
              ? ui("Nội dung trang Web: {{title}}", { title: selected.title })
              : selected
                ? t("documentTitle", { title: selected.title })
                : t("sources")}
        </SheetTitle>
        <div className="flex min-h-0 flex-1 flex-col bg-surface-base pb-[max(0px,env(safe-area-inset-bottom))]">
          {content}
        </div>
      </SheetContent>
    </Sheet>
  );
}

/** What the panel shows under its header: an artifact, a Web excerpt, one cited source or the source list. */
function SourcePanelBody({
  sources,
  artifact,
  selected,
  view,
  expanded,
  evidence,
  written,
  expandRef,
  titleRef,
  onSelect,
  onViewChange,
  onCollapse,
}: {
  sources: ChatSource[];
  artifact?: ChatArtifact;
  selected?: ChatSource;
  view?: EvidenceView;
  expanded: boolean;
  evidence?: OccurrenceEvidence;
  written?: number;
  expandRef: RefObject<HTMLButtonElement | null>;
  titleRef: RefObject<HTMLHeadingElement | null>;
  onSelect: (citationId?: number) => void;
  onViewChange: (view: EvidenceView) => void;
  onCollapse: () => void;
}) {
  const { t } = useTranslation("reader");
  const ui = useAppTranslation();
  const documentCitation = isDocumentCitation(selected);
  const original = documentCitation && selected?.documentId ? selected : undefined;
  return (
    <>
      {artifact ? (
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4">
          <ChatArtifactView artifact={artifact} />
        </div>
      ) : selected?.web ? (
        <>
          <ChatSourceHeader source={selected} />
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4">
            <blockquote className="border-l-2 border-evidence-highlight-border bg-evidence-highlight-surface px-4 py-3 text-sm leading-7 break-words whitespace-pre-wrap text-content-primary">
              {selected.web.excerpt}
            </blockquote>
          </div>
        </>
      ) : selected ? (
        <>
          <ChatSourceHeader source={selected}>
            {written !== undefined ? (
              <p className="mt-2 text-xs leading-5 text-content-muted">
                {ui("Câu trả lời ghi là nguồn {{number}}", { number: written })}
              </p>
            ) : null}
            {/* The tabs name their own view; the passage hint would be false on the original tab. */}
            {original ? null : (
              <p className="mt-3 text-xs leading-5 text-content-muted">
                {selected.fileId ? t("fileCitation") : t("highlighted")}
              </p>
            )}
          </ChatSourceHeader>
          {!documentCitation ? (
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              <ChatFileReader
                key={`${selected.fileId}:${selected.citationId}`}
                fileId={selected.fileId!}
                initialOffset={selected.fileLocation?.offset ?? 0}
                citationCount={selected.fileLocation?.count ?? undefined}
              />
            </div>
          ) : expanded ? (
            // One reader at a time: the dialog owns the passages and pdf.js document while it is open.
            <p className="px-5 py-4 text-sm leading-6 text-content-muted">{t("expandedView")}</p>
          ) : (
            <ChatDocumentEvidence
              key={`${selected.documentId}:${selected.generation}:${selected.citationId}:${evidenceKey(evidence)}`}
              source={selected}
              evidence={evidence}
              view={view}
              onViewChange={onViewChange}
            />
          )}
          {expanded ? (
            <ChatCitationDialog
              key={evidenceKey(evidence)}
              source={selected}
              evidence={evidence}
              view={view}
              returnFocusRef={expandRef}
              fallbackFocusRef={titleRef}
              onClose={onCollapse}
            />
          ) : null}
        </>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2">
          <ol className="flex flex-col gap-1">
            {sources.map((source) => (
              <li key={source.citationId}>
                <ChatSourceRow source={source} onSelect={onSelect} />
              </li>
            ))}
          </ol>
        </div>
      )}
    </>
  );
}

/** A reader shows one occurrence's evidence at a time: a new result, or another occurrence, opens it afresh. */
function evidenceKey(evidence?: OccurrenceEvidence) {
  if (evidence?.state !== "found") return evidence?.state ?? "source";
  return `${evidence.sourceCitationId}:${evidence.segments
    .map((segment) => `${segment.ordinal}.${segment.start}.${segment.end}`)
    .join(",")}`;
}

/** The expanded reader of a saved citation, opened on what the server answered of it, as the panel is. */
function ChatCitationDialog({
  source,
  evidence,
  view,
  returnFocusRef,
  fallbackFocusRef,
  onClose,
}: {
  source: ChatSource;
  evidence?: OccurrenceEvidence;
  view?: EvidenceView;
  returnFocusRef: RefObject<HTMLElement | null>;
  fallbackFocusRef: RefObject<HTMLElement | null>;
  onClose: () => void;
}) {
  const { t } = useTranslation("reader");
  const ui = useAppTranslation();
  const check = useCitationCheck(source);
  const confirmed = useEvidenceConfirmed(source, evidence);
  if (check.state === "pending" || confirmed === "pending") return null;
  const opening = citationOpening(source, check, evidence, confirmed === "confirmed");
  return (
    <DocumentPreviewDialog
      key={`${check.state}:${opening.selection.generation}`}
      variant="chat"
      fileId={source.fileId ?? undefined}
      selection={opening.selection}
      citedPassage={opening.cited}
      exactOnly={opening.verified}
      notice={
        opening.changed
          ? t("documentChanged")
          : evidence?.state === "checking"
            ? ui("Đang tìm bằng chứng…")
            : undefined
      }
      view={view}
      returnFocusRef={returnFocusRef}
      fallbackFocusRef={fallbackFocusRef}
      onClose={onClose}
    />
  );
}
