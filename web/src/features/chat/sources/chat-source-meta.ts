import type { useAppTranslation } from "@/i18n/use-app-translation";
import { documentSourceLabels } from "@/features/documents/document-source-presentation";
import type { ChatSource } from "./chat-evidence";

type Translate = ReturnType<typeof useAppTranslation>;

/**
 * Type and provider as plain text, for places that cannot hold a link. No page or sheet from the cited passage: until
 * #1006 the reader opens at the document's start, so a saved location would describe nothing it shows (#1011's
 * rule); the provenance stays stored and in the API.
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
