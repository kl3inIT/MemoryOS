// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { placeCitations } from "./citation-highlight";

/**
 * The shape of the second review's fuzz of PR #1003, rebuilt: Word documents of two or three tables drawn as
 * docx-preview draws them, with labelled and unlabelled columns, headings in and out of cells (one reading as a row),
 * repeated prose, cells of two paragraphs, a first cell merged down over two rows (drawn once, in its first row; the
 * chunker writes it in both), and passages that run from one table's last rows over the paragraph after it into the
 * next table's first row, as adjacent passages are merged. A placement may cover the cited rows, their tables' header
 * rows, the paragraph and headings between the cited runs and the heading the passage opens with; nothing else. The
 * generator is not the reviewer's own, so its trials are not theirs; its seeds are.
 */

const TRIALS = 3200;
/**
 * What each seed gives, recorded so that a change which places more wrongly or loses more is seen. A row whose first
 * cell is merged down reads, in the chunker's passage, as the row above it, while the original draws that cell once:
 * no text says which of the two was cited, and main `0dc6e1780` misplaces every one of these trials too (`merged`).
 * `known` are the other wrong placements, each also made by main on the same document: #1070 cites a row with a cell of
 * two paragraphs under a heading that reads as another table's row, so only the values with that heading are found,
 * in the other table. `unplaced` and `falseNone` (unplaced rows that no other run of rows repeats) are this head's.
 */
const SEEDS = [
  { seed: 41382291, merged: 83, known: [1070], unplaced: 1053, falseNone: 642 },
  { seed: 27182819, merged: 84, known: [], unplaced: 1042, falseNone: 632 },
];

const HEADERS = [
  ["Name", "Qty", "Price"],
  ["Item", "Count", "Cost"],
  ["Name", "", "Price"],
] as const;
const CONTEXT = ["Quarterly sales were published.", "Sales", "Prices changed in May."] as const;
const HEADINGS = ["Quarterly sales were published.", "Sales", "Alice 10 20"] as const;
const NAMES = ["Alice", "Bob", "East\nJuly"] as const;
const NUMBERS = ["10", "20"] as const;

/** Mulberry32, as the first fuzz uses. */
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

/** `merged` is the row whose first cell is merged down over the next row. */
type Table = { header: readonly string[]; rows: string[][]; inCell: boolean; merged?: number };
type Block =
  | { kind: "heading"; text: string }
  | { kind: "paragraph"; text: string }
  | { kind: "table"; table: Table };

/** The cited rows of one table: `first` to `last`, with the heading it opens with when it has one. */
type Run = { block: number; first: number; last: number; lead: boolean };

function trial(random: ReturnType<typeof generator>) {
  const blocks: Block[] = [];
  const tables = random.between(2, 3);
  for (let index = 0; index < tables; index += 1) {
    if (random.chance(0.5)) blocks.push({ kind: "paragraph", text: random.pick(CONTEXT) });
    if (random.chance(0.5)) blocks.push({ kind: "heading", text: random.pick(HEADINGS) });
    const rows: string[][] = Array.from({ length: random.between(1, 3) }, () => [
      random.pick(NAMES),
      random.pick(NUMBERS),
      random.pick(NUMBERS),
    ]);
    const inCell = random.chance(0.2);
    if (inCell) rows[random.between(0, rows.length - 1)]![0] = "Catalogue";
    let merged: number | undefined;
    if (rows.length > 1 && random.chance(0.3)) {
      merged = random.between(0, rows.length - 2);
      rows[merged + 1]![0] = rows[merged]![0]!;
    }
    blocks.push({ kind: "table", table: { header: random.pick(HEADERS), rows, inCell, merged } });
    if (random.chance(0.3)) blocks.push({ kind: "paragraph", text: random.pick(CONTEXT) });
  }

  const word = random.chance(0.5);
  const heading = (text: string) =>
    word ? `<p class="docx_heading2"><span>${text}</span></p>` : `<h2>${text}</h2>`;
  const cell = (text: string, inCell: boolean, rowspan = false) => {
    const style = inCell && text === "Catalogue" ? ' class="docx_heading1"' : "";
    const lines = text.split("\n").map((line) => `<p${style}><span>${line}</span></p>`);
    return `<td${rowspan ? ' rowspan="2"' : ""}>${lines.join("")}</td>`;
  };
  const html = blocks
    .map((block) => {
      if (block.kind === "heading") return heading(block.text);
      if (block.kind === "paragraph") return `<p>${block.text}</p>`;
      const { header, rows, inCell, merged } = block.table;
      const line = (cells: readonly string[], at?: number) =>
        `<tr>${cells
          .map((text, column) => {
            // docx-preview draws the merged cell once, spanning, and an empty cell in the row it covers.
            if (column === 0 && merged !== undefined && at === merged)
              return cell(text, inCell, true);
            if (column === 0 && merged !== undefined && at === merged + 1) return cell("", false);
            return cell(text, inCell);
          })
          .join("")}</tr>`;
      return `<table>${line(header)}${rows.map((row, at) => line(row, at)).join("")}</table>`;
    })
    .join("");

  const write = ({ block, first, last }: Run) => {
    const { table } = blocks[block] as { kind: "table"; table: Table };
    const labels = table.header.map((text, column) => text || `Column ${column + 1}`);
    return table.rows
      .slice(first, last + 1)
      .map((row) => row.map((value, column) => `${labels[column]}: ${value}`).join("\n"))
      .join("\n\n");
  };
  const leadOf = (block: number, first: number) => {
    const before = blocks[block - 1];
    return first === 0 && before?.kind === "heading" ? before.text : undefined;
  };
  const tableBlocks = blocks.flatMap((block, at) => (block.kind === "table" ? [at] : []));
  const at = random.pick(tableBlocks);
  const { table } = blocks[at] as { kind: "table"; table: Table };
  const first = random.between(0, table.rows.length - 1);
  const last = Math.min(table.rows.length - 1, first + random.between(0, 1));
  const runs: Run[] = [{ block: at, first, last, lead: leadOf(at, first) !== undefined }];
  const between: number[] = [];
  const after = blocks[at + 1];
  const next = blocks[at + 2];
  // Adjacent passages merged: the table's last rows, the paragraph after it and the next table's first row.
  if (
    last === table.rows.length - 1 &&
    after?.kind === "paragraph" &&
    next?.kind === "table" &&
    random.chance(0.5)
  ) {
    between.push(at + 1);
    runs.push({ block: at + 2, first: 0, last: 0, lead: false });
  }
  const passage = runs
    .flatMap((run, index) => [
      ...(run.lead ? [leadOf(run.block, run.first)!] : []),
      write(run),
      ...(index === 0 && between.length ? [(blocks[between[0]!] as { text: string }).text] : []),
    ])
    .join("\n\n");
  const section = blocks
    .slice(0, at)
    .reverse()
    .find((block) => block.kind === "heading");
  const repeated = blocks.some(
    (block) =>
      block.kind === "table" &&
      block.table.rows.some(
        (_, start) =>
          (block.table !== table || start !== first) &&
          start + last - first < block.table.rows.length &&
          table.rows
            .slice(first, last + 1)
            .every((row, offset) => row.join(" ") === block.table.rows[start + offset]!.join(" ")),
      ),
  );
  return {
    html,
    passage,
    section: section?.kind === "heading" ? section.text : undefined,
    runs,
    between,
    blocks,
    repeated,
  };
}

/** Wrong placements and nones for `seed`, with the first wrong trials for the message. */
function run(seed: number) {
  const random = generator(seed);
  let merged = 0;
  let unplaced = 0;
  let falseNone = 0;
  const failures: string[] = [];
  const wrong: number[] = [];
  for (let number = 0; number < TRIALS; number += 1) {
    const { html, passage, section, runs, between, blocks, repeated } = trial(random);
    document.body.innerHTML = `<div id="doc">${html}</div>`;
    const container = document.querySelector("#doc")!;
    const [placed] = placeCitations(container, [passage], [section]);
    if (!placed?.range) {
      unplaced += 1;
      if (!repeated) falseNone += 1;
      continue;
    }
    // The rendered elements, one a block, in the order the blocks were generated.
    const elements = [...container.children];
    const allowed: Element[] = between.map((index) => elements[index]!);
    for (const { block, first, last, lead } of runs) {
      const element = elements[block]!;
      const rows = [...element.querySelectorAll("tr")];
      allowed.push(rows[0]!, ...rows.slice(first + 1, last + 2));
      const { merged } = (blocks[block] as { kind: "table"; table: Table }).table;
      // A cited row whose first cell is merged down from the row above reads that cell where it is drawn.
      if (merged !== undefined && first <= merged + 1 && merged + 1 <= last)
        allowed.push(rows[merged + 1]!.firstElementChild!);
      if (lead) allowed.push(elements[block - 1]!);
      if (between.length) allowed.push(...elements.slice(block + 1, runs.at(-1)!.block));
    }
    const range = placed.range;
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node as Text;
      if (allowed.some((element) => element.contains(text)) || !range.intersectsNode(text))
        continue;
      const start = text === range.startContainer ? range.startOffset : 0;
      const end = text === range.endContainer ? range.endOffset : text.length;
      if (end <= start) continue;
      const fromMerged = runs.some(({ block, first, last }) => {
        const at = (blocks[block] as { kind: "table"; table: Table }).table.merged;
        return at !== undefined && first <= at + 1 && at <= last;
      });
      if (fromMerged) merged += 1;
      else {
        wrong.push(number);
        if (failures.length < 5)
          failures.push(`#${number}: ${JSON.stringify({ html, passage, section })}`);
      }
      break;
    }
  }
  return { wrong, merged, unplaced, falseNone, failures };
}

describe("table rows placed in generated documents of the review's shape", () => {
  for (const { seed, merged, known, unplaced, falseNone } of SEEDS) {
    it(
      `covers text outside the cited rows only where main does too (seed ${seed}, ${TRIALS} trials)`,
      { timeout: 120_000 },
      () => {
        const result = run(seed);
        expect(result.wrong, result.failures.join("\n")).toEqual(known);
        expect(result.merged).toBeLessThanOrEqual(merged);
        expect(result.unplaced).toBeLessThanOrEqual(unplaced);
        expect(result.falseNone).toBeLessThanOrEqual(falseNone);
      },
    );
  }
});
