import type { PdfHighlight, PlacedOutline } from "@/features/preview/geometry/pdf-pages";
import { alignWords, tokens, words, type Word } from "./scan-line-align";
import {
  markQuery,
  normalizeForMatch,
  type QueryTerms,
} from "@/features/preview/matching/preview-highlight";

/**
 * One text line the OCR located in a cited block of a scan: its page, its text as the OCR read it (or with the
 * passage's diacritics, see `readAccents`) and its quadrilateral, corner by corner, in the space and origin of the
 * block's own box.
 */
export type ScanLine = {
  page: number;
  text: string;
  origin: "TOPLEFT" | "BOTTOMLEFT";
  frame?: { width: number; height: number };
  points: readonly (readonly [number, number])[];
};

/** Points a stroke's outline is sampled at to tell whose line it is. */
const SAMPLES = 64;

/** Whose line a stroke is, once the question's lines are known: one holding the question, or another. */
export type LineTone = "focus" | "faint";

/**
 * Where the question lies in a line's text, `[start, end)`; `whole` when it is the whole question rather than one of
 * its words, as the passage marker tells them apart.
 */
export type QuestionSpan = { start: number; end: number; whole: boolean };

/** The question inside one cited region: the part of a marked line it takes, and that line's stroke when read. */
export type QuestionMark = {
  /** The part of the line's quadrilateral the question takes, as fractions of the region. */
  slab: PlacedOutline;
  /** The line's highlighter stroke, which the mark follows inside the slab; without it the slab is drawn. */
  band?: PlacedOutline;
  /** The whole question is filled with the highlighter's darker step and underlined; a lone word is underlined. */
  whole: boolean;
};

/** A line of a region that holds the question: its quadrilateral and the slabs of it the question takes. */
export type MarkedLine = {
  quad: PlacedOutline;
  slabs: { slab: PlacedOutline; whole: boolean }[];
};

/** A cited region narrowed to the question. */
export type NarrowedRegion = {
  /** The lines that hold the question, as fractions of the placed region: the only ones drawn. */
  lines: PlacedOutline[];
  /** The question itself, drawn over its line. */
  marks: QuestionMark[];
};

/**
 * Where the question lies in each line, by line index: offsets into the line's text. It is looked for in the passage's
 * own text (`passage`), which the result's label was judged on, under its phrase wherever it occurs or under its words
 * when the phrase occurs nowhere, and marked on the words of the lines that are certainly the passage's
 * (`alignWords`), however the OCR read them: "nguyên tác" where the passage reads "nguyên tắc", and not "chủ" where it
 * reads "chu". A word that is not certainly one of the passage's is compared as the OCR read it, diacritics included,
 * with the passage marker's own comparison. The lines are read as one text in their order, so a phrase broken across
 * two lines marks its part in each.
 */
export function lineMarks(
  lines: readonly ScanLine[],
  terms: QueryTerms | undefined,
  passage = "",
): ReadonlyMap<number, QuestionSpan[]> {
  const marked = new Map<number, QuestionSpan[]>();
  if (!lines.length || !terms?.phrase.trim()) return marked;
  const heard = lines.flatMap((line, index) =>
    tokens(line.text).map((word) => ({ ...word, line: index })),
  );
  const read = tokens(passage);
  const aligned = alignWords(heard, read);
  const placed = read.length
    ? markQuery(normalizeForMatch(passage), terms).flatMap(({ start, end, whole }) => {
        // The words of one line the mark takes run from its first to its last, over any the OCR added between.
        const held = new Map<number, QuestionSpan & { line: number }>();
        for (const [at, word] of heard.entries()) {
          const place = aligned[at];
          if (place === undefined || read[place]!.start >= end || read[place]!.end <= start)
            continue;
          const from = held.get(word.line)?.start ?? word.start;
          held.set(word.line, { line: word.line, start: from, end: word.end, whole });
        }
        return [...held.values()];
      })
    : [];
  // The passage says what its words are; the others, and all of them without a passage, are the OCR's own reading.
  const known = heard.filter((_, at) => aligned[at] !== undefined);
  const own = readMarks(lines, terms).filter(
    (mark) =>
      (!placed.length || mark.whole === placed[0]!.whole) &&
      ![...known, ...placed].some(
        (word) => word.line === mark.line && word.start < mark.end && word.end > mark.start,
      ),
  );
  const all = [...placed, ...own].sort(
    (one, other) => one.line - other.line || one.start - other.start,
  );
  for (const { line, ...span } of all) marked.set(line, [...(marked.get(line) ?? []), span]);
  return marked;
}

/** Where the question lies in the lines as the OCR read them. */
function readMarks(
  lines: readonly ScanLine[],
  terms: QueryTerms,
): (QuestionSpan & { line: number })[] {
  const starts: number[] = [];
  let joined = "";
  for (const line of lines) {
    if (joined) joined += "\n";
    starts.push(joined.length);
    joined += line.text;
  }
  return markQuery(normalizeForMatch(joined), terms).flatMap(({ start, end, whole }) =>
    lines.flatMap((line, index) => {
      const from = starts[index]!;
      const to = from + line.text.length;
      return start >= to || end <= from
        ? []
        : [
            {
              line: index,
              start: Math.max(start, from) - from,
              end: Math.min(end, to) - from,
              whole,
            },
          ];
    }),
  );
}

/**
 * The lines of a scanned table that belong to the passage being read. A table's passage holds only its rows
 * `tableRow` to `tableRowEnd`, yet carries every line the OCR located in the table, so a question found in another
 * row would mark a line the passage does not hold. A line is the passage's when each of its words is in the passage's
 * text, compared without case or diacritics as the OCR may read a cell's accents differently; when no line is, the
 * table was read too differently to tell and every line is kept.
 */
export function passageRows(lines: readonly ScanLine[], passage: string): readonly ScanLine[] {
  if (!lines.length || !passage.trim()) return lines;
  const held = new Set(foldedWords(passage));
  const kept = lines.filter((line) => {
    const words = foldedWords(line.text);
    return words.length > 0 && words.every((word) => held.has(word));
  });
  return kept.length ? kept : lines;
}

/**
 * The lines with the diacritics the OCR dropped in them ("Phai tra nguoi ban" for "Phải trả người bán"), read from the
 * passage, whose text is what the result's label was judged on. A line that carries any diacritic keeps the OCR's
 * reading, so a question is compared with it as it stands. In a line that carries none, a word takes the reading the
 * passage gives it where the words beside it are the passage's too, and the place whose neighbours agree most tells
 * two readings apart ("người bán" from "Ban Giám đốc"). A word the passage reads without diacritics, or in two ways
 * its neighbours do not tell apart, or not at all, stays as it is: a number, a code, an English line.
 */
export function readAccents(lines: readonly ScanLine[], passage: string): readonly ScanLine[] {
  const read = words(passage);
  if (!read.length) return lines;
  const places = new Map<string, number[]>();
  for (const [index, { folded }] of read.entries())
    places.set(folded, [...(places.get(folded) ?? []), index]);
  return lines.map((line) => {
    const heard = words(line.text);
    if (heard.some(({ text, folded }) => text !== folded)) return line;
    let text = "";
    let copied = 0;
    for (const [index, word] of heard.entries()) {
      const reading = readingOf(heard, index, read, places.get(word.folded) ?? []);
      if (reading === undefined) continue;
      text += line.text.slice(copied, word.start) + reading;
      copied = word.end;
    }
    return copied ? { ...line, text: text + line.text.slice(copied) } : line;
  });
}

/** How the passage reads a word of a line, when it reads it in one way alone where its neighbours agree most. */
function readingOf(
  heard: readonly Word[],
  index: number,
  read: readonly Word[],
  places: readonly number[],
): string | undefined {
  const beside = (place: number) =>
    [-1, 1].filter(
      (step) => heard[index + step] && heard[index + step]!.folded === read[place + step]?.folded,
    ).length;
  const most = Math.max(0, ...places.map(beside));
  // A word of a longer line whose neighbours are nowhere beside it in the passage was not read from there.
  if (!most && heard.length > 1) return undefined;
  const readings = new Set(
    places.filter((place) => beside(place) === most).map((place) => read[place]!.text),
  );
  const [reading] = readings;
  return readings.size === 1 && reading !== heard[index]!.folded ? reading : undefined;
}

/** A text's words without their diacritics. */
function foldedWords(text: string): string[] {
  return words(normalizeForMatch(text).text).map(({ folded }) => folded);
}

/** The number of words of a line's text, as its spaces separate them. */
export function wordCount(text: string) {
  return text.match(/\S+/g)?.length ?? 0;
}

/**
 * Where the question lies along a line, as shares of its quadrilateral from its left side: each occurrence from the
 * start of its first word to the end of its last. Read from the line's word spans (`wordSpans`) when they were
 * read and there are as many as the text has words; in proportion to the width of its letters otherwise (`measure`,
 * their number when it cannot be measured), or a word of wide letters would lose the last of them.
 */
export function markShares(
  text: string,
  ranges: readonly QuestionSpan[],
  spans: readonly (readonly [number, number])[] | undefined,
  measure: (text: string) => number = (value) => value.length,
): { from: number; to: number; whole: boolean }[] {
  const words = [...text.matchAll(/\S+/g)].map(
    (word) => [word.index, word.index + word[0].length] as const,
  );
  const read = spans && spans.length === words.length;
  return ranges.flatMap(({ start, end, whole }) => {
    if (!text.length || end <= start) return [];
    if (!read) {
      const width = measure(text);
      return width > 0
        ? [
            {
              from: measure(text.slice(0, start)) / width,
              to: measure(text.slice(0, end)) / width,
              whole,
            },
          ]
        : [];
    }
    const first = words.findIndex(([, wordEnd]) => wordEnd > start);
    const last = words.findLastIndex(([wordStart]) => wordStart < end);
    if (first < 0 || last < first) return [];
    return [{ from: spans[first]![0], to: spans[last]![1], whole }];
  });
}

/** The part of a line's quadrilateral (top left, top right, bottom right, bottom left) between two shares along it. */
export function slab(quad: PlacedOutline, from: number, to: number): PlacedOutline {
  if (quad.length !== 4) return quad;
  const [topLeft, topRight, bottomRight, bottomLeft] = quad as [
    [number, number],
    [number, number],
    [number, number],
    [number, number],
  ];
  const at = (a: [number, number], b: [number, number], t: number): [number, number] => [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
  ];
  return [
    at(topLeft, topRight, from),
    at(topLeft, topRight, to),
    at(bottomLeft, bottomRight, to),
    at(bottomLeft, bottomRight, from),
  ];
}

/**
 * The lines of one cited box that hold the question, each placed by `place` (a box carrying the line's corners as
 * its outline, to that outline as fractions of the region, as `frameBoxRect` or `pdfBoxRect` places it) with the
 * slabs the question takes, from the line's word spans when they were read.
 */
export function markedLinesOf(
  box: PdfHighlight,
  lines: readonly ScanLine[],
  marks: ReadonlyMap<number, readonly QuestionSpan[]>,
  spans: ReadonlyMap<number, readonly (readonly [number, number])[] | undefined> | undefined,
  place: (outlined: PdfHighlight) => PlacedOutline | undefined,
  measure?: (text: string) => number,
): MarkedLine[] {
  return linesInBox(box, lines).flatMap((index) => {
    const ranges = marks.get(index);
    const line = lines[index]!;
    const quad = ranges && place({ ...box, outline: line.points });
    if (!ranges || !quad) return [];
    return [
      {
        quad,
        slabs: markShares(line.text, ranges, spans?.get(index), measure).map(
          ({ from, to, whole }) => ({ slab: slab(quad, from, to), whole }),
        ),
      },
    ];
  });
}

/** The lines that belong to a cited box: on its page, in its space, with their centre inside it. */
export function linesInBox(box: PdfHighlight, lines: readonly ScanLine[]): number[] {
  const inside: number[] = [];
  const [left, right] = [Math.min(box.left, box.right), Math.max(box.left, box.right)];
  const [low, high] = [Math.min(box.top, box.bottom), Math.max(box.top, box.bottom)];
  lines.forEach((line, index) => {
    if (line.page !== box.page || line.origin !== box.origin || line.points.length < 3) return;
    if (
      Boolean(line.frame) !== Boolean(box.frame) ||
      (line.frame &&
        box.frame &&
        (line.frame.width !== box.frame.width || line.frame.height !== box.frame.height))
    )
      return;
    const x = line.points.reduce((sum, [px]) => sum + px, 0) / line.points.length;
    const y = line.points.reduce((sum, [, py]) => sum + py, 0) / line.points.length;
    if (x >= left && x <= right && y >= low && y <= high) inside.push(index);
  });
  return inside;
}

/**
 * Which strokes are a marked line's: a stroke is when more than half of its outline, measured along its length,
 * lies inside one of the marked lines' quadrilaterals or within a quarter of that line's height of it. A straight
 * stroke has most of its corners in its rounded ends, so the outline is sampled evenly rather than by corner. The
 * neighbouring line's stroke has one edge near at most, so it stays faint. Shapes are fractions of the region;
 * `aspect` is the region's width over its height on screen, so distances are measured as drawn.
 */
export function bandTones(
  bands: readonly PlacedOutline[],
  marked: readonly PlacedOutline[],
  aspect: number,
): LineTone[] {
  const scale = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
  const quads = marked.map((quad) => quad.map(([x, y]): [number, number] => [x * scale, y]));
  return bands.map((band) => {
    const samples = resample(
      band.map(([x, y]): [number, number] => [x * scale, y]),
      SAMPLES,
    );
    if (!samples.length) return "faint";
    const near = quads.some((quad) => {
      const reach = height(quad) / 4;
      const held = samples.filter((point) => distance(point, quad) <= reach).length;
      return held * 2 > samples.length;
    });
    return near ? "focus" : "faint";
  });
}

/**
 * One region of a citation whose question was found in its lines: only the lines holding it are drawn, light, and the
 * question itself over them, following the stroke inside the slab of the line it takes. A marked line no stroke was
 * matched to, or a region whose pixels were not read, draws the line's quadrilateral and the slab as the mark, so the
 * question is never left unmarked. The region's other lines are not drawn, as no text original draws them.
 */
export function narrowRegion(
  bands: readonly PlacedOutline[] | undefined,
  marked: readonly MarkedLine[],
  aspect: number,
): NarrowedRegion {
  const lines: PlacedOutline[] = [];
  const marks: QuestionMark[] = [];
  const focus = (quads: readonly PlacedOutline[]) => {
    const tones = bandTones(bands ?? [], quads, aspect);
    return (bands ?? []).filter((_, index) => tones[index] === "focus");
  };
  lines.push(...focus(marked.map(({ quad }) => quad)));
  for (const { quad, slabs } of marked) {
    const [band] = focus([quad]);
    if (!band) lines.push(quad);
    for (const { slab: part, whole } of slabs)
      marks.push(band ? { slab: part, band, whole } : { slab: part, whole });
  }
  return { lines, marks };
}

/** Points spread evenly along a closed outline, by length, starting at its first corner. */
function resample(
  outline: readonly (readonly [number, number])[],
  count: number,
): [number, number][] {
  if (outline.length < 2) return outline.map(([x, y]): [number, number] => [x, y]);
  const edges = outline.map((from, index) => {
    const to = outline[(index + 1) % outline.length]!;
    return { from, to, length: Math.hypot(to[0] - from[0], to[1] - from[1]) };
  });
  const perimeter = edges.reduce((sum, edge) => sum + edge.length, 0);
  if (!(perimeter > 0)) return [[outline[0]![0], outline[0]![1]]];
  const points: [number, number][] = [];
  let edge = 0;
  let walked = 0;
  for (let index = 0; index < count; index += 1) {
    const at = (index * perimeter) / count;
    while (edge < edges.length - 1 && walked + edges[edge]!.length < at)
      walked += edges[edge++]!.length;
    const { from, to, length } = edges[edge]!;
    const t = length ? Math.min(1, (at - walked) / length) : 0;
    points.push([from[0] + t * (to[0] - from[0]), from[1] + t * (to[1] - from[1])]);
  }
  return points;
}

/** A line quadrilateral's height: the mean of its two short sides, corner order as the OCR answers it. */
function height(quad: readonly (readonly [number, number])[]) {
  if (quad.length !== 4) {
    const ys = quad.map(([, y]) => y);
    return Math.max(...ys) - Math.min(...ys);
  }
  const side = (a: readonly [number, number], b: readonly [number, number]) =>
    Math.hypot(a[0] - b[0], a[1] - b[1]);
  const [a, b, c, d] = quad as [
    readonly [number, number],
    readonly [number, number],
    readonly [number, number],
    readonly [number, number],
  ];
  const across = [side(a, b), side(b, c), side(c, d), side(d, a)].sort((x, y) => x - y);
  return (across[0]! + across[1]!) / 2;
}

/** Distance from a point to a polygon: zero inside it, else to its nearest edge. */
function distance(
  point: readonly [number, number],
  polygon: readonly (readonly [number, number])[],
) {
  const [x, y] = point;
  let inside = false;
  let nearest = Infinity;
  for (let index = 0, previous = polygon.length - 1; index < polygon.length; previous = index++) {
    const [x1, y1] = polygon[index]!;
    const [x2, y2] = polygon[previous]!;
    if (y1 > y !== y2 > y && x < ((x2 - x1) * (y - y1)) / (y2 - y1) + x1) inside = !inside;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const length = dx * dx + dy * dy;
    const t = length ? Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / length)) : 0;
    nearest = Math.min(nearest, Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy)));
  }
  return inside ? 0 : nearest;
}
