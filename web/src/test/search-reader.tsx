import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { vi } from "vitest";
import { DocumentPreviewDialog } from "@/features/documents/document-preview-dialog";
import type { DocumentSourceType } from "@/features/documents/document-source-presentation";
import { queryTerms, sectionMatchKind } from "@/features/search/results/search-presentation";
import { server } from "./msw";

export type Passage = { ordinal: number; content: string; provenanceJson: string };

/** A Search result opened in the reader: what the API answers for it, and the question it was found with. */
export type Opened = {
  title: string;
  /** The title the result carries now, when it is not the one the passages were indexed under. */
  shownTitle?: string;
  mediaType: string;
  sourceTypes?: readonly DocumentSourceType[];
  passages: readonly Passage[];
  query: string;
  /** The passages that matched, best first. */
  matched: readonly number[];
  original?: () => Blob | string | undefined;
  sheets?: unknown;
  lines?: readonly unknown[];
  sentences?: readonly string[];
};

/** jsdom has no Custom Highlight API: this registry stands in for it and tells what is painted under each name. */
export function recordHighlights() {
  const registry = new Map<string, { ranges: Range[] }>();
  vi.stubGlobal(
    "Highlight",
    class {
      priority = 0;
      ranges: Range[];
      constructor(...ranges: Range[]) {
        this.ranges = ranges;
      }
    },
  );
  vi.stubGlobal("CSS", { highlights: registry });
  const painted = (name: string) =>
    registry.get(name)?.ranges.map((range) => range.toString()) ?? [];
  return {
    /** The whole question, its lone words, what is lightly filled, and what is only edged. */
    phrases: () => painted("memoryos-citation-term"),
    words: () => painted("memoryos-citation-word"),
    filled: () => painted("memoryos-citation"),
    edged: () => painted("memoryos-citation-outline"),
  };
}

/** jsdom draws no canvas, observes no scroll and lays nothing out; what the readers ask of them is stood in here. */
export function layOutPage() {
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  document.adoptedStyleSheets = [];
  const box = { offsetHeight: 600, offsetWidth: 800, clientHeight: 600, clientWidth: 800 };
  for (const [property, value] of Object.entries(box))
    Object.defineProperty(HTMLElement.prototype, property, { configurable: true, value });
  URL.createObjectURL = () => "blob:picture";
  URL.revokeObjectURL = () => undefined;
  return () => {
    for (const property of Object.keys(box))
      Reflect.deleteProperty(HTMLElement.prototype, property);
    Reflect.deleteProperty(document, "adoptedStyleSheets");
    Reflect.deleteProperty(URL, "createObjectURL");
    Reflect.deleteProperty(URL, "revokeObjectURL");
  };
}

const DOCUMENT = "4f7f8a4e-8f43-4a8e-9b1f-0d6a1c2b3e4f";
const GENERATION = "5a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const WINDOW = 20;

/** Opens a Search result in the real reader, with its matches as the Search page hands them over. */
export function openResult(opened: Opened) {
  const { passages, query, matched } = opened;
  const title = opened.shownTitle ?? opened.title;
  const content = (ordinal: number) =>
    passages.find((passage) => passage.ordinal === ordinal)?.content ?? "";
  server.use(
    http.get("*/api/search/documents/:id/original", () => {
      const original = opened.original?.();
      return original === undefined
        ? HttpResponse.json({ code: "SEARCH_DOCUMENT_UNAVAILABLE" }, { status: 404 })
        : new HttpResponse(original);
    }),
    http.get("*/api/search/documents/:id/spreadsheet", () =>
      HttpResponse.json({ sheets: opened.sheets ?? [] }),
    ),
    http.get("*/api/search/documents/:id/passages/:ordinal/lines", () =>
      HttpResponse.json({ lines: opened.lines ?? [] }),
    ),
    http.post("*/api/search/documents/:id/passages/:ordinal/sentences", () =>
      HttpResponse.json({
        sentences: (opened.sentences ?? []).map((text) => ({ start: 0, end: text.length, text })),
      }),
    ),
    http.get("*/api/search/documents/:id", ({ request }) => {
      const from = Number(new URL(request.url).searchParams.get("from") ?? 0);
      const shown = passages.filter(({ ordinal }) => ordinal >= from && ordinal < from + WINDOW);
      return HttpResponse.json({
        documentId: DOCUMENT,
        generation: GENERATION,
        title,
        mediaType: opened.mediaType,
        passages: shown,
        firstOrdinal: from,
        totalChunks: passages.length,
        hasMore: passages.some(({ ordinal }) => ordinal >= from + WINDOW),
      });
    }),
  );
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <DocumentPreviewDialog
        selection={{
          documentId: DOCUMENT,
          generation: GENERATION,
          title,
          mediaType: opened.mediaType,
          sourceTypes: opened.sourceTypes ?? ["FILE"],
          terms: queryTerms(query),
          matches: matched.map((ordinal) => ({
            from: Math.max(0, ordinal - 1),
            matchingOrdinal: ordinal,
            provenance: passages
              .filter((passage) => passage.ordinal === ordinal)
              .map((passage) => passage.provenanceJson),
            kind: sectionMatchKind(content(ordinal), title, query),
          })),
          activeMatchIndex: 0,
        }}
        returnFocusRef={{ current: null }}
        fallbackFocusRef={{ current: null }}
        onClose={vi.fn()}
      />
    </QueryClientProvider>,
  );
  const dialog = screen.getByRole("dialog");
  const cards = () => [
    ...dialog.querySelectorAll<HTMLElement>('[data-slot="citation-rail"] li button'),
  ];
  return {
    dialog,
    cards,
    /** The badge of a match: how it says the passage answers the question. */
    label: (index = 0) =>
      cards()[index]?.querySelector("[data-match-kind]")?.getAttribute("data-match-kind"),
    /** What the rail says became of a match in the reader. */
    status: (index = 0) => cards()[index]?.querySelector("p:last-of-type")?.textContent,
  };
}
