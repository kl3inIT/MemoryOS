import { useQueries } from "@tanstack/react-query";
import { passageWindow } from "@/features/documents/document-reading";
import { createContext, use } from "react";
import type { DocumentSelection } from "@/features/documents/document-preview-dialog";
import { previewKind } from "@/features/preview/content/preview-kind";
import {
  readChatCitationEvidenceOptions,
  readSharedChatCitationEvidenceOptions,
} from "@/lib/hey-api/@tanstack/react-query.gen";
import type { ChatCitationEvidence, ChatCitationSegment } from "@/lib/hey-api/types.gen";
import type { ChatSource } from "./chat-evidence";

/** The conversation whose answers' citation checks are read, and whether it is read through a share. */
export const CitationSessionContext = createContext<{ sessionId?: string; shared?: boolean }>({});

/** How often a check still running is read again, until it settles or the server says it timed out. */
const CHECKING_POLL_MS = 2000;

/**
 * #1006: what an answer's citation check found, read once the answer is finished and again while it is still
 * running, so a result arrives without a reload. A settled check is not read again.
 */
export function useCitationEvidence(messageId: string, wanted = true) {
  const { sessionId, shared } = use(CitationSessionContext);
  const path = { sessionId: sessionId ?? "", messageId };
  const options = shared
    ? readSharedChatCitationEvidenceOptions({ path })
    : readChatCitationEvidenceOptions({ path });
  const query = {
    ...options,
    retry: false,
    staleTime: Infinity,
    refetchInterval: (read: { state: { data?: ChatCitationEvidence } }) =>
      read.state.data?.status === "CHECKING" ? CHECKING_POLL_MS : false,
  };
  // An answer that is not read registers no query at all, so nothing is kept for it.
  const queries: (typeof query)[] = wanted && sessionId ? [query] : [];
  return useQueries({ queries, combine: (results) => results[0]?.data });
}

/** What one `[n]` occurrence opens on: its verified evidence, a check still running, or nothing to draw. */
export type OccurrenceEvidence =
  | { state: "checking" }
  | { state: "none" }
  | {
      state: "found";
      /** The source the evidence is in: the cited one, or another one of the turn when the number was wrong. */
      sourceCitationId: number;
      moved: boolean;
      segments: readonly ChatCitationSegment[];
    };

const NOTHING: OccurrenceEvidence = { state: "none" };
const CHECKING: OccurrenceEvidence = { state: "checking" };

/**
 * The evidence of the occurrence `index` among the answer's marks `marks` (their numbers in order, as the browser
 * found them). The server numbers the marks of the saved answer by the same rule; when the two disagree, nothing of
 * that answer is drawn rather than another statement's evidence.
 */
export function occurrenceEvidence(
  evidence: ChatCitationEvidence | undefined,
  index: number,
  marks: string,
): OccurrenceEvidence {
  if (evidence?.status === "CHECKING") return CHECKING;
  if (evidence?.status !== "CHECKED") return NOTHING;
  if (evidence.occurrences.map((occurrence) => occurrence.citationId).join(",") !== marks)
    return NOTHING;
  const occurrence = evidence.occurrences[index];
  if (
    !occurrence ||
    occurrence.index !== index ||
    (occurrence.outcome !== "SUPPORTED" && occurrence.outcome !== "MOVED") ||
    occurrence.sourceCitationId == null ||
    !occurrence.segments.length
  )
    return NOTHING;
  return {
    state: "found",
    sourceCitationId: occurrence.sourceCitationId,
    moved: occurrence.outcome === "MOVED",
    segments: occurrence.segments,
  };
}

/** Whether an answer has a Document citation, the only kind its check decides. */
export function citesDocuments(sources: readonly ChatSource[]) {
  return sources.some((source) => source.documentId != null);
}

/**
 * The reader's selection for verified evidence in `source`: one match per segment, at its passage, read with that
 * passage's fingerprint so its text is taken only while the server confirms it, and drawn as the segment's range of
 * it. A workbook's row is placed by the row recorded for it when the segment is that row; anything else keeps only
 * its pages, so no block or table region is filled that the text does not place.
 */
export function evidenceSelection(
  source: Extract<ChatSource, { documentId: string }>,
  segments: readonly ChatCitationSegment[],
): DocumentSelection {
  // A workbook passage is one row, located by the row number recorded for it.
  const workbook = previewKind(source.title, source.mediaType || "") === "xlsx";
  return {
    documentId: source.documentId,
    generation: source.generation,
    title: source.title,
    mediaType: source.mediaType,
    sourceTypes: source.sourceTypes,
    providerUrl: source.providerUrl,
    matches: segments.map((segment) => ({
      from: Math.max(0, segment.ordinal - 2),
      matchingOrdinal: segment.ordinal,
      matchingEndOrdinal: segment.ordinal,
      provenance:
        workbook && segment.kind === "ROW"
          ? source.provenance
              .filter((chunk) => chunk.ordinal === segment.ordinal)
              .map((chunk) => chunk.provenanceJson)
          : source.provenance
              .filter((chunk) => chunk.ordinal === segment.ordinal)
              .map((chunk) => pagesOnly(chunk.provenanceJson)),
      cited: { ordinal: segment.ordinal, fingerprint: segment.fingerprint },
      range: { start: segment.start, end: segment.end },
    })),
    activeMatchIndex: 0,
  };
}

/**
 * The pages a passage's provenance records, without its regions or rows: a sentence is looked for in its page's own
 * text, never drawn as the block or table region it sits in.
 */
function pagesOnly(provenanceJson: string): string {
  const pages = new Set<number>();
  const visit = (value: unknown, depth: number) => {
    if (depth > 4 || value === null || typeof value !== "object") return;
    if (Array.isArray(value)) {
      for (const item of value.slice(0, 60)) visit(item, depth + 1);
      return;
    }
    const record = value as Record<string, unknown>;
    if (Number.isInteger(record.page_no)) pages.add(record.page_no as number);
    for (const nested of Object.values(record)) visit(nested, depth + 1);
  };
  try {
    visit(JSON.parse(provenanceJson), 0);
  } catch {
    return "[]";
  }
  return JSON.stringify([...pages].map((page) => ({ page_no: page })));
}

/**
 * Whether the server still holds every passage of an occurrence's evidence as the check found it: each segment's
 * window is read with its passage named, the same query the reader then reads. Evidence any of whose passages
 * changed is not drawn, and the document opens from its start rather than at those passages.
 */
export function useEvidenceConfirmed(
  source: ChatSource,
  evidence: OccurrenceEvidence | undefined,
): "pending" | "confirmed" | "unconfirmed" | "none" {
  const segments = evidence?.state === "found" && source.documentId ? evidence.segments : [];
  const windows = useQueries({
    queries: segments.map((segment) =>
      passageWindow(
        {
          variant: "chat",
          documentId: source.documentId!,
          generation: source.generation!,
          cited: { ordinal: segment.ordinal, fingerprint: segment.fingerprint },
        },
        Math.max(0, segment.ordinal - 2),
      ),
    ),
    combine: (results) =>
      results.some((result) => result.isPending)
        ? ("pending" as const)
        : results.every((result) => result.data?.citation === "CITED")
          ? ("confirmed" as const)
          : ("unconfirmed" as const),
  });
  return segments.length ? windows : "none";
}
