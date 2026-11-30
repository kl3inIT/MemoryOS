import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { stripGeneratedTitlePrefix } from "@/features/documents/passage";
import { cn } from "@/lib/utils";
import { citationWindow } from "./chat-citation-check";
import { citedPassage } from "./chat-citation-selection";
import type { ChatSource } from "./chat-evidence";

/**
 * Cited text of a source as an inline block, so it can sit inside buttons and hover cards alike. A Document
 * citation quotes the passage the reader marks, and only while the server confirms it is the cited text; otherwise
 * nothing is quoted and the caller keeps the source's title and details. {@code quote} draws a quoted text as one.
 */
export function SourceExcerpt({
  source,
  className,
  quote = false,
}: {
  source: ChatSource;
  className?: string;
  quote?: boolean;
}) {
  const { t } = useTranslation("reader");
  const style = cn("block text-sm leading-5 break-words text-content-secondary", className);
  const quoted = cn(style, quote && "border-l-2 border-evidence-highlight-border pl-3");
  if (source.web)
    return (
      <span className={quoted}>{source.web.excerpt || new URL(source.web.url).hostname}</span>
    );
  if (source.fileId != null)
    return <span className={style}>{source.fileLocation ? t("fileExcerpt") : t("wholeFile")}</span>;
  return <DocumentSourceExcerpt source={source} className={style} quoted={quoted} />;
}

function DocumentSourceExcerpt({
  source,
  className,
  quoted,
}: {
  source: Extract<ChatSource, { documentId: string }>;
  className: string;
  quoted: string;
}) {
  const { t } = useTranslation("reader");
  const ordinal = citedPassage(source).ordinal;
  // The cited window, named as the reader names it, so the server says whether the passage there is still the cited
  // text; only then is its text quoted.
  const detail = useQuery({
    ...citationWindow(source),
    // Short-lived hover data. Opening the full reader always revalidates the
    // requested document generation.
    staleTime: 30_000,
    gcTime: 30_000,
  });
  if (detail.isPending) return <span className={className}>{t("loadingExcerpt")}</span>;
  if (detail.isError) return <span className={className}>{t("unavailable")}</span>;
  if (detail.data.citation === "DOCUMENT_CHANGED")
    return <span className={className}>{t("documentChanged")}</span>;
  const passage = detail.data.passages.find((candidate) => candidate.ordinal === ordinal);
  const excerpt =
    detail.data.citation === "CITED" && passage
      ? stripGeneratedTitlePrefix(passage.content, detail.data.title).trim()
      : "";
  return excerpt ? <span className={quoted}>{excerpt}</span> : null;
}
