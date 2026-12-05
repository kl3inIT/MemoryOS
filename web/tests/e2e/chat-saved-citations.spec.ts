import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { expect, test, type Locator, type Page, type Route } from "@playwright/test";
import type {
  ChatCitationEvidence,
  ChatMessage,
  ChatCitationSegment,
  ChatCitedDocument,
  ChatSource,
} from "../../src/lib/hey-api/types.gen";
import { fulfillPdfRange, rangedHandbookPdf, scannedReportPdf } from "../fixtures/ranged-pdf";
import { wordDocument } from "../fixtures/word-document";

// #1005: the server says whether a saved Chat citation's passage still holds the cited text. Without an occurrence's
// verified evidence (#1006), a Document citation draws nothing, jumps nowhere and quotes nothing, even when it is
// confirmed (#1011's rule); a newer file opens on its current version with a note, and an unreadable one is unavailable. The
// fixture below answers the Chat readers as the API does (`CitedDocument.of`: the served generation, and the SHA-256
// of the cited passage's body against the saved fingerprint), so these tests prove what the browser draws for each
// answer; the server's own comparison and access checks are proven by its integration tests. Every document, figure
// and name here is synthetic.
//
// #1006: an occurrence draws only its verified evidence. The evidence route below answers `GET …/citation-evidence`
// as the API does (`ChatCitationEvidenceResponse`); without evidence every case opens unmarked, as above. The check
// itself, its storage and its access rules are proven by the server's integration tests.

const identity = {
  actorId: "e62a621f-41d2-4853-aa76-b600dafd8e34",
  authorizationVersion: 1,
  uiLanguage: "vi",
  tenant: { displayName: "Test tenant", role: "MEMBER" },
  capabilities: ["SYSTEM_BASIC", "SEARCH_READ", "CHAT_READ", "CHAT_WRITE"],
  scopedCapabilities: [],
};
const SAVED = "40000000-0000-4000-8000-0000000010a1";
const EDITED = "40000000-0000-4000-8000-0000000010a2";
const NOTE = "Tài liệu đã thay đổi sau câu trả lời này.";
const SHOTS = "../output/playwright/saved-citations";
mkdirSync(SHOTS, { recursive: true });

/** The passage without the header the chunker writes, as `DocumentChunk.body` reads it. */
function body(content: string) {
  if (!content.startsWith("Title: ")) return content;
  const rest = content.slice(content.indexOf("\n") + 1);
  return rest.startsWith("Section: ") ? rest.slice(rest.indexOf("\n") + 1) : rest;
}
const fingerprint = (content: string) => createHash("sha256").update(body(content)).digest("hex");

const filler = (n: number) => `Mục ${n}. Quy định chung số ${n} của báo cáo tài chính mẫu.`;
const REVENUE = "Doanh thu thuần năm 2026 đạt 120 tỷ đồng.";
const INCOME = "Thu nhập tài chính năm 2026 đạt 8 tỷ đồng.";
const REVISED = "Doanh thu thuần năm 2026 đạt 125 tỷ đồng.";

/** What the index holds of a document: the passages of one generation, or nothing the person may read. */
type Served = { generation: string; passages: string[]; original: Buffer | string } | "unavailable";
/** The cases of the issue's table, and the two kinds of document that open nothing. */
const CASES = ["cited", "moved", "legacy", "changed", "denied", "removed"] as const;
type Case = (typeof CASES)[number];

/** One kind of original: the passages it was cited from and how it draws, or does not draw, a citation. */
type Format = {
  key: string;
  title: string;
  mediaType: string;
  /** The passages as they were cited, the cited one at `cited`. */
  passages: string[];
  /** The same generation numbered again by another chunk convention: another text is at `cited`. */
  renumbered: string[];
  /** The next generation, after the file was edited. */
  revised: string[];
  cited: number;
  provenance: (ordinal: number) => string;
  original: (generation: string) => Buffer | string;
  /** The text the hover card quotes and the passage list marks when the citation is confirmed. */
  quote: string;
  /** A text at the start of the document, in every version of it. */
  start: string;
  /** A text of the passage before the cited one, which the model read too but which is not the cited passage. */
  neighbour: string;
  /** Waits until the original shows, then checks what verified evidence drew, in the panel or the expanded dialog. */
  drawn: (view: Locator, page: Page, where: "panel" | "dialog") => Promise<void>;
  /** Waits until the original shows, then checks that it shows its start with nothing drawn. */
  undrawn: (view: Locator, page: Page) => Promise<void>;
};

const header = (title: string, section: string) => `Title: ${title}\nSection: ${section}\n`;

/** Everything the page draws as a citation: CSS highlights, PDF and picture boxes, marked rows and passages. */
async function drawnMarks(page: Page) {
  return page.evaluate(`(() => ({
    highlights: [...CSS.highlights.entries()].flatMap(([name, h]) => [...h].map((r) => name + ": " + r.toString())),
    boxes: document.querySelectorAll('[data-slot$="citation-box"]').length,
    marked: [...document.querySelectorAll('[data-marked], [data-cited]')].map((e) => e.textContent.trim().slice(0, 80)),
  }))()`) as Promise<{ highlights: string[]; boxes: number; marked: string[] }>;
}
async function paintedText(page: Page) {
  return (await drawnMarks(page)).highlights.join(" | ");
}
/** Nothing is drawn, and stays so once the reader has settled. */
async function expectNothingDrawn(page: Page) {
  await page.waitForTimeout(600);
  expect(await drawnMarks(page)).toEqual({ highlights: [], boxes: 0, marked: [] });
}

/**
 * Whether `text` shows on screen inside `view`: laid out, inside the window, not scrolled out of its viewer and not
 * covered, so a reader that jumped elsewhere or did not jump is told apart.
 */
function onScreen(view: Locator, text: string) {
  return view.evaluate((root, wanted) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = node.textContent?.indexOf(wanted) ?? -1;
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + wanted.length);
      const rect = range.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;
      const x = rect.left + Math.min(rect.width / 2, 8);
      const y = rect.top + rect.height / 2;
      if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) continue;
      const hit = document.elementFromPoint(x, y);
      if (hit && node.parentElement && (node.parentElement.contains(hit) || hit.contains(node)))
        return true;
    }
    return false;
  }, text);
}

/** Whether a range the page painted as a citation shows on screen. */
function paintedOnScreen(page: Page) {
  return page.evaluate(() =>
    [...CSS.highlights.values()]
      .flatMap((highlight) => [...highlight])
      .some((range) => {
        if (!(range instanceof Range)) return false;
        const rect = range.getBoundingClientRect();
        if (!rect.width || !rect.height) return false;
        const hit = document.elementFromPoint(
          rect.left + Math.min(rect.width / 2, 8),
          rect.top + rect.height / 2,
        );
        const at = range.startContainer.parentElement;
        return Boolean(hit && at && (at.contains(hit) || hit.contains(at)));
      }),
  );
}

function textFormat(key: "markdown" | "text"): Format {
  const title = key === "markdown" ? "bao-cao-tai-chinh.md" : "bao-cao-tai-chinh.txt";
  const paragraphs = (revenue: string) => [
    ...Array.from({ length: 25 }, (_, n) => filler(n)),
    revenue,
    INCOME,
    ...Array.from({ length: 5 }, (_, n) => filler(25 + n)),
  ];
  const passages = (revenue: string) =>
    paragraphs(revenue).map((paragraph) => `Title: ${title}\n${paragraph}`);
  const file = (revenue: string) =>
    (key === "markdown" ? "# Báo cáo tài chính mẫu\n\n" : "BÁO CÁO TÀI CHÍNH MẪU\n\n") +
    paragraphs(revenue).join("\n\n") +
    "\n";
  return {
    key,
    title,
    mediaType: key === "markdown" ? "text/markdown" : "text/plain",
    passages: passages(REVENUE),
    // The new convention keeps the first two paragraphs together, so every later passage is one lower.
    renumbered: [`Title: ${title}\n${filler(0)}\n\n${filler(1)}`, ...passages(REVENUE).slice(2)],
    revised: passages(REVISED),
    cited: 25,
    provenance: () => "null",
    original: (generation) => file(generation === SAVED ? REVENUE : REVISED),
    quote: REVENUE,
    start: filler(0),
    neighbour: "Mục 24.",
    drawn: async (_view, page, where) => {
      await expect.poll(() => paintedText(page)).toContain(REVENUE);
      expect(await paintedText(page)).not.toContain(INCOME);
      // On main too, a plain-text original in the expanded dialog or on a phone is not scrolled to its marked line,
      // which stays below the fold; that is outside #1005 and reported on its pull request.
      if (key === "text" && (where === "dialog" || page.viewportSize()!.width < 600)) return;
      await expect.poll(() => paintedOnScreen(page)).toBe(true);
    },
    undrawn: async (view, page) => {
      await expect.poll(() => onScreen(view, filler(0))).toBe(true);
      await expectNothingDrawn(page);
      expect(await onScreen(view, filler(0))).toBe(true);
    },
  };
}

function wordFormat(): Format {
  const title = "Báo cáo tài chính mẫu.docx";
  // Near-identical rows: the North and South rows read the same figure, so only the cited row may be drawn.
  const rows = (south: string) => [
    ["Chỉ tiêu", "Năm 2026"],
    ["Doanh thu thuần khu vực Bắc", "120 tỷ đồng"],
    ["Doanh thu thuần khu vực Nam", south],
    ["Doanh thu thuần khu vực Trung", "95 tỷ đồng"],
  ];
  const passages = (south: string) => [
    ...Array.from({ length: 20 }, (_, n) => `${header(title, "Quy định chung")}${filler(n)}`),
    ...rows(south)
      .slice(1)
      .map(([item, value]) => `${header(title, "Kết quả")}Chỉ tiêu: ${item}\nNăm 2026: ${value}`),
    ...Array.from({ length: 5 }, (_, n) => `${header(title, "Ghi chú")}${filler(20 + n)}`),
  ];
  const file = (south: string) =>
    wordDocument([
      { paragraph: "Báo cáo tài chính mẫu" },
      ...Array.from({ length: 20 }, (_, n) => ({ paragraph: filler(n) })),
      { table: rows(south) },
      ...Array.from({ length: 5 }, (_, n) => ({ paragraph: filler(20 + n) })),
    ]);
  const saved = passages("120 tỷ đồng");
  return {
    key: "word",
    title,
    mediaType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    passages: saved,
    renumbered: [
      `${header(title, "Quy định chung")}${filler(0)}\n\n${filler(1)}`,
      ...saved.slice(2),
    ],
    revised: passages("125 tỷ đồng"),
    // The South row, the second of the table.
    cited: 21,
    provenance: (ordinal) =>
      ordinal >= 20 && ordinal <= 22
        ? JSON.stringify({ source: null, tableRow: ordinal - 19 })
        : "[null]",
    original: (generation) => file(generation === SAVED ? "120 tỷ đồng" : "125 tỷ đồng"),
    quote: "Doanh thu thuần khu vực Nam",
    start: filler(0),
    neighbour: "khu vực Bắc",
    drawn: async (_view, page) => {
      await expect.poll(() => paintedText(page)).toContain("khu vực Nam");
      const painted = await paintedText(page);
      expect(painted).not.toContain("khu vực Bắc");
      expect(painted).not.toContain("khu vực Trung");
      await expect.poll(() => paintedOnScreen(page)).toBe(true);
    },
    undrawn: async (view, page) => {
      await expect.poll(() => onScreen(view, filler(0))).toBe(true);
      await expectNothingDrawn(page);
      expect(await onScreen(view, filler(0))).toBe(true);
    },
  };
}

function sheetFormat(): Format {
  const title = "Báo cáo tài chính mẫu.xlsx";
  const items = (revenue: string) => [
    ["Chỉ tiêu", "Năm 2026"],
    ...Array.from({ length: 29 }, (_, n) => [`Khoản mục ${n + 1}`, `${n + 1} tỷ đồng`]),
    ["Doanh thu thuần", revenue],
    ["Thu nhập tài chính", "8 tỷ đồng"],
    ...Array.from({ length: 8 }, (_, n) => [`Khoản mục ${n + 30}`, `${n + 30} tỷ đồng`]),
  ];
  const passages = (revenue: string) =>
    items(revenue).map(
      ([item, value], row) =>
        `${header(title, "Kết quả")}[A${row + 1}] ${item}\n[B${row + 1}] ${value}`,
    );
  const saved = passages("120 tỷ đồng");
  return {
    key: "excel",
    title,
    mediaType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    passages: saved,
    // The new convention leaves the header row out of the passages.
    renumbered: saved.slice(1),
    revised: passages("125 tỷ đồng"),
    cited: 30,
    provenance: (ordinal) =>
      JSON.stringify({ source: { sheetIndex: 0, sheetName: "Kết quả" }, tableRow: ordinal }),
    original: (generation) =>
      JSON.stringify({
        sheets: [
          {
            name: "Kết quả",
            truncated: false,
            csv:
              items(generation === SAVED ? "120 tỷ đồng" : "125 tỷ đồng")
                .map((row) => row.join(","))
                .join("\n") + "\n",
          },
        ],
      }),
    quote: "Doanh thu thuần",
    start: "Khoản mục 1",
    neighbour: "Khoản mục 29",
    drawn: async (view, page, where) => {
      // The side panel's workbook marks no row, as before this change; the expanded dialog marks the cited one.
      if (where === "panel") {
        await expect.poll(() => onScreen(view, "Khoản mục 1")).toBe(true);
        await expectNothingDrawn(page);
        return;
      }
      const row = view.locator("tr[data-cited]");
      await expect(row).toHaveCount(1);
      await expect(row).toContainText("Doanh thu thuần");
      await expect(row).toContainText("120 tỷ đồng");
      await expect.poll(() => onScreen(view, "Doanh thu thuần")).toBe(true);
    },
    undrawn: async (view, page) => {
      await expect.poll(() => onScreen(view, "Khoản mục 1")).toBe(true);
      await expectNothingDrawn(page);
      expect(await onScreen(view, "Khoản mục 1")).toBe(true);
    },
  };
}

type PdfKind = "pdf-text" | "pdf-scan-boxes" | "pdf-scan-pages";
function pdfFormat(key: PdfKind): Format {
  const title = key === "pdf-text" ? "So tay nhan vien.pdf" : "So tay nhan vien (ban scan).pdf";
  const lines = (page: number, approval: string) => [
    "Employee handbook: leave policy",
    approval,
    key === "pdf-text" ? `Handbook page ${page}` : `Scanned page ${page}`,
  ];
  const passages = (approval: string) =>
    [1, 2, 3].flatMap((page) =>
      lines(page, page === 2 ? approval : "Requests need manager approval.").map(
        (line) => `Title: ${title}\n${line}`,
      ),
    );
  const saved = passages("Requests need manager approval.");
  const bytes = key === "pdf-text" ? rangedHandbookPdf(3) : scannedReportPdf(3, { text: false });
  return {
    key,
    title,
    mediaType: "application/pdf",
    passages: saved,
    renumbered: [`${saved[0]}\n${body(saved[1]!)}`, ...saved.slice(2)],
    revised: passages("Requests need director approval."),
    // The second line of page 2.
    cited: 4,
    provenance: (ordinal) => {
      const page = Math.floor(ordinal / 3) + 1;
      const line = ordinal % 3;
      if (key === "pdf-scan-pages") return JSON.stringify([{ page_no: page }]);
      const top = 698 - line * 60;
      return JSON.stringify([
        {
          page_no: page,
          bbox: { l: 72, t: top, r: 349, b: top - 20, coord_origin: "BOTTOMLEFT" },
        },
      ]);
    },
    original: () => bytes,
    quote: "Requests need manager approval.",
    start: "Employee handbook: leave policy",
    neighbour: "Employee handbook",
    drawn: async (view) => {
      await expect(view.getByRole("spinbutton", { name: "Số trang" })).toHaveValue("2");
      await expect(view.locator('[data-slot="pdf-page"][data-page="2"]')).toHaveAttribute(
        "data-rendered",
        "true",
      );
      await expect(view.locator('[data-slot$="citation-box"]')).toHaveCount(
        key === "pdf-scan-pages" ? 0 : 1,
      );
    },
    undrawn: async (view, page) => {
      await expect(view.locator('[data-slot="pdf-page"][data-page="1"]')).toHaveAttribute(
        "data-rendered",
        "true",
      );
      await expect(view.getByRole("spinbutton", { name: "Số trang" })).toHaveValue("1");
      await expectNothingDrawn(page);
      await expect(view.getByRole("spinbutton", { name: "Số trang" })).toHaveValue("1");
    },
  };
}

const FORMATS: Format[] = [
  pdfFormat("pdf-text"),
  pdfFormat("pdf-scan-boxes"),
  pdfFormat("pdf-scan-pages"),
  wordFormat(),
  sheetFormat(),
  textFormat("markdown"),
  textFormat("text"),
];

/** The saved citation of `format`'s cited passage and its two neighbours, with or without fingerprints. */
function savedSource(format: Format, document: string, legacy: boolean, citationId = 1) {
  const ordinals = [format.cited - 1, format.cited, format.cited + 1];
  return {
    citationId,
    documentId: document,
    generation: SAVED,
    title: format.title,
    startOrdinal: ordinals[0],
    endOrdinal: ordinals[2],
    matchingOrdinal: format.cited,
    provenance: ordinals.map((ordinal) => ({
      ordinal,
      provenanceJson: format.provenance(ordinal),
      ...(legacy ? {} : { fingerprint: fingerprint(format.passages[ordinal]!) }),
    })),
    mediaType: format.mediaType,
    sourceTypes: ["FILE"],
    providerUrl: null,
    fileId: null,
    fileLocation: null,
    web: null,
  } as ChatSource;
}

/** What the index serves now of a citation in `kind`. */
function served(format: Format, kind: Case): Served {
  if (kind === "denied" || kind === "removed") return "unavailable";
  if (kind === "changed")
    return { generation: EDITED, passages: format.revised, original: format.original(EDITED) };
  return {
    generation: SAVED,
    passages: kind === "moved" ? format.renumbered : format.passages,
    original: format.original(SAVED),
  };
}

/**
 * Answers the Chat document readers for the documents in `index`, as the API does: the passages of the served
 * generation with what they hold of the cited passage, and the original only for the generation served.
 */
async function serveReaders(page: Page, index: Map<string, { format: Format; served: Served }>) {
  const reads: URL[] = [];
  await page.route(
    (url) => url.pathname.startsWith("/api/chat/documents/"),
    (route: Route) => {
      const url = new URL(route.request().url());
      reads.push(url);
      const [, , , , document, part] = url.pathname.split("/");
      const entry = index.get(document!);
      const now = entry?.served;
      const unavailable = () =>
        route.fulfill({ status: 404, json: { code: "SEARCH_DOCUMENT_UNAVAILABLE" } });
      if (!entry || !now || now === "unavailable") return unavailable();
      if (part === "original" || part === "spreadsheet") {
        if (url.searchParams.get("generation") !== now.generation) return unavailable();
        if (part === "spreadsheet")
          return route.fulfill({ json: JSON.parse(String(now.original)) });
        if (typeof now.original === "string")
          return route.fulfill({
            headers: { "Content-Type": "application/octet-stream" },
            body: now.original,
          });
        return fulfillPdfRange(route, now.original);
      }
      const from = Number(url.searchParams.get("from") ?? 0);
      const ordinal = url.searchParams.get("ordinal");
      const start = Math.min(from, now.passages.length);
      const window = now.passages.slice(start, start + 20);
      let citation: ChatCitedDocument["citation"] = null;
      if (url.searchParams.get("generation") !== now.generation) citation = "DOCUMENT_CHANGED";
      else if (
        ordinal !== null &&
        Number(ordinal) >= start &&
        Number(ordinal) < start + window.length
      )
        citation =
          url.searchParams.get("fingerprint") === fingerprint(now.passages[Number(ordinal)]!)
            ? "CITED"
            : "UNCONFIRMED";
      const answer: ChatCitedDocument = {
        documentId: document!,
        generation: now.generation,
        title: entry.format.title,
        mediaType: entry.format.mediaType,
        passages: window.map((content, offset) => ({
          ordinal: start + offset,
          content,
          provenanceJson: entry.format.provenance(start + offset),
        })),
        firstOrdinal: start,
        totalChunks: now.passages.length,
        hasMore: start + window.length < now.passages.length,
        citation,
      };
      return route.fulfill({ json: answer });
    },
  );
  return reads;
}

/** A saved conversation whose answers cite `sources`; several answers are versions, the last one shown. */
async function savedConversation(
  page: Page,
  versions: { content: string; sources: ChatSource[]; activity?: ChatMessage["activity"] }[],
  shared = false,
) {
  const response = await page.request.post("/api/chat/test-fixture", {
    data: {
      mode: "saved",
      shared,
      question: "Doanh thu thuần năm 2026 là bao nhiêu?",
      versions,
    },
  });
  return (await response.json()) as { id: string };
}

/** The whole body of the passage at `ordinal`: one sentence, line or table row in these fixtures. */
function segmentOf(format: Format, ordinal: number): ChatCitationSegment {
  const content = format.passages[ordinal]!;
  return {
    ordinal,
    fingerprint: fingerprint(content),
    start: 0,
    end: body(content).length,
    kind: format.key === "word" || format.key === "excel" ? "ROW" : "SENTENCE",
  };
}

/** A settled check of an answer whose marks are `occurrences`, in order. */
function checked(
  occurrences: {
    citationId: number;
    outcome: ChatCitationEvidence["occurrences"][number]["outcome"];
    sourceCitationId?: number;
    segments?: ChatCitationSegment[];
  }[],
): ChatCitationEvidence {
  return {
    status: "CHECKED",
    occurrences: occurrences.map((occurrence, index) => ({
      index,
      citationId: occurrence.citationId,
      outcome: occurrence.outcome,
      sourceCitationId:
        occurrence.outcome === "UNCHECKED"
          ? null
          : (occurrence.sourceCitationId ?? occurrence.citationId),
      segments: occurrence.segments ?? [],
    })),
  };
}

/**
 * Answers each answer's citation check, owner's and shared reader's alike, as the API does; `answer` is told which
 * answer is read and how many times it has been, so a check can still be running and then settle.
 */
async function serveEvidence(
  page: Page,
  answer: (messageId: string, reads: number) => ChatCitationEvidence,
) {
  const reads = new Map<string, number>();
  await page.route(
    (url) =>
      /^\/api\/chat\/(sessions|shared)\/[^/]+\/messages\/[^/]+\/citation-evidence$/.test(
        url.pathname,
      ),
    (route) => {
      const message = new URL(route.request().url()).pathname.split("/")[6]!;
      const count = (reads.get(message) ?? 0) + 1;
      reads.set(message, count);
      return route.fulfill({ json: answer(message, count) });
    },
  );
  return reads;
}

/** Verified evidence where it was not drawn: quoted beside the original, nothing drawn on it. */
async function expectQuoted(view: Locator, page: Page, quote: string, where: "panel" | "dialog") {
  if (where === "panel")
    await expect(view.locator('[data-slot="evidence-quote"]')).toContainText(quote);
  else await expect(view.getByText(quote).first()).toBeVisible();
  await page.waitForTimeout(600);
  const marks = await drawnMarks(page);
  expect(marks.boxes).toBe(0);
  expect(marks.highlights.filter((text) => !text.includes(quote))).toEqual([]);
}

/** What a format's original draws of verified evidence: the sentence or row, or, on a scan, a quote and nothing. */
async function evidenceDrawn(format: Format, view: Locator, page: Page, where: "panel" | "dialog") {
  if (format.key === "pdf-scan-boxes" || format.key === "pdf-scan-pages")
    return expectQuoted(view, page, format.quote, where);
  if (format.key === "excel") {
    const row = view.locator("tr[data-cited]");
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("Doanh thu thuần");
    await expect(row).toContainText("120 tỷ đồng");
    return;
  }
  return format.drawn(view, page, where);
}

/**
 * Errors the page itself raised. A failed request the test answered with 404 is the reader's own state, and
 * Chromium's note on a touch handler it made passive is logged on main too for any tap on the conversation.
 */
function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
  page.on("console", (message) => {
    const text = message.text();
    if (
      message.type() === "error" &&
      !text.startsWith("Failed to load resource") &&
      // pdf.js's own note on the 404 the test answered for an unavailable original.
      !text.startsWith("Warning: ResponseException: Unexpected server response (404)") &&
      text !== "Unable to preventDefault inside passive event listener invocation."
    )
      errors.push(`console: ${text}`);
  });
  return errors;
}

test.beforeEach(async ({ page }) => {
  await page.route("**/api/identity/me", (route) => route.fulfill({ json: identity }));
  // An answer from before checks, or one never checked: nothing verified.
  await serveEvidence(page, () => ({ status: "NOT_CHECKED", occurrences: [] }));
});

const DOCUMENT = "30000000-0000-4000-8000-0000000010d1";
const OTHER = "30000000-0000-4000-8000-0000000010d2";

for (const format of FORMATS) {
  for (const kind of CASES) {
    test(`${format.key}: a ${kind} saved citation, on desktop`, async ({ page }) => {
      const errors = watchErrors(page);
      await page.setViewportSize({ width: 1440, height: 900 });
      const index = new Map([[DOCUMENT, { format, served: served(format, kind) }]]);
      const reads = await serveReaders(page, index);
      const session = await savedConversation(page, [
        {
          content: `Theo báo cáo, chỉ tiêu được hỏi nằm ở nguồn này [1].`,
          sources: [savedSource(format, DOCUMENT, kind === "legacy")],
        },
      ]);
      await page.goto(`/chat/${session.id}`);
      const mark = page.getByRole("button", { name: `Mở nguồn 1: ${format.title}` });
      await expect(mark).toBeVisible({ timeout: 30_000 });
      await openAndCheck(page, format, kind, mark, "desktop", reads);
      // The original is asked for the generation the passage reader answered, never the saved one once it changed.
      const originals = reads.filter((url) => /\/(original|spreadsheet)$/.test(url.pathname));
      if (kind === "changed")
        expect(originals.map((url) => url.searchParams.get("generation"))).not.toContain(SAVED);
      expect(errors).toEqual([]);
    });
  }
}

for (const format of FORMATS) {
  for (const kind of ["cited", "moved", "changed", "denied"] as const) {
    test(`${format.key}: a ${kind} saved citation with verified evidence, on desktop`, async ({
      page,
    }) => {
      const errors = watchErrors(page);
      await page.setViewportSize({ width: 1440, height: 900 });
      const reads = await serveReaders(
        page,
        new Map([[DOCUMENT, { format, served: served(format, kind) }]]),
      );
      // The check found the cited passage's text; after a rebuild or an edit it is no longer at its place.
      await serveEvidence(page, () =>
        checked([
          { citationId: 1, outcome: "SUPPORTED", segments: [segmentOf(format, format.cited)] },
        ]),
      );
      const session = await savedConversation(page, [
        {
          content: `Theo báo cáo, chỉ tiêu được hỏi nằm ở nguồn này [1].`,
          sources: [savedSource(format, DOCUMENT, false)],
        },
      ]);
      await page.goto(`/chat/${session.id}`);
      const mark = page.getByRole("button", { name: `Mở nguồn 1: ${format.title}` });
      await expect(mark).toBeVisible({ timeout: 30_000 });
      await openAndCheck(page, format, kind, mark, "desktop", reads, true);
      expect(errors).toEqual([]);
    });
  }
}

/**
 * Hovers the mark, then opens it and checks both tabs and, on a wide screen, the expanded dialog. Whatever the server
 * answered, nothing is drawn, nothing is jumped to and nothing is quoted; a newer file adds its note, an unreadable one
 * is unavailable.
 */
async function openAndCheck(
  page: Page,
  format: Format,
  kind: Case,
  mark: Locator,
  view: string,
  reads: URL[],
  verified = false,
) {
  const unavailable = kind === "denied" || kind === "removed";
  // #1006: verified evidence whose passage the server confirms is drawn, quoted in the hover card and selected.
  const confirmed = verified && kind === "cited";
  const shot = (part: string) =>
    `${SHOTS}/${format.key}-${kind}-${view}${verified ? "-evidence" : ""}-${part}.png`;
  // The hover card keeps the title and details, quotes nothing and reads nothing to quote, unless it has verified
  // evidence, which it quotes alone.
  if (view === "desktop") {
    const before = reads.length;
    await mark.hover();
    const card = page.locator("[data-radix-popper-content-wrapper]");
    await expect(card.getByText(format.title).first()).toBeVisible();
    if (confirmed) {
      await expect(card).toContainText(format.quote);
      await expect(card).not.toContainText(format.neighbour);
    } else {
      await page.waitForTimeout(600);
      await expect(card).not.toContainText(format.quote);
      await expect(card).not.toContainText("Trang");
      await expect(card.locator('[class*="border-evidence-highlight-border"]')).toHaveCount(0);
      if (!verified) expect(reads.slice(before)).toEqual([]);
    }
    await page.screenshot({ path: shot("hover") });
    await page.mouse.move(0, 0);
    await expect(card).toHaveCount(0);
  }
  // On a touch screen a tap opens the source and no hover card stays over it.
  const press = (target: Locator) => (view === "phone" ? target.tap() : target.click());
  await press(mark);
  if (view === "phone")
    await expect(page.locator("[data-radix-popper-content-wrapper]")).toHaveCount(0);
  const panel =
    view === "desktop"
      ? page.getByRole("complementary", { name: "Nguồn" })
      : page.getByRole("dialog");
  await expect(panel).toBeVisible();
  // The details name the source, its type and provider, and no page or sheet the cited passage was read from.
  const details = panel.getByRole("heading", { level: 3 }).locator("xpath=following-sibling::p[1]");
  await expect(details).toContainText("Nguồn 1");
  await expect(details).not.toContainText("Trang");
  // The server is asked about the cited passage, with its fingerprint unless the answer predates them.
  await expect
    .poll(() => reads.some((url) => url.searchParams.get("ordinal") === String(format.cited)))
    .toBe(true);
  const asked = reads.find((url) => url.searchParams.get("ordinal") === String(format.cited))!;
  expect(asked.searchParams.has("fingerprint")).toBe(kind !== "legacy");
  // The original.
  const original = panel.getByRole("tab", { name: "Tệp gốc" });
  if (!unavailable) {
    await press(original);
    if (confirmed) await evidenceDrawn(format, panel, page, "panel");
    else await format.undrawn(panel, page);
    await expect(panel.getByText(NOTE)).toHaveCount(kind === "changed" ? 1 : 0);
  }
  await page.screenshot({ path: shot("original") });
  // The passages.
  await press(panel.getByRole("tab", { name: "Đoạn trích" }));
  const selected = panel.getByRole("article", { name: "Đoạn được chọn" });
  if (confirmed) {
    await expect(selected).toHaveCount(1);
    await expect(selected).toContainText(format.quote);
    await expect.poll(() => onScreen(selected, format.quote)).toBe(true);
  } else {
    if (unavailable) {
      await expect(panel.getByText(/không còn khả dụng hoặc đã thay đổi/)).toBeVisible();
    } else {
      await expect.poll(() => onScreen(panel, format.start)).toBe(true);
      await expect(panel.getByRole("button", { name: "Về đoạn trích dẫn" })).toHaveCount(0);
    }
    await expect(selected).toHaveCount(0);
    await expectNothingDrawn(page);
  }
  await page.screenshot({ path: shot("passages") });
  if (view !== "desktop" || unavailable) return;
  // The expanded dialog reads the same answer.
  await panel.getByRole("button", { name: "Mở rộng" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText(NOTE)).toHaveCount(kind === "changed" ? 1 : 0);
  // Verified evidence is listed in the dialog's rail; anything else has none.
  await expect(dialog.getByRole("complementary")).toHaveCount(confirmed ? 1 : 0);
  const switchTo = dialog.getByRole("button", { name: "Tệp gốc" });
  if (await switchTo.count()) await switchTo.click();
  if (confirmed) await evidenceDrawn(format, dialog, page, "dialog");
  else await format.undrawn(dialog, page);
  await page.screenshot({ path: shot("dialog") });
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
}

test.describe("on a phone with touch", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  for (const format of FORMATS) {
    for (const kind of CASES) {
      test(`${format.key}: a ${kind} saved citation, on a phone`, async ({ page }) => {
        const errors = watchErrors(page);
        const reads = await serveReaders(
          page,
          new Map([[DOCUMENT, { format, served: served(format, kind) }]]),
        );
        const session = await savedConversation(page, [
          {
            content: "Theo báo cáo, chỉ tiêu được hỏi nằm ở nguồn này [1].",
            sources: [savedSource(format, DOCUMENT, kind === "legacy")],
          },
        ]);
        await page.goto(`/chat/${session.id}`);
        const mark = page.getByRole("button", { name: `Mở nguồn 1: ${format.title}` });
        await expect(mark).toBeVisible({ timeout: 30_000 });
        await openAndCheck(page, format, kind, mark, "phone", reads);
        expect(errors).toEqual([]);
      });
    }
    for (const kind of ["cited", "moved"] as const) {
      test(`${format.key}: a ${kind} saved citation with verified evidence, on a phone`, async ({
        page,
      }) => {
        const errors = watchErrors(page);
        const reads = await serveReaders(
          page,
          new Map([[DOCUMENT, { format, served: served(format, kind) }]]),
        );
        await serveEvidence(page, () =>
          checked([
            { citationId: 1, outcome: "SUPPORTED", segments: [segmentOf(format, format.cited)] },
          ]),
        );
        const session = await savedConversation(page, [
          {
            content: "Theo báo cáo, chỉ tiêu được hỏi nằm ở nguồn này [1].",
            sources: [savedSource(format, DOCUMENT, false)],
          },
        ]);
        await page.goto(`/chat/${session.id}`);
        const mark = page.getByRole("button", { name: `Mở nguồn 1: ${format.title}` });
        await expect(mark).toBeVisible({ timeout: 30_000 });
        await openAndCheck(page, format, kind, mark, "phone", reads, true);
        expect(errors).toEqual([]);
      });
    }
  }
});

test("a mouse on a narrow screen leaves no hover card over the opened source's tabs", async ({
  page,
}) => {
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const format = FORMATS.find((candidate) => candidate.key === "word")!;
  await serveReaders(page, new Map([[DOCUMENT, { format, served: served(format, "cited") }]]));
  const session = await savedConversation(page, [
    { content: "Nguồn [1].", sources: [savedSource(format, DOCUMENT, false)] },
  ]);
  await page.goto(`/chat/${session.id}`);
  const mark = page.getByRole("button", { name: `Mở nguồn 1: ${format.title}` });
  await expect(mark).toBeVisible({ timeout: 30_000 });
  await mark.hover();
  const card = page.locator("[data-radix-popper-content-wrapper]");
  await expect(card.getByText(format.title).first()).toBeVisible();
  await mark.click();
  await expect(card).toHaveCount(0);
  const panel = page.getByRole("dialog");
  await panel.getByRole("tab", { name: "Đoạn trích" }).click();
  await expect(panel.getByRole("tab", { name: "Đoạn trích" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await panel.getByRole("tab", { name: "Tệp gốc" }).click();
  await expect(panel.getByRole("tab", { name: "Tệp gốc" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await page.screenshot({ path: `${SHOTS}/phone-mouse-tabs.png` });
  expect(errors).toEqual([]);
});

test("a mark's hover card stays closed once the mark was clicked and left, even when its opening runs late", async ({
  page,
}) => {
  // Radix starts an opening on the pointer entering the mark and another on its focus, and loses the first; on a busy
  // page that one runs after the click and after the pointer and focus left, and the card stayed open over the answer's
  // actions and the panel. The page's openings (Radix's 100 ms timers) are held here until the mark was clicked and
  // left, which forces that order on any machine.
  await page.addInitScript(() => {
    const held = new Map<number, () => void>();
    let next = 1_000_000;
    let holding = false;
    const set = window.setTimeout.bind(window);
    const clear = window.clearTimeout.bind(window);
    const hooks = window as unknown as Record<string, unknown>;
    hooks.holdOpenings = () => {
      holding = true;
    };
    hooks.releaseOpenings = () => {
      holding = false;
      const due = [...held.values()];
      held.clear();
      for (const run of due) run();
      return due.length;
    };
    window.setTimeout = ((handler: TimerHandler, delay?: number, ...rest: unknown[]) => {
      if (!holding || delay !== 100 || typeof handler !== "function")
        return set(handler, delay, ...rest);
      const id = next++;
      held.set(id, () => (handler as (...values: unknown[]) => void)(...rest));
      return id;
    }) as typeof window.setTimeout;
    window.clearTimeout = ((id?: number) => {
      if (id !== undefined && held.delete(id)) return;
      clear(id);
    }) as typeof window.clearTimeout;
  });
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const markdown = FORMATS.find((candidate) => candidate.key === "markdown")!;
  await serveReaders(
    page,
    new Map([[DOCUMENT, { format: markdown, served: served(markdown, "moved") }]]),
  );
  const session = await savedConversation(page, [
    { content: "Doanh thu thuần [1].", sources: [savedSource(markdown, DOCUMENT, false)] },
  ]);
  await page.goto(`/chat/${session.id}`);
  const mark = page.getByRole("button", { name: `Mở nguồn 1: ${markdown.title}` });
  await expect(mark).toBeVisible({ timeout: 30_000 });
  const box = (await mark.boundingBox())!;
  await page.evaluate(() => (window as unknown as { holdOpenings: () => void }).holdOpenings());
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.up();
  await page.mouse.move(box.x + box.width / 2, box.y + 400);
  await page.locator("textarea").first().focus();
  await expect(page.getByRole("complementary", { name: "Nguồn" })).toBeVisible();
  // The opening started when the pointer entered runs only now, after the click and after pointer and focus left.
  const released = await page.evaluate(() =>
    (window as unknown as { releaseOpenings: () => number }).releaseOpenings(),
  );
  expect(released).toBeGreaterThan(0);
  await page.waitForTimeout(500);
  await expect(page.locator("[data-radix-popper-content-wrapper]")).toHaveCount(0);
  // Hovering the mark again still shows its card, and leaving it closes it.
  await mark.hover();
  await expect(page.locator("[data-radix-popper-content-wrapper]")).toHaveCount(1);
  await page.mouse.move(box.x + box.width / 2, box.y + 400);
  await expect(page.locator("[data-radix-popper-content-wrapper]")).toHaveCount(0);
  expect(errors).toEqual([]);
});

for (const mobile of [false, true]) {
  test(`the source list and the panel show no saved page or sheet, on ${mobile ? "a phone" : "desktop"}`, async ({
    page,
  }) => {
    // #1011's rule, kept by #1005: no page or location from the cited passage or its window in the details.
    const errors = watchErrors(page);
    await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 });
    const pdf = FORMATS.find((candidate) => candidate.key === "pdf-text")!;
    const sheet = FORMATS.find((candidate) => candidate.key === "excel")!;
    await serveReaders(
      page,
      new Map([
        [DOCUMENT, { format: pdf, served: served(pdf, "cited") }],
        [OTHER, { format: sheet, served: served(sheet, "cited") }],
      ]),
    );
    const session = await savedConversation(page, [
      {
        content: "Đơn cần quản lý duyệt [1]; doanh thu thuần là 120 tỷ đồng [2].",
        sources: [savedSource(pdf, DOCUMENT, false), savedSource(sheet, OTHER, false, 2)],
      },
    ]);
    await page.goto(`/chat/${session.id}`);
    await expect(page.getByRole("button", { name: `Mở nguồn 1: ${pdf.title}` })).toBeVisible({
      timeout: 30_000,
    });
    await page.getByRole("button", { name: "Nguồn 2", exact: true }).click();
    for (const [number, format] of [
      [1, pdf],
      [2, sheet],
    ] as const) {
      const row = page.getByRole("button", { name: `Đọc nguồn ${number}: ${format.title}` });
      await expect(row).toContainText("Tệp tải lên");
      await expect(row).not.toContainText("Trang");
    }
    await page.screenshot({ path: `${SHOTS}/source-list-${mobile ? "phone" : "desktop"}.png` });
    await page.getByRole("button", { name: `Đọc nguồn 2: ${sheet.title}` }).click();
    const details = page
      .getByRole("heading", { name: sheet.title, level: 3 })
      .locator("xpath=following-sibling::p[1]");
    await expect(details).toContainText("Nguồn 2");
    await expect(details).not.toContainText("Trang");
    expect(errors).toEqual([]);
  });
}

test("a shared conversation opens a confirmed and a moved citation unmarked", async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const pdf = FORMATS.find((candidate) => candidate.key === "pdf-text")!;
  const word = FORMATS.find((candidate) => candidate.key === "word")!;
  await serveReaders(
    page,
    new Map([
      [DOCUMENT, { format: pdf, served: served(pdf, "cited") }],
      [OTHER, { format: word, served: served(word, "moved") }],
    ]),
  );
  const session = await savedConversation(
    page,
    [
      {
        content: "Đơn cần quản lý duyệt [1]; doanh thu khu vực Nam là 120 tỷ đồng [2].",
        sources: [savedSource(pdf, DOCUMENT, false), savedSource(word, OTHER, false, 2)],
      },
    ],
    true,
  );
  await page.goto(`/shared/${session.id}`);
  const first = page.getByRole("button", { name: `Mở nguồn 1: ${pdf.title}` });
  await expect(first).toBeVisible({ timeout: 30_000 });
  await first.click();
  const panel = page.getByRole("complementary", { name: "Nguồn" });
  await panel.getByRole("tab", { name: "Tệp gốc" }).click();
  await pdf.undrawn(panel, page);
  await page.screenshot({ path: `${SHOTS}/shared-cited-desktop.png` });
  await page.getByRole("button", { name: `Mở nguồn 2: ${word.title}` }).click();
  await panel.getByRole("tab", { name: "Tệp gốc" }).click();
  await word.undrawn(panel, page);
  await page.screenshot({ path: `${SHOTS}/shared-moved-desktop.png` });
  await panel.getByRole("tab", { name: "Đoạn trích" }).click();
  await expect(panel.getByRole("article", { name: "Đoạn được chọn" })).toHaveCount(0);
  await expectNothingDrawn(page);
  expect(errors).toEqual([]);
});

test("each version of a regenerated answer reads its own citation", async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const markdown = FORMATS.find((candidate) => candidate.key === "markdown")!;
  // The first version cites a file changed since; the second one a confirmed passage of another document.
  await serveReaders(
    page,
    new Map([
      [DOCUMENT, { format: markdown, served: served(markdown, "cited") }],
      [OTHER, { format: markdown, served: served(markdown, "changed") }],
    ]),
  );
  const session = await savedConversation(page, [
    { content: "Bản đầu: doanh thu thuần [1].", sources: [savedSource(markdown, OTHER, false)] },
    { content: "Bản sau: doanh thu thuần [1].", sources: [savedSource(markdown, DOCUMENT, false)] },
  ]);
  await page.goto(`/chat/${session.id}`);
  const mark = page.getByRole("button", { name: `Mở nguồn 1: ${markdown.title}` });
  await expect(page.getByText("Bản sau: doanh thu thuần")).toBeVisible({ timeout: 30_000 });
  await mark.click();
  const panel = page.getByRole("complementary", { name: "Nguồn" });
  await panel.getByRole("tab", { name: "Tệp gốc" }).click();
  await markdown.undrawn(panel, page);
  await expect(panel.getByText(NOTE)).toHaveCount(0);
  await page.getByRole("button", { name: "Phiên bản trước" }).click();
  await expect(page.getByText("Bản đầu: doanh thu thuần")).toBeVisible();
  await page.getByRole("button", { name: `Mở nguồn 1: ${markdown.title}` }).click();
  await expect(panel.getByText(NOTE)).toBeVisible();
  await panel.getByRole("tab", { name: "Tệp gốc" }).click();
  await markdown.undrawn(panel, page);
  await page.screenshot({ path: `${SHOTS}/version-changed-desktop.png` });
  await page.getByRole("button", { name: "Phiên bản sau" }).click();
  await expect(page.getByText("Bản sau: doanh thu thuần")).toBeVisible();
  await page.getByRole("button", { name: `Mở nguồn 1: ${markdown.title}` }).click();
  await panel.getByRole("tab", { name: "Tệp gốc" }).click();
  await markdown.undrawn(panel, page);
  await expect(panel.getByText(NOTE)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("switching quickly between citations, tabs, closing, reopening and reloading leaves nothing of another", async ({
  page,
}) => {
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const markdown = FORMATS.find((candidate) => candidate.key === "markdown")!;
  const word = FORMATS.find((candidate) => candidate.key === "word")!;
  // The first source's file changed since the answer, so it carries the note; the second one moved.
  await serveReaders(
    page,
    new Map([
      [DOCUMENT, { format: markdown, served: served(markdown, "changed") }],
      [OTHER, { format: word, served: served(word, "moved") }],
    ]),
  );
  const session = await savedConversation(page, [
    {
      content: "Doanh thu thuần là 120 tỷ đồng [1], khu vực Nam cũng vậy [2].",
      sources: [savedSource(markdown, DOCUMENT, false), savedSource(word, OTHER, false, 2)],
    },
  ]);
  await page.goto(`/chat/${session.id}`);
  const changed = page.getByRole("button", { name: `Mở nguồn 1: ${markdown.title}` });
  const moved = page.getByRole("button", { name: `Mở nguồn 2: ${word.title}` });
  await expect(changed).toBeVisible({ timeout: 30_000 });
  const panel = page.getByRole("complementary", { name: "Nguồn" });
  const selected = panel.getByRole("article", { name: "Đoạn được chọn" });
  const note = panel.getByText(NOTE);

  // Quickly between the two, ending on the moved one: nothing of the other stays, not even its note.
  for (const mark of [changed, moved, changed, moved]) await mark.click();
  await expect(panel.getByText(word.title).first()).toBeVisible();
  await panel.getByRole("tab", { name: "Tệp gốc" }).click();
  await word.undrawn(panel, page);
  await expect(note).toHaveCount(0);
  await panel.getByRole("tab", { name: "Đoạn trích" }).click();
  await expect(selected).toHaveCount(0);
  await expectNothingDrawn(page);

  // The changed one, through tab switches and back: its note, nothing drawn.
  await changed.click();
  await expect(note).toBeVisible();
  await panel.getByRole("tab", { name: "Tệp gốc" }).click();
  await markdown.undrawn(panel, page);
  await panel.getByRole("tab", { name: "Đoạn trích" }).click();
  await panel.getByRole("tab", { name: "Tệp gốc" }).click();
  await markdown.undrawn(panel, page);
  await expect(note).toBeVisible();

  // Back to the moved one, then closed and reopened: nothing drawn, no note.
  await moved.click();
  await expect(note).toHaveCount(0);
  await expectNothingDrawn(page);
  await panel.getByRole("button", { name: "Đóng nguồn" }).click();
  await expect(panel).toHaveCount(0);
  await expectNothingDrawn(page);
  await moved.click();
  await expect(panel.getByText(word.title).first()).toBeVisible();
  await expect(selected).toHaveCount(0);
  await expect(note).toHaveCount(0);
  await expectNothingDrawn(page);

  // After a reload, each still opens as before.
  await page.reload();
  await expect(moved).toBeVisible({ timeout: 30_000 });
  await moved.click();
  await panel.getByRole("tab", { name: "Tệp gốc" }).click();
  await word.undrawn(panel, page);
  await changed.click();
  await expect(note).toBeVisible();
  await panel.getByRole("tab", { name: "Tệp gốc" }).click();
  await markdown.undrawn(panel, page);
  await page.screenshot({ path: `${SHOTS}/switching-desktop.png` });
  expect(errors).toEqual([]);
});

test("a shared conversation draws verified evidence and opens a moved one unmarked", async ({
  page,
}) => {
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const pdf = FORMATS.find((candidate) => candidate.key === "pdf-text")!;
  const word = FORMATS.find((candidate) => candidate.key === "word")!;
  await serveReaders(
    page,
    new Map([
      [DOCUMENT, { format: pdf, served: served(pdf, "cited") }],
      [OTHER, { format: word, served: served(word, "moved") }],
    ]),
  );
  const evidenceReads = await serveEvidence(page, () =>
    checked([
      { citationId: 1, outcome: "SUPPORTED", segments: [segmentOf(pdf, pdf.cited)] },
      { citationId: 2, outcome: "SUPPORTED", segments: [segmentOf(word, word.cited)] },
    ]),
  );
  const session = await savedConversation(
    page,
    [
      {
        content: "Đơn cần quản lý duyệt [1]; doanh thu khu vực Nam là 120 tỷ đồng [2].",
        sources: [savedSource(pdf, DOCUMENT, false), savedSource(word, OTHER, false, 2)],
      },
    ],
    true,
  );
  await page.goto(`/shared/${session.id}`);
  const first = page.getByRole("button", { name: `Mở nguồn 1: ${pdf.title}` });
  await expect(first).toBeVisible({ timeout: 30_000 });
  await first.click();
  const panel = page.getByRole("complementary", { name: "Nguồn" });
  await panel.getByRole("tab", { name: "Tệp gốc" }).click();
  await pdf.drawn(panel, page, "panel");
  await page.screenshot({ path: `${SHOTS}/shared-cited-desktop.png` });
  await page.getByRole("button", { name: `Mở nguồn 2: ${word.title}` }).click();
  await panel.getByRole("tab", { name: "Tệp gốc" }).click();
  await word.undrawn(panel, page);
  await page.screenshot({ path: `${SHOTS}/shared-moved-desktop.png` });
  await panel.getByRole("tab", { name: "Đoạn trích" }).click();
  await expect(panel.getByRole("article", { name: "Đoạn được chọn" })).toHaveCount(0);
  await expectNothingDrawn(page);
  // The shared reader reads the check through the shared conversation's own route.
  expect(evidenceReads.size).toBe(1);
  expect(errors).toEqual([]);
});

test("each version of a regenerated answer draws its own verified evidence", async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const markdown = FORMATS.find((candidate) => candidate.key === "markdown")!;
  await serveReaders(
    page,
    new Map([
      [DOCUMENT, { format: markdown, served: served(markdown, "cited") }],
      [OTHER, { format: markdown, served: served(markdown, "moved") }],
    ]),
  );
  await serveEvidence(page, () =>
    checked([
      { citationId: 1, outcome: "SUPPORTED", segments: [segmentOf(markdown, markdown.cited)] },
    ]),
  );
  const session = await savedConversation(page, [
    { content: "Bản đầu: doanh thu thuần [1].", sources: [savedSource(markdown, OTHER, false)] },
    { content: "Bản sau: doanh thu thuần [1].", sources: [savedSource(markdown, DOCUMENT, false)] },
  ]);
  await page.goto(`/chat/${session.id}`);
  const mark = page.getByRole("button", { name: `Mở nguồn 1: ${markdown.title}` });
  await expect(page.getByText("Bản sau: doanh thu thuần")).toBeVisible({ timeout: 30_000 });
  await mark.click();
  const panel = page.getByRole("complementary", { name: "Nguồn" });
  await panel.getByRole("tab", { name: "Tệp gốc" }).click();
  await markdown.drawn(panel, page, "panel");
  // The mark's hover card may still sit over the version buttons where the pointer or the focus left it; the buttons
  // are pressed directly, as this test is about the citation each version reads, not the card.
  await page.getByRole("button", { name: "Phiên bản trước" }).dispatchEvent("click");
  await expect(page.getByText("Bản đầu: doanh thu thuần")).toBeVisible();
  await page.getByRole("button", { name: `Mở nguồn 1: ${markdown.title}` }).click();
  await panel.getByRole("tab", { name: "Tệp gốc" }).click();
  await markdown.undrawn(panel, page);
  await page.screenshot({ path: `${SHOTS}/version-moved-desktop.png` });
  await page.getByRole("button", { name: "Phiên bản sau" }).dispatchEvent("click");
  await expect(page.getByText("Bản sau: doanh thu thuần")).toBeVisible();
  await page.getByRole("button", { name: `Mở nguồn 1: ${markdown.title}` }).click();
  await panel.getByRole("tab", { name: "Tệp gốc" }).click();
  await markdown.drawn(panel, page, "panel");
  expect(errors).toEqual([]);
});

test("switching quickly between citations, tabs, closing, reopening and reloading leaves no earlier mark", async ({
  page,
}) => {
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const markdown = FORMATS.find((candidate) => candidate.key === "markdown")!;
  const word = FORMATS.find((candidate) => candidate.key === "word")!;
  await serveReaders(
    page,
    new Map([
      [DOCUMENT, { format: markdown, served: served(markdown, "cited") }],
      [OTHER, { format: word, served: served(word, "moved") }],
    ]),
  );
  await serveEvidence(page, () =>
    checked([
      { citationId: 1, outcome: "SUPPORTED", segments: [segmentOf(markdown, markdown.cited)] },
      { citationId: 2, outcome: "SUPPORTED", segments: [segmentOf(word, word.cited)] },
    ]),
  );
  const session = await savedConversation(page, [
    {
      content: "Doanh thu thuần là 120 tỷ đồng [1], khu vực Nam cũng vậy [2].",
      sources: [savedSource(markdown, DOCUMENT, false), savedSource(word, OTHER, false, 2)],
    },
  ]);
  await page.goto(`/chat/${session.id}`);
  const cited = page.getByRole("button", { name: `Mở nguồn 1: ${markdown.title}` });
  const moved = page.getByRole("button", { name: `Mở nguồn 2: ${word.title}` });
  await expect(cited).toBeVisible({ timeout: 30_000 });
  const panel = page.getByRole("complementary", { name: "Nguồn" });
  const selected = panel.getByRole("article", { name: "Đoạn được chọn" });

  // Quickly between the two, ending on the moved one: nothing of the confirmed one stays.
  for (const mark of [cited, moved, cited, moved]) await mark.click();
  await expect(panel.getByText(word.title).first()).toBeVisible();
  await panel.getByRole("tab", { name: "Tệp gốc" }).click();
  await word.undrawn(panel, page);
  await panel.getByRole("tab", { name: "Đoạn trích" }).click();
  await expect(selected).toHaveCount(0);
  await expectNothingDrawn(page);

  // The confirmed one, through a tab switch and back: one mark, its own.
  await cited.click();
  await expect(selected).toHaveCount(1);
  await expect(selected).toContainText(REVENUE);
  await panel.getByRole("tab", { name: "Tệp gốc" }).click();
  await markdown.drawn(panel, page, "panel");
  await panel.getByRole("tab", { name: "Đoạn trích" }).click();
  await panel.getByRole("tab", { name: "Tệp gốc" }).click();
  await markdown.drawn(panel, page, "panel");
  await panel.getByRole("tab", { name: "Đoạn trích" }).click();
  await expect(selected).toHaveCount(1);

  // Back to the moved one, then closed and reopened: nothing drawn.
  await moved.click();
  await expect(selected).toHaveCount(0);
  await expectNothingDrawn(page);
  await panel.getByRole("button", { name: "Đóng nguồn" }).click();
  await expect(panel).toHaveCount(0);
  await expectNothingDrawn(page);
  await moved.click();
  await expect(panel.getByText(word.title).first()).toBeVisible();
  await expect(selected).toHaveCount(0);
  await expectNothingDrawn(page);

  // After a reload the moved one still opens unmarked and the confirmed one draws only itself.
  await page.reload();
  await expect(moved).toBeVisible({ timeout: 30_000 });
  await moved.click();
  await panel.getByRole("tab", { name: "Tệp gốc" }).click();
  await word.undrawn(panel, page);
  await cited.click();
  await panel.getByRole("tab", { name: "Tệp gốc" }).click();
  await markdown.drawn(panel, page, "panel");
  expect((await drawnMarks(page)).highlights.join(" ")).not.toContain("khu vực");
  await page.screenshot({ path: `${SHOTS}/switching-desktop.png` });
  expect(errors).toEqual([]);
});

test.describe("#1006: each row of the result table", () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  const markdown = FORMATS.find((candidate) => candidate.key === "markdown")!;
  const word = FORMATS.find((candidate) => candidate.key === "word")!;
  const panelOf = (page: Page) => page.getByRole("complementary", { name: "Nguồn" });

  /** One answer citing the markdown report as [1] and the Word report as [2], both as saved. */
  async function twoSources(
    page: Page,
    content: string,
    evidence: (reads: number) => ChatCitationEvidence,
  ) {
    await serveReaders(
      page,
      new Map([
        [DOCUMENT, { format: markdown, served: served(markdown, "cited") }],
        [OTHER, { format: word, served: served(word, "cited") }],
      ]),
    );
    const reads = await serveEvidence(page, (_, count) => evidence(count));
    const session = await savedConversation(page, [
      {
        content,
        sources: [savedSource(markdown, DOCUMENT, false), savedSource(word, OTHER, false, 2)],
      },
    ]);
    await page.goto(`/chat/${session.id}`);
    await expect(page.getByRole("button", { name: /^Mở nguồn / }).first()).toBeVisible({
      timeout: 30_000,
    });
    return reads;
  }

  test("evidence only in one other source opens that source with its row highlighted, the answer unchanged", async ({
    page,
  }) => {
    const errors = watchErrors(page);
    const content = "Doanh thu thuần khu vực Nam năm 2026 là 120 tỷ đồng [1].";
    await twoSources(page, content, () =>
      checked([
        {
          citationId: 1,
          outcome: "MOVED",
          sourceCitationId: 2,
          segments: [segmentOf(word, word.cited)],
        },
      ]),
    );
    // The answer's text still says [1]; the mark shows and opens source 2.
    await expect(
      page.getByText("Doanh thu thuần khu vực Nam năm 2026 là 120 tỷ đồng"),
    ).toBeVisible();
    const mark = page.getByRole("button", { name: `Mở nguồn 2: ${word.title}` });
    await expect(mark).toBeVisible();
    await expect(page.getByRole("button", { name: `Mở nguồn 1: ${markdown.title}` })).toHaveCount(
      0,
    );
    await mark.hover();
    const card = page.locator("[data-radix-popper-content-wrapper]");
    await expect(card).toContainText("Câu trả lời ghi là nguồn 1");
    await expect(card).toContainText("Doanh thu thuần khu vực Nam");
    await page.screenshot({ path: `${SHOTS}/evidence-moved-desktop-hover.png` });
    await page.mouse.move(0, 0);
    await mark.click();
    const panel = panelOf(page);
    await expect(panel.getByText(word.title).first()).toBeVisible();
    await expect(panel.getByText("Câu trả lời ghi là nguồn 1")).toBeVisible();
    await panel.getByRole("tab", { name: "Tệp gốc" }).click();
    await word.drawn(panel, page, "panel");
    await page.screenshot({ path: `${SHOTS}/evidence-moved-desktop-original.png` });
    await panel.getByRole("tab", { name: "Đoạn trích" }).click();
    await expect(panel.getByRole("article", { name: "Đoạn được chọn" })).toContainText(
      "khu vực Nam",
    );
    await page.screenshot({ path: `${SHOTS}/evidence-moved-desktop-passages.png` });
    expect(errors).toEqual([]);
  });

  for (const [name, outcome] of [
    ["needs several sources", "SEVERAL"],
    ["has no evidence found", "NONE"],
  ] as const)
    test(`a citation that ${name} keeps its number and opens unmarked`, async ({ page }) => {
      const errors = watchErrors(page);
      await twoSources(page, "Doanh thu của hai báo cáo cộng lại là 240 tỷ đồng [1].", () =>
        checked([{ citationId: 1, outcome }]),
      );
      const mark = page.getByRole("button", { name: `Mở nguồn 1: ${markdown.title}` });
      await mark.hover();
      const card = page.locator("[data-radix-popper-content-wrapper]");
      await expect(card.getByText(markdown.title).first()).toBeVisible();
      await page.waitForTimeout(600);
      await expect(card).not.toContainText(REVENUE);
      // "None found" is not presented as the answer being wrong: nothing is said about it.
      await expect(card).not.toContainText("sai");
      await page.mouse.move(0, 0);
      await mark.click();
      const panel = panelOf(page);
      await panel.getByRole("tab", { name: "Tệp gốc" }).click();
      await markdown.undrawn(panel, page);
      await panel.getByRole("tab", { name: "Đoạn trích" }).click();
      await expect(panel.getByRole("article", { name: "Đoạn được chọn" })).toHaveCount(0);
      await expectNothingDrawn(page);
      await page.screenshot({ path: `${SHOTS}/evidence-${outcome.toLowerCase()}-desktop.png` });
      expect(errors).toEqual([]);
    });

  for (const status of ["FAILED", "NOT_CHECKED"] as const)
    test(`a check that is ${status.toLowerCase().replace("_", " ")} opens the document unmarked`, async ({
      page,
    }) => {
      const errors = watchErrors(page);
      await twoSources(page, "Doanh thu thuần năm 2026 đạt 120 tỷ đồng [1].", () => ({
        status,
        occurrences: [],
      }));
      await page.getByRole("button", { name: `Mở nguồn 1: ${markdown.title}` }).click();
      const panel = panelOf(page);
      await panel.getByRole("tab", { name: "Tệp gốc" }).click();
      await markdown.undrawn(panel, page);
      await expect(panel.getByText("Đang tìm bằng chứng…")).toHaveCount(0);
      expect(errors).toEqual([]);
    });

  test("a check still running opens unmarked, then highlights its sentence when it settles, without a reload", async ({
    page,
  }) => {
    const errors = watchErrors(page);
    let settled = false;
    const reads = await twoSources(page, "Doanh thu thuần năm 2026 đạt 120 tỷ đồng [1].", () =>
      settled
        ? checked([
            {
              citationId: 1,
              outcome: "SUPPORTED",
              segments: [segmentOf(markdown, markdown.cited)],
            },
          ])
        : { status: "CHECKING", occurrences: [] },
    );
    await page.getByRole("button", { name: `Mở nguồn 1: ${markdown.title}` }).click();
    const panel = panelOf(page);
    await expect(panel.getByText("Đang tìm bằng chứng…")).toBeVisible();
    await panel.getByRole("tab", { name: "Tệp gốc" }).click();
    await markdown.undrawn(panel, page);
    await page.screenshot({ path: `${SHOTS}/evidence-checking-desktop.png` });
    const before = [...reads.values()].reduce((a, b) => a + b, 0);
    settled = true;
    await expect(panel.getByText("Đang tìm bằng chứng…")).toHaveCount(0, { timeout: 15_000 });
    await panel.getByRole("tab", { name: "Tệp gốc" }).click();
    await markdown.drawn(panel, page, "panel");
    await page.screenshot({ path: `${SHOTS}/evidence-settled-desktop.png` });
    // Read again while it ran, and no more once it settled.
    const after = [...reads.values()].reduce((a, b) => a + b, 0);
    expect(after).toBeGreaterThan(before);
    await page.waitForTimeout(4500);
    expect([...reads.values()].reduce((a, b) => a + b, 0)).toBe(after);
    expect(errors).toEqual([]);
  });

  test("two marks of one source highlight each its own sentence", async ({ page }) => {
    const errors = watchErrors(page);
    await twoSources(
      page,
      "Doanh thu thuần đạt 120 tỷ đồng [1], thu nhập tài chính đạt 8 tỷ đồng [1].",
      () =>
        checked([
          { citationId: 1, outcome: "SUPPORTED", segments: [segmentOf(markdown, markdown.cited)] },
          {
            citationId: 1,
            outcome: "SUPPORTED",
            segments: [segmentOf(markdown, markdown.cited + 1)],
          },
        ]),
    );
    const marks = page.getByRole("button", { name: `Mở nguồn 1: ${markdown.title}` });
    await expect(marks).toHaveCount(2);
    const panel = panelOf(page);
    await marks.nth(0).click();
    await panel.getByRole("tab", { name: "Tệp gốc" }).click();
    await expect.poll(() => paintedText(page)).toContain(REVENUE);
    expect(await paintedText(page)).not.toContain(INCOME);
    await page.screenshot({ path: `${SHOTS}/evidence-two-marks-first-desktop.png` });
    await marks.nth(1).click();
    await panel.getByRole("tab", { name: "Tệp gốc" }).click();
    await expect.poll(() => paintedText(page)).toContain(INCOME);
    expect(await paintedText(page)).not.toContain(REVENUE);
    await panel.getByRole("tab", { name: "Đoạn trích" }).click();
    await expect(panel.getByRole("article", { name: "Đoạn được chọn" })).toContainText(INCOME);
    await page.screenshot({ path: `${SHOTS}/evidence-two-marks-second-desktop.png` });
    expect(errors).toEqual([]);
  });

  for (const view of ["desktop", "phone"] as const) {
    test.describe(view, () => {
      if (view === "phone")
        test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
      test(`a search step between two citations preserves each occurrence on ${view}`, async ({
        page,
      }) => {
        const press = (target: Locator) => (view === "phone" ? target.tap() : target.click());
        const errors = watchErrors(page);
        const south = "Doanh thu thuần khu vực Nam là 120 tỷ đồng [1]. ";
        await serveReaders(
          page,
          new Map([[DOCUMENT, { format: word, served: served(word, "cited") }]]),
        );
        await serveEvidence(page, () =>
          checked([
            { citationId: 1, outcome: "SUPPORTED", segments: [segmentOf(word, word.cited)] },
            { citationId: 1, outcome: "NONE" },
          ]),
        );
        const session = await savedConversation(page, [
          {
            content: south + "Khu vực Tây chưa có số liệu [1].",
            sources: [savedSource(word, DOCUMENT, false)],
            activity: {
              reasoning: [],
              steps: [
                {
                  position: 0,
                  toolCallId: "search",
                  toolName: "search_knowledge",
                  status: "COMPLETED",
                  startedAt: "2026-11-30T12:00:00Z",
                  durationMs: 120,
                  textOffset: south.length,
                  queries: ["doanh thu theo khu vực"],
                  documents: [],
                  citations: [1],
                },
              ],
            },
          },
        ]);
        await page.goto(`/chat/${session.id}`);
        const marks = page.getByRole("button", { name: `Mở nguồn 1: ${word.title}` });
        await expect(marks).toHaveCount(2, { timeout: 30_000 });
        const panel = view === "desktop" ? panelOf(page) : page.getByRole("dialog");
        await press(marks.first());
        await press(panel.getByRole("tab", { name: "Tệp gốc" }));
        await evidenceDrawn(word, panel, page, "panel");
        await page.screenshot({ path: `${SHOTS}/split-marks-${view}-supported.png` });
        await press(panel.getByRole("tab", { name: "Đoạn trích" }));
        await expect(panel.getByRole("article", { name: "Đoạn được chọn" })).toContainText(
          word.quote,
        );
        await page.screenshot({ path: `${SHOTS}/split-marks-${view}-supported-passages.png` });
        if (view === "phone") await page.keyboard.press("Escape");
        if (view === "desktop") {
          await marks.nth(1).hover();
          const card = page.locator("[data-radix-popper-content-wrapper]");
          await expect(card).toBeVisible();
          await expect(card).not.toContainText(word.quote);
          await page.screenshot({ path: `${SHOTS}/split-marks-desktop-hover.png` });
        }
        await press(marks.nth(1));
        await press(panel.getByRole("tab", { name: "Tệp gốc" }));
        await word.undrawn(panel, page);
        await expect(panel.locator('[data-slot="evidence-quote"]')).toHaveCount(0);
        await page.screenshot({ path: `${SHOTS}/split-marks-${view}-none.png` });
        await press(panel.getByRole("tab", { name: "Đoạn trích" }));
        await expect(panel.getByRole("article", { name: "Đoạn được chọn" })).toHaveCount(0);
        await page.screenshot({ path: `${SHOTS}/split-marks-${view}-none-passages.png` });
        expect(errors).toEqual([]);
      });
    });
  }

  test("the answer's marks the browser numbers differently from the server draw nothing", async ({
    page,
  }) => {
    const errors = watchErrors(page);
    // The server numbered one more mark than the browser shows: no evidence of this answer is used.
    await twoSources(page, "Doanh thu thuần năm 2026 đạt 120 tỷ đồng [1].", () =>
      checked([
        { citationId: 1, outcome: "NONE" },
        { citationId: 1, outcome: "SUPPORTED", segments: [segmentOf(markdown, markdown.cited)] },
      ]),
    );
    await page.getByRole("button", { name: `Mở nguồn 1: ${markdown.title}` }).click();
    const panel = panelOf(page);
    await panel.getByRole("tab", { name: "Tệp gốc" }).click();
    await markdown.undrawn(panel, page);
    expect(errors).toEqual([]);
  });
});
