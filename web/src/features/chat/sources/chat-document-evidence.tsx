import { DocumentPreviewContent } from "@/features/documents/document-preview-content";
import { documentOriginalReader } from "@/features/documents/document-original-reader";
import type { DocumentSelection } from "@/features/documents/document-preview-dialog";
import { useDocumentReading, type CitedPassage } from "@/features/documents/document-reading";
import type { EvidenceView } from "@/features/documents/evidence-order";
import { EvidenceViewSwitch } from "@/features/documents/evidence-view-switch";
import { readSourceLocation } from "@/features/documents/source-provenance";
import { useAppTranslation } from "@/i18n/use-app-translation";
import { useTranslation } from "react-i18next";
import { citationOpening, useCitationCheck } from "./chat-citation-check";
import type { ChatSource } from "./chat-evidence";

/**
 * One document citation inside the narrow panel: its passages and its stored original share the reading
 * state. A document's citation carries no match (#1011), so both open at the document's start and mark nothing;
 * a conversation file's indexed citation opens on the passage its search matched when the server confirmed its
 * text (#1005).
 */
export function ChatDocumentEvidence({
  source,
  view,
  onViewChange,
}: {
  source: ChatSource;
  view?: EvidenceView;
  onViewChange: (view: EvidenceView) => void;
}) {
  const ui = useAppTranslation();
  const check = useCitationCheck(source);
  if (check.state === "pending")
    return (
      <p role="status" className="py-12 text-center font-main-ui-body text-content-secondary">
        {ui("Đang tải nội dung tài liệu…")}
      </p>
    );
  const opening = citationOpening(source, check);
  return (
    <>
      {opening.changed ? <DocumentChangedNote /> : null}
      <CitedEvidence
        key={`${check.state}:${opening.selection.generation}`}
        source={source}
        selection={opening.selection}
        cited={opening.cited}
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
  view,
  onViewChange,
}: {
  source: ChatSource;
  selection: DocumentSelection;
  cited?: CitedPassage;
  view?: EvidenceView;
  onViewChange: (view: EvidenceView) => void;
}) {
  const reading = useDocumentReading(selection, "chat", source.fileId ?? undefined, cited);
  const location = readSourceLocation(selection.matches[0]?.provenance ?? []);
  // The original is the generation the passage reader served (#1005), the current one when the file changed.
  const original = source.documentId
    ? {
        reader: documentOriginalReader("chat", source.documentId, selection.generation),
        filename: source.title,
        mediaType: source.mediaType,
        pages: location.pages,
        boxes: location.boxes,
        citations: reading.citations,
        pending: reading.pending,
        sections: reading.sections,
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
