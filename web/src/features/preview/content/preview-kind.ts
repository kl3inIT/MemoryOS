import DOMPurify from "dompurify";
import { z } from "zod";

/** The first matching preview, in the Onyx PreviewModal variant order; anything else downloads. */
export type PreviewKind =
  | "code"
  | "image"
  | "pdf"
  | "csv"
  | "xlsx"
  | "markdown"
  | "docx"
  | "doc"
  | "text"
  | "pptx"
  | "unsupported";

/** Text-like previews read at most this many bytes. */
export const MAX_TEXT_PREVIEW_BYTES = 1024 * 1024;

/**
 * The shape every spreadsheet route returns: each sheet already parsed to CSV text by the API, because the
 * app ships no client-side workbook parser.
 */
export const sheetsSchema = z.object({
  sheets: z.array(z.object({ name: z.string(), csv: z.string(), truncated: z.boolean() })),
});

export type Sheets = z.infer<typeof sheetsSchema>["sheets"];

/** Rows past this count are not rendered; the download holds the whole file. */
export const MAX_TABLE_ROWS = 1000;

/** Code and data files by extension, as Onyx getCodeLanguage/getDataLanguage; the value is the Shiki language. */
const CODE_LANGUAGES: Record<string, string> = {
  py: "python",
  ipynb: "json",
  js: "javascript",
  jsx: "jsx",
  mjs: "javascript",
  ts: "typescript",
  tsx: "tsx",
  java: "java",
  kt: "kotlin",
  go: "go",
  rs: "rust",
  rb: "ruby",
  php: "php",
  c: "c",
  h: "c",
  cpp: "cpp",
  cc: "cpp",
  hpp: "cpp",
  cs: "csharp",
  swift: "swift",
  scala: "scala",
  r: "r",
  sql: "sql",
  sh: "bash",
  bash: "bash",
  ps1: "powershell",
  html: "html",
  css: "css",
  scss: "scss",
  json: "json",
  yaml: "yaml",
  yml: "yaml",
  toml: "toml",
  xml: "xml",
  ini: "ini",
  dockerfile: "dockerfile",
};

function extension(filename: string): string {
  const dot = filename.lastIndexOf(".");
  return dot < 0 ? "" : filename.slice(dot + 1).toLowerCase();
}

/**
 * Documents a provider keeps in its own format (a Lark Docx or Sheet, a SharePoint page, a native Google document):
 * what is stored is the provider's snapshot, never a file of the kind its name may end in.
 */
const PROVIDER_SNAPSHOT = /^application\/vnd\.(memoryos|google-apps)\./;

export function previewKind(filename: string, mediaType: string): PreviewKind {
  const ext = extension(filename);
  const [essence = ""] = mediaType.split(";");
  const type = essence.trim().toLowerCase();
  if (PROVIDER_SNAPSHOT.test(type)) return "unsupported";
  if (CODE_LANGUAGES[ext]) return "code";
  if (["image/png", "image/jpeg", "image/webp", "image/gif"].includes(type)) return "image";
  if (type === "application/pdf") return "pdf";
  if (type === "text/csv" || ext === "csv") return "csv";
  if (
    type === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" ||
    ext === "xlsx"
  )
    return "xlsx";
  if (type === "text/markdown" || ext === "md") return "markdown";
  if (ext === "doc" || type === "application/msword") return "doc";
  if (
    type === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
    ext === "docx"
  )
    return "docx";
  if (type.startsWith("text/") || ["txt", "log", "conf", "tsv"].includes(ext)) return "text";
  if (
    type === "application/vnd.openxmlformats-officedocument.presentationml.presentation" ||
    ext === "pptx"
  )
    return "pptx";
  return "unsupported";
}

/** A kind the app can only offer for download, so a document of it is read in its passages. */
export function downloadOnly(kind: PreviewKind): kind is "doc" | "pptx" | "unsupported" {
  return kind === "doc" || kind === "pptx" || kind === "unsupported";
}

/** Shiki language for a code, markdown or text preview. */
export function codeLanguage(filename: string, kind: PreviewKind): string {
  if (kind === "markdown") return "markdown";
  return CODE_LANGUAGES[extension(filename)] ?? "text";
}

/** Onyx variant sizes: documents, tables and images (and a presentation's PDF) take the screen; code and text a large window. */
export function previewSize(kind: PreviewKind): "full" | "large" | "tall" {
  if (kind === "code" || kind === "text") return "large";
  if (kind === "unsupported" || kind === "doc") return "tall";
  return "full";
}

export function lineCount(text: string): number {
  return text ? text.split("\n").length : 0;
}

/**
 * RFC 4180 rows: quoted fields may hold commas, doubled quotes and line breaks. Onyx splits on commas,
 * which breaks the quoted cells the xlsx preview writes.
 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text.charAt(i);
    if (quoted) {
      if (char !== '"') field += char;
      else if (text[i + 1] === '"') {
        field += '"';
        i++;
      } else quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += char;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/**
 * Onyx sanitizeDocxHtml: docx-preview writes document-controlled HTML and hrefs, so its output is sanitized
 * again. Only http(s) and mailto links survive; base64 images stay because DOMPurify allows data: in img.
 * The rendered tree is sanitized in place rather than serialized and parsed again: docx-preview sets its styles
 * through CSSOM, which the deployment CSP allows, while style attributes parsed from markup are refused.
 */
export function sanitizeDocxInPlace(root: HTMLElement) {
  DOMPurify.sanitize(root, { ALLOWED_URI_REGEXP: /^(?:https?|mailto):/i, IN_PLACE: true });
}
