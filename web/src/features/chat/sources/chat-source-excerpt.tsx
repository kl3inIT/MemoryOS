import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";
import type { ChatSource } from "./chat-evidence";

/**
 * Cited text of a source as an inline block, so it can sit inside buttons and hover cards alike. An indexed
 * document's citation has none (#1011): the passage search matched is not the evidence for the statement, and an
 * excerpt of it would read as evidence, so its title and details stand alone and no passage is read for it.
 * {@code quote} draws a quoted text as one.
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
