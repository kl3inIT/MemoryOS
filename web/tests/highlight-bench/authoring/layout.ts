/**
 * The pages of the fixture PDFs, scans and the picture, set in one fixed-width type: a character is `advance` wide
 * wherever it stands, so where a word lies follows from its place in its line and from nothing the product measures.
 */

/** One line of a page as it is set: a paragraph's line, a heading or one cell of a table. */
export type SetLine = {
  page: number;
  text: string;
  left: number;
  top: number;
  /** Where the line's text starts in the document's reading text. */
  start: number;
  /** The pieces the line's text is stored in, when a change of style splits it; one piece otherwise. */
  runs?: string[];
  /** No other cell of the page's row stands after it. */
  ends: boolean;
};

export type Box = { page: number; l: number; t: number; r: number; b: number };

/** The type a page is set in: every character `advance` wide, every line `height` high, `pitch` apart. */
export type Type = {
  advance: number;
  height: number;
  pitch: number;
  /** What a page measures, in the unit of its boxes: PDF points, or the pixels of a picture. */
  width: number;
  tall: number;
};

export const PDF: Type = { advance: 6, height: 10, pitch: 16, width: 600, tall: 800 };
export const PICTURE: Type = { advance: 14, height: 26, pitch: 44, width: 1000, tall: 1400 };

/** What a page holds, in reading order: a heading, a paragraph of lines, a table, or a drawing with words in it. */
export type Item =
  | { heading: string; level: number }
  | { paragraph: (string | string[])[] }
  | { table: string[][]; columns: number[] }
  | { drawing: number; text: string };

/** A block of a page as the extraction records it. */
export type SetBlock =
  | { kind: "HEADING"; text: string; level: number; box: Box }
  | { kind: "PARAGRAPH"; text: string; box: Box }
  | { kind: "TABLE"; rows: string[][]; box: Box };

export type Setting = { type: Type; text: string; lines: SetLine[]; blocks: SetBlock[] };

const MARGIN = 60;

/** Sets `pages` from the top of each page down. The reading text is the lines in order, one a line. */
export function setPages(pages: Item[][], type: Type): Setting {
  const lines: SetLine[] = [];
  const blocks: SetBlock[] = [];
  let text = "";
  const add = (line: Omit<SetLine, "start">) => {
    if (text) text += "\n";
    lines.push({ ...line, start: text.length });
    text += line.text;
  };
  for (const [index, items] of pages.entries()) {
    const page = index + 1;
    let top = MARGIN;
    for (const item of items) {
      const from = top;
      const box = (right: number, bottom: number): Box => ({
        page,
        l: MARGIN,
        t: from - 2,
        r: right,
        b: bottom + 2,
      });
      if ("drawing" in item) {
        // What the extraction read in a drawing is a block of its own; the page's text layer holds none of it.
        blocks.push({
          kind: "PARAGRAPH",
          text: item.text,
          box: box(type.width - MARGIN, top + item.drawing),
        });
        top += item.drawing + type.pitch;
      } else if ("heading" in item) {
        add({ page, text: item.heading, left: MARGIN, top, ends: true });
        blocks.push({
          kind: "HEADING",
          text: item.heading,
          level: item.level,
          box: box(MARGIN + item.heading.length * type.advance, top + type.height),
        });
        top += type.pitch * 2;
      } else if ("paragraph" in item) {
        const whole = item.paragraph.map((line) => (Array.isArray(line) ? line.join("") : line));
        for (const [at, value] of whole.entries()) {
          const stored = item.paragraph[at]!;
          const runs = Array.isArray(stored) ? { runs: stored } : {};
          add({ page, text: value, left: MARGIN, top, ends: true, ...runs });
          top += type.pitch;
        }
        const longest = Math.max(...whole.map((line) => line.length));
        blocks.push({
          kind: "PARAGRAPH",
          text: whole.join(" "),
          box: box(MARGIN + longest * type.advance, top - type.pitch + type.height),
        });
        top += type.pitch;
      } else {
        const pitch = type.pitch + 4;
        for (const row of item.table) {
          for (const [column, value] of row.entries())
            add({
              page,
              text: value,
              left: item.columns[column]!,
              top,
              ends: column === row.length - 1,
            });
          top += pitch;
        }
        blocks.push({
          kind: "TABLE",
          rows: item.table,
          box: box(type.width - MARGIN, top - pitch + type.height),
        });
        top += type.pitch;
      }
    }
  }
  return { type, text, lines, blocks };
}

/** Where `[start, end)` of the reading text stands on the pages: one box a line. */
export function boxesOf(setting: Setting, start: number, end: number): Box[] {
  const { advance, height } = setting.type;
  return setting.lines.flatMap((line) => {
    const from = Math.max(start, line.start) - line.start;
    const to = Math.min(end, line.start + line.text.length) - line.start;
    if (from >= to) return [];
    return [
      {
        page: line.page,
        l: line.left + from * advance,
        t: line.top,
        r: line.left + to * advance,
        b: line.top + height,
      },
    ];
  });
}
