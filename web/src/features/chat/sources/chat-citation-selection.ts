import type { DocumentSelection } from "@/features/documents/document-preview-dialog";
import type { CitedPassage } from "@/features/documents/document-reading";
import { matchingProvenance } from "@/features/documents/source-provenance";
import type { ChatSource } from "./chat-evidence";

/**
 * The cited passages of an indexed document or file citation, read with Chat authority. As in Search, the
 * original is given only the passage that matched: the neighbours the model also read stay in the passage list
 * without being drawn. An answer saved before the match was recorded draws its whole cited range, as it did.
 */
export function citationSelection(source: ChatSource): DocumentSelection {
  const matched = source.fileLocation?.ordinal ?? source.matchingOrdinal ?? undefined;
  const first = matched ?? source.startOrdinal;
  return {
    documentId: source.documentId ?? source.fileId!,
    generation: source.generation ?? source.fileLocation!.generation!,
    title: source.title,
    mediaType: source.mediaType,
    sourceTypes: source.sourceTypes,
    providerUrl: source.providerUrl,
    matches: [
      {
        from: Math.max(0, first - 2),
        matchingOrdinal: first,
        matchingEndOrdinal: matched ?? source.endOrdinal,
        provenance:
          matched === undefined
            ? matchingProvenance(source.provenance, first)
            : source.provenance
                .filter((chunk) => chunk.ordinal === matched)
                .map((chunk) => chunk.provenanceJson),
      },
    ],
    activeMatchIndex: 0,
  };
}

/**
 * The passage a saved citation names, and the fingerprint of its text when it was cited, which the server compares
 * with the passage it serves. An answer saved before fingerprints names its passage without one.
 */
export function citedPassage(source: ChatSource): CitedPassage {
  const ordinal = source.fileLocation?.ordinal ?? source.matchingOrdinal ?? source.startOrdinal;
  const fingerprint = source.fileLocation
    ? source.fileLocation.fingerprint
    : source.provenance.find((chunk) => chunk.ordinal === ordinal)?.fingerprint;
  return fingerprint ? { ordinal, fingerprint } : { ordinal };
}

/** What the server answered of a saved citation: its passage still holds the text, may not, or the file changed. */
export type CitationState = "CITED" | "UNCONFIRMED" | "DOCUMENT_CHANGED";

/**
 * What a reader opens for a saved citation, from the server's answer (owner decision 2026-11-30). A Document citation
 * draws only an occurrence's verified evidence (#1006, `citationOpening`); here, without it, it draws nothing, jumps
 * nowhere and quotes nothing even when the server confirmed its text (the rule #1005, #1006 and #1011 share): it opens
 * the generation the server serves, from its start. A conversation file's passage is still drawn when confirmed.
 */
export function citationReading(
  source: ChatSource,
  state: CitationState,
  generation: string,
): DocumentSelection {
  const selection = citationSelection(source);
  return drawsPassage(source, state) ? selection : { ...selection, generation, matches: [] };
}

/** Whether a saved citation's passage is marked: a conversation file's, once the server confirmed its text. */
export function drawsPassage(source: ChatSource, state: CitationState | "unavailable") {
  return state === "CITED" && source.fileId != null;
}
