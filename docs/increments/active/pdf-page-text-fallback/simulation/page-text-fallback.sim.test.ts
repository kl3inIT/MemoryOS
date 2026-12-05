/**
 * Simulation of the PDF page-text fallback (PR #979) on the citation-locating benchmark's PDF citations: every
 * PDF passage keeps its `page_no` and loses its `bbox`, and is placed the way the web reader of the tree this file
 * is copied into places a citation without a box. Not a staging measurement: no browser, no Search, no ranking,
 * and no question (a Search question can narrow what is drawn inside a region; here what is placed is drawn).
 *
 * It runs in a checkout of the web app at any commit, with main's `tests/citation-bench/score.ts` and
 * `pdf-words.ts` copied beside it and `vitest.sim.config.ts` beside `vitest.config.ts`; see the increment's
 * verification.md. Inputs, all read from the environment:
 *
 * - `SIM_ROWS`: a benchmark results file (one row per citation), for which citations to place;
 * - `SIM_PASSAGES`: the documents' passages as `GET /api/search/documents/{id}` returns them, by document id;
 * - `SIM_PDFS`: the originals, named `<document id>.pdf` (the benchmark's `MEMORYOS_BENCH_CACHE`);
 * - `SIM_OUT`: where the rows (`.jsonl`) and the summary (`.json`) are written; `SIM_LABEL`: the tree's name.
 */
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { test } from "vitest";
import { passageBody as readerBody, passageSection } from "../../src/features/documents/passage.ts";
import { readSourceLocation } from "../../src/features/documents/source-provenance.ts";
import { pdfBoxRect } from "../../src/features/preview/pdf-pages.ts";
import * as marks from "../../src/features/preview/pdf-text-marks.ts";
import { openPdf, pdfWords, type MeasureRuns } from "./pdf-words.ts";
import { passageBody, pdfRow, summaryOf, type Cited, type Region, type Row } from "./score.ts";

type Passage = { ordinal: number; content: string; provenanceJson: string };
type Documents = Record<string, { passages: Record<string, Passage> }>;
type Box = Parameters<typeof pdfBoxRect>[0] & { page: number };
type Locate = (
  pages: readonly (marks.PageText & { page: number })[],
  passage: string,
  section: string | undefined,
  measure: (text: string, family: string) => number,
) => readonly Box[] | undefined;

const env = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`Missing ${name}`);
  return value;
};

/** The provenance with every `bbox` removed at any depth, so a passage keeps its pages and loses its regions. */
function withoutBoxes(json: string): string {
  const strip = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(strip);
    if (value === null || typeof value !== "object") return value;
    return Object.fromEntries(
      Object.entries(value).flatMap(([key, item]) => (key === "bbox" ? [] : [[key, strip(item)]])),
    );
  };
  try {
    return JSON.stringify(strip(JSON.parse(json)));
  } catch {
    return json;
  }
}

/** The reader measures text on a canvas in the run's font family at 100px; @napi-rs/canvas stands in for it. */
const pdfjsRequire = createRequire(
  join(import.meta.dirname, "../../node_modules/pdfjs-dist/package.json"),
);
const { createCanvas } = pdfjsRequire("@napi-rs/canvas") as {
  createCanvas: (
    w: number,
    h: number,
  ) => {
    getContext: (kind: "2d") => { font: string; measureText: (text: string) => { width: number } };
  };
};
const context = createCanvas(1, 1).getContext("2d");
function measureText(text: string, fontFamily: string) {
  context.font = `100px ${fontFamily}`;
  return context.measureText(text).width;
}
/** As `prefixWidthsIn` (reader-dom.ts) measures the original's runs for the scorer, in Node. */
const measureRuns: MeasureRuns = async (runs) =>
  runs.map(({ str, fontFamily }) =>
    Array.from({ length: str.length + 1 }, (_, index) =>
      measureText(str.slice(0, index), fontFamily),
    ),
  );

/** Fractions of a displayed page, from the rectangle the reader draws at `RENDERED` pixels wide. */
const RENDERED = 1000;

test("PDF passages without a region, placed by this tree's reader", { timeout: 0 }, async () => {
  const label = env("SIM_LABEL");
  const out = env("SIM_OUT");
  const documents = JSON.parse(readFileSync(env("SIM_PASSAGES"), "utf8")) as Documents;
  const cited = readFileSync(env("SIM_ROWS"), "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Row)
    .filter((row) => row.mediaType === "application/pdf");
  // The fallback is in this tree when its PDF text marks can locate a passage in its pages' text.
  const locate = (marks as Record<string, unknown>).locatePdfPassage as Locate | undefined;

  writeFileSync(`${out}.jsonl`, "");
  const rows: Row[] = [];
  let open:
    | {
        id: string;
        pdf: Awaited<ReturnType<typeof openPdf>>;
        words: Awaited<ReturnType<typeof pdfWords>>;
      }
    | undefined;
  const texts = new Map<
    number,
    (marks.PageText & { page: number; view: number[]; rotate: number }) | null
  >();
  for (const row of [...cited].sort((a, b) => a.documentId.localeCompare(b.documentId))) {
    if (open?.id !== row.documentId) {
      await open?.pdf.cleanup();
      const pdf = await openPdf(
        new Uint8Array(readFileSync(join(env("SIM_PDFS"), `${row.documentId}.pdf`))),
      );
      open = { id: row.documentId, pdf, words: await pdfWords(pdf, measureRuns) };
      texts.clear();
    }
    const { pdf, words } = open;
    const readPage = async (pageNumber: number) => {
      if (!texts.has(pageNumber)) {
        try {
          const page = await pdf.getPage(pageNumber);
          // As the reader reads a page's text: pdf.js text content placed through the viewport at scale 1.
          const viewport = page.getViewport({ scale: 1 });
          const content = await page.getTextContent();
          texts.set(pageNumber, {
            page: pageNumber,
            items: marks.placeTextItems(content.items, content.styles, viewport.transform),
            width: viewport.width,
            height: viewport.height,
            view: [...page.view],
            rotate: page.rotate,
          });
        } catch {
          texts.set(pageNumber, null);
        }
      }
      return texts.get(pageNumber)!;
    };

    const passage = documents[row.documentId]?.passages[String(row.ordinal)];
    if (!passage) throw new Error(`No passage ${row.documentId}#${row.ordinal}`);
    const place = readSourceLocation([withoutBoxes(passage.provenanceJson)]);
    let confidence: Row["confidence"] = "none";
    let regions: Region[] = [];
    // As PdfView: a citation with no recorded box and recorded pages is looked for in those pages' text.
    if (place.boxes.length) confidence = "exact";
    else if (locate && place.pages.length) {
      const read = [];
      for (const page of place.pages.filter((one) => one <= pdf.numPages)) {
        const text = await readPage(page);
        if (text) read.push(text);
      }
      const found = read.length
        ? locate(read, readerBody(passage.content), passageSection(passage.content), measureText)
        : undefined;
      if (found) confidence = "approximate";
      regions = (found ?? []).flatMap((box) => {
        const text = texts.get(box.page);
        if (!text) return [];
        const rect = pdfBoxRect(box, { view: text.view, rotate: text.rotate }, RENDERED);
        if (!rect) return [];
        const turned = Math.abs(text.rotate % 180) === 90;
        const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = text.view;
        const shownWidth = turned ? y1 - y0 : x1 - x0;
        const shownHeight = turned ? x1 - x0 : y1 - y0;
        const renderedHeight = (RENDERED * shownHeight) / shownWidth;
        return [
          {
            page: box.page,
            left: rect.left / RENDERED,
            top: rect.top / renderedHeight,
            right: (rect.left + rect.width) / RENDERED,
            bottom: (rect.top + rect.height) / renderedHeight,
          },
        ];
      });
    }
    const base: Cited = {
      question: row.question,
      rank: row.rank,
      citation: row.citation,
      documentId: row.documentId,
      document: row.document,
      mediaType: row.mediaType,
      ordinal: row.ordinal,
      recordedPages: place.pages,
      recordedBoxes: place.boxes.length,
    };
    // Scored as the benchmark scores a PDF citation, from the same original's words.
    const scored = pdfRow(base, { confidence, label }, words, passageBody(passage.content), {
      drawn: regions,
      placed: regions,
    });
    rows.push(scored);
    appendFileSync(`${out}.jsonl`, `${JSON.stringify(scored)}\n`);
  }
  await open?.pdf.cleanup();
  writeFileSync(
    `${out}.json`,
    `${JSON.stringify({ label, fallback: Boolean(locate), ...summaryOf(rows) }, null, 2)}\n`,
  );
});
