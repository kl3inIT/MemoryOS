// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { placeCitations } from "./citation-highlight";

/**
 * Generated Word documents of two or three tables that read alike, with the passage of one table's rows written as
 * `StructuredDocumentChunker` writes it, placed through `placeCitations`: a placement may cover the cited rows, their
 * table's header row and the heading the passage opens with, and nothing else. A passage that is not placed is
 * counted, not failed: a row the document repeats cannot be told apart, and `none` is the locator's answer then.
 */

const SEED = 20261130;
const TRIALS = 1500;
/**
 * What this seed leaves unplaced, recorded so that a change which loses more is seen: 235 passages, none of them rows
 * that no other run of rows repeats (a false `none`); 79 repeat in their own table, which nothing can tell apart, and
 * 156 only in another table, which the heading tells apart only where the original shows it and it occurs once.
 */
const MAX_UNPLACED = 235;
const MAX_FALSE_NONE = 0;
const MAX_REPEATED_ELSEWHERE = 156;

const HEADERS = [
  ["Name", "Qty", "Price"],
  ["Item", "Count", "Cost"],
  ["", "", ""],
] as const;
// Few words, so that tables, rows, paragraphs and headings repeat one another, as the review's documents did.
const CONTEXT = ["Quarterly sales were published.", "Sales", "Prices changed in May."] as const;
const HEADINGS = ["Quarterly sales were published.", "Sales", "Summary"] as const;
const NAMES = ["Alice", "Bob"] as const;
const NUMBERS = ["10", "20"] as const;

/** Mulberry32: a small seeded generator, so a failing trial can be rebuilt from its number. */
function generator(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    chance: (p: number) => next() < p,
    pick: <T>(items: readonly T[]) => items[Math.floor(next() * items.length)]!,
    between: (low: number, high: number) => low + Math.floor(next() * (high - low + 1)),
  };
}

type Table = { header: readonly string[]; rows: string[][]; heading?: string; inCell: boolean };
type Block =
  | { kind: "heading"; text: string }
  | { kind: "paragraph"; text: string }
  | { kind: "table"; table: Table };

function trial(random: ReturnType<typeof generator>) {
  const blocks: Block[] = [];
  const tables = random.between(2, 3);
  for (let index = 0; index < tables; index += 1) {
    if (random.chance(0.6)) blocks.push({ kind: "paragraph", text: random.pick(CONTEXT) });
    if (random.chance(0.6)) blocks.push({ kind: "heading", text: random.pick(HEADINGS) });
    const rows: string[][] = Array.from({ length: random.between(1, 3) }, () => [
      random.pick(NAMES),
      random.pick(NUMBERS),
      random.pick(NUMBERS),
    ]);
    // A cell styled as a heading is table content to Docling, not a section.
    const inCell = random.chance(0.25);
    if (inCell) rows[random.between(0, rows.length - 1)]![0] = "Catalogue";
    blocks.push({ kind: "table", table: { header: random.pick(HEADERS), rows, inCell } });
  }
  const word = random.chance(0.5);
  const heading = (text: string, level: number) =>
    word
      ? `<p class="docx_heading${level}"><span>${text}</span></p>`
      : `<h${level}>${text}</h${level}>`;
  const cell = (text: string, inCell: boolean) =>
    `<td><p${inCell && text === "Catalogue" ? ' class="docx_heading1"' : ""}><span>${text}</span></p></td>`;
  const html = blocks
    .map((block) => {
      if (block.kind === "heading") return heading(block.text, 2);
      if (block.kind === "paragraph") return `<p>${block.text}</p>`;
      const { header, rows, inCell } = block.table;
      const line = (cells: readonly string[]) =>
        `<tr>${cells.map((text) => cell(text, inCell)).join("")}</tr>`;
      return `<table>${line(header)}${rows.map(line).join("")}</table>`;
    })
    .join("");

  // The cited rows, and the passage the chunker writes for them.
  const tableBlocks = blocks.flatMap((block, at) => (block.kind === "table" ? [at] : []));
  const at = random.pick(tableBlocks);
  const { table } = blocks[at] as { kind: "table"; table: Table };
  const first = random.between(0, table.rows.length - 1);
  const last = Math.min(table.rows.length - 1, first + random.between(0, 1));
  const labels = table.header.map((text, column) => text || `Column ${column + 1}`);
  const rows = table.rows
    .slice(first, last + 1)
    .map((row) => row.map((value, column) => `${labels[column]}: ${value}`).join("\n"));
  const before = blocks[at - 1];
  // The table's first passage opens with the heading right before it.
  const lead = first === 0 && before?.kind === "heading" ? before.text : undefined;
  const passage = [lead, rows.join("\n\n")].filter(Boolean).join("\n\n");
  const section = blocks
    .slice(0, at)
    .reverse()
    .find((block) => block.kind === "heading");
  // Whether another run of rows reads as the cited ones, in their own table or in any.
  const repeats = (sameTable: boolean) =>
    blocks.some(
      (block) =>
        block.kind === "table" &&
        (!sameTable || block.table === table) &&
        block.table.rows.some(
          (_, start) =>
            (block.table !== table || start !== first) &&
            start + last - first < block.table.rows.length &&
            table.rows
              .slice(first, last + 1)
              .every(
                (row, offset) => row.join(" ") === block.table.rows[start + offset]!.join(" "),
              ),
        ),
    );
  return {
    html,
    passage,
    section: section?.kind === "heading" ? section.text : undefined,
    cited: { table: tableBlocks.indexOf(at), first, last, lead: lead !== undefined },
    repeated: repeats(false)
      ? repeats(true)
        ? ("table" as const)
        : ("document" as const)
      : undefined,
  };
}

describe("table rows placed in generated documents", () => {
  it(
    `never covers text outside the cited rows (seed ${SEED}, ${TRIALS} trials)`,
    { timeout: 60_000 },
    () => {
      const random = generator(SEED);
      let wrong = 0;
      let unplaced = 0;
      let falseNone = 0;
      let elsewhere = 0;
      const failures: string[] = [];
      for (let number = 0; number < TRIALS; number += 1) {
        const { html, passage, section, cited, repeated } = trial(random);
        document.body.innerHTML = `<div id="doc">${html}</div>`;
        const container = document.querySelector("#doc")!;
        const [placed] = placeCitations(container, [passage], [section]);
        if (!placed?.range) {
          unplaced += 1;
          if (!repeated) falseNone += 1;
          if (repeated === "document") elsewhere += 1;
          continue;
        }
        const table = container.querySelectorAll("table")[cited.table]!;
        const rows = [...table.querySelectorAll("tr")];
        const allowed: Element[] = [rows[0]!, ...rows.slice(cited.first + 1, cited.last + 2)];
        if (cited.lead && table.previousElementSibling) allowed.push(table.previousElementSibling);
        const range = placed.range;
        const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const text = node as Text;
          if (allowed.some((element) => element.contains(text)) || !range.intersectsNode(text))
            continue;
          const start = text === range.startContainer ? range.startOffset : 0;
          const end = text === range.endContainer ? range.endOffset : text.length;
          if (end <= start) continue;
          wrong += 1;
          if (failures.length < 5)
            failures.push(`#${number}: ${JSON.stringify({ html, passage, section })}`);
          break;
        }
      }
      expect(failures).toEqual([]);
      expect(wrong).toBe(0);
      expect(unplaced).toBeLessThanOrEqual(MAX_UNPLACED);
      expect(falseNone).toBeLessThanOrEqual(MAX_FALSE_NONE);
      expect(elsewhere).toBeLessThanOrEqual(MAX_REPEATED_ELSEWHERE);
    },
  );
});
