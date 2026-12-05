import { useVirtualizer } from "@tanstack/react-virtual";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useAppTranslation } from "@/i18n/use-app-translation";
import {
  nameMarkedCells,
  paintCitations,
  placeQuery,
  wordsOnly,
  type CitationPlacement,
} from "@/features/preview/paint/citation-highlight";
import type { QueryTerms } from "@/features/preview/matching/preview-highlight";
import { MAX_TABLE_ROWS, parseCsv } from "@/features/preview/content/preview-kind";

/**
 * Every cell is one truncated line but those that hold a marked word, which show their whole text, so a row is this
 * high until it is measured.
 */
const ROW_HEIGHT = 37;

/** Rows kept rendered beyond the visible ones, so a flick of the wheel never shows empty space. */
const OVERSCAN = 16;

/** Column widths are pinned before rendering, because a virtualized table cannot size columns to content. */
const CHARACTER = 6;
const CELL_PADDING = 32;
const MIN_COLUMN = 72;
const MAX_COLUMN = 320;

/** A cell is one truncated line until a word is marked in it. */
const CELL =
  "truncate whitespace-nowrap data-marked:overflow-visible data-marked:wrap-anywhere data-marked:whitespace-normal";

/** Shared so a sheet without such rows does not mark its rows again on every render. */
const NONE: readonly number[] = [];

/** How many rows the widths are judged from; a sheet is regular enough that a sample settles them. */
const WIDTH_SAMPLE = 200;

/**
 * A sheet as a table: the first row is the header, the first column stays visible while wide tables scroll
 * sideways, and only the rows in view are rendered. A financial sheet is a thousand rows of twenty columns,
 * and building all of it at once costs seconds the reader spends staring at an empty panel.
 *
 * A cited row is marked by the row number the extraction recorded, not by searching for its text: the
 * extraction and this preview format numbers and dates differently, and the row number is exact. Inside the cited
 * rows the reader's question is marked word by word, in cells that then show their whole text, or in the column names
 * when the row holds none of it and its passage, which repeats them, does. With a question neither the cell nor the
 * row is filled, whether or not it holds any of it; the row being read is edged.
 */
export function CsvView({
  csv,
  truncated = false,
  cited,
  active,
  terms,
  unsought = NONE,
}: {
  csv: string;
  truncated?: boolean;
  /**
   * Sheet row numbers of the cited rows, where row 0 is the header line; absent for a file opened with a question
   * and no citation, whose words are then marked in every row.
   */
  cited?: readonly number[];
  /** Which of those rows the reader is on; it is scrolled into view and marked. */
  active?: number;
  /** The reader's question, marked inside the cited rows, or in every row when there is no citation. */
  terms?: QueryTerms;
  /** The cited rows whose passage holds none of the question: they are not searched for it. */
  unsought?: readonly number[];
}) {
  const ui = useAppTranslation();
  const scroller = useRef<HTMLDivElement>(null);
  const sheet = useMemo(() => parseSheet(csv), [csv]);
  const rows = useVirtualizer({
    count: sheet.rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: OVERSCAN,
  });
  const opened = active === undefined ? -1 : active - 1;
  useEffect(() => {
    if (opened >= 0) rows.scrollToIndex(opened, { align: "center" });
  }, [opened, rows]);

  // The row whose first mark the reader was taken to: a row drawn again when it scrolls back leaves them where they are.
  const revealed = useRef<{ row: number; terms: QueryTerms | undefined }>(undefined);
  // The rows drawn paint one registry between them, so each tells the sheet what it found.
  const placed = useRef(new Map<number, CitationPlacement>());
  const release = useRef<() => void>(undefined);
  const onPlaced = useCallback((row: number, placement: CitationPlacement | undefined) => {
    if (placement) placed.current.set(row, placement);
    else placed.current.delete(row);
    const found = [...placed.current.values()];
    release.current?.();
    release.current = undefined;
    if (!found.length) return;
    release.current = paintCitations(
      [
        {
          confidence: "exact",
          marks: found.flatMap((one) => one.marks ?? []),
          focus: found.flatMap((one) => one.focus ?? []),
        },
      ],
      0,
    );
  }, []);
  // The row is brought to the middle above; the cell of its first mark may still lie beside the view of a wide sheet.
  const onCurrent = useCallback((row: number, placement: CitationPlacement, asked: QueryTerms) => {
    if (revealed.current?.row === row && revealed.current.terms === asked) return;
    revealed.current = { row, terms: asked };
    placement.marks?.[0]?.range.startContainer.parentElement
      ?.closest("td, th")
      ?.scrollIntoView({ block: "nearest", inline: "center" });
  }, []);

  if (!sheet.widths.length)
    return <p className="text-sm text-content-secondary">{ui("Trang tính trống")}</p>;

  const asked = Boolean(terms?.phrase.trim());
  const marked = new Set(cited);
  const searched = (row: number) =>
    !unsought.includes(row) && (!cited || active === row || marked.has(row));
  const shown = rows.getVirtualItems();
  const before = shown[0]?.start ?? 0;
  const after = rows.getTotalSize() - (shown[shown.length - 1]?.end ?? 0);
  return (
    <div className="flex flex-col gap-2">
      <div className="overflow-hidden rounded-lg border border-border-subtle bg-surface-base">
        <Table
          containerRef={scroller}
          maxHeight="viewer"
          className="table-fixed"
          style={{ width: sheet.width }}
        >
          <colgroup>
            {sheet.widths.map((width, index) => (
              <col key={index} style={{ width }} />
            ))}
          </colgroup>
          <TableHeader sticky>
            <TableRow>
              {sheet.widths.map((_, index) => (
                <TableHead key={index} pinned={index === 0} className={CELL}>
                  {sheet.header[index] ?? ""}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            <Spacer height={before} columns={sheet.widths.length} />
            {shown.map((item) => {
              // The header is line 0, so the first data row is sheet row 1.
              const sheetRow = item.index + 1;
              return (
                <SheetRow
                  key={item.index}
                  index={item.index}
                  measure={rows.measureElement}
                  row={sheet.rows[item.index] ?? []}
                  columns={sheet.widths.length}
                  cited={marked.has(sheetRow)}
                  current={active === sheetRow}
                  asked={asked}
                  terms={searched(sheetRow) ? terms : undefined}
                  onPlaced={onPlaced}
                  onCurrent={active === sheetRow ? onCurrent : undefined}
                />
              );
            })}
            <Spacer height={after} columns={sheet.widths.length} />
          </TableBody>
        </Table>
      </div>
      {(truncated || sheet.cut) && (
        <p className="text-xs text-content-muted">{ui("Bản xem trước bị cắt bớt")}</p>
      )}
    </div>
  );
}

/** The rows outside the window, as height rather than elements, so the scrollbar spans the whole sheet. */
function Spacer({ height, columns }: { height: number; columns: number }) {
  if (height <= 0) return null;
  return (
    <tr aria-hidden="true">
      <td aria-hidden="true" colSpan={columns} style={{ height, padding: 0, border: 0 }} />
    </tr>
  );
}

/** One rendered row. Its props are all plain values, so an unmarked row survives a citation step untouched. */
const SheetRow = memo(function SheetRow({
  index,
  measure,
  row,
  columns,
  cited,
  current,
  asked,
  terms,
  onPlaced,
  onCurrent,
}: {
  index: number;
  /** Measures the row: the cells of a marked one may take several lines. */
  measure: (node: HTMLTableRowElement | null) => void;
  row: readonly string[];
  columns: number;
  cited: boolean;
  current: boolean;
  /** A question was asked, so no row is filled. */
  asked: boolean;
  terms?: QueryTerms;
  /** Where the question was found in this row, or nothing once it is no longer marked. */
  onPlaced: (row: number, placement: CitationPlacement | undefined) => void;
  /** Told what was found in the row being read. */
  onCurrent?: (row: number, placement: CitationPlacement, terms: QueryTerms) => void;
}) {
  const element = useRef<HTMLTableRowElement>(null);
  const [marked, setMarked] = useState(false);
  const attach = useCallback(
    (node: HTMLTableRowElement | null) => {
      element.current = node;
      measure(node);
    },
    [measure],
  );
  // A virtualized row mounts again when it scrolls back into view, and is marked again with it.
  useEffect(() => {
    const node = element.current;
    if (!node || !terms?.phrase.trim()) {
      setMarked(false);
      return undefined;
    }
    const placement = wordsOnly(placeQuery(node, terms));
    const found = Boolean(placement.marks?.length);
    setMarked(found);
    if (!found) return undefined;
    onPlaced(index, placement);
    onCurrent?.(index, placement, terms);
    const unname = nameMarkedCells(placement);
    return () => {
      unname();
      onPlaced(index, undefined);
    };
  }, [index, terms, row, onPlaced, onCurrent]);
  return (
    <TableRow
      ref={attach}
      data-index={index}
      data-cited={cited ? "true" : undefined}
      data-marked={marked ? "true" : undefined}
      aria-current={current ? "true" : undefined}
      style={{ height: ROW_HEIGHT }}
      tone={current ? (asked ? "edged" : "current") : cited && !asked ? "cited" : "surface"}
    >
      {Array.from({ length: columns }, (_, column) => (
        <TableCell
          key={column}
          title={row[column] || undefined}
          pinned={column === 0}
          className={CELL}
        >
          {row[column] ?? ""}
        </TableCell>
      ))}
    </TableRow>
  );
});

/** The parsed sheet and the column widths it will be drawn with, computed once per sheet. */
function parseSheet(csv: string) {
  const [header = [], ...body] = parseCsv(csv);
  const rows = body.slice(0, MAX_TABLE_ROWS);
  const columns = Math.max(header.length, ...rows.map((row) => row.length));
  const widths: number[] = [];
  for (let column = 0; column < columns; column++) {
    let longest = header[column]?.length ?? 0;
    for (const row of rows.slice(0, WIDTH_SAMPLE)) {
      longest = Math.max(longest, row[column]?.length ?? 0);
    }
    widths.push(Math.min(Math.max(longest * CHARACTER + CELL_PADDING, MIN_COLUMN), MAX_COLUMN));
  }
  return {
    header,
    rows,
    widths,
    width: widths.reduce((total, width) => total + width, 0),
    cut: body.length > MAX_TABLE_ROWS,
  };
}
