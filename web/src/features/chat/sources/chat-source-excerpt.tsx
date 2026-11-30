import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { stripGeneratedTitlePrefix } from "@/features/documents/passage";
import { cn } from "@/lib/utils";
import { citationWindow } from "./chat-citation-check";
import { citedPassage } from "./chat-citation-selection";
import type { ChatSource } from "./chat-evidence";

/** Cited text of a source as an inline block, so it can sit inside buttons and hover cards alike. */
export function SourceExcerpt({ source, className }: { source: ChatSource; className?: string }) {
  const { t } = useTranslation("reader");
  const style = cn("block text-sm leading-5 break-words text-content-secondary", className);
  if (source.web)
    return <span className={style}>{source.web.excerpt || new URL(source.web.url).hostname}</span>;
  if (source.fileId != null)
    return <span className={style}>{source.fileLocation ? t("fileExcerpt") : t("wholeFile")}</span>;
  return <DocumentSourceExcerpt source={source} className={style} />;
}

function DocumentSourceExcerpt({
  source,
  className,
}: {
  source: Extract<ChatSource, { documentId: string }>;
  className: string;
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
  const passage = detail.data?.passages.find((candidate) => candidate.ordinal === ordinal);
  const excerpt =
    detail.data?.citation === "CITED" && passage
      ? stripGeneratedTitlePrefix(passage.content, detail.data.title).trim()
      : "";
  return (
    <span className={className}>
      {detail.isPending
        ? t("loadingExcerpt")
        : detail.isError
          ? t("unavailable")
          : detail.data.citation === "DOCUMENT_CHANGED"
            ? t("documentChanged")
            : excerpt || t("openContext")}
    </span>
  );
}
