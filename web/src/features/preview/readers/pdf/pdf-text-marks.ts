import type { PdfHighlight } from "@/features/preview/geometry/pdf-pages";
import {
  locatePassage,
  markQuery,
  normalizeForMatch,
  sentenceAround,
  type QueryTerms,
} from "@/features/preview/matching/preview-highlight";

/**
 * The question's marks inside a cited region of a PDF page, found in the page's own text rather than drawn as
 * the whole region. Nothing here knows pdf.js: the reader hands over the page's text items and the regions it
 * would otherwise fill, and gets rectangles back.
 */

/** One run of a page's text, placed on the page at scale 1, top left origin, as the reader displays it. */
export type PlacedText = {
  str: string;
  left: number;
  top: number;
  width: number;
  height: number;
  fontFamily: string;
  /** The run ends its line. */
  eol: boolean;
};

/** A page's text, and the size of the page it was placed on, as displayed at scale 1. */
export type PageText = { items: readonly PlacedText[]; width: number; height: number };

/** A text item as pdf.js `getTextContent` reports it. */
type TextItem = {
  str: string;
  transform: readonly number[];
  width: number;
  fontName: string;
  hasEOL: boolean;
};

type FontStyle = { fontFamily?: string; ascent?: number; descent?: number; vertical?: boolean };

export type Rect = { left: number; top: number; width: number; height: number };

/** What the reader draws for a cited region: the sentences that hold the question and its marks. */
export type PdfMarks = { focus: Rect[]; marks: (Rect & { whole: boolean })[] };

/** Measures `text` set in `fontFamily`, in any unit; only ratios within one run are used. */
export type MeasureText = (text: string, fontFamily: string) => number;

/** Text turned further than this from upright is left out: its marks would not fit a level rectangle. */
const MAX_TILT = 0.02;

/** A vertical step larger than this many lines between two runs of one region starts another block. */
const BLOCK_GAP = 1.6;

/** A gap wider than this many line heights between two runs of one line separates two cells of a table. */
const CELL_GAP = 2;

/** A region with at least this many cell gaps is read as a table. */
const MIN_CELL_GAPS = 2;

/** `m1 × m2` for the 2D affine matrices PDF uses, `[a, b, c, d, e, f]`. */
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

/**
 * Places a page's text items on the page as displayed at scale 1, as pdf.js's own text layer does: through the
 * viewport's transform, from the baseline up by the font's ascent. Runs that are not upright, or set
 * vertically, are left out.
 */
export function placeTextItems(
  items: readonly unknown[],
  styles: Readonly<Record<string, FontStyle>>,
  viewportTransform: readonly number[],
): PlacedText[] {
  const placed: PlacedText[] = [];
  for (const item of items) {
    if (!item || typeof item !== "object" || !("str" in item)) continue;
    const text = item as TextItem;
    const style = styles[text.fontName] ?? {};
    const last = placed.at(-1);
    if (!text.str) {
      if (text.hasEOL && last) last.eol = true;
      continue;
    }
    if (style.vertical) continue;
    const matrix = multiply(viewportTransform, text.transform);
    const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0] = matrix;
    if (Math.abs(Math.atan2(b, a)) > MAX_TILT) continue;
    const height = Math.hypot(c, d);
    if (!(height > 0) || !(text.width > 0)) continue;
    const ascent = style.ascent ?? (style.descent ? 1 + style.descent : 0.8);
    placed.push({
      str: text.str,
      left: e,
      top: f - height * ascent,
      // pdf.js reports the width in page units; the viewport is at scale 1.
      width: text.width,
      height,
      fontFamily: style.fontFamily ?? "sans-serif",
      eol: text.hasEOL,
    });
  }
  return placed;
}

/** A run of the joined text: where it starts in it, and which region or page it was read from. */
type Run = PlacedText & { from: number; group: number };

/**
 * The runs read as one text, in order: a space where the page shows one between two runs, and a block start
 * where the next run is in another region or page, far enough below the last to start another block, or on
 * the next line of a table (`tabular` names the groups read as tables).
 */
function joinRuns(
  items: readonly { item: PlacedText; group: number }[],
  tabular: ReadonlySet<number> = new Set(),
): { raw: string; runs: Run[]; breaks: number[] } {
  const runs: Run[] = [];
  const breaks: number[] = [];
  let raw = "";
  let previous: Run | undefined;
  for (const { item, group } of items) {
    if (previous) {
      const newLine = previous.eol || Math.abs(item.top - previous.top) > previous.height / 2;
      const gap = item.left - (previous.left + previous.width);
      const spaced = /\s$/.test(previous.str) || /^\s/.test(item.str);
      // A table's row is its own block, so the question's focus is the row that holds it, not the whole table.
      if (
        group !== previous.group ||
        item.top - previous.top > previous.height * BLOCK_GAP ||
        (newLine && tabular.has(group))
      ) {
        raw += " ";
        breaks.push(raw.length);
      } else if (!spaced && (newLine || gap > item.height * 0.15)) raw += " ";
    }
    previous = { ...item, from: raw.length, group };
    runs.push(previous);
    raw += item.str;
  }
  return { raw, runs, breaks };
}

/**
 * The question's marks and the sentences holding them inside `regions` (rendered pixels), with the page's text
 * scaled by `scale` onto the rendering. `undefined` when no text of the page falls inside the regions, as on a
 * scan, so the caller draws the region as recorded; empty lists when there is text but nothing of the question
 * is in it, as for a match found by meaning.
 */
export function markPdfRegions(
  text: PageText,
  regions: readonly Rect[],
  scale: number,
  terms: QueryTerms,
  measure: MeasureText,
): PdfMarks | undefined {
  const inside: { item: PlacedText; region: number }[] = [];
  for (const item of text.items) {
    const centreX = (item.left + item.width / 2) * scale;
    const centreY = (item.top + item.height / 2) * scale;
    const region = regions.findIndex(
      (rect) =>
        centreX >= rect.left &&
        centreX <= rect.left + rect.width &&
        centreY >= rect.top &&
        centreY <= rect.top + rect.height,
    );
    if (region >= 0) inside.push({ item, region });
  }
  const { raw, runs, breaks } = joinRuns(
    inside.map(({ item, region }) => ({ item, group: region })),
    tabularRegions(inside),
  );
  if (!runs.length) return undefined;
  const document = normalizeForMatch(raw);
  const found = markQuery(document, terms);
  if (!found.length) return { focus: [], marks: [] };
  const focus: Rect[] = [];
  let focused = -1;
  for (const mark of found) {
    if (mark.start < focused) continue;
    const sentence = sentenceAround(raw, mark, { start: 0, end: raw.length }, breaks);
    focus.push(...spanRects(runs, sentence.start, sentence.end, scale, measure, 2));
    focused = sentence.end;
  }
  const marks = found.flatMap((mark) =>
    spanRects(runs, mark.start, mark.end, scale, measure, 1).map((rect) => ({
      ...rect,
      whole: mark.whole,
    })),
  );
  return { focus, marks };
}

/** The whole page as one region: every run of its text falls inside it. */
const WHOLE_PAGE: readonly Rect[] = [{ left: -1e9, top: -1e9, width: 2e9, height: 2e9 }];

/**
 * Where a cited region's text says nothing (its region holds no run of the page's text layer, as when the region
 * was recorded on a figure or a broken-font line), the question's marks and sentences anywhere on the page:
 * `undefined` when the page has no text at all, empty lists when its text holds none of the question.
 */
export function markPdfPage(
  text: PageText,
  scale: number,
  terms: QueryTerms,
  measure: MeasureText,
): PdfMarks | undefined {
  return markPdfRegions(text, WHOLE_PAGE, scale, terms, measure);
}

/**
 * Where a passage whose provenance recorded its pages but no region is on those pages, found in their own text
 * with the locator the text originals use: one region a line it covers, in the frame of the page as displayed,
 * so the reader draws it as it draws a recorded region. The pages are read in order as one text, so a passage
 * that runs over a page break is found as well. `undefined` when the pages hold no text, as a scan, or the
 * passage is not in it; the reader reports a passage found here as approximate whatever the locator said,
 * because it was matched in text rather than read from where the extraction found it. With `exact`, only a passage
 * whose text the pages hold once is placed (#1006).
 */
export function locatePdfPassage(
  pages: readonly (PageText & { page: number })[],
  passage: string,
  section: string | undefined,
  measure: MeasureText,
  exact = false,
): PdfHighlight[] | undefined {
  const { raw, runs } = joinRuns(
    pages.flatMap((text, group) => text.items.map((item) => ({ item, group }))),
  );
  if (!runs.length) return undefined;
  const found = locatePassage(normalizeForMatch(raw), passage, section);
  // Asked for an exact place, a passage found only near its heading or by its ends is placed nowhere.
  if (found.confidence === "none" || (exact && found.confidence !== "exact")) return undefined;
  const boxes = pages.flatMap((text, group) =>
    spanRects(
      runs.filter((run) => run.group === group),
      found.start,
      found.end,
      1,
      measure,
      0,
    ).flatMap((rect): PdfHighlight[] => {
      const left = Math.max(0, rect.left);
      const top = Math.max(0, rect.top);
      const right = Math.min(text.width, rect.left + rect.width);
      const bottom = Math.min(text.height, rect.top + rect.height);
      if (right <= left || bottom <= top) return [];
      return [
        {
          page: text.page,
          left,
          top,
          right,
          bottom,
          origin: "TOPLEFT",
          frame: { width: text.width, height: text.height },
        },
      ];
    }),
  );
  return boxes.length ? boxes : undefined;
}

/**
 * The regions read as tables: their lines are broken into cells by wide gaps more than once. A table's rows end
 * no sentence, so in them a line, not a sentence, is what holds the question.
 */
function tabularRegions(inside: readonly { item: PlacedText; region: number }[]): Set<number> {
  const gaps = new Map<number, number>();
  for (let index = 1; index < inside.length; index += 1) {
    const { item, region } = inside[index]!;
    const { item: previous, region: before } = inside[index - 1]!;
    if (region !== before || previous.eol) continue;
    if (Math.abs(item.top - previous.top) > previous.height / 2) continue;
    if (item.left - (previous.left + previous.width) > item.height * CELL_GAP)
      gaps.set(region, (gaps.get(region) ?? 0) + 1);
  }
  return new Set([...gaps].filter(([, count]) => count >= MIN_CELL_GAPS).map(([region]) => region));
}

/**
 * The rectangles covering `raw[start, end)`: one a run, the run's width shared among its characters in
 * proportion to their measured width, and runs that continue one line joined into one rectangle.
 */
function spanRects(
  runs: readonly Run[],
  start: number,
  end: number,
  scale: number,
  measure: MeasureText,
  pad: number,
): Rect[] {
  const rects: Rect[] = [];
  for (const run of runs) {
    const from = Math.max(start, run.from) - run.from;
    const to = Math.min(end, run.from + run.str.length) - run.from;
    if (from >= to) continue;
    const whole = measure(run.str, run.fontFamily);
    const at = (index: number) =>
      whole > 0
        ? (measure(run.str.slice(0, index), run.fontFamily) / whole) * run.width
        : (index / run.str.length) * run.width;
    const left = (run.left + at(from)) * scale;
    const right = (run.left + at(to)) * scale;
    const rect = {
      left: left - pad,
      top: run.top * scale - pad,
      width: right - left + pad * 2,
      height: run.height * scale + pad * 2,
    };
    const last = rects.at(-1);
    if (
      last &&
      Math.abs(last.top - rect.top) < rect.height / 2 &&
      rect.left - (last.left + last.width) < rect.height
    ) {
      const lastRight = Math.max(last.left + last.width, rect.left + rect.width);
      const top = Math.min(last.top, rect.top);
      last.height = Math.max(last.top + last.height, rect.top + rect.height) - top;
      last.top = top;
      last.width = lastRight - last.left;
    } else rects.push(rect);
  }
  return rects;
}
