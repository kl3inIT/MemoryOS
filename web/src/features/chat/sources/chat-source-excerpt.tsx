import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";
import type { ChatSource } from "./chat-evidence";

/**
 * Cited text of a source as an inline block, so it can sit inside buttons and hover cards alike. Until #1006 shows
 * the evidence of each statement, a Document citation quotes nothing and nothing is read to quote it, so the caller
 * keeps only the source's title and details. {@code quote} draws a quoted text as one.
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
  if (source.web)
    return (
      <span className={cn(style, quote && "border-l-2 border-evidence-highlight-border pl-3")}>
        {source.web.excerpt || new URL(source.web.url).hostname}
      </span>
    );
  if (source.fileId != null)
    return <span className={style}>{source.fileLocation ? t("fileExcerpt") : t("wholeFile")}</span>;
  return null;
}
