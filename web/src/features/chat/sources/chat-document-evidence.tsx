import { useCallback, useMemo, useState } from "react";
import { DocumentPreviewContent } from "@/features/documents/document-preview-content";
import { documentOriginalReader } from "@/features/documents/document-original-reader";
import type { DocumentSelection } from "@/features/documents/document-preview-dialog";
import { useDocumentReading, type CitedPassage } from "@/features/documents/document-reading";
import type { EvidenceView } from "@/features/documents/evidence-order";
import { EvidenceViewSwitch } from "@/features/documents/evidence-view-switch";
import { readSourceLocation } from "@/features/documents/source-provenance";
import type { CitationConfidence } from "@/features/preview/file-preview";
import { useAppTranslation } from "@/i18n/use-app-translation";
import { useTranslation } from "react-i18next";
import { citationOpening, useCitationCheck } from "./chat-citation-check";
import { useEvidenceConfirmed, type OccurrenceEvidence } from "./chat-citation-evidence";
import type { ChatSource } from "./chat-evidence";

const NONE: readonly never[] = [];

/**
 * One document citation inside the narrow panel: its passages and its stored original share the reading
 * state. Opened from an `[n]` occurrence with verified evidence (#1006), both show only that evidence; otherwise
 * the document opens with nothing marked.
 */
export function ChatDocumentEvidence({
  source,
  evidence,
  view,
  onViewChange,
}: {
  source: ChatSource;
  evidence?: OccurrenceEvidence;
  view?: EvidenceView;
  onViewChange: (view: EvidenceView) => void;
}) {
  const ui = useAppTranslation();
  const check = useCitationCheck(source);
  const confirmed = useEvidenceConfirmed(source, evidence);
  if (check.state === "pending" || confirmed === "pending")
    return (
      <p role="status" className="py-12 text-center font-main-ui-body text-content-secondary">
        {ui("Đang tải nội dung tài liệu…")}
      </p>
    );
  const opening = citationOpening(source, check, evidence, confirmed === "confirmed");
  return (
    <>
      {opening.changed ? <DocumentChangedNote /> : null}
      {evidence?.state === "checking" && !opening.changed ? <CheckingNote /> : null}
      <CitedEvidence
        key={`${check.state}:${opening.selection.generation}:${opening.verified}`}
        source={source}
        selection={opening.selection}
        cited={opening.cited}
        verified={opening.verified}
        view={view}
        onViewChange={onViewChange}
      />
    </>
  );
}

function CitedEvidence({
  source,
  selection,
  cited,
  verified,
  view,
  onViewChange,
}: {
  source: ChatSource;
  selection: DocumentSelection;
  cited?: CitedPassage;
  /** The selection is verified evidence: drawn only where it is placed exactly, and quoted where it is not. */
  verified: boolean;
  view?: EvidenceView;
  onViewChange: (view: EvidenceView) => void;
}) {
  const reading = useDocumentReading(selection, "chat", source.fileId ?? undefined, cited);
  const active = reading.activeMatchIndex;
  const match = selection.matches[active];
  const location = readSourceLocation(match?.provenance ?? []);
  // Evidence whose text the server has not confirmed draws nothing, and the original does not open at its page.
  const confirmed = !verified || Boolean(reading.citations[active]);
  const [placed, setPlaced] = useState<readonly CitationConfidence[]>([]);
  // A view reports what it placed on every repaint; only a different answer is worth another render.
  const onPlaced = useCallback(
    (found: readonly CitationConfidence[]) =>
      setPlaced((known) =>
        known.length === found.length && known.every((one, index) => one === found[index])
          ? known
          : found,
      ),
    [],
  );
  // One array for one selection, so the workbook's rows are not placed again on every render.
  const rows = useMemo(
    () =>
      selection.matches.map((each) => {
        const place = readSourceLocation(each.provenance ?? []);
        return place.row === undefined ? undefined : { sheet: place.sheet, row: place.row };
      }),
    [selection.matches],
  );
  const quoted = verified && confirmed && placed[active] === "none";
  const original = source.documentId
    ? {
        reader: documentOriginalReader("chat", source.documentId, selection.generation),
        filename: source.title,
        mediaType: source.mediaType,
        pages: confirmed ? location.pages : NONE,
        boxes: verified ? NONE : location.boxes,
        rows,
        citations: reading.citations,
        pending: reading.pending,
        sections: reading.sections,
        exactOnly: verified,
        onPlaced: verified ? onPlaced : undefined,
        before: quoted ? <EvidenceQuote texts={reading.citations} /> : undefined,
        uncited: selection.matches.length === 0,
      }
    : undefined;
  return (
    <EvidenceViewSwitch
      original={original}
      table={location.table}
      view={view}
      onViewChange={onViewChange}
    >
      <DocumentPreviewContent variant="chat" selection={selection} reading={reading} />
    </EvidenceViewSwitch>
  );
}

/** The evidence found in the passages but placed nowhere in the original: quoted above it, nothing drawn. */
function EvidenceQuote({ texts }: { texts: readonly string[] }) {
  const ui = useAppTranslation();
  const shown = texts.filter((text) => text.trim());
  if (!shown.length) return null;
  return (
    <figure className="shrink-0 border-b border-border-subtle px-5 py-3">
      <figcaption className="text-xs leading-5 text-content-muted">{ui("Bằng chứng")}</figcaption>
      {shown.map((text, index) => (
        <blockquote
          key={index}
          data-slot="evidence-quote"
          className="mt-1 border-l-2 border-border-strong pl-3 text-sm leading-6 break-words whitespace-pre-wrap text-content-primary"
        >
          {text}
        </blockquote>
      ))}
    </figure>
  );
}

/** The line shown while the answer's citations are still being checked; the reader updates when they are. */
function CheckingNote() {
  const ui = useAppTranslation();
  return (
    <p
      role="status"
      className="shrink-0 border-b border-border-subtle px-5 py-2 text-xs leading-5 text-content-secondary"
    >
      {ui("Đang tìm bằng chứng…")}
    </p>
  );
}

/** The line shown above a citation whose document has a newer version than the one the answer read. */
function DocumentChangedNote() {
  const { t } = useTranslation("reader");
  return (
    <p
      role="status"
      className="shrink-0 border-b border-border-subtle px-5 py-2 text-xs leading-5 text-content-secondary"
    >
      {t("documentChanged")}
    </p>
  );
}
