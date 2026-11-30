import type { DocumentSelection } from "@/features/documents/document-preview-dialog";
import type { ChatSource } from "./chat-evidence";

/**
 * What the reader is given to open a Chat citation, read with Chat authority.
 *
 * An indexed document's citation is opened with no match at all (#1011): the passage search matched is not the
 * evidence for the cited statement, so until #1006 verifies that evidence the reader marks nothing, opens at the
 * document's start and shows no cited page, whether or not the source saved `matchingOrdinal`. The saved range,
 * match and provenance stay in the answer for #1005 and #1006.
 *
 * A conversation file's indexed citation keeps the one passage its search matched, as before.
 */
export function citationSelection(source: ChatSource): DocumentSelection {
  const ordinal = source.fileLocation?.ordinal;
  return {
    documentId: source.documentId ?? source.fileId!,
    generation: source.generation ?? source.fileLocation!.generation!,
    title: source.title,
    mediaType: source.mediaType,
    sourceTypes: source.sourceTypes,
    providerUrl: source.providerUrl,
    matches:
      source.documentId || ordinal == null
        ? []
        : [
            {
              from: Math.max(0, ordinal - 2),
              matchingOrdinal: ordinal,
              matchingEndOrdinal: ordinal,
              provenance: [],
            },
          ],
    activeMatchIndex: 0,
  };
}
