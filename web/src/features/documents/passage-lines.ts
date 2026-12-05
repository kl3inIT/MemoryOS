import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import {
  passageRows,
  readAccents,
  type ScanLine,
} from "@/features/preview/scan-marks/scan-line-marks";
import { readSearchPassageLinesOptions } from "@/lib/hey-api/@tanstack/react-query.gen";
import type { SearchPassageLines } from "@/lib/hey-api/types.gen";

const NONE: readonly ScanLine[] = [];
const MAX_LINES = 600;

/**
 * The text lines the OCR located in the blocks a Search citation's matching passage cites. Asked for only where
 * they can narrow a mark — the Search reader, a PDF or a picture with cited regions, and a question — and read
 * once per passage of a generation, which never changes. Anything the reader cannot place is left out. The passage's
 * own text gives a line the diacritics the OCR dropped in it, and a passage of a `table`, which holds some of its rows
 * but carries all of its lines, keeps only those of the rows it holds. `pending` until the answer and the passage are
 * read or could not be.
 */
export function usePassageLines({
  documentId,
  generation,
  ordinal,
  enabled,
  passage,
  passagePending,
  table,
}: {
  documentId: string;
  generation: string;
  ordinal: number | undefined;
  enabled: boolean;
  /** The passage's text, empty until it is read. */
  passage: string;
  passagePending: boolean;
  table: boolean;
}): { lines: readonly ScanLine[]; pending: boolean } {
  const asked = enabled && ordinal !== undefined;
  const query = useQuery({
    ...readSearchPassageLinesOptions({
      path: { documentId, ordinal: ordinal ?? 0 },
      query: { generation },
    }),
    enabled: asked,
    retry: false,
    staleTime: Infinity,
    select: scanLines,
  });
  const lines = asked && query.data ? query.data : NONE;
  const kept = useMemo(
    () => readAccents(table ? passageRows(lines, passage) : lines, passage),
    [lines, passage, table],
  );
  return { lines: kept, pending: asked && (query.isPending || passagePending) };
}

/** The answer as lines the viewers draw: a page, text, a known origin, a frame with a size, and finite corners. */
export function scanLines(data: SearchPassageLines): ScanLine[] {
  const lines: ScanLine[] = [];
  for (const line of data.lines.slice(0, MAX_LINES)) {
    const points = line.points.filter(
      (point): point is [number, number] =>
        point.length === 2 && point.every((value) => Number.isFinite(value)),
    );
    if (!Number.isInteger(line.pageNo) || line.pageNo < 1 || !line.text.trim()) continue;
    if (points.length !== line.points.length || points.length < 3) continue;
    // The API writes an absent frame as null; a line on an upright PDF page has none.
    const framed = line.frameWidth != null || line.frameHeight != null;
    if (
      framed &&
      (line.coordOrigin !== "TOPLEFT" ||
        !(Number(line.frameWidth) > 0) ||
        !(Number(line.frameHeight) > 0))
    )
      continue;
    lines.push({
      page: line.pageNo,
      text: line.text,
      origin: line.coordOrigin,
      ...(framed ? { frame: { width: line.frameWidth!, height: line.frameHeight! } } : {}),
      points,
    });
  }
  return lines;
}
