import { getDocument, type PDFDocumentProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import { join } from "node:path";
import { words, type Word } from "./score.ts";

/**
 * The words of a PDF original, read with pdf.js in Node from the same bytes the reader displays: each page's text
 * items placed through the page's displayed viewport at scale 1, joined into lines, and every word given the centre
 * of the item it starts in. A page without a text layer (a scan) has no words.
 */

const PDFJS = join(import.meta.dirname, "../../node_modules/pdfjs-dist");

type Item = { str: string; transform: number[]; width: number; hasEOL: boolean };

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

export async function pdfPageWords(pdf: PDFDocumentProxy, pageNumber: number): Promise<Word[]> {
  const page = await pdf.getPage(pageNumber);
  const viewport = page.getViewport({ scale: 1 });
  const content = await page.getTextContent();
  const segments: { start: number; end: number; x: number; y: number }[] = [];
  let raw = "";
  let previous: { right: number; base: number; height: number; eol: boolean } | undefined;
  for (const entry of content.items) {
    if (!("str" in entry)) continue;
    const item = entry as Item;
    if (!item.str) {
      if (item.hasEOL && previous) previous.eol = true;
      continue;
    }
    const [, , c = 0, d = 0, e = 0, f = 0] = multiply(viewport.transform, item.transform);
    const height = Math.hypot(c, d);
    if (previous) {
      const newLine = previous.eol || Math.abs(f - previous.base) > previous.height / 2;
      if (newLine || e - previous.right > height * 0.15) raw += " ";
    }
    segments.push({
      start: raw.length,
      end: raw.length + item.str.length,
      x: (e + item.width / 2) / viewport.width,
      y: (f - height / 2) / viewport.height,
    });
    raw += item.str;
    previous = { right: e + item.width, base: f, height, eol: item.hasEOL };
  }
  page.cleanup();
  let at = 0;
  return words(raw).map((word) => {
    while (at < segments.length - 1 && segments[at]!.end <= word.start) at += 1;
    const segment = segments[at]!;
    return { text: word.text, unit: pageNumber, x: segment.x, y: segment.y };
  });
}
