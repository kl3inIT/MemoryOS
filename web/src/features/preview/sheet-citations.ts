import { normalizeForMatch } from "./preview-highlight";
import { MAX_TABLE_ROWS, parseCsv, type Sheets } from "./preview-kind";

/** Where a workbook citation sits, as the extraction recorded it. */
export type SheetCitation = { sheet?: string; row: number };

/** The rendered sheet and row a citation was placed on. */
export type SheetPlacement = { sheetIndex: number; row: number };

/**
 * How many body rows the preview renders for each sheet. Parsing a workbook is the expensive part of placing
 * its citations, so a reader does it once per workbook and places each citation against the result.
 */
export function renderedRows(sheets: Sheets): number[] {
  // The header is line 0, so the body is one shorter than the parsed sheet.
  return sheets.map((sheet) =>
    Math.min(Math.max(parseCsv(sheet.csv).length - 1, 0), MAX_TABLE_ROWS),
  );
}

/**
 * Resolves each workbook citation onto a row the preview actually rendered. A workbook citation is placed by
 * the row number the extraction recorded rather than by searching for its text, because the extraction and the
 * preview format numbers and dates differently. A citation this cannot point at is left unplaced, so it is
 * never drawn on a row that merely looks like it.
 */
export function placeSheetCitations(
  sheets: Sheets,
  rendered: readonly number[],
  citations: readonly (SheetCitation | undefined)[],
): (SheetPlacement | undefined)[] {
  return citations.map((citation) => {
    if (!citation?.sheet || !Number.isInteger(citation.row) || citation.row < 1) return undefined;
    const sheetIndex = sheets.findIndex((sheet) => sheet.name === citation.sheet);
    if (sheetIndex < 0 || citation.row > (rendered[sheetIndex] ?? 0)) return undefined;
    return { sheetIndex, row: citation.row };
  });
}

/** A cell of a CSV passage: the chunker labels a column without a header cell `Column N`, counted from 1. */
const COLUMN_CELL = /^Column (\d+): (.*)$/;

/**
 * Resolves each citation of a CSV onto the row that holds its cells' values in their columns, whether or not the
 * preview has that row in its window. A CSV has no sheet to record a row against, and its passages carry `Column N`
 * labels the file does not hold. Values are compared as the passage locator compares text. A passage no row or more
 * than one row holds is left unplaced, and so is the header line, which the preview does not draw as a row.
 */
export function placeCsvCitations(
  rows: readonly (readonly string[])[],
  passages: readonly string[],
): (number | undefined)[] {
  return passages.map((passage) => {
    const cells = firstRow(passage);
    if (!cells.length) return undefined;
    let placed: number | undefined;
    for (let row = 1; row < Math.min(rows.length, MAX_TABLE_ROWS + 1); row += 1) {
      const held = cells.every(
        ({ column, value }) => comparable(rows[row]?.[column] ?? "") === comparable(value),
      );
      if (!held) continue;
      if (placed !== undefined) return undefined;
      placed = row;
    }
    return placed;
  });
}

/** The cells of a passage's first row; columns start again at the next row, and a line without one goes on the last. */
function firstRow(passage: string): { column: number; value: string }[] {
  const cells: { column: number; value: string }[] = [];
  for (const line of passage.split("\n")) {
    const cell = COLUMN_CELL.exec(line);
    const last = cells.at(-1);
    if (!cell) {
      if (last) last.value += `\n${line}`;
      continue;
    }
    const column = Number(cell[1]) - 1;
    if (last && column <= last.column) break;
    cells.push({ column, value: cell[2] ?? "" });
  }
  return cells;
}

const comparable = (text: string) => normalizeForMatch(text).text;
