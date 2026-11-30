/**
 * Locating a cited passage inside a rendered original.
 *
 * Only PDFs carry recorded coordinates. Everywhere else the citation has to be found in the text the
 * renderer produced, and that text legitimately differs from the extraction: a table row is flattened onto
 * one line, a justified paragraph carries soft hyphens, a heading is set in capitals, and Vietnamese accents
 * may arrive as combining marks.
 *
 * The rule the whole module exists for: **a passage that cannot be located is not drawn**. A highlight in
 * the wrong place tells the reader a passage came from text that is not its source, which is worse than no
 * highlight at all. Every uncertain outcome is reported as `none`, never guessed.
 */

/** Normalized text, plus where each normalized character starts and ends in the source it came from. */
export type NormalizedText = { text: string; sources: number[]; ends: number[] };

/**
 * A heading the original shows, as the offset of its first character in the source the document was normalized from,
 * with its level (1 for the outermost).
 */
export type HeadingMark = { start: number; level: number };

export type CitationLocation =
  | { confidence: "exact" | "approximate"; start: number; end: number }
  | { confidence: "none" };

const NOT_FOUND: CitationLocation = { confidence: "none" };

/** Characters a renderer inserts for layout and the extraction never saw. */
const IGNORED = /[­​-‍﻿]/;
const COMBINING = /\p{M}/u;
const WHITESPACE = /\s/;

/** Words taken from each end when the passage is not found verbatim. */
const ANCHOR_WORDS = 8;

/** Below this many anchor words the ends are too common to identify one place in a document. */
const MIN_ANCHOR_WORDS = 3;

/** How the chunk header joins the heading trail it writes, outermost heading first. */
const HEADING_SEPARATOR = " > ";

/** How far an anchored span may differ in length from the passage before it is not the passage. */
const LENGTH_TOLERANCE = 0.4;

/** The line the chunker writes for a table row's header cells, which it writes again as labelled cells. */
const ROW_HEADER_LINE = /^Row: /;

/** A line the chunker writes for a table cell: its column's header (or `Column N`), a colon, then the cell's value. */
const LABELLED_CELL = /^([^:\n]{1,200}): (.+)$/;

/** The label of a column that has no header cell, which the original does not show. */
const UNNAMED_COLUMN = /^Column \d+$/;

/**
 * Case-folded, NFC-composed text with runs of whitespace collapsed to one space and layout characters
 * dropped, so the extraction's text and the renderer's text can be compared directly.
 */
export function normalizeForMatch(raw: string): NormalizedText {
  const out: string[] = [];
  const sources: number[] = [];
  const ends: number[] = [];
  let pendingSpace = -1;
  let index = 0;
  while (index < raw.length) {
    const start = index;
    let cluster = String.fromCodePoint(raw.codePointAt(index)!);
    index += cluster.length;
    // Combining marks belong to the character before them, so they compose with it rather than alone.
    while (index < raw.length) {
      const mark = String.fromCodePoint(raw.codePointAt(index)!);
      if (!COMBINING.test(mark)) break;
      cluster += mark;
      index += mark.length;
    }
    if (IGNORED.test(cluster.charAt(0))) continue;
    if (WHITESPACE.test(cluster.charAt(0))) {
      if (pendingSpace < 0) pendingSpace = start;
      continue;
    }
    // A run of whitespace becomes one space, and only between characters: the ends are trimmed.
    if (pendingSpace >= 0) {
      if (out.length) {
        out.push(" ");
        sources.push(pendingSpace);
        ends.push(pendingSpace + 1);
      }
      pendingSpace = -1;
    }
    for (const character of cluster.normalize("NFC").toLowerCase()) {
      out.push(character);
      sources.push(start);
      ends.push(index);
    }
  }
  return { text: out.join(""), sources, ends };
}

/**
 * Where `passage` sits in `document`, as offsets into the source `document` was normalized from, or `none`
 * when it cannot be placed with confidence. Table rows the chunker wrote as labelled cells, which the original
 * shows as the bare cell values under a header row, are looked for by their cells' values when the passage's own
 * text is not found, alone or merged with the prose around them; and, when those are not found either, with the labels
 * before the first row's values, as the original shows a table whose first row the chunker read as its header. A
 * table reading is placed only where it identifies the cited row: see [locateTableReading], which reads `headings`, the
 * headings the original shows, to bound the passage's heading's own part of the document.
 */
export function locatePassage(
  document: NormalizedText,
  passage: string,
  section?: string,
  headings: readonly HeadingMark[] = [],
): CitationLocation {
  const found = locateText(document, passage, section);
  if (found.confidence !== "none") return found;
  const table = tableReadings(document, passage);
  return table ? locateTable(document, table, section, headings) : NOT_FOUND;
}

/**
 * The heading a passage sits under, the last of its trail, when the document holds it once and not inside a longer
 * word: where a passage that is not found can be looked for.
 */
export function locateHeading(
  document: NormalizedText,
  section: string | undefined,
): { start: number; end: number } | undefined {
  const heading = normalizeForMatch((section ?? "").split(HEADING_SEPARATOR).at(-1) ?? "").text;
  const at = heading ? document.text.indexOf(heading) : -1;
  if (at < 0 || document.text.indexOf(heading, at + 1) >= 0) return undefined;
  const end = at + heading.length;
  if (
    WORD_CHARACTER.test(document.text.charAt(at - 1)) ||
    WORD_CHARACTER.test(document.text.charAt(end))
  )
    return undefined;
  const found = span(document, at, end, "exact");
  return found.confidence === "none" ? undefined : found;
}

/**
 * How a passage holding table rows may read in its original: its cells' values alone, or after their labels. `rows`
 * is the values from the first cell to the last, with the lines between them: what the cited rows show together.
 */
type TableReadings = { values: string; labelled: string; rows: string };

/**
 * A passage holding table rows, read as its original may render it: the values of their cells in order, without the
 * `Row:` line and the column labels the chunker writes before each value ([StructuredDocumentChunker]), since the
 * original shows a header once above its rows (and nothing for a `Column N`); and the labels of each run of rows once,
 * then the values, since a table without a header row has its first row for labels, which the original shows where it
 * stands. The other lines of a passage merged from rows and the prose around them are kept, and so is a labelled line
 * the document holds as it is written, which is prose. Undefined when nothing is left out, or the values are too short
 * to identify one place in a document.
 */
function tableReadings(document: NormalizedText, passage: string): TableReadings | undefined {
  const values: string[] = [];
  const rows: string[] = [];
  let run: { labels: string[]; values: string[] } | undefined;
  let table = false;
  let firstCell = -1;
  let lastCell = -1;
  const endRun = () => {
    if (run) rows.push(...run.labels, ...run.values);
    run = undefined;
  };
  for (const raw of passage.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const [, label, value] = LABELLED_CELL.exec(line) ?? [];
    if (!label || !value || document.text.includes(normalizeForMatch(line).text)) {
      endRun();
      values.push(line);
      rows.push(line);
      continue;
    }
    table = true;
    if (ROW_HEADER_LINE.test(line)) continue;
    if (firstCell < 0) firstCell = values.length;
    lastCell = values.length;
    values.push(value);
    run ??= { labels: [], values: [] };
    if (!run.labels.includes(label) && !UNNAMED_COLUMN.test(label)) run.labels.push(label);
    run.values.push(value);
  }
  endRun();
  const joined = values.join("\n");
  const words = normalizeForMatch(joined).text.split(" ").filter(Boolean);
  if (!table || words.length < MIN_ANCHOR_WORDS) return undefined;
  const cells = firstCell < 0 ? "" : values.slice(firstCell, lastCell + 1).join("\n");
  return { values: joined, labelled: rows.join("\n"), rows: cells };
}

/** Where one reading of a table passage was found; `order` is the reading's rank, the values' first. */
type Candidate = { from: number; to: number; order: number; anchored: boolean };

/**
 * A table passage, placed only where every reading of it agrees on one place. The original can show a row under its
 * header row or, when the chunker read the table's first row as its header, after it; so each reading is looked for,
 * matched on word and number boundaries (`1 2 3` is not in `11 2 33`), at every place it occurs, and the values alone,
 * when not found verbatim, on their ends (each occurring once, the span within 40% of their length). The labels are
 * written before every row, so a place of the labelled reading counts only where it holds the cited rows' own values
 * together (`rows`), as the original shows them. One reading found in a place that holds the other's is one place;
 * two occurrences of one reading, or two places that only overlap, are two. The passage is placed when there is one
 * place in the document (`exact`), or one in the part
 * of the document under a heading of its trail that occurs once (`approximate`, as [underSection]); that part ends at
 * the next heading the original shows of the same or a higher level (`headings`), or with the document. Anything
 * else is `none`: a row the table repeats, or two readings that point at two places, as when the values follow a
 * paragraph in one table and the labels a heading of the same words in another, since a looser reading never wins
 * over a stricter one that disagrees. In one place the values' own span is drawn when they were found there.
 */
function locateTable(
  document: NormalizedText,
  table: TableReadings,
  section: string | undefined,
  headings: readonly HeadingMark[],
): CitationLocation {
  const text = document.text;
  if (!text) return NOT_FOUND;
  const candidates: Candidate[] = [];
  const rows = normalizeForMatch(table.rows).text;
  // A place of the labelled reading holds the cited rows' values together; else its labels read as another row.
  const holdsRows = (from: number, to: number) =>
    !rows || boundedOccurrences(text, rows, from, to).length > 0;
  [table.values, table.labelled].forEach((reading, order) => {
    const needle = normalizeForMatch(reading).text;
    if (!needle) return;
    const accept = (from: number, to: number, anchored: boolean) => {
      if (order === 0 || holdsRows(from, to)) candidates.push({ from, to, order, anchored });
    };
    const found = boundedOccurrences(text, needle, 0, text.length);
    for (const from of found) accept(from, from + needle.length, false);
    if (found.length) return;
    const ends = anchoredOnce(text, needle);
    if (ends) accept(ends.from, ends.to, true);
  });
  const only = onePlace(candidates);
  if (only) return span(document, only.from, only.to, only.anchored ? "approximate" : "exact");
  if (!candidates.length) return NOT_FOUND;
  for (const level of (section ?? "").split(HEADING_SEPARATOR).reverse()) {
    const heading = normalizeForMatch(level).text;
    if (!heading) continue;
    const at = text.indexOf(heading);
    if (at < 0 || text.indexOf(heading, at + 1) >= 0) continue;
    const limit = sectionEnd(document, at, headings);
    const under = onePlace(
      candidates.filter(({ from, to }) => from >= at + heading.length && to <= limit),
    );
    if (under) return span(document, under.from, under.to, "approximate");
  }
  return NOT_FOUND;
}

/**
 * The candidate to draw when the candidates are one place: each reading found once, and of every two, one holding the
 * other. Two occurrences of one reading are two places even when they overlap, as the rows `a a a` hold `a a` twice,
 * and so are two that only overlap, as two tables' rows that touch at a heading reading as both.
 */
function onePlace(candidates: readonly Candidate[]): Candidate | undefined {
  const orders = new Set(candidates.map(({ order }) => order));
  if (orders.size !== candidates.length) return undefined;
  const together = candidates.every((left) =>
    candidates.every(
      (right) =>
        (left.from <= right.from && right.to <= left.to) ||
        (right.from <= left.from && left.to <= right.to),
    ),
  );
  if (!together) return undefined;
  return candidates.reduce<Candidate | undefined>(
    (best, candidate) => (!best || candidate.order < best.order ? candidate : best),
    undefined,
  );
}

/**
 * Where the part of the document under the heading at `at` (normalized) ends: at the next heading the original shows of
 * the same or a higher level, or with the document when there is none or the original does not show this heading.
 */
function sectionEnd(
  document: NormalizedText,
  at: number,
  headings: readonly HeadingMark[],
): number {
  const placed = headings.map((heading) => ({
    at: firstFrom(document.sources, heading.start),
    level: heading.level,
  }));
  const own = placed.find((heading) => heading.at === at);
  if (!own) return document.text.length;
  return placed.reduce(
    (end, heading) =>
      heading.at > at && heading.level <= own.level && heading.at < end ? heading.at : end,
    document.text.length,
  );
}

/** [anchored] for a table reading: each end has to occur once, the last after the first. */
function anchoredOnce(text: string, needle: string): { from: number; to: number } | undefined {
  const words = needle.split(" ").filter(Boolean);
  const take = Math.min(ANCHOR_WORDS, Math.floor(words.length / 2));
  if (take < MIN_ANCHOR_WORDS) return undefined;
  const head = words.slice(0, take).join(" ");
  const tail = words.slice(-take).join(" ");
  const heads = boundedOccurrences(text, head, 0, text.length);
  const [from] = heads;
  if (from === undefined || heads.length !== 1) return undefined;
  const tails = boundedOccurrences(text, tail, from + head.length, text.length);
  const [last] = tails;
  if (last === undefined || tails.length !== 1) return undefined;
  const to = last + tail.length;
  const length = to - from;
  if (length < needle.length * (1 - LENGTH_TOLERANCE)) return undefined;
  if (length > needle.length * (1 + LENGTH_TOLERANCE)) return undefined;
  return { from, to };
}

/**
 * Where `needle` starts in `text` from `from` on, ending by `limit`, where it does not run into a word on either side
 * and a number at its edge is not followed or preceded by a separator and a digit (`1` in `11`, `1.234` in
 * `1.234.567` or `1.234,5`): stricter than [markQuery], which lets a number end before a decimal part.
 */
function boundedOccurrences(text: string, needle: string, from: number, limit: number): number[] {
  const found: number[] = [];
  if (!needle) return found;
  const wordStart = WORD_CHARACTER.test(needle.charAt(0));
  const wordEnd = WORD_CHARACTER.test(needle.charAt(needle.length - 1));
  const digitStart = /^\d/.test(needle);
  const digitEnd = /\d$/.test(needle);
  for (let at = text.indexOf(needle, from); at >= 0; at = text.indexOf(needle, at + 1)) {
    const end = at + needle.length;
    if (end > limit) break;
    if (wordStart && WORD_CHARACTER.test(text.charAt(at - 1))) continue;
    if (wordEnd && WORD_CHARACTER.test(text.charAt(end))) continue;
    if (digitStart && GROUP_BEFORE.test(text.slice(Math.max(0, at - 2), at))) continue;
    if (digitEnd && NUMBER_AFTER.test(text.slice(end, end + 2))) continue;
    found.push(at);
  }
  return found;
}

function locateText(
  document: NormalizedText,
  passage: string,
  section: string | undefined,
): CitationLocation {
  const needle = normalizeForMatch(passage).text;
  if (!needle || !document.text) return NOT_FOUND;
  const found = document.text.indexOf(needle);
  if (found < 0) return anchored(document, needle);
  // A repeated line — a table header on every page, a figure in two statements — is in the document more
  // than once, so only the heading it was read under can say which occurrence was cited.
  if (document.text.indexOf(needle, found + 1) >= 0) return underSection(document, needle, section);
  return span(document, found, found + needle.length, "exact");
}

/**
 * The first occurrence after the heading the passage was read under. The heading has to identify one place
 * itself, or it says no more than the repeated passage does; the result is `approximate`, because a heading
 * narrows the search without proving which line inside its section was cited.
 */
function underSection(
  document: NormalizedText,
  needle: string,
  section: string | undefined,
): CitationLocation {
  // The trail reads outermost first, so the most specific heading is the last one and is tried first.
  const trail = (section ?? "").split(HEADING_SEPARATOR).reverse();
  for (const level of trail) {
    const heading = normalizeForMatch(level).text;
    if (!heading) continue;
    const at = document.text.indexOf(heading);
    if (at < 0 || document.text.indexOf(heading, at + 1) >= 0) continue;
    const found = document.text.indexOf(needle, at + heading.length);
    if (found >= 0) return span(document, found, found + needle.length, "approximate");
  }
  return NOT_FOUND;
}

/**
 * The passage is not present verbatim, so its first and last words are searched for instead and the text
 * between them is taken. The span is accepted only when it is about as long as the passage: matching ends
 * far apart are two unrelated places that happen to begin and end alike, not one citation.
 */
function anchored(document: NormalizedText, needle: string): CitationLocation {
  const words = needle.split(" ").filter(Boolean);
  const take = Math.min(ANCHOR_WORDS, Math.floor(words.length / 2));
  if (take < MIN_ANCHOR_WORDS) return NOT_FOUND;
  const head = words.slice(0, take).join(" ");
  const tail = words.slice(-take).join(" ");
  const from = document.text.indexOf(head);
  if (from < 0) return NOT_FOUND;
  const tailAt = document.text.indexOf(tail, from + head.length);
  if (tailAt < 0) return NOT_FOUND;
  const to = tailAt + tail.length;
  const length = to - from;
  if (length < needle.length * (1 - LENGTH_TOLERANCE)) return NOT_FOUND;
  if (length > needle.length * (1 + LENGTH_TOLERANCE)) return NOT_FOUND;
  return span(document, from, to, "approximate");
}

/** What a reader searched for: the whole question and its words, each compared on its own. */
export type QueryTerms = { phrase: string; words: readonly string[] };

/** One marked occurrence, as offsets into the source; `whole` when it is the whole question. */
export type QueryMark = { start: number; end: number; whole: boolean };

/**
 * How a passage answers a question: it holds the whole question, some of its words, or none of them; `title` is
 * a passage holding none of them in a document whose title holds them, which only a Search result can say.
 */
export type MatchKind = "exact" | "partial" | "title" | "none";

/** Whether a passage of this kind holds words of the question to mark; without a kind, they are looked for. */
export function wordsExpected(kind: MatchKind | undefined): boolean {
  return kind !== "title" && kind !== "none";
}

type Span = { start: number; end: number };

const WORD_CHARACTER = /[\p{L}\p{M}\p{N}]/u;

/** A number as it is typed, and the thousands groups that make what stands beside it a longer number. */
const NUMBER = /^\d[\d.,]*$/;
const GROUP_BEFORE = /\d[.,]$/;
const GROUP_AFTER = /^[.,]\d{3}(?!\d)/;
const LEADING_GROUP = /^\d{3}(?!\d)/;
/** A decimal or thousands separator followed by a digit, which continues the number before it. */
const NUMBER_AFTER = /^[.,]\d/;
const folded = new WeakMap<NormalizedText, string>();

/**
 * Normalized text without its Vietnamese diacritics (`đ` read as `d`). Every character keeps its place, so an
 * offset in the folded text names the same character as in the text it was folded from.
 */
function fold(text: string): string {
  let out = "";
  for (const character of text) {
    const base =
      character === "đ" ? "d" : character.normalize("NFD").replace(/\p{M}/gu, "") || character;
    out += base.length === character.length ? base : character;
  }
  return out;
}

/**
 * Where the reader's question occurs in `document`, in reading order and without overlap, as offsets into the
 * source it was normalized from. The whole question is marked wherever it occurs; only when it occurs nowhere
 * in the span are its words marked, each on its own, the longer first where two start together. An occurrence
 * starts and ends at a word boundary, and a number is not found inside a longer one ("1.234" in "1.234.567").
 * The comparison is the passage locator's (capitals, combining marks, soft
 * hyphens and line breaks do not hide a word), and a question typed without any diacritic is compared with the
 * text's diacritics removed, as the index's folded analyzer matched it. `within` limits the search to a span of
 * the source, such as a located passage.
 */
export function markQuery(document: NormalizedText, terms: QueryTerms, within?: Span): QueryMark[] {
  const phrase = normalizeForMatch(terms.phrase).text;
  if (!phrase || !document.text) return [];
  const loose = fold(phrase) === phrase;
  const prepare = (value: string) => {
    const normalized = normalizeForMatch(value).text;
    return loose ? fold(normalized) : normalized;
  };
  let text = document.text;
  if (loose) {
    text = folded.get(document) ?? fold(document.text);
    folded.set(document, text);
  }
  const whole = occurrences(document, text, [prepare(terms.phrase)], within);
  if (whole.length) return whole.map((span) => ({ ...span, whole: true }));
  const words = [...new Set(terms.words.map(prepare))]
    .filter(Boolean)
    .sort((left, right) => right.length - left.length);
  return occurrences(document, text, words, within).map((span) => ({ ...span, whole: false }));
}

/** How `document` (or its span `within`) answers the question. */
export function matchKind(document: NormalizedText, terms: QueryTerms, within?: Span): MatchKind {
  const [first] = markQuery(document, terms, within);
  if (!first) return "none";
  return first.whole ? "exact" : "partial";
}

function occurrences(
  document: NormalizedText,
  text: string,
  needles: readonly string[],
  within?: Span,
): Span[] {
  const found: Span[] = [];
  if (!needles.length) return found;
  const stop = within ? firstFrom(document.sources, within.end) : text.length;
  let at = within ? firstFrom(document.sources, within.start) : 0;
  const bounded = (from: number, to: number) =>
    !WORD_CHARACTER.test(text.charAt(from - 1)) && !WORD_CHARACTER.test(text.charAt(to));
  const inLongerNumber = (number: string, from: number, to: number) =>
    NUMBER.test(number) &&
    (GROUP_AFTER.test(text.slice(to, to + 5)) ||
      (LEADING_GROUP.test(number) && GROUP_BEFORE.test(text.slice(Math.max(0, from - 2), from))));
  while (at < stop) {
    const from = at;
    const needle = needles.find(
      (candidate) =>
        from + candidate.length <= stop &&
        text.startsWith(candidate, from) &&
        bounded(from, from + candidate.length) &&
        !inLongerNumber(candidate, from, from + candidate.length),
    );
    const start = document.sources[from];
    const end = needle ? document.ends[from + needle.length - 1] : undefined;
    if (!needle || start === undefined || end === undefined) {
      at += 1;
      continue;
    }
    found.push({ start, end });
    at += needle.length;
  }
  return found;
}

const TERMINATOR = /[.!?…;]/;
const LINE_BREAK = /[\n\r]/;
const SPACE = /\s/;

/** The longest focus a mark is widened to, in characters of the source. */
const MAX_SENTENCE = 320;

/**
 * The sentence a mark stands in, as offsets into `raw`: back to the previous terminator followed by a space, a
 * line break, a block start in `breaks` or the start of `within`, and forward to the next terminator, line break,
 * block start or the end of `within`. A sentence longer than `MAX_SENTENCE` is cut around the mark at word
 * boundaries, so a run-on paragraph does not turn the focus back into the whole passage.
 */
export function sentenceAround(
  raw: string,
  mark: Span,
  within: Span = { start: 0, end: raw.length },
  breaks: readonly number[] = [],
): Span {
  // A long document has a block start for every paragraph or row: too many to spread into Math.max.
  let lower = within.start;
  let upper = within.end;
  for (const at of breaks) {
    if (at <= mark.start && at > lower) lower = at;
    if (at >= mark.end && at < upper) upper = at;
  }
  let start = mark.start;
  while (start > lower) {
    const before = raw.charAt(start - 1);
    if (LINE_BREAK.test(before)) break;
    if (SPACE.test(before) && TERMINATOR.test(raw.charAt(start - 2))) break;
    start -= 1;
  }
  let end = mark.end;
  while (end < upper) {
    const character = raw.charAt(end);
    if (LINE_BREAK.test(character)) break;
    end += 1;
    if (TERMINATOR.test(character) && (end >= upper || SPACE.test(raw.charAt(end)))) break;
  }
  if (end - start > MAX_SENTENCE) {
    // Share the room around the mark evenly, giving one side what the other cannot use.
    const room = Math.max(0, MAX_SENTENCE - (mark.end - mark.start));
    let before = Math.min(mark.start - start, Math.floor(room / 2));
    const after = Math.min(end - mark.end, room - before);
    before = Math.min(mark.start - start, room - after);
    let from = mark.start - before;
    let to = mark.end + after;
    if (from > start) while (from < mark.start && !SPACE.test(raw.charAt(from - 1))) from += 1;
    if (to < end) while (to > mark.end && !SPACE.test(raw.charAt(to))) to -= 1;
    start = from;
    end = to;
  }
  while (start < mark.start && SPACE.test(raw.charAt(start))) start += 1;
  while (end > mark.end && SPACE.test(raw.charAt(end - 1))) end -= 1;
  return { start, end };
}

/** The first normalized character that starts at or after `offset` of the source. */
function firstFrom(sources: readonly number[], offset: number): number {
  let low = 0;
  let high = sources.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((sources[middle] ?? 0) < offset) low = middle + 1;
    else high = middle;
  }
  return low;
}

function span(
  document: NormalizedText,
  from: number,
  to: number,
  confidence: "exact" | "approximate",
): CitationLocation {
  const start = document.sources[from];
  const end = document.ends[to - 1];
  if (start === undefined || end === undefined) return NOT_FOUND;
  return { confidence, start, end };
}
