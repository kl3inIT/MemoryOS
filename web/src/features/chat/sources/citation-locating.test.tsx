/// <reference types="node" />
// It reads its fixture originals from disk, so it runs with Node's types; the app program has none of its own.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ReactNode } from "react";
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { passageBody, passageSection } from "@/features/documents/passage";
import { readSourceLocation } from "@/features/documents/source-provenance";
import { placeCitations } from "@/features/preview/citation-highlight";
import { FilePreview, type CitationConfidence } from "@/features/preview/file-preview";
import type { PreviewContent } from "@/features/preview/preview-content";
import type { Sheets } from "@/features/preview/preview-kind";
import { i18n } from "@/i18n/index";
import { citationSelection } from "./chat-citation-selection";
import { sourceSchema } from "./chat-evidence";

/*
 * Every passage of a few small originals, run through the locator the reader paints citations with, so a change
 * that stops citations being found in an original fails here rather than on staging. The originals are synthetic
 * (`citation-fixtures/`); their passages are the chunker's own output for their extraction, committed in
 * `chunks.json` and kept current by `CitationFixtureChunksTest` in memoryos-core, which says how to regenerate it.
 *
 * Each passage is cited three ways: alone, as Search gives the original its matching chunk; as part of a Search
 * section, three adjacent passages merged; and as a Chat citation of the window of up to five passages around it
 * that the model read, drawn through `citationSelection` as the Chat reader draws it.
 */

// The source reader first draws source plain, before its highlighter has loaded; that drawing is located here.
vi.mock("@/components/assistant-ui/elements/code-renderers.aui", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  HighlightedCode: ({ code }: { code: string }) => (
    <pre>
      <code>{code}</code>
    </pre>
  ),
}));

/*
 * jsdom runs neither pdf.js nor its worker. In their place a document of the fixture's pages, each holding the
 * text items pdf.js reads from a text PDF: the reader asks it for pages and their text as it asks pdf.js.
 */
const pdf = vi.hoisted(() => ({ pages: [] as unknown[][] }));
vi.mock("react-pdf", async () => {
  const { useEffect } = await import("react");
  const page = (pageNumber: number) => ({
    view: [0, 0, 612, 792],
    rotate: 0,
    getViewport: ({ scale }: { scale: number }) => ({
      transform: [scale, 0, 0, -scale, 0, 792 * scale],
      width: 612 * scale,
      height: 792 * scale,
    }),
    getTextContent: async () => ({
      items: pdf.pages[pageNumber - 1] ?? [],
      styles: { F1: { fontFamily: "serif", ascent: 0.8 } },
    }),
  });
  return {
    Document: ({
      children,
      onLoadSuccess,
    }: {
      children: ReactNode;
      onLoadSuccess?: (document: object) => void;
    }) => {
      useEffect(() => {
        onLoadSuccess?.({ numPages: pdf.pages.length, getPage: async (n: number) => page(n) });
      }, [onLoadSuccess]);
      return <>{children}</>;
    },
    Page: ({
      pageNumber,
      onLoadSuccess,
      onRenderSuccess,
    }: {
      pageNumber: number;
      onLoadSuccess?: (page: object) => void;
      onRenderSuccess?: () => void;
    }) => {
      useEffect(() => {
        onLoadSuccess?.(page(pageNumber));
        onRenderSuccess?.();
      }, [pageNumber, onLoadSuccess, onRenderSuccess]);
      return null;
    },
    pdfjs: { version: "0", PDFDataRangeTransport: class {} },
  };
});
vi.mock("@/features/preview/pdf-reader-worker", () => ({ useReaderWorker: () => undefined }));

type Chunk = { ordinal: number; content: string; provenanceJson: string };
type Citations = { texts: string[]; sections: (string | undefined)[]; provenance: string[][] };
type Shape = "search" | "section" | "chat";

const fixture = (name: string) => join(import.meta.dirname, "citation-fixtures", name);
const text = (name: string) => readFileSync(fixture(name), "utf8");
const chunks = JSON.parse(text("chunks.json")) as Record<string, Chunk[]>;
const NAME = "quy-che-cong-tac-phi";

/** The passages `from`–`to` as the reader reads a cited range: bodies joined, under the first one's heading. */
function cited(all: readonly Chunk[], from: number, to: number, provenance: string[]) {
  const range = all.filter((chunk) => chunk.ordinal >= from && chunk.ordinal <= to);
  return {
    text: range.map((chunk) => passageBody(chunk.content)).join("\n"),
    section: passageSection(range[0]!.content),
    provenance,
  };
}

function citations(kind: string, shape: Shape): Citations {
  const all = chunks[kind]!;
  const last = all.length - 1;
  const each =
    shape === "search"
      ? all.map((chunk) => cited(all, chunk.ordinal, chunk.ordinal, [chunk.provenanceJson]))
      : shape === "section"
        ? all.slice(0, Math.max(1, all.length - 2)).map((chunk) =>
            cited(
              all,
              chunk.ordinal,
              Math.min(last, chunk.ordinal + 2),
              all.slice(chunk.ordinal, chunk.ordinal + 3).map((one) => one.provenanceJson),
            ),
          )
        : all.map((chunk) => {
            const window = all.slice(Math.max(0, chunk.ordinal - 2), chunk.ordinal + 3);
            const source = sourceSchema.parse({
              citationId: 1,
              documentId: "4f7f8a4e-8f43-4a8e-9b1f-0d6a1c2b3e4f",
              generation: "5a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d",
              title: NAME,
              startOrdinal: window[0]!.ordinal,
              endOrdinal: window.at(-1)!.ordinal,
              matchingOrdinal: chunk.ordinal,
              provenance: window.map(({ ordinal, provenanceJson }) => ({
                ordinal,
                provenanceJson,
              })),
            });
            const match = citationSelection(source).matches[0]!;
            return cited(
              all,
              match.matchingOrdinal,
              match.matchingEndOrdinal ?? match.matchingOrdinal,
              [...(match.provenance ?? [])],
            );
          });
  return {
    texts: each.map((one) => one.text),
    sections: each.map((one) => one.section),
    provenance: each.map((one) => one.provenance),
  };
}

/** Where the reader placed each citation in the original it rendered, in citation order. */
async function placedIn(content: PreviewContent, filename: string, cited: Citations) {
  const onPlaced = vi.fn<(found: readonly CitationConfidence[]) => void>();
  render(
    <FilePreview
      content={content}
      filename={filename}
      download="/original"
      citations={{
        texts: cited.texts,
        sections: cited.sections,
        rows: cited.provenance.map((provenance) => {
          const place = readSourceLocation(provenance);
          return place.row === undefined ? undefined : { sheet: place.sheet, row: place.row };
        }),
        onPlaced,
      }}
    />,
  );
  await waitFor(() => expect(onPlaced).toHaveBeenCalled(), { timeout: 5000 });
  return onPlaced.mock.lastCall![0];
}

/** A text PDF's pages as pdf.js reads their text, a block for each line, for the same locator. */
function placedInPdfText(cited: Citations) {
  const pages = JSON.parse(text(`${NAME}.pdf-text.json`)) as { page: number; lines: string[] }[];
  const layer = document.body.appendChild(document.createElement("div"));
  for (const { lines } of pages) {
    const page = layer.appendChild(document.createElement("div"));
    for (const line of lines) page.appendChild(document.createElement("div")).textContent = line;
  }
  return placeCitations(layer, cited.texts, cited.sections).map((placed) => placed.confidence);
}

/**
 * The least share of citations of each shape the locator must place exactly in each original: what it places
 * today. An approximate placement does not count: the anchored fallback finds most passages approximately even
 * when blocks run together (#948), so only the exact share falls when the locator regresses.
 * The passages it misses are a table row read as labelled cells (`Khoản chi: …`), which no rendered table holds
 * verbatim; the first Markdown passage, whose text keeps the file's `#` and `|` marks; and a sheet's header row,
 * which the workbook view renders as the column headings rather than as a row. A heading is no passage of its own
 * (#966) but opens the text of the passage after it, so a section of three passages holds the headings between
 * them as the original does. The sections that run from prose into a table's first rows are placed only
 * approximately, since the table's header row stands between them: 2 of the Word original's 6 sections and 2 of the
 * PDF's 4, the same two places that were 2 of 12 and 2 of 10 while a heading was a passage of its own. Only an
 * answer saved before its matching passage was recorded (#954) draws a range.
 */
const originals: {
  kind: string;
  filename: string;
  content?: () => PreviewContent;
  floor: Record<Shape, number>;
}[] = [
  {
    kind: "docx",
    filename: `${NAME}.docx`,
    content: () => ({ kind: "docx", blob: new Blob([readFileSync(fixture(`${NAME}.docx`))]) }),
    floor: { search: 1, section: 0.66, chat: 1 },
  },
  {
    kind: "pdf",
    filename: `${NAME}.pdf`,
    floor: { search: 1, section: 0.5, chat: 1 },
  },
  {
    kind: "markdown",
    filename: `${NAME}.md`,
    content: () => ({ kind: "markdown", text: text(`${NAME}.md`), truncated: false, bytes: 0 }),
    floor: { search: 0.5, section: 0, chat: 0.5 },
  },
  {
    kind: "text",
    filename: `${NAME}.txt`,
    content: () => ({ kind: "text", text: text(`${NAME}.txt`), truncated: false, bytes: 0 }),
    floor: { search: 1, section: 1, chat: 1 },
  },
  {
    kind: "xlsx",
    filename: `${NAME}.xlsx`,
    content: () => ({ kind: "xlsx", sheets: JSON.parse(text(`${NAME}.sheets.json`)) as Sheets }),
    floor: { search: 0.75, section: 0.5, chat: 0.75 },
  },
];

const share = (
  found: readonly CitationConfidence[],
  counted: (one: CitationConfidence) => boolean,
) => found.filter(counted).length / found.length;

beforeEach(async () => {
  await i18n.changeLanguage("vi");
  // jsdom has no layout; a located passage is scrolled to in a real browser.
  Element.prototype.scrollIntoView = vi.fn();
  // Nor constructed stylesheets, which the Word reader adopts docx-preview's styles as; the text is the same.
  document.adoptedStyleSheets = [];
});
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  Reflect.deleteProperty(document, "adoptedStyleSheets");
});

describe("the passages of each fixture original are located where the reader draws them", () => {
  for (const original of originals) {
    for (const shape of ["search", "section", "chat"] as const) {
      it(`${original.kind}, cited as a ${shape} citation`, async () => {
        const cited = citations(original.kind, shape);
        const found = original.content
          ? await placedIn(original.content(), original.filename, cited)
          : placedInPdfText(cited);
        const exact = share(found, (one) => one === "exact");
        const located = share(found, (one) => one !== "none");
        console.info(
          `${original.kind} ${shape}: ${exact.toFixed(2)} exact, ${located.toFixed(2)} located`,
          JSON.stringify(found),
        );
        expect(found).toHaveLength(cited.texts.length);
        expect(exact).toBeGreaterThanOrEqual(original.floor[shape]);
      });
    }
  }
});

/** The fixture's PDF passages as an extraction that kept their pages and no region records them. */
function withoutRegions(provenance: string): string {
  const strip = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(strip)
      : value && typeof value === "object"
        ? Object.fromEntries(
            Object.entries(value)
              .filter(([key]) => key !== "bbox")
              .map(([key, inner]) => [key, strip(inner)]),
          )
        : value;
  return JSON.stringify(strip(JSON.parse(provenance)));
}

/** A text PDF's pages as pdf.js reads their items: one run a line, set in 11-point type down the page. */
function textPdfPages(): unknown[][] {
  const pages = JSON.parse(text(`${NAME}.pdf-text.json`)) as { page: number; lines: string[] }[];
  return pages.map(({ lines }) =>
    lines.map((line, index) => ({
      str: line,
      transform: [11, 0, 0, 11, 72, 740 - index * 18],
      width: line.length * 5.5,
      fontName: "F1",
      hasEOL: true,
    })),
  );
}

/**
 * Where the PDF reader placed each citation, given each passage's provenance as the dialog reads it. The reader draws
 * only the citation being read, so each is opened in turn, and what the rail would say of it is read with whether
 * anything was drawn for it.
 */
async function placedInPdfReader(cited: Citations) {
  const found: { status: CitationConfidence; drawn: boolean }[] = [];
  for (const [index, provenance] of cited.provenance.entries()) {
    const place = readSourceLocation(provenance);
    const onPlaced = vi.fn<(found: readonly CitationConfidence[]) => void>();
    render(
      <FilePreview
        content={{ kind: "pdf", file: new Blob(["%PDF-"], { type: "application/pdf" }) }}
        filename={`${NAME}.pdf`}
        download="/original"
        citations={{
          texts: cited.texts,
          sections: cited.sections,
          pages: place.pages,
          boxes: place.boxes,
          active: index,
          onPlaced,
        }}
      />,
    );
    await waitFor(() => expect(onPlaced.mock.lastCall?.[0][index]).toBeDefined(), {
      timeout: 5000,
    });
    found.push({
      status: onPlaced.mock.lastCall![0][index]!,
      drawn: document.querySelector('[data-slot="pdf-citation-box"]') !== null,
    });
    cleanup();
  }
  return found;
}

describe("a text PDF whose passages record a page but no region", () => {
  beforeEach(() => {
    pdf.pages = textPdfPages();
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    // jsdom draws on no canvas; a mark is then shared among a run's characters by their count.
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  });
  afterEach(() => vi.unstubAllGlobals());

  /** The least share of citations of each shape located in the pages' own text; each is approximate. */
  const floor: Record<Shape, number> = { search: 1, section: 1, chat: 1 };
  for (const shape of ["search", "section", "chat"] as const) {
    it(`places them on their page from its text, cited as a ${shape} citation`, async () => {
      const each = citations("pdf", shape);
      const cited = { ...each, provenance: each.provenance.map((one) => one.map(withoutRegions)) };
      const placed = await placedInPdfReader(cited);
      const found = placed.map((one) => one.status);
      const located = share(found, (one) => one === "approximate");
      console.info(`pdf page only ${shape}: ${located.toFixed(2)} located`, JSON.stringify(found));
      expect(found).toHaveLength(cited.texts.length);
      expect(found.every((one) => one === "approximate" || one === "none")).toBe(true);
      expect(located).toBeGreaterThanOrEqual(floor[shape]);
      // A citation is drawn on its page, as a recorded region would be, exactly when it is reported placed.
      for (const { status, drawn } of placed) expect(drawn).toBe(status === "approximate");
    }, 30000);
  }

  it("reports a passage on a page without a text layer, a scan, as not placed and draws nothing", async () => {
    pdf.pages = textPdfPages().map(() => []);
    const each = citations("pdf", "search");
    const cited = { ...each, provenance: each.provenance.map((one) => one.map(withoutRegions)) };
    const placed = await placedInPdfReader(cited);
    expect(placed).toEqual(cited.texts.map(() => ({ status: "none", drawn: false })));
  }, 30000);
});
