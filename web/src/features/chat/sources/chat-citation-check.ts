import { useQuery } from "@tanstack/react-query";
import { passageWindow } from "@/features/documents/document-reading";
import type { DocumentSelection } from "@/features/documents/document-preview-dialog";
import type { ChatSource } from "./chat-evidence";
import {
  citationReading,
  citationSelection,
  citedPassage,
  drawsPassage,
  type CitationState,
} from "./chat-citation-selection";

export type CitationCheck =
  | { state: "pending" }
  | { state: "unavailable" }
  | { state: CitationState; generation: string };

/**
 * The window a saved citation opens on, read with its passage named, so the server says what that passage holds
 * now. A reader of the same citation reads the same window, so both share the server's latest answer.
 */
export function citationWindow(source: ChatSource) {
  const cited = citedPassage(source);
  return passageWindow(
    {
      variant: "chat",
      documentId: source.documentId ?? source.fileId!,
      generation: source.generation ?? source.fileLocation!.generation!,
      fileId: source.fileId ?? undefined,
      cited,
    },
    Math.max(0, cited.ordinal - 2),
  );
}

/** Whether a saved Document or file-passage citation can still be drawn, as the server decides it. */
export function useCitationCheck(source: ChatSource): CitationCheck {
  const window = useQuery(citationWindow(source));
  if (window.isPending) return { state: "pending" };
  if (window.isError) return { state: "unavailable" };
  // A window that holds no passage at the cited ordinal cannot establish the cited text either.
  return { state: window.data.citation ?? "UNCONFIRMED", generation: window.data.generation };
}

/**
 * What a saved citation opens on once the server has answered: a conversation file's cited passage when its text is
 * still there, otherwise the document with nothing drawn (see {@link citationReading}). A reader the server refused opens on the saved generation, so it
 * shows the reader's own unavailable state.
 */
export function citationOpening(
  source: ChatSource,
  check: Exclude<CitationCheck, { state: "pending" }>,
) {
  const selection: DocumentSelection =
    check.state === "unavailable"
      ? { ...citationSelection(source), matches: [] }
      : citationReading(source, check.state, check.generation);
  return {
    selection,
    cited: drawsPassage(source, check.state) ? citedPassage(source) : undefined,
    changed: check.state === "DOCUMENT_CHANGED",
  };
}
