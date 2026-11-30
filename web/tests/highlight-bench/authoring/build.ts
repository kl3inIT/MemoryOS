import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Case, Document, OcrLine, Span } from "../dataset.ts";
import { cases, type Authored, type Piece } from "./cases.ts";
import { documents, type FixtureDocument } from "./documents.ts";
import { boxesOf, type Setting } from "./layout.ts";

/**
 * Writes `dataset/cases.jsonl` and `dataset/documents.json` from the marked-up cases: `node authoring/build.ts`. It
 * finds each marked piece in the document's own text, so every offset and box follows from the document and from the
 * hand that marked it; it imports nothing of the product.
 *
 * `passages.json` is what the project's own chunker writes for these documents (convention v6, `cc2e2dbea`): those of
 * `citation-fixtures/` and `lark-fixtures/` as the repository holds them, and the rest from the artifacts
 * `artifacts.ts` writes, the CSV file's through the project's own extractor.
 */
type Chunk = { ordinal: number; content: string; provenanceJson: string };

const passages = JSON.parse(
  readFileSync(join(import.meta.dirname, "passages.json"), "utf8"),
) as Record<string, Chunk[]>;

/** A document read in its passages reads as they do, without the header the chunker writes before each. */
const readingText = (id: string, document: FixtureDocument) =>
  document.kind === "listed"
    ? passages[id]!.map(({ content }) => body(content)).join("\n")
    : document.text;

const body = (content: string) =>
  content
    .split("\n")
    .filter((line) => !/^(Title|Section): /.test(line))
    .filter((line) => line.trim())
    .join("\n");

const HOLDING = /⟦([^⟧]*)⟧/g;

/** Where a marked-up piece stands in the text, and where the marked words of it do. */
function locate(text: string, piece: Piece, id: string): { whole: Span; strong: Span[] } {
  const [written, occurrence] = typeof piece === "string" ? [piece, undefined] : piece;
  const plain = written.replace(HOLDING, "$1");
  const places: number[] = [];
  for (let at = text.indexOf(plain); at >= 0; at = text.indexOf(plain, at + 1)) places.push(at);
  if (!places.length) throw new Error(`${id}: the document does not hold "${plain}"`);
  if (occurrence === undefined && places.length > 1)
    throw new Error(`${id}: the document holds "${plain}" ${places.length} times`);
  const start = places[(occurrence ?? 1) - 1];
  if (start === undefined) throw new Error(`${id}: no occurrence ${occurrence} of "${plain}"`);
  const span = (from: number, to: number): Span => ({
    start: from,
    end: to,
    text: text.slice(from, to),
  });
  const strong: Span[] = [];
  let dropped = 0;
  for (const held of written.matchAll(HOLDING)) {
    const from = start + held.index - dropped;
    strong.push(span(from, from + held[1]!.length));
    dropped += 2;
  }
  return { whole: span(start, start + plain.length), strong };
}

const strip = (text: string) =>
  text.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d").replace(/Đ/g, "D");

/** The lines of the blocks a passage cites, as the API answers them: their text as the OCR read it, their corners. */
function ocrLines(document: FixtureDocument, passage: Chunk, read: Authored["lines"]): OcrLine[] {
  if ((document.kind !== "pages" && document.kind !== "picture") || !read || read === "empty")
    return [];
  const { setting } = document;
  const { advance, height, tall, width } = setting.type;
  const framed = document.kind === "picture";
  const y = (value: number) => (framed ? value : tall - value);
  const regions = regionsOf(passage.provenanceJson, tall, framed);
  return setting.lines
    .filter((line) =>
      regions.some(
        (region) =>
          region.page === line.page &&
          line.top >= region.t &&
          line.top + height <= region.b &&
          line.left >= region.l,
      ),
    )
    .map((line) => {
      const right = line.left + line.text.length * advance;
      const text =
        read === "accents"
          ? line.text
          : read === "stripped"
            ? strip(line.text)
            : Object.entries(read).reduce((seen, [was, is]) => seen.replace(was, is), line.text);
      return {
        pageNo: line.page,
        text,
        coordOrigin: framed ? ("TOPLEFT" as const) : ("BOTTOMLEFT" as const),
        frameWidth: framed ? width : null,
        frameHeight: framed ? tall : null,
        points: [
          [line.left, y(line.top)],
          [right, y(line.top)],
          [right, y(line.top + height)],
          [line.left, y(line.top + height)],
        ] as [number, number][],
      };
    });
}

type Region = { page_no?: number; bbox?: { l: number; t: number; r: number; b: number } };

/** The regions a passage's provenance records, from the top left of their page. */
function regionsOf(provenanceJson: string, tall: number, framed: boolean) {
  const read = JSON.parse(provenanceJson) as Region | Region[] | { source: Region };
  const all = Array.isArray(read) ? read : "source" in read ? [read.source] : [read];
  return all.flatMap(({ page_no: page, bbox }) =>
    bbox && page
      ? [
          {
            page,
            l: bbox.l,
            r: bbox.r,
            t: framed ? bbox.t : tall - bbox.t,
            b: framed ? bbox.b : tall - bbox.b,
          },
        ]
      : [],
  );
}

/** The lines of a page that hold a marked word: with its sentence, what may be marked faintly. */
function holdingLines(setting: Setting, strong: Span[], text: string): Span[] {
  return setting.lines
    .filter((line) =>
      strong.some((word) => word.start < line.start + line.text.length && word.end > line.start),
    )
    .map((line) => {
      const end = line.start + line.text.length;
      return { start: line.start, end, text: text.slice(line.start, end) };
    });
}

function build(authored: Authored): Case {
  const { id } = authored;
  const document = documents[authored.document];
  if (!document) throw new Error(`${id}: no document ${authored.document}`);
  const text = readingText(authored.document, document);
  const passage =
    typeof authored.passage === "number"
      ? passages[authored.document]![authored.passage]
      : authored.passage;
  if (!passage) throw new Error(`${id}: no passage ${JSON.stringify(authored.passage)}`);
  const setting =
    document.kind === "pages" || document.kind === "picture" ? document.setting : undefined;
  const placed = (span: Span): Span =>
    setting ? { ...span, boxes: boxesOf(setting, span.start, span.end) } : span;
  const marked = (authored.mark ?? []).map((piece) => locate(text, piece, id));
  const near = (authored.near ?? []).map((piece) => locate(text, piece, id).whole);
  const strong = marked.flatMap((piece) => piece.strong);
  for (const piece of marked)
    if (!piece.strong.length) throw new Error(`${id}: nothing is marked in "${piece.whole.text}"`);
  const faint = [
    ...marked.map((piece) => piece.whole),
    ...(setting ? holdingLines(setting, strong, text) : []),
    ...near,
  ];
  const unmarked = (authored.keep ?? []).map((piece) => locate(text, piece, id).whole);
  const drawn = strong.length + near.length > 0;
  return {
    id,
    type: authored.type as Case["type"],
    kind: authored.kind,
    document: authored.document,
    query: authored.query,
    passage: {
      ordinal: passage.ordinal,
      content: passage.content,
      provenanceJson: passage.provenanceJson,
    },
    sentences: authored.sentences ?? near.map((span) => span.text.replaceAll("\n", " ")),
    lines: ocrLines(document, passage, authored.lines),
    ...(document.kind === "picture"
      ? {
          picture: authored.picture ?? {
            width: document.setting.type.width,
            height: document.setting.type.tall,
          },
        }
      : {}),
    gold: {
      label: authored.label,
      status: drawn
        ? "marked"
        : authored.label === "exact" || authored.label === "partial"
          ? "unlocated"
          : "outlined",
      strong: strong.map(placed),
      faint: faint.map(placed),
      outline: !drawn && authored.place !== false,
    },
    unmarked: unmarked.map(placed),
    ...(authored.unsure ? { unsure: authored.unsure } : {}),
    ...(authored.note ? { note: authored.note } : {}),
  };
}

/** A line as a legacy font's encoding stores it: every accented letter is another letter of Latin-1. */
const legacy = (text: string) =>
  text.replace(/[^\x20-\x7e]/g, (letter) =>
    String.fromCharCode(0xc0 + (letter.charCodeAt(0) % 0x3f)),
  );

function documentOf(id: string, document: FixtureDocument): Document {
  const { title, mediaType } = document;
  const base = { title, mediaType, text: readingText(id, document) };
  if (document.kind === "listed")
    return {
      ...base,
      kind: "listed",
      passages: passages[id]!.map(({ ordinal, content, provenanceJson }) => ({
        ordinal,
        content,
        provenanceJson,
      })),
    };
  if (document.kind !== "pages" && document.kind !== "picture") return { ...base, ...document };
  const { advance, height, width, tall } = document.setting.type;
  const setting = {
    type: { advance, height, width, tall },
    pages: Math.max(...document.setting.lines.map((line) => line.page)),
    lines: document.setting.lines.map((line) =>
      document.kind === "pages" && document.layer === "legacy"
        ? { ...line, stored: legacy(line.text) }
        : line,
    ),
  };
  return document.kind === "pages"
    ? { ...base, kind: "pages", setting, layer: document.layer }
    : { ...base, kind: "picture", setting };
}

const built = cases.map(build);
const used = new Set(built.map((one) => one.document));
const folder = join(import.meta.dirname, "..", "dataset");
mkdirSync(folder, { recursive: true });
writeFileSync(join(folder, "cases.jsonl"), built.map((one) => `${JSON.stringify(one)}\n`).join(""));
writeFileSync(
  join(folder, "documents.json"),
  `${JSON.stringify(
    Object.fromEntries(
      Object.entries(documents)
        .filter(([id]) => used.has(id))
        .map(([id, document]) => [id, documentOf(id, document)]),
    ),
    undefined,
    1,
  )}\n`,
);
console.log(`${built.length} cases over ${used.size} documents`);
