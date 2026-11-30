import { readFileSync } from "node:fs";
import type { ChatSource, SearchDocument } from "../../src/lib/hey-api/types.gen.ts";

/*
 * One synthetic answer that cites six indexed documents, one of each kind the Chat reader opens: a text PDF, a
 * scanned PDF with recorded regions, a Word file with a table, a workbook, Markdown and plain text. The passages
 * are the chunker's own output for the citation fixtures (`citation-fixtures/chunks.json`, kept current by
 * `CitationFixtureChunksTest`); each source cites a window of them and, where noted, the passage search matched
 * inside it, as a saved answer records them. All of it is synthetic.
 */

type Chunk = { ordinal: number; content: string; provenanceJson: string };

const fixtures = new URL("../../src/features/chat/sources/citation-fixtures/", import.meta.url);
const chunks = JSON.parse(readFileSync(new URL("chunks.json", fixtures), "utf8")) as Record<
  string,
  Chunk[]
>;

export const citedGeneration = "40000000-0000-4000-8000-0000000000c0";

/** A scanned page's recorded region, on page 2 of the scan, where the old reader opened and drew it. */
const scanRegion = JSON.stringify([
  { page_no: 2, bbox: { l: 72, t: 694, r: 341, b: 615, coord_origin: "BOTTOMLEFT" } },
]);

type Cited = {
  citationId: number;
  documentId: string;
  title: string;
  mediaType: string;
  kind: keyof typeof chunks;
  start: number;
  end: number;
  /** Absent: an answer saved before the match was recorded. */
  matching?: number;
  provenance?: (chunk: Chunk) => string;
};

const cited: Cited[] = [
  {
    citationId: 1,
    documentId: "30000000-0000-4000-8000-0000000000c1",
    title: "Quy chế công tác phí.pdf",
    mediaType: "application/pdf",
    kind: "pdf",
    start: 3,
    end: 5,
    matching: 5,
  },
  {
    citationId: 2,
    documentId: "30000000-0000-4000-8000-0000000000c2",
    title: "Biên bản quét.pdf",
    mediaType: "application/pdf",
    kind: "pdf",
    start: 2,
    end: 4,
    provenance: () => scanRegion,
  },
  {
    citationId: 3,
    documentId: "30000000-0000-4000-8000-0000000000c3",
    title: "Quy chế công tác phí.docx",
    mediaType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    kind: "docx",
    start: 2,
    end: 6,
    matching: 3,
  },
  {
    citationId: 4,
    documentId: "30000000-0000-4000-8000-0000000000c4",
    title: "Định mức phụ cấp.xlsx",
    mediaType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    kind: "xlsx",
    start: 1,
    end: 3,
    matching: 2,
  },
  {
    citationId: 5,
    documentId: "30000000-0000-4000-8000-0000000000c5",
    title: "Quy chế công tác phí.md",
    mediaType: "text/markdown",
    kind: "markdown",
    start: 0,
    end: 1,
  },
  {
    citationId: 6,
    documentId: "30000000-0000-4000-8000-0000000000c6",
    title: "Quy chế công tác phí.txt",
    mediaType: "text/plain",
    kind: "text",
    start: 0,
    end: 1,
    matching: 1,
  },
];

export const documentCitationSources: ChatSource[] = cited.map((one) => ({
  citationId: one.citationId,
  documentId: one.documentId,
  generation: citedGeneration,
  title: one.title,
  startOrdinal: one.start,
  endOrdinal: one.end,
  ...(one.matching === undefined ? {} : { matchingOrdinal: one.matching }),
  provenance: chunks[one.kind]!.filter(
    (chunk) => chunk.ordinal >= one.start && chunk.ordinal <= one.end,
  ).map((chunk) => ({
    ordinal: chunk.ordinal,
    provenanceJson: one.provenance?.(chunk) ?? chunk.provenanceJson,
  })),
  mediaType: one.mediaType,
  sourceTypes: ["GOOGLE_DRIVE"],
  providerUrl: `https://drive.google.com/open?id=fixture-${one.citationId}`,
}));

export const documentCitationAnswer = [
  "Phụ cấp lưu trú được trả theo ngày công tác [1].",
  "Biên bản quét ghi nhận mức chi đã duyệt [2].",
  "Tiền phòng nghỉ có mức tối đa theo bảng [3], [4].",
  "Nhân viên thử việc hưởng bảy mươi phần trăm các mức phụ cấp [5], [6].",
].join("\n\n");

/** What `GET /api/chat/documents/{documentId}` answers for a cited document's window starting at `from`. */
export function citedPassages(documentId: string, from: number): SearchDocument | undefined {
  const one = cited.find((item) => item.documentId === documentId);
  if (!one) return undefined;
  const all = chunks[one.kind]!;
  return {
    documentId,
    generation: citedGeneration,
    title: one.title,
    mediaType: one.mediaType,
    passages: all
      .filter((chunk) => chunk.ordinal >= from && chunk.ordinal < from + 20)
      .map((chunk) => ({
        ordinal: chunk.ordinal,
        content: chunk.content,
        provenanceJson: one.provenance?.(chunk) ?? chunk.provenanceJson,
      })),
    firstOrdinal: from,
    totalChunks: all.length,
    hasMore: all.length > from + 20,
  };
}

/** The stored original of a cited Word, Markdown or text document; the PDFs are served by range in the spec. */
export function citedOriginal(documentId: string): Buffer | undefined {
  const one = cited.find((item) => item.documentId === documentId);
  const file = { docx: "docx", markdown: "md", text: "txt" }[one?.kind ?? ""];
  return file ? readFileSync(new URL(`quy-che-cong-tac-phi.${file}`, fixtures)) : undefined;
}

/** `GET /api/chat/documents/{documentId}/spreadsheet` for the cited workbook. */
export function citedSheets() {
  return {
    sheets: JSON.parse(readFileSync(new URL("quy-che-cong-tac-phi.sheets.json", fixtures), "utf8")),
  };
}
