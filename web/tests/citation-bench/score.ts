/**
 * Scoring for the citation-locating benchmark. It knows nothing of the reader: it is given the words of an
 * original (each with where it sits), a cited passage, and what the reader drew, and says where the passage
 * really is and how much of the drawing covers it. The truth is found independently of the reader's locator, by
 * word overlap, so a change to the locator cannot move its own yardstick. See METHOD.md in this folder.
 */

/** A word of an original: its normalized text, the unit (page) it is on, and where it sits on that unit. */
export type Word = {
  text: string;
  unit: number;
  /** Centre as fractions of the displayed page, for a PDF; absent for a text original. */
  x?: number;
  y?: number;
  /** Characters `[start, end)` in the rendered text, for a text original; absent for a PDF. */
  start?: number;
  end?: number;
};

/** A drawn region on a page, as fractions of the displayed page. */
export type Region = { page: number; left: number; top: number; right: number; bottom: number };

/**
 * Words: letters with their marks and digits, lowercased in NFC so a decomposed accent still matches; a number
 * keeps its separators (`122.292.000` is one word), or every figure of a statement would share its `000`.
 */
const WORD = /[\p{L}\p{M}\p{N}]+(?:[.,][\p{N}]+)*/gu;

export function words(text: string): { text: string; start: number; end: number }[] {
  return [...text.matchAll(WORD)].map((match) => ({
    text: match[0].normalize("NFC").toLowerCase(),
    start: match.index,
    end: match.index + match[0].length,
  }));
}

/**
 * The passage as the reader is given it: the stored chunk without the `Title:` and `Section:` lines the chunker
 * writes in front of it, which the original does not contain (as `passageBody` in the web app).
 */
export function passageBody(content: string): string {
  if (!content.startsWith("Title: ")) return content;
  let body = afterLine(content);
  if (body.startsWith("Section: ")) body = afterLine(body);
  return body;
}

function afterLine(value: string) {
  const at = value.indexOf("\n");
  return at === -1 ? "" : value.slice(at + 1);
}

/** A passage shorter than this many words matches too many places to have a truth. */
export const MIN_PASSAGE_WORDS = 5;
/** Share of the passage's words, by weight, the best window must hold to count as where the passage is. */
const FOUND_SHARE = 0.6;
/** The window is this much longer than the passage, room for a page footer and header between its halves. */
const SLACK = 1.25;

export type Truth =
  | { found: false; reason: "too-short" | "not-in-text" }
  | {
      found: true;
      units: number[];
      /** Indexes into the original's words that are the passage's. */
      words: Set<number>;
      /** Share of the passage's words found, by weight. */
      share: number;
    };

/**
 * Where a passage is in an original: the window a quarter longer than the passage, over the original's words in reading
 * order across its pages, whose words share most with the passage (as multisets, each word weighted by how few
 * pages hold it); the earliest on a tie. A
 * passage that runs from one page onto the next is one window over both. The passage's words are the window's
 * words that the passage holds, so a page header or footer inside the window is not counted as the passage's.
 */
export function locateTruth(original: readonly Word[], passage: string): Truth {
  const wanted = new Map<string, number>();
  const passageWords = words(passage);
  for (const word of passageWords) wanted.set(word.text, (wanted.get(word.text) ?? 0) + 1);
  const size = passageWords.length;
  if (size < MIN_PASSAGE_WORDS) return { found: false, reason: "too-short" };
  if (!original.length) return { found: false, reason: "not-in-text" };
  // A word on few pages says more about where the passage is than one on every page: a figure decides between two
  // notes of a statement that share their wording, which a plain count would not.
  const pagesOf = new Map<string, Set<number>>();
  const units = new Set<number>();
  for (const word of original) {
    units.add(word.unit);
    if (!wanted.has(word.text)) continue;
    const seen = pagesOf.get(word.text) ?? new Set<number>();
    seen.add(word.unit);
    pagesOf.set(word.text, seen);
  }
  // A word the original's text never holds (an OCR misreading, a label the chunker wrote) cannot place the passage
  // anywhere; it weighs as a word on every page, so it lowers the share without deciding where the passage is.
  const weight = (text: string) =>
    Math.log(1 + units.size / (pagesOf.get(text)?.size ?? units.size));
  let total = 0;
  for (const word of passageWords) total += weight(word.text);
  const length = Math.ceil(size * SLACK);
  const held = new Map<string, number>();
  let overlap = 0;
  let best = { overlap: 0, from: 0, to: 0 };
  for (let end = 0; end < original.length; end += 1) {
    const added = original[end]!.text;
    const had = held.get(added) ?? 0;
    if (had < (wanted.get(added) ?? 0)) overlap += weight(added);
    held.set(added, had + 1);
    const start = end - length + 1;
    if (start > 0) {
      const removed = original[start - 1]!.text;
      const kept = (held.get(removed) ?? 0) - 1;
      held.set(removed, kept);
      if (kept < (wanted.get(removed) ?? 0)) overlap -= weight(removed);
    }
    if (overlap > best.overlap + 1e-9) best = { overlap, from: Math.max(0, start), to: end + 1 };
  }
  const share = best.overlap / total;
  if (share < FOUND_SHARE) return { found: false, reason: "not-in-text" };
  // The slack may have taken in words before or after the passage; drop each end's words the passage does not
  // need, so a repeated word is counted where the passage has it.
  const inWindow = new Map<string, number>();
  for (let index = best.from; index < best.to; index += 1) {
    const text = original[index]!.text;
    inWindow.set(text, (inWindow.get(text) ?? 0) + 1);
  }
  const spare = (index: number) => {
    const text = original[index]!.text;
    const count = inWindow.get(text)!;
    if (count <= (wanted.get(text) ?? 0)) return false;
    inWindow.set(text, count - 1);
    return true;
  };
  while (best.from < best.to && spare(best.from)) best.from += 1;
  while (best.to > best.from && spare(best.to - 1)) best.to -= 1;
  const found = new Set<number>();
  const left = new Map(wanted);
  for (let index = best.from; index < best.to; index += 1) {
    const text = original[index]!.text;
    const remaining = left.get(text) ?? 0;
    if (remaining <= 0) continue;
    left.set(text, remaining - 1);
    found.add(index);
  }
  const placed = [...new Set([...found].map((index) => original[index]!.unit))].sort(
    (a, b) => a - b,
  );
  return { found: true, units: placed, words: found, share };
}

/** Words of a PDF original inside a drawn region: those whose centre lies in it, as the reader's own marking does. */
export function wordsInRegions(original: readonly Word[], regions: readonly Region[]): Set<number> {
  const inside = new Set<number>();
  original.forEach((word, index) => {
    if (word.x === undefined || word.y === undefined) return;
    if (
      regions.some(
        (region) =>
          region.page === word.unit &&
          word.x! >= region.left &&
          word.x! <= region.right &&
          word.y! >= region.top &&
          word.y! <= region.bottom,
      )
    )
      inside.add(index);
  });
  return inside;
}

/** Words of a text original that a painted character range touches. */
export function wordsInRanges(
  original: readonly Word[],
  ranges: readonly (readonly [number, number])[],
): Set<number> {
  const inside = new Set<number>();
  original.forEach((word, index) => {
    if (word.start === undefined || word.end === undefined) return;
    if (ranges.some(([start, end]) => start < word.end! && end > word.start!)) inside.add(index);
  });
  return inside;
}

export type Coverage = {
  /** Drawn words that are the passage's, over drawn words; absent when nothing with words was drawn. */
  precision?: number;
  /** The passage's words that are drawn, over the passage's words; 0 when nothing was drawn. */
  recall: number;
};

export function coverage(drawn: ReadonlySet<number>, truth: ReadonlySet<number>): Coverage {
  let both = 0;
  for (const index of drawn) if (truth.has(index)) both += 1;
  return {
    precision: drawn.size ? both / drawn.size : undefined,
    recall: truth.size ? both / truth.size : 0,
  };
}

/**
 * What the rail says of a citation once it is read: `exact` (marked); `approximate` (placed without a record of where,
 * or not verbatim: a PDF passage found in its page's text; in a text original, a passage found only by its two ends
 * or, occurring more than once, under its heading (`locatePassage` in `preview-highlight.ts`), or not found with its
 * heading alone marked (`placementStatus` in `citation-highlight.ts`)); `unmatched` (its region drawn, none of the
 * question's words located in it); `outlined` (its region drawn, the citation holds none of the question); or `none`
 * (not placed). The rail says every kind of `approximate` alike, so the benchmark tells PDF from text only by format.
 */
export type Confidence = "exact" | "approximate" | "unmatched" | "outlined" | "none";

/**
 * The rail's words, in both catalogs (`app-translations.en.ts`), for what it says of a citation. `pending` while it
 * is still searching or says the citation has not been viewed; *Không có lớp văn bản* (no text layer) is `none`.
 */
export const RAIL_LABELS: Readonly<Record<string, Confidence | "pending">> = {
  "Đã đánh dấu": "exact",
  Highlighted: "exact",
  "Gần đúng": "approximate",
  Approximate: "approximate",
  "Chưa định vị được từ": "unmatched",
  "Words not located": "unmatched",
  "Chỉ khoanh đoạn": "outlined",
  "Outlined only": "outlined",
  "Không tìm thấy": "none",
  "Not found": "none",
  "Không có lớp văn bản": "none",
  "No text layer": "none",
  "Chưa xem": "pending",
  "Not viewed yet": "pending",
  "Đang tìm…": "pending",
  "Searching…": "pending",
};

/** What the rail's label says; a label it does not know is `pending`, so the harness waits for one it does. */
export function railStatus(label: string): Confidence | "pending" {
  return RAIL_LABELS[label] ?? "pending";
}

/** One measured citation, as committed in the results file. */
export type Row = {
  question: string;
  rank: number;
  citation: number;
  documentId: string;
  document: string;
  mediaType: string;
  format: string;
  ordinal: number;
  recordedPages: number[];
  recordedBoxes: number;
  /** What the rail said (`Confidence`). */
  confidence: Confidence;
  /** The rail's own words when it said none: not found, no text layer, or still searching at the timeout. */
  railLabel: string;
  /** Pages where something of the citation is drawn: a filled or outlined region, or the sentences lit for the question. */
  drawnPages: number[];
  /** Pages where the reader placed a PDF citation's regions, drawn or not (a `hidden` region is placed, not drawn). */
  placedPages?: number[];
  /** `rail-only` for a picture, a workbook or a passages-only file, whose placement is read from the rail alone. */
  truth: "found" | "too-short" | "not-in-text" | "no-original" | "rail-only";
  truthPages?: number[];
  pageCorrect?: boolean;
  precision?: number;
  recall?: number;
  /** Words of the passage the harness could not place on the page, left out of its precision and recall. */
  unplacedWords?: number;
};

/** What every row of a citation records before its placement is read. */
export type Cited = Omit<
  Row,
  | "format"
  | "confidence"
  | "railLabel"
  | "drawnPages"
  | "placedPages"
  | "truth"
  | "truthPages"
  | "pageCorrect"
  | "precision"
  | "recall"
  | "unplacedWords"
>;

/** What the rail said for the citation. */
export type Rail = { confidence: Confidence; label: string };

/**
 * A PDF citation's row. Its format is the recorded page's: `pdf-no-page` when provenance records no page, `pdf-text`
 * when that page has words in pdf.js, `pdf-scan` otherwise. The passage's truth is looked for in the whole
 * original's text; a scan citation keeps what was found, but `summarize` leaves it out of the text measures.
 */
export function pdfRow(
  cited: Cited,
  rail: Rail,
  original: readonly Word[],
  passage: string,
  regions: { drawn: readonly Region[]; placed: readonly Region[] },
): Row {
  const page = cited.recordedPages[0];
  const layer =
    page === undefined ? "no-page" : original.some((word) => word.unit === page) ? "text" : "scan";
  const truth = locateTruth(original, passage);
  const pagesOf = (list: readonly Region[]) =>
    [...new Set(list.map((region) => region.page))].sort((a, b) => a - b);
  const drawnPages = pagesOf(regions.drawn);
  return {
    ...cited,
    format: `pdf-${layer}`,
    confidence: rail.confidence,
    railLabel: rail.label,
    drawnPages,
    placedPages: pagesOf(regions.placed),
    truth: truth.found ? "found" : truth.reason,
    ...(truth.found
      ? {
          truthPages: truth.units,
          pageCorrect: drawnPages.some((drawn) => truth.units.includes(drawn)),
          ...placedCoverage(original, regions.drawn, truth.words),
        }
      : {}),
  };
}

/**
 * Coverage over the passage's words that have a position. A word the harness could not place (its item's matrix gave
 * no direction) is left out rather than guessed, and counted as `unplacedWords`.
 */
function placedCoverage(
  original: readonly Word[],
  drawn: readonly Region[],
  truth: ReadonlySet<number>,
): Coverage & { unplacedWords?: number } {
  const placed = new Set([...truth].filter((index) => original[index]!.x !== undefined));
  const unplaced = truth.size - placed.size;
  return {
    ...coverage(wordsInRegions(original, drawn), placed),
    ...(unplaced ? { unplacedWords: unplaced } : {}),
  };
}

/** A text original's row (Word, Markdown, text): its rendered text and the character ranges painted in it. */
export function textRow(
  cited: Cited,
  rail: Rail,
  format: string,
  rendered: { raw: string; painted: readonly (readonly [number, number])[] },
  passage: string,
): Row {
  const original: Word[] = words(rendered.raw).map((word) => ({ ...word, unit: 1 }));
  const truth = locateTruth(original, passage);
  return {
    ...cited,
    format,
    confidence: rail.confidence,
    railLabel: rail.label,
    drawnPages: rendered.painted.length ? [1] : [],
    truth: truth.found ? "found" : truth.reason,
    ...(truth.found ? coverage(wordsInRanges(original, rendered.painted), truth.words) : {}),
  };
}

/** A picture's, a workbook's or a passages-only file's row: the rail's report alone, with no original text to find it in. */
export function railRow(cited: Cited, rail: Rail, format: string): Row {
  return {
    ...cited,
    format,
    confidence: rail.confidence,
    railLabel: rail.label,
    drawnPages: [],
    truth: "rail-only",
  };
}

type Stat = { mean?: number; n: number };

const mean = (values: readonly number[]): Stat => ({
  n: values.length,
  mean: values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : undefined,
});

/** Formats whose drawing the harness does not read: their rows count in the rail's shares only. */
const RAIL_ONLY_FORMATS = new Set(["image", "xlsx-csv", "download-only"]);

/** Formats with no text to find the passage in: the rail-only ones, and a scanned page, whose drawing is read. */
const NO_TEXT_FORMATS = new Set([...RAIL_ONLY_FORMATS, "pdf-scan"]);

/**
 * The headline numbers of one group of citations: the rail's shares; the share with something drawn, over the
 * citations whose drawing is read (not a picture's, a workbook's or a passages-only file's); and, over the citations
 * whose passage was
 * found in the original's text, page accuracy (a region drawn on the passage's page), precision over the ones with
 * something drawn, and recall over all of them (nothing drawn counts 0). A citation into a scanned page is left out
 * of those three even when its words were found on another page: the page it cites has no text to measure against.
 */
export function summarize(rows: readonly Row[]) {
  const share = (confidence: Confidence) =>
    rows.length
      ? rows.filter((row) => row.confidence === confidence).length / rows.length
      : undefined;
  const truth = rows.filter((row) => row.truth === "found" && !NO_TEXT_FORMATS.has(row.format));
  const read = rows.filter((row) => !RAIL_ONLY_FORMATS.has(row.format));
  return {
    citations: rows.length,
    passages: new Set(rows.map((row) => `${row.documentId || row.document}#${row.ordinal}`)).size,
    exact: share("exact"),
    approximate: share("approximate"),
    unmatched: share("unmatched"),
    outlined: share("outlined"),
    none: share("none"),
    drawn: read.length
      ? read.filter((row) => row.drawnPages.length).length / read.length
      : undefined,
    withTruth: truth.length,
    pageAccuracy: mean(
      truth.filter((row) => row.pageCorrect !== undefined).map((row) => (row.pageCorrect ? 1 : 0)),
    ),
    precision: mean(truth.flatMap((row) => (row.precision === undefined ? [] : [row.precision]))),
    recall: mean(truth.map((row) => row.recall ?? 0)),
    unplacedWords: truth.reduce((sum, row) => sum + (row.unplacedWords ?? 0), 0),
  };
}

/** The summary a run's `.json` holds: all its citations, and each format on its own. */
export function summaryOf(rows: readonly Row[]) {
  const formats = [...new Set(rows.map((row) => row.format))].sort();
  return {
    overall: summarize(rows),
    byFormat: Object.fromEntries(
      formats.map((name) => [name, summarize(rows.filter((row) => row.format === name))]),
    ),
  };
}
