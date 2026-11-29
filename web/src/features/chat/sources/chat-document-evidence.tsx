import { DocumentPreviewContent } from "@/features/documents/document-preview-content";
import { documentOriginalReader } from "@/features/documents/document-original-reader";
import { useDocumentReading } from "@/features/documents/document-reading";
import type { EvidenceView } from "@/features/documents/evidence-order";
import { EvidenceViewSwitch } from "@/features/documents/evidence-view-switch";
import { readSourceLocation, textPagesOf } from "@/features/documents/source-provenance";
import { citationSelection } from "./chat-citation-selection";
import type { ChatSource } from "./chat-evidence";

/**
 * One document citation inside the narrow panel: its passages and its stored original share the reading
 * state, so the original opens on the same match and paints the passages that were actually cited.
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
  const selection = citationSelection(source);
  const reading = useDocumentReading(selection, "chat", source.fileId ?? undefined);
  const location = readSourceLocation(selection.matches[0]?.provenance ?? []);
  const original =
    source.documentId && source.generation
      ? {
          reader: documentOriginalReader("chat", source.documentId, source.generation),
          filename: source.title,
          mediaType: source.mediaType,
          pages: location.pages,
          boxes: location.boxes,
          textPages: selection.matches.map((match) =>
            textPagesOf(readSourceLocation(match.provenance ?? [])),
          ),
          citations: reading.citations,
          sections: reading.sections,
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
