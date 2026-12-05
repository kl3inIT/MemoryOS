import { passageBody, passageSection, withoutColumnLabels } from "@/features/documents/passage";
import { readSourceLocation } from "@/features/documents/source-provenance";
import {
  markQuery,
  matchKind,
  normalizeForMatch,
  type MatchKind,
  type QueryTerms,
} from "@/features/preview/matching/preview-highlight";
import type { Section } from "@/lib/hey-api/types.gen";

type HighlightPart = {
  text: string;
  /** `phrase` for the whole question, `word` for one of its words alone; absent for plain text. */
  mark?: "phrase" | "word";
};

export type SearchSnippet = {
  parts: HighlightPart[];
  text: string;
};

const DEFAULT_SNIPPET_LENGTH = 320;

/**
 * What a question marks: the whole question, and each of its words of two characters or more for a passage
 * that does not hold the whole question. The card's excerpt and the opened original mark by the same rule.
 */
export function queryTerms(query: string): QueryTerms {
  // Composed first: a word pasted with combining marks would otherwise be cut before each mark.
  const phrase = query.normalize("NFC").trim();
  const tokens = phrase.match(/[\p{L}\p{N}]+(?:[-_.][\p{L}\p{N}]+)*/gu) ?? [];
  const words = new Map<string, string>();
  for (const token of tokens) {
    if (Array.from(token).length < 2) continue;
    const key = token.toLocaleLowerCase();
    if (!words.has(key)) words.set(key, token);
  }
  return { phrase, words: [...words.values()] };
}

/**
 * The passage a card shows: the matching chunk's text without the `Title:` and `Section:` lines the chunker wrote
 * in front of it; the heading is shown beside the excerpt instead. Every chunk of a document carries those lines,
 * so a question that names the document would otherwise find itself in each of them. They are the first lines of the
 * chunk whatever the title says now: it may be stored with combining marks, renamed since it was indexed, trimmed or
 * cut short. A header repeated inside a joined passage is recognised by the first one, or by the title shown.
 */
function passageText(content: string, title: string): string {
  const headers = new Set([headerLine(`Title: ${title}`)]);
  if (content.startsWith("Title: ")) headers.add(headerLine(content.split("\n", 1)[0]!));
  const kept: string[] = [];
  const lines = passageBody(content).split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    if (!headers.has(headerLine(lines[index]!))) kept.push(lines[index]!);
    else if (lines[index + 1]?.startsWith("Section: ")) index += 1;
  }
  return withoutColumnLabels(kept.join("\n")).trim();
}

const headerLine = (line: string) => line.normalize("NFC").trim();

export function createSearchSnippet(
  content: string,
  title: string,
  query: string,
  maxLength = DEFAULT_SNIPPET_LENGTH,
): SearchSnippet {
  const cleaned = passageText(content, title);
  if (!cleaned) return { text: "No preview text available.", parts: [] };

  const terms = queryTerms(query);
  const [anchor] = markQuery(normalizeForMatch(cleaned), terms);
  const codePoints = Array.from(cleaned);
  const safeMaxLength = Math.max(80, maxLength);

  let start = 0;
  if (codePoints.length > safeMaxLength && anchor) {
    const anchorStart = Array.from(cleaned.slice(0, anchor.start)).length;
    const anchorLength = Array.from(cleaned.slice(anchor.start, anchor.end)).length;
    start = Math.max(0, anchorStart - Math.floor((safeMaxLength - anchorLength) / 2));
    start = Math.min(start, codePoints.length - safeMaxLength);
  }

  let end = Math.min(codePoints.length, start + safeMaxLength);
  start = moveStartToWordBoundary(codePoints, start);
  end = moveEndToWordBoundary(codePoints, end, start);

  const leadingEllipsis = start > 0 ? "…" : "";
  const trailingEllipsis = end < codePoints.length ? "…" : "";
  const excerpt = codePoints.slice(start, end).join("").trim();
  const text = `${leadingEllipsis}${excerpt}${trailingEllipsis}`;

  return { text, parts: highlightParts(text, terms) };
}

/**
 * How the matching chunk answers the question: the whole question, some of its words, only through its document's
 * title, or only its meaning. It is judged on that chunk alone, the one the opened original marks, never on the
 * section around it: a section can join a hundred chunks, and the question found in one of them says nothing of the
 * one the reader is shown.
 */
export function sectionMatchKind(content: string, title: string, query: string): MatchKind {
  const terms = queryTerms(query);
  const kind = matchKind(normalizeForMatch(passageText(content, title)), terms);
  if (kind !== "none" || !title.trim()) return kind;
  return matchKind(normalizeForMatch(title), terms) === "none" ? "none" : "title";
}

/** Where a section's matching chunk sits in its document, as far as the extraction recorded it. */
export type SectionPlace = {
  page?: number;
  sheet?: string;
  heading?: string;
  /** The matching chunk is a row of a table on a page, whose labelled cells read worse than the page itself. */
  table?: boolean;
};

/**
 * The page or sheet of the section's matching chunk, and the last heading of the trail the chunker recorded
 * for it. A heading trail reads outermost first, so its last part is the one the passage sits under.
 */
export function sectionPlace(section: Section): SectionPlace {
  const location = readSourceLocation(matchingChunkProvenance(section));
  const heading = passageSection(section.matchingContent)?.split(" > ").at(-1)?.trim();
  // Only the matching chunk's own provenance says it is a table row: the fallback to the whole section's places
  // a prose passage, never hides it.
  const own = section.provenance.filter((chunk) => chunk.ordinal === section.matchingOrdinal);
  const table =
    own.length > 0 && readSourceLocation(own.map((chunk) => chunk.provenanceJson)).table;
  return {
    page: location.pages[0],
    sheet: location.sheet,
    heading: heading && heading !== location.sheet ? heading : undefined,
    ...(table ? { table: true } : {}),
  };
}

/**
 * The provenance of the chunk that matched, not of its neighbours in the section: they would be marked as if
 * they had matched too. A section that records nothing for its matching chunk keeps all of its provenance.
 */
export function matchingChunkProvenance(section: Section): string[] {
  const matching = section.provenance.filter((chunk) => chunk.ordinal === section.matchingOrdinal);
  return (matching.length ? matching : section.provenance).map((chunk) => chunk.provenanceJson);
}

function highlightParts(text: string, terms: QueryTerms): HighlightPart[] {
  const parts: HighlightPart[] = [];
  let cursor = 0;
  for (const match of markQuery(normalizeForMatch(text), terms)) {
    if (match.start > cursor) parts.push({ text: text.slice(cursor, match.start) });
    parts.push({
      text: text.slice(match.start, match.end),
      mark: match.whole ? "phrase" : "word",
    });
    cursor = match.end;
  }
  if (cursor < text.length) parts.push({ text: text.slice(cursor) });
  return parts.length ? parts : [{ text }];
}

function moveStartToWordBoundary(codePoints: string[], start: number): number {
  if (start === 0) return start;
  const limit = Math.min(codePoints.length, start + 24);
  for (let index = start; index < limit; index += 1) {
    if (/\s/u.test(codePoints[index] ?? "")) return index + 1;
  }
  return start;
}

function moveEndToWordBoundary(codePoints: string[], end: number, start: number): number {
  if (end === codePoints.length) return end;
  const limit = Math.max(start + 80, end - 24);
  for (let index = end; index > limit; index -= 1) {
    if (/\s/u.test(codePoints[index - 1] ?? "")) return index - 1;
  }
  return end;
}
