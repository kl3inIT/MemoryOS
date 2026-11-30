import { getDocument, type PDFDocumentProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import { join } from "node:path";
import { words, type Word } from "./score.ts";

/**
 * The words of a PDF original, read with pdf.js in Node from the same bytes the reader displays. Each page's text
 * items are taken through the page's displayed viewport at scale 1, so a page turned by `/Rotate` is in the frame
 * the reader draws it in (`pdfBoxRect` in `pdf-pages.ts` places a framed box on a turned page in that frame). Items
 * are joined into lines, and each word is placed on its own along its item's direction of writing: the item's
 * advance shared among its characters in proportion to their measured width, as the reader places a mark
 * (`spanRects` in `pdf-text-marks.ts`, measured by `measure-text.ts`). A page without a text layer (a scan) has no
 * words.
 */

const PDFJS = join(import.meta.dirname, "../../node_modules/pdfjs-dist");

type Item = {
  str: string;
  transform: number[];
  width: number;
  height: number;
  hasEOL: boolean;
  fontName: string;
};

/** One text item of a page, in the displayed page's frame at scale 1. */
export type PdfItem = {
  str: string;
  fontFamily: string;
  /**
   * The item's text matrix in the displayed page's frame, `[a, b, c, d, e, f]`: its text starts at `(e, f)`,
   * `(a, b)` runs along its baseline and `(c, d)` up its glyphs, each as long as the font's size.
   */
  transform: number[];
  /** The length of its text along its direction of writing, in the displayed page's units. */
  advance: number;
  /** Set top to bottom: it is written along `-(c, d)`, not along `(a, b)`. */
  vertical: boolean;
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

/** A page's text items in its displayed frame at scale 1, with the font family pdf.js names. */
export async function readPdfPage(pdf: PDFDocumentProxy, pageNumber: number): Promise<PdfPage> {
  const page = await pdf.getPage(pageNumber);
  const viewport = page.getViewport({ scale: 1 });
  const content = await page.getTextContent();
  const styles = content.styles as Record<string, { fontFamily?: string; vertical?: boolean }>;
  const items: PdfItem[] = [];
  for (const entry of content.items) {
    if (!("str" in entry)) continue;
    const item = entry as Item;
    const last = items.at(-1);
    if (!item.str) {
      if (item.hasEOL && last) last.eol = true;
      continue;
    }
    const style = styles[item.fontName] ?? {};
    const vertical = Boolean(style.vertical);
    // pdf.js reports the advance as the width of a horizontal item and the height of a vertical one, in page units;
    // the viewport at scale 1 only turns the page, so the length is the same in the displayed frame.
    items.push({
      str: item.str,
      fontFamily: style.fontFamily ?? "sans-serif",
      transform: multiply(viewport.transform, item.transform),
      advance: vertical ? item.height : item.width,
      vertical,
      eol: item.hasEOL,
    });
  }
  page.cleanup();
  return { page: pageNumber, width: viewport.width, height: viewport.height, items };
}

type Vector = [number, number];

/**
 * An item's direction of writing as a unit vector, the vector from its baseline to the middle of its glyphs, and its
 * font size; undefined when its matrix gives no direction (a degenerate or non-finite transform).
 */
function frame(item: PdfItem): { along: Vector; middle: Vector; size: number } | undefined {
  const [a = 0, b = 0, c = 0, d = 0] = item.transform;
  const across = Math.hypot(a, b);
  const up = Math.hypot(c, d);
  if (![a, b, c, d].every(Number.isFinite) || !(across > 0) || !(up > 0)) return undefined;
  // A horizontal item runs along (a, b) and its glyphs stand on the baseline, half their height above it; a vertical
  // item runs down its glyphs, along -(c, d), centred on that line.
  return item.vertical
    ? { along: [-c / up, -d / up], middle: [0, 0], size: across }
    : { along: [a / across, b / across], middle: [c / 2, d / 2], size: up };
}

/**
 * The words of a page, each at the centre of its own extent: from where its first letter starts to where its last
 * ends, along the direction of writing of the items it lies in, `prefixes[item][i]` being the measured width of the
 * item's first `i` characters. An item whose text measures nothing shares its advance by its number of characters,
 * as the reader does. A word in an item whose matrix gives no direction, or that has no advance, is not placed: it
 * keeps no position, so it is never inside a drawn region and the row counts it as unplaced.
 */
export function pageWords(page: PdfPage, prefixes: readonly (readonly number[])[]): Word[] {
  const starts: number[] = [];
  let raw = "";
  page.items.forEach((item, index) => {
    const previous = page.items[index - 1];
    if (previous) {
      const before = frame(previous);
      const [e = 0, f = 0] = item.transform.slice(4);
      // Where the previous item ends, and how far this one starts from there, along and across its line.
      const end = before ? point(index - 1, before, previous.str.length) : undefined;
      const gap =
        end && before ? (e - end[0]) * before.along[0] + (f - end[1]) * before.along[1] : 0;
      const off =
        end && before
          ? Math.abs((e - end[0]) * before.along[1] - (f - end[1]) * before.along[0])
          : 0;
      const size = before?.size ?? 0;
      if (previous.eol || !before || off > size / 2 || gap > size * 0.15) raw += " ";
    }
    starts.push(raw.length);
    raw += item.str;
  });
  // Where character `index` of item `at` starts, along the item's direction of writing.
  function point(at: number, placed: { along: Vector }, index: number): Vector {
    const item = page.items[at]!;
    const measured = prefixes[at] ?? [];
    const whole = measured[item.str.length] ?? 0;
    const offset =
      whole > 0
        ? ((measured[index] ?? 0) / whole) * item.advance
        : (index / item.str.length) * item.advance;
    const [, , , , e = 0, f = 0] = item.transform;
    return [e + placed.along[0] * offset, f + placed.along[1] * offset];
  }
  const itemAt = (position: number) => {
    let found = 0;
    while (found < page.items.length - 1 && starts[found + 1]! <= position) found += 1;
    return found;
  };
  return words(raw).map((word) => {
    const first = itemAt(word.start);
    const last = itemAt(Math.max(word.start, word.end - 1));
    const head = page.items[first]!;
    const tail = page.items[last]!;
    const headFrame = frame(head);
    const tailFrame = frame(tail);
    if (!headFrame || !tailFrame || !(head.advance > 0) || !(tail.advance > 0))
      return { text: word.text, unit: page.page };
    const from = point(first, headFrame, word.start - starts[first]!);
    const to = point(last, tailFrame, Math.min(tail.str.length, word.end - starts[last]!));
    return {
      text: word.text,
      unit: page.page,
      x: ((from[0] + to[0]) / 2 + headFrame.middle[0]) / page.width,
      y: ((from[1] + to[1]) / 2 + headFrame.middle[1]) / page.height,
    };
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
