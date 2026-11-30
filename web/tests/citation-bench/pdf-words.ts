import { getDocument, type PDFDocumentProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import { join } from "node:path";
import { words, type Word } from "./score.ts";

/**
 * The words of a PDF original, read with pdf.js in Node from the same bytes the reader displays. Each page's text
 * items are placed through the page's displayed viewport at scale 1 and joined into lines; each word is then placed
 * on its own, within its item, by the item's width shared among its characters in proportion to their measured
 * width, as the reader places a mark (`spanRects` in `pdf-text-marks.ts`, measured by `measure-text.ts`). A page
 * without a text layer (a scan) has no words.
 */

const PDFJS = join(import.meta.dirname, "../../node_modules/pdfjs-dist");

type Item = { str: string; transform: number[]; width: number; hasEOL: boolean; fontName: string };

/** One text item of a page, at scale 1 in the displayed page's space: `left` and `base` are its baseline's start. */
export type PdfItem = {
  str: string;
  fontFamily: string;
  left: number;
  base: number;
  width: number;
  height: number;
  eol: boolean;
};

/** A page's text items and the size of the page as displayed. */
export type PdfPage = { page: number; width: number; height: number; items: PdfItem[] };

/** Measures each prefix of each run: `[run][i]` is the width of `run.str.slice(0, i)`, in any unit. */
export type MeasureRuns = (
  runs: readonly { str: string; fontFamily: string }[],
) => Promise<number[][]>;

function multiply(m1: readonly number[], m2: readonly number[]): number[] {
  const [a1 = 1, b1 = 0, c1 = 0, d1 = 1, e1 = 0, f1 = 0] = m1;
  const [a2 = 1, b2 = 0, c2 = 0, d2 = 1, e2 = 0, f2 = 0] = m2;
  return [
    a1 * a2 + c1 * b2,
    b1 * a2 + d1 * b2,
    a1 * c2 + c1 * d2,
    b1 * c2 + d1 * d2,
    a1 * e2 + c1 * f2 + e1,
    b1 * e2 + d1 * f2 + f1,
  ];
}

export async function openPdf(bytes: Uint8Array): Promise<PDFDocumentProxy> {
  return getDocument({
    data: bytes,
    cMapUrl: `${PDFJS}/cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${PDFJS}/standard_fonts/`,
    verbosity: 0,
  }).promise;
}

/** A page's text items, placed through its displayed viewport at scale 1, with the font family pdf.js names. */
export async function readPdfPage(pdf: PDFDocumentProxy, pageNumber: number): Promise<PdfPage> {
  const page = await pdf.getPage(pageNumber);
  const viewport = page.getViewport({ scale: 1 });
  const content = await page.getTextContent();
  const styles = content.styles as Record<string, { fontFamily?: string }>;
  const items: PdfItem[] = [];
  for (const entry of content.items) {
    if (!("str" in entry)) continue;
    const item = entry as Item;
    const last = items.at(-1);
    if (!item.str) {
      if (item.hasEOL && last) last.eol = true;
      continue;
    }
    const [, , c = 0, d = 0, e = 0, f = 0] = multiply(viewport.transform, item.transform);
    items.push({
      str: item.str,
      fontFamily: styles[item.fontName]?.fontFamily ?? "sans-serif",
      left: e,
      base: f,
      width: item.width,
      height: Math.hypot(c, d),
      eol: item.hasEOL,
    });
  }
  page.cleanup();
  return { page: pageNumber, width: viewport.width, height: viewport.height, items };
}

/**
 * The words of a page, each at the centre of its own box: from where its first letter starts to where its last ends
 * within the item it starts in, `prefixes[item][i]` being the measured width of the item's first `i` characters. An
 * item whose text measures nothing shares its width by its number of characters, as the reader does.
 */
export function pageWords(page: PdfPage, prefixes: readonly (readonly number[])[]): Word[] {
  const starts: number[] = [];
  let raw = "";
  page.items.forEach((item, index) => {
    const previous = page.items[index - 1];
    if (previous) {
      const newLine = previous.eol || Math.abs(item.base - previous.base) > previous.height / 2;
      if (newLine || item.left - (previous.left + previous.width) > item.height * 0.15) raw += " ";
    }
    starts.push(raw.length);
    raw += item.str;
  });
  let at = 0;
  return words(raw).flatMap((word) => {
    while (at < page.items.length - 1 && starts[at + 1]! <= word.start) at += 1;
    const item = page.items[at];
    if (!item) return [];
    const measured = prefixes[at] ?? [];
    const whole = measured[item.str.length] ?? 0;
    const offset = (index: number) =>
      whole > 0
        ? ((measured[index] ?? 0) / whole) * item.width
        : (index / item.str.length) * item.width;
    const from = Math.max(0, word.start - starts[at]!);
    const to = Math.min(item.str.length, word.end - starts[at]!);
    const centre = item.left + (offset(from) + offset(to)) / 2;
    return [
      {
        text: word.text,
        unit: page.page,
        x: centre / page.width,
        y: (item.base - item.height / 2) / page.height,
      },
    ];
  });
}

/** Every page's words, their items measured together by `measure` (in the browser, as the reader measures). */
export async function pdfWords(pdf: PDFDocumentProxy, measure: MeasureRuns): Promise<Word[]> {
  const pages: PdfPage[] = [];
  for (let page = 1; page <= pdf.numPages; page += 1) pages.push(await readPdfPage(pdf, page));
  const prefixes = await measure(pages.flatMap((page) => page.items));
  let next = 0;
  return pages.flatMap((page) => {
    const own = prefixes.slice(next, next + page.items.length);
    next += page.items.length;
    return pageWords(page, own);
  });
}
