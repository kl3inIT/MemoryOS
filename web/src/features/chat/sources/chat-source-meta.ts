import type { useAppTranslation } from "@/i18n/use-app-translation";
import { documentSourceLabels } from "@/features/documents/document-source-presentation";
import type { ChatSource } from "./chat-evidence";

type Translate = ReturnType<typeof useAppTranslation>;

/**
 * Type and provider as plain text, for places that cannot hold a link. No page or sheet is shown (#1011): a
 * citation's recorded provenance is the cited window's, not where the evidence for the statement is.
 */
export function sourceMeta(source: ChatSource, ui: Translate): string[] {
  if (source.web) return [];
  const labels = documentSourceLabels(source.mediaType, source.sourceTypes);
  return [
    ...(labels.type ? [ui(labels.type)] : []),
    ...labels.providers.map((provider) => ui(provider)),
  ];
}

/** Host and path without protocol or `www.`, the way search results print a URL. */
export function webDisplayUrl(value: string) {
  const url = new URL(value);
  return `${url.hostname.replace(/^www\./, "")}${url.pathname === "/" ? "" : url.pathname}`;
}
