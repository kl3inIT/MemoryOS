import { useQueries } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { passageWindow } from "@/features/documents/document-reading";
import { chunkBody } from "@/features/documents/passage";
import type { ChatCitationSegment } from "@/lib/hey-api/types.gen";
import { cn } from "@/lib/utils";
import type { OccurrenceEvidence } from "./chat-citation-evidence";
import type { ChatSource } from "./chat-evidence";

/**
 * Cited text of a source as an inline block, so it can sit inside buttons and hover cards alike. A Document citation
 * quotes only an occurrence's verified evidence (#1006), read through the Chat passage reader while the server
 * confirms its passage; otherwise nothing is quoted and no passage is read, and the caller keeps the source's title
 * and details. {@code quote} draws a quoted text as one.
 */
export function SourceExcerpt({
  source,
  evidence,
  className,
  quote = false,
}: {
  source: ChatSource;
  /** The evidence of the `[n]` occurrence the excerpt is shown for, when it is shown for one. */
  evidence?: OccurrenceEvidence;
  className?: string;
  quote?: boolean;
}) {
  const { t } = useTranslation("reader");
  const style = cn("block text-sm leading-5 break-words text-content-secondary", className);
  const quoted = cn(style, quote && "border-l-2 border-evidence-highlight-border pl-3");
  if (source.web)
    return <span className={quoted}>{source.web.excerpt || new URL(source.web.url).hostname}</span>;
  if (source.fileId != null)
    return <span className={style}>{source.fileLocation ? t("fileExcerpt") : t("wholeFile")}</span>;
  if (evidence?.state !== "found") return null;
  return <EvidenceExcerpt source={source} segments={evidence.segments} className={quoted} />;
}

function EvidenceExcerpt({
  source,
  segments,
  className,
}: {
  source: Extract<ChatSource, { documentId: string }>;
  segments: readonly ChatCitationSegment[];
  className: string;
}) {
  // Each segment's window, named as the reader names it, so the server says whether its passage is still the text
  // the evidence was found in; only then is the segment quoted.
  const text = useQueries({
    queries: segments.map((segment) => ({
      ...passageWindow(
        {
          variant: "chat",
          documentId: source.documentId,
          generation: source.generation,
          cited: { ordinal: segment.ordinal, fingerprint: segment.fingerprint },
        },
        Math.max(0, segment.ordinal - 2),
      ),
      // Short-lived hover data; opening the reader always reads it again.
      staleTime: 30_000,
      gcTime: 30_000,
    })),
    combine: (results) =>
      results
        .map((result, index) => {
          const segment = segments[index]!;
          const passage = result.data?.passages.find(
            (candidate) => candidate.ordinal === segment.ordinal,
          );
          return result.data?.citation === "CITED" && passage
            ? chunkBody(passage.content).slice(segment.start, segment.end).trim()
            : "";
        })
        .filter(Boolean)
        .join(" … "),
  });
  return text ? <span className={className}>{text}</span> : null;
}
