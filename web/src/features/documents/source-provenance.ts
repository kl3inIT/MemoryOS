import type { PdfHighlight } from "@/features/preview/pdf-pages";

/** What the PDF reader highlights; provenance is where MemoryOS records it. */
type ProvenanceBox = PdfHighlight;

export type SourceLocation = {
  pages: number[];
  sheet?: string;
  /** The sheet row a workbook citation sits on, which the reader marks instead of searching for its text. */
  row?: number;
  boxes: ProvenanceBox[];
  /** A cited passage is a table row, whose page keeps the columns that the passage text flattens. */
  table: boolean;
};

const MAX_BOXES = 60;

/**
 * Reads the location recorded in chunk provenance. The JSON holds the MemoryOS Document locations every
 * extraction adapter writes (`page_no`/`bbox` on PDFs and pictures, `sheetName` on workbooks, table rows
 * wrapping the block location in `source` with their `tableRow`); a block has one location object or a list
 * of them, so every field is optional and malformed input yields no location.
 *
 * A region is read once however many passages record it. Every row of a table wraps that table's own box,
 * so a cited table returns the same region for each of its rows; drawing it once per row stacks dozens of
 * translucent highlights into a solid block that hides the page it is meant to point at.
 */
export function readSourceLocation(provenanceJson: readonly string[]): SourceLocation {
  const pages = new Set<number>();
  const boxes: ProvenanceBox[] = [];
  const regions = new Set<string>();
  let sheet: string | undefined;
  let row: number | undefined;
  let table = false;
  let pagesFound = 0;
  let sheetsFound = 0;
  for (const json of provenanceJson) {
    let value: unknown;
    try {
      value = JSON.parse(json);
    } catch {
      continue;
    }
    visit(value, 0);
  }
  return { pages: [...pages].sort((a, b) => a - b), sheet, row, boxes, table };

  function visit(value: unknown, depth: number) {
    if (depth > 4 || value === null || typeof value !== "object") return;
    if (Array.isArray(value)) {
      for (const item of value.slice(0, MAX_BOXES)) visit(item, depth + 1);
      return;
    }
    const record = value as Record<string, unknown>;
    const page = record.page_no;
    if (Number.isInteger(page) && (page as number) > 0 && (page as number) <= 10000) {
      pagesFound++;
      pages.add(page as number);
      const box = readBox(page as number, record.bbox);
      const region =
        box &&
        `${box.page}:${box.left}:${box.top}:${box.right}:${box.bottom}:${box.frame?.width}:${box.frame?.height}`;
      if (box && region && !regions.has(region) && boxes.length < MAX_BOXES) {
        regions.add(region);
        boxes.push(box);
      }
    }
    if (typeof record.sheetName === "string" && record.sheetName.trim()) {
      sheetsFound++;
      if (!sheet) sheet = record.sheetName.trim().slice(0, 120);
    }
    if ("source" in record) {
      const pagesBefore = pagesFound;
      const sheetsBefore = sheetsFound;
      visit(record.source, depth + 1);
      if (!Number.isInteger(record.tableRow)) return;
      // A table row counts only when its wrapped block provenance records a page.
      if (pagesFound > pagesBefore) table = true;
      // A workbook row is recorded against a sheet instead, and is located by that row rather than its text.
      if (row === undefined && sheetsFound > sheetsBefore) row = record.tableRow as number;
    }
  }
}

/**
 * The pages a PDF reader looks for a passage's own text on: the pages it recorded, when it recorded no region
 * to draw. A passage with a region is drawn from it, and one recorded on no page has nowhere to be looked for.
 */
export function textPagesOf(place: SourceLocation): number[] | undefined {
  return place.boxes.length || !place.pages.length ? undefined : place.pages;
}

function readBox(page: number, value: unknown): ProvenanceBox | undefined {
  if (!value || typeof value !== "object") return undefined;
  const {
    l,
    t,
    r,
    b,
    coord_origin: origin,
    frame_width: width,
    frame_height: height,
    polygon,
  } = value as Record<string, unknown>;
  const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
  if (![l, t, r, b].every(finite)) return undefined;
  const outline = readOutline(polygon, finite);
  const box: ProvenanceBox = {
    page,
    left: l as number,
    top: t as number,
    right: r as number,
    bottom: b as number,
    origin: origin === "TOPLEFT" ? "TOPLEFT" : "BOTTOMLEFT",
    ...(outline ? { outline } : {}),
  };
  if (width === undefined && height === undefined) return box;
  // A box that names a frame is in that frame or nowhere: read as user space it would be drawn elsewhere.
  if (!finite(width) || !finite(height) || width <= 0 || height <= 0 || origin !== "TOPLEFT")
    return undefined;
  return { ...box, frame: { width, height } };
}

/** A block's outline: three or more finite `[x, y]` points. Anything else is no outline, and the box stands alone. */
function readOutline(
  value: unknown,
  finite: (n: unknown) => n is number,
): [number, number][] | undefined {
  if (!Array.isArray(value) || value.length < 3) return undefined;
  const points: [number, number][] = [];
  for (const point of value) {
    if (!Array.isArray(point) || point.length !== 2 || !finite(point[0]) || !finite(point[1]))
      return undefined;
    points.push([point[0], point[1]]);
  }
  return points;
}

/**
 * The provenance of a section's chunks, led by the chunk that actually matched. A section can span several
 * chunks — consecutive rows of a sheet, consecutive paragraphs of a page — and the reader is shown the
 * matched one, so its own location must be the one a reader reads first.
 */
export function matchingProvenance(
  chunks: readonly { ordinal: number; provenanceJson: string }[],
  matchingOrdinal: number,
): string[] {
  const matched = chunks.filter((chunk) => chunk.ordinal === matchingOrdinal);
  return [...matched, ...chunks.filter((chunk) => chunk.ordinal !== matchingOrdinal)].map(
    (chunk) => chunk.provenanceJson,
  );
}
