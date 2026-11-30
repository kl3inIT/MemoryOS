/// <reference types="node" />
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** The dataset's version: it changes with any case, fixture or gold, and two reports of different ones do not compare. */
export const DATASET_VERSION = "1";

export const TYPES = [
  "pdf-text",
  "pdf-table",
  "scan-accents",
  "scan-stripped",
  "scan-no-lines",
  "image",
  "docx-prose",
  "docx-table",
  "xlsx",
  "csv",
  "markdown",
  "txt",
  "lark-docx",
  "lark-sheet",
] as const;

export const KINDS = [
  "exact",
  "some words",
  "unaccented",
  "title only",
  "meaning only",
  "cannot be located",
] as const;

export type Box = { page: number; l: number; t: number; r: number; b: number };

/** A piece of the document, as offsets into its reading text; on a page also where it stands, one box a line. */
export type Span = { start: number; end: number; text: string; boxes?: Box[] };

/** A line the OCR located, as the API answers it. */
export type OcrLine = {
  pageNo: number;
  text: string;
  coordOrigin: "TOPLEFT" | "BOTTOMLEFT";
  frameWidth: number | null;
  frameHeight: number | null;
  points: [number, number][];
};

/** What the reader should be told of the citation: its words are marked, it is only outlined, or they were not found. */
export type Status = "marked" | "outlined" | "unlocated";

export type Gold = {
  label: "exact" | "partial" | "title" | "none";
  status: Status;
  /** The words to mark strongly; none for a match by the title or the meaning, or whose words cannot be placed. */
  strong: Span[];
  /**
   * What may be marked faintly: the sentences, lines or cells that hold those words, or, for a match by meaning, the
   * one or two sentences closest to the question. Everything else of the document stays unmarked.
   */
  faint: Span[];
  /** With nothing to mark: whether the passage's place is known, so that it takes a thin outline. */
  outline: boolean;
};

export type Case = {
  id: string;
  type: (typeof TYPES)[number];
  kind: (typeof KINDS)[number];
  document: string;
  query: string;
  passage: { ordinal: number; content: string; provenanceJson: string };
  /** What the API answers as the passage's sentences closest in meaning. */
  sentences: string[];
  /** What the API answers as the lines the OCR located in the passage's blocks. */
  lines: OcrLine[];
  /** The size the picture is decoded to. */
  picture?: { width: number; height: number };
  gold: Gold;
  /**
   * Named pieces that look like what is searched for: none is to be marked as a matching word, nor marked at all when
   * it stands outside what may be faint.
   */
  unmarked: Span[];
  unsure?: string;
  note?: string;
};

export type SetLine = {
  page: number;
  text: string;
  left: number;
  top: number;
  start: number;
  runs?: string[];
  ends: boolean;
  /** What the page's text layer holds for the line, when it does not read as the page does. */
  stored?: string;
};

export type Setting = {
  type: { advance: number; height: number; width: number; tall: number };
  pages: number;
  lines: SetLine[];
};

export type Document = { title: string; mediaType: string; text: string } & (
  | { kind: "file"; path: string }
  | { kind: "source"; source: string }
  | { kind: "workbook"; sheets: { name: string; csv: string; truncated: boolean }[] }
  | { kind: "listed"; passages: { ordinal: number; content: string; provenanceJson: string }[] }
  | { kind: "pages"; setting: Setting; layer: "text" | "legacy" | "none" }
  | { kind: "picture"; setting: Setting }
);

const folder = join(import.meta.dirname, "dataset");

export const readCases = (): Case[] =>
  readFileSync(join(folder, "cases.jsonl"), "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Case);

export const readDocuments = () =>
  JSON.parse(readFileSync(join(folder, "documents.json"), "utf8")) as Record<string, Document>;

/** Whether a document's marks are measured by area on its pages, or by characters in its text. */
export const isPaged = (document: Document) =>
  document.kind === "pages" || document.kind === "picture";
