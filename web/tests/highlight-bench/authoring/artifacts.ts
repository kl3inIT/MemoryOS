import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { documents, type FixtureDocument } from "./documents.ts";
import type { Box } from "./layout.ts";

/**
 * The extraction artifacts (`memoryos-extraction-v2`) of the fixture documents written for this benchmark, for the
 * project's own chunker to cut into passages: `node artifacts.ts <folder>`. A spreadsheet or CSV file is not among
 * them when the project's own extractor can read the file itself.
 */
export function artifactOf(document: FixtureDocument): unknown {
  const blocks = blocksOf(document);
  return blocks && { schema: "memoryos-extraction-v2", blocks };
}

function blocksOf(document: FixtureDocument): unknown[] | undefined {
  if (document.kind === "source" && document.mediaType !== "text/csv")
    return [{ index: 0, kind: "PARAGRAPH", text: document.source.trim() }];
  if (document.kind === "workbook")
    return document.sheets.map((sheet, index) => ({
      index,
      kind: "TABLE",
      text: sheet.name,
      sheetName: sheet.name,
      locations: [{ sheetIndex: index, sheetName: sheet.name }],
      table: {
        cells: sheet.csv
          .trim()
          .split("\n")
          .flatMap((line, row) => line.split(",").map((text, column) => ({ row, column, text }))),
      },
    }));
  if (document.kind !== "pages" && document.kind !== "picture") return undefined;
  const { setting } = document;
  const scanned = document.kind === "picture" || document.layer === "none";
  return setting.blocks.map((block, index) => {
    const locations = [{ page_no: block.box.page, bbox: regionOf(document, block.box, scanned) }];
    if (block.kind === "HEADING")
      return { index, kind: block.kind, text: block.text, headingLevel: block.level, locations };
    if (block.kind === "PARAGRAPH") return { index, kind: block.kind, text: block.text, locations };
    return {
      index,
      kind: block.kind,
      text: "",
      locations,
      table: {
        rowCount: block.rows.length,
        columnCount: block.rows[0]!.length,
        cells: block.rows.flatMap((cells, row) =>
          cells.map((text, column) => ({
            row,
            column,
            text,
            ...(row === 0 ? { columnHeader: true } : {}),
          })),
        ),
      },
    };
  });
}

/** A region as the extraction records it: PDF user space, or the pixels of the picture it read, with an outline when read by OCR. */
function regionOf(document: FixtureDocument, box: Box, outlined: boolean) {
  if (document.kind !== "pages" && document.kind !== "picture") return undefined;
  const { tall, width } = document.setting.type;
  const framed = document.kind === "picture";
  const y = (value: number) => (framed ? value : tall - value);
  return {
    l: box.l,
    t: y(box.t),
    r: box.r,
    b: y(box.b),
    coord_origin: framed ? "TOPLEFT" : "BOTTOMLEFT",
    ...(framed ? { frame_width: width, frame_height: tall } : {}),
    ...(outlined
      ? {
          polygon: [
            [box.l, y(box.t)],
            [box.r, y(box.t)],
            [box.r, y(box.b)],
            [box.l, y(box.b)],
          ],
        }
      : {}),
  };
}

const [folder] = process.argv.slice(2);
if (import.meta.main && folder) {
  mkdirSync(folder, { recursive: true });
  for (const [id, document] of Object.entries(documents)) {
    const artifact = artifactOf(document);
    if (artifact)
      writeFileSync(
        join(folder, `${id}.json`),
        `${JSON.stringify({ title: document.title, artifact })}\n`,
      );
    else if (document.kind === "source") writeFileSync(join(folder, `${id}.csv`), document.source);
  }
}
