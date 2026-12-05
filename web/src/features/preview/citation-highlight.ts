import {
  locateHeading,
  locatePassage,
  markQuery,
  normalizeForMatch,
  sentenceAround,
  wordsExpected,
  type HeadingMark,
  type MatchKind,
  type NormalizedText,
  type QueryTerms,
} from "@/features/preview/matching/preview-highlight";

export type CitationPlacement = {
  confidence: "exact" | "approximate" | "none";
  /** Absent whenever the passage could not be placed; nothing is drawn for it. */
  range?: Range;
  /**
   * The heading of a passage that could not be placed, where the document holds it once: what the reader is opened
   * at, with the question's words in it marked, and never as the passage itself.
   */
  heading?: Range;
  /**
   * Where the reader's question occurs inside the placed passage: the whole question, or its words alone when
   * the passage does not hold it. Absent when no question was given, empty when nothing of it occurs.
   */
  marks?: { range: Range; whole: boolean }[];
  /** The sentences that hold the marks: what the reader is pointed to instead of the whole passage. */
  focus?: Range[];
  /**
   * For a passage that holds none of the question (a match by meaning), the sentences of it closest in meaning
   * to the question, as the Search API answered them; painted in the light mark instead of the whole passage.
   */
  meaning?: Range[];
};

/**
 * What became of a citation in its original: where its passage was placed (`exact`, `approximate`, `none`); or, asked
 * with a question, `unmatched` when the passage holds words of it that could not be located in the original and
 * `outlined` when it holds none, so in both cases the passage is only edged; or `unread` when the view draws only the
 * citation being read and this one has not been read yet.
 */
export type CitationConfidence =
  | CitationPlacement["confidence"]
  | "unmatched"
  | "outlined"
  | "unread";

/** The sentences closest in meaning to the question, for the citation `index`. */
export type CitationMeaning = { index: number; sentences: readonly string[] };

const UNPLACED: CitationPlacement = { confidence: "none" };

/** The highlight names the stylesheet paints; see `::highlight()` in `styles/base.css`. */
const RELATED_HIGHLIGHT = "memoryos-citation";
const PASSAGE_HIGHLIGHT = "memoryos-citation-passage";
const TERM_HIGHLIGHT = "memoryos-citation-term";
const WORD_HIGHLIGHT = "memoryos-citation-word";
const OUTLINE_HIGHLIGHT = "memoryos-citation-outline";

/** Elements that start a line of their own: a sentence never runs from one into the next. */
const BLOCK =
  "p, li, td, th, h1, h2, h3, h4, h5, h6, pre, blockquote, dt, dd, caption, figcaption, tr, div";

type TextRun = { node: Text; from: number };

/**
 * Places each passage in the text the container renders, reading that text once however deeply it is
 * nested. The heading each passage was read under is passed with it, because a figure that appears in two
 * statements is told apart only by its own section. A passage the locator will not commit to comes back
 * without a range, so the caller draws nothing for it rather than drawing it somewhere plausible. `terms`,
 * the reader's question, is marked only inside a placed passage, with the sentences that hold the marks: a word
 * marked across the whole document is noise, and nothing is drawn for a passage that was not found. A passage whose
 * kind says it holds none of the question (`kinds`) is not searched for it.
 */
export function placeCitations(
  container: Node,
  passages: readonly string[],
  sections: readonly (string | undefined)[] = [],
  terms?: QueryTerms,
  meaning?: CitationMeaning,
  kinds: readonly (MatchKind | undefined)[] = [],
): CitationPlacement[] {
  const read = readText(container);
  if (!read.raw) return passages.map(() => UNPLACED);
  const document_ = normalizeForMatch(read.raw);
  return passages.map((passage, index) => {
    const found = locatePassage(document_, passage, sections[index], read.headings);
    const expected = wordsExpected(kinds[index]);
    if (found.confidence === "none")
      return headed(read, document_, sections[index], terms, expected);
    const sentences = meaning?.index === index ? meaning.sentences : undefined;
    return placed(read, document_, found, found.confidence, terms, sentences, expected);
  });
}

/**
 * The question inside an element that is itself the cited passage — a passage of the passage list, a workbook's
 * cited row — so nothing has to be located: the element's whole text is the passage, and its question and the
 * sentences (or cells) that hold it are marked as `placeCitations` marks them inside a located passage.
 */
export function placeQuery(
  container: Node,
  terms: QueryTerms,
  meaning?: readonly string[],
  expected = true,
): CitationPlacement {
  const read = readText(container);
  if (!read.raw) return UNPLACED;
  const document_ = normalizeForMatch(read.raw);
  const whole = { start: 0, end: read.raw.length };
  return placed(read, document_, whole, "exact", terms, meaning, expected);
}

/** A searched passage that could not be placed, at its heading when the document holds that once. */
function headed(
  { runs }: ReadText,
  document_: NormalizedText,
  section: string | undefined,
  terms: QueryTerms | undefined,
  expected: boolean,
): CitationPlacement {
  const at = terms?.phrase.trim() ? locateHeading(document_, section) : undefined;
  const heading = at && rangeOf(runs, at.start, at.end);
  if (!at || !heading || !terms) return UNPLACED;
  const marks = (expected ? markQuery(document_, terms, at) : []).flatMap(
    ({ start, end, whole }) => {
      const range = rangeOf(runs, start, end);
      return range ? [{ range, whole }] : [];
    },
  );
  return { confidence: "none", heading, marks };
}

/**
 * What the rail says of a placement, given how its passage answers the question that was asked. A passage that was not
 * found is never said to be marked: the words of its heading are near it at most.
 */
export function placementStatus(
  placement: CitationPlacement,
  kind: MatchKind | undefined,
): CitationConfidence {
  const { confidence, marks, meaning } = placement;
  if (confidence === "none") return marks?.length ? "approximate" : "none";
  if (!marks || marks.length || meaning?.length) return confidence;
  return wordsExpected(kind) ? "unmatched" : "outlined";
}

/**
 * A placement in a sheet, whose cells are read one by one: the light mark lies under the question's words alone, not
 * under the cell they stand in. A placement holding nothing of the question is as it was.
 */
export function wordsOnly(placement: CitationPlacement): CitationPlacement {
  return placement.marks?.length
    ? { ...placement, focus: placement.marks.map((mark) => mark.range) }
    : placement;
}

/**
 * Brings `range` to the middle of its view: the element it stands in, then, when that element is taller than the view
 * and leaves it out of sight (a passage or a source file is one long text), the range itself.
 */
export function revealRange(range: Range) {
  const { startContainer } = range;
  const element =
    startContainer.nodeType === Node.ELEMENT_NODE
      ? (startContainer as Element)
      : startContainer.parentElement;
  element?.scrollIntoView({ block: "center" });
  const view = element && scrollerOf(element);
  if (!view) return;
  const marked = range.getBoundingClientRect();
  const shown = view.getBoundingClientRect();
  if (marked.top >= shown.top && marked.bottom <= shown.bottom) return;
  view.scrollTop += (marked.top + marked.bottom - shown.top - shown.bottom) / 2;
}

/** The nearest element around `element` that scrolls it up and down. */
function scrollerOf(element: Element): Element | undefined {
  for (let node: Element | null = element; node; node = node.parentElement)
    if (
      node.scrollHeight > node.clientHeight &&
      /auto|scroll/.test(getComputedStyle(node).overflowY)
    )
      return node;
  return undefined;
}

/** The first range a placement draws for the question: its first mark, or its first sentence closest in meaning. */
export function firstDrawn({ marks, meaning }: CitationPlacement): Range | undefined {
  return marks?.[0]?.range ?? meaning?.[0];
}

/** How many placements name each cell: a header cell may be named by several rows. */
const namings = new WeakMap<HTMLElement, number>();

/**
 * Names the table cells the marks of `placement` stand in (`data-marked`), its header's included, so a sheet, whose
 * cells are one truncated line, can show their whole text; returns what takes the names back.
 */
export function nameMarkedCells(placement: CitationPlacement | undefined): () => void {
  const named = new Set<HTMLElement>();
  for (const { range } of placement?.marks ?? []) {
    const first = range.startContainer.parentElement?.closest<HTMLTableCellElement>("td, th");
    const last = range.endContainer.parentElement?.closest<HTMLTableCellElement>("td, th");
    if (first) named.add(first);
    if (last) named.add(last);
    const row = first?.parentElement;
    // A phrase may run over the cells between its first and its last.
    if (first && last && row && row === last.parentElement)
      for (const cell of row.querySelectorAll<HTMLTableCellElement>("td, th"))
        if (cell.cellIndex > first.cellIndex && cell.cellIndex < last.cellIndex) named.add(cell);
  }
  for (const cell of named) {
    namings.set(cell, (namings.get(cell) ?? 0) + 1);
    cell.dataset.marked = "true";
  }
  return () => {
    for (const cell of named) {
      const left = (namings.get(cell) ?? 1) - 1;
      namings.set(cell, left);
      if (!left) delete cell.dataset.marked;
    }
  };
}

type ReadText = { runs: TextRun[]; breaks: number[]; raw: string; headings: HeadingMark[] };

/** A Word heading, as docx-preview renders it: a paragraph of its style's class (`Heading2` becomes `docx_heading2`). */
const WORD_HEADING = /^docx_heading(\d)$/;

/**
 * The level of a block that is a heading: an `h1`–`h6`, or a Word paragraph of a heading style. A heading inside a table
 * is the table's content, as Docling reads it, and ends no section.
 */
function headingLevel(block: Element | null): number | undefined {
  if (!block || block.closest("table")) return undefined;
  const tag = /^H([1-6])$/.exec(block.tagName);
  if (tag) return Number(tag[1]);
  for (const name of block.classList) {
    const word = WORD_HEADING.exec(name);
    if (word) return Number(word[1]);
  }
  return undefined;
}

/** The text the container renders, read once however deeply it is nested, with where each block starts. */
function readText(container: Node): ReadText {
  const runs: TextRun[] = [];
  const breaks: number[] = [];
  const headings: HeadingMark[] = [];
  let raw = "";
  let block: Element | null | undefined;
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node as Text;
    const owner = text.parentElement?.closest(BLOCK);
    // Two blocks render as separate lines but their text nodes hold no space between them, while the passage
    // joins them with a line break; without one, a passage spanning a paragraph or a table cell is never found.
    if (block !== undefined && owner !== block) {
      raw += " ";
      breaks.push(raw.length);
    }
    if (owner !== block) {
      const level = headingLevel(owner ?? null);
      if (level !== undefined) headings.push({ start: raw.length, level });
    }
    block = owner;
    runs.push({ node: text, from: raw.length });
    raw += text.data;
  }
  return { runs, breaks, raw, headings };
}

/**
 * The placed passage `found`, with the question's marks and the sentences holding them when `terms` is given and words
 * of it are `expected` there. A table row's passage repeats its column names, which the original shows once above
 * its rows, so a question the row itself does not hold is marked in that header row.
 */
function placed(
  { runs, breaks, raw }: ReadText,
  document_: NormalizedText,
  found: { start: number; end: number },
  confidence: "exact" | "approximate",
  terms: QueryTerms | undefined,
  meaning: readonly string[] | undefined,
  expected: boolean,
): CitationPlacement {
  const range = rangeOf(runs, found.start, found.end);
  if (!range) return UNPLACED;
  if (!terms?.phrase.trim()) return { confidence, range };
  const marks: { range: Range; whole: boolean }[] = [];
  const focus: Range[] = [];
  let focused = -1;
  for (const mark of expected ? markQuery(document_, terms, found) : []) {
    const marked = rangeOf(runs, mark.start, mark.end);
    if (!marked) continue;
    marks.push({ range: marked, whole: mark.whole });
    // Two marks in one sentence share its focus.
    if (mark.start < focused) continue;
    const sentence = sentenceAround(raw, mark, found, breaks);
    const ranged = rangeOf(runs, sentence.start, sentence.end);
    if (ranged) focus.push(ranged);
    focused = sentence.end;
  }
  if (marks.length) return { confidence, range, marks, focus };
  const header = expected ? headerMarks(range, terms) : [];
  if (header.length) return wordsOnly({ confidence, range, marks: header });
  if (!meaning?.length) return { confidence, range, marks, focus };
  const near: Range[] = [];
  for (const sentence of meaning) {
    const at = within(document_, sentence, found);
    const ranged = at && rangeOf(runs, at.start, at.end);
    if (ranged) near.push(ranged);
  }
  return { confidence, range, marks, focus, meaning: near };
}

/** The question in the header row of the table `range` stands in, when the range is not in that row itself. */
function headerMarks(range: Range, terms: QueryTerms): { range: Range; whole: boolean }[] {
  for (const node of [range.startContainer, range.endContainer]) {
    const header = node.parentElement?.closest("table")?.rows[0];
    if (!header || range.intersectsNode(header)) continue;
    const { marks = [] } = placeQuery(header, terms);
    if (marks.length) return marks;
  }
  return [];
}

/** Where `text` occurs inside `span` of the text `document` was normalized from, compared as the locator compares. */
function within(
  document: NormalizedText,
  text: string,
  span: { start: number; end: number },
): { start: number; end: number } | undefined {
  const needle = normalizeForMatch(text).text;
  if (!needle) return undefined;
  let from = document.sources.findIndex((source) => source >= span.start);
  while (from >= 0) {
    const found = document.text.indexOf(needle, from);
    if (found < 0) return undefined;
    const start = document.sources[found]!;
    const end = document.ends[found + needle.length - 1]!;
    if (start >= span.end) return undefined;
    if (end <= span.end) return { start, end };
    from = found + 1;
  }
  return undefined;
}

/**
 * Paints the citation being read, `active`, in the three marks every viewer shares. Without a question the
 * passage is marked as cited. With one, the sentences that hold the question are the related mark, faint, with the
 * whole question in the darker step and a lone word underlined over them; a passage matched by meaning points at its
 * closest sentences. With a question a passage is never filled whole: one with no word and no sentence to point at is
 * only edged. The other citations are not drawn: a second strength of the light mark would be one more level to
 * tell apart, and the steps reach them.
 *
 * The registry is the page's own, so what is returned takes back only what this call painted, never the marks another
 * reader has painted since.
 */
export function paintCitations(
  placements: readonly CitationPlacement[],
  active?: number,
): () => void {
  const highlights = globalThis.CSS?.highlights;
  if (!highlights || typeof Highlight === "undefined") return () => undefined;
  const painted = new Map<string, Highlight>();
  const paint = (name: string, drawn: readonly (Range | undefined)[], priority = 0) => {
    const present = drawn.filter((range): range is Range => range !== undefined);
    if (!present.length) {
      highlights.delete(name);
      return;
    }
    const highlight = new Highlight(...present);
    highlight.priority = priority;
    highlights.set(name, highlight);
    painted.set(name, highlight);
  };
  const chosen = active === undefined ? undefined : placements[active];
  const { marks = [], focus = [], meaning = [] } = chosen ?? {};
  // `marks` is there, empty or not, only when a question was asked.
  const asked = chosen?.marks !== undefined;
  paint(RELATED_HIGHLIGHT, marks.length ? focus : meaning);
  paint(PASSAGE_HIGHLIGHT, asked ? [] : [chosen?.range]);
  paint(OUTLINE_HIGHLIGHT, asked && !marks.length && !meaning.length ? [chosen?.range] : []);
  // The marks sit on top of the related mark, whichever was registered last.
  paint(
    TERM_HIGHLIGHT,
    marks.filter((mark) => mark.whole).map((mark) => mark.range),
    2,
  );
  paint(
    WORD_HIGHLIGHT,
    marks.filter((mark) => !mark.whole).map((mark) => mark.range),
    2,
  );
  return () => {
    for (const [name, highlight] of painted)
      if (highlights.get(name) === highlight) highlights.delete(name);
  };
}

function rangeOf(runs: readonly TextRun[], start: number, end: number): Range | undefined {
  const from = pointIn(runs, start);
  const to = pointIn(runs, end);
  if (!from || !to) return undefined;
  const range = document.createRange();
  range.setStart(from.node, from.offset);
  range.setEnd(to.node, to.offset);
  return range;
}

/** The text node and offset holding character `at`; the run's end counts as its own last position. */
function pointIn(runs: readonly TextRun[], at: number): { node: Text; offset: number } | undefined {
  let low = 0;
  let high = runs.length - 1;
  let found: TextRun | undefined;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const run = runs[middle];
    if (!run) break;
    if (at < run.from) high = middle - 1;
    else if (at > run.from + run.node.data.length) low = middle + 1;
    else {
      found = run;
      // A position on a boundary belongs to the earlier run, which is where the range should close.
      high = middle - 1;
    }
  }
  return found && { node: found.node, offset: at - found.from };
}
