/// <reference lib="dom" />
// The page.evaluate callbacks run in the browser and read its DOM; the rest runs in Node.
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { expect, test, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import type { PDFDocumentProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { Result, SearchDocument, SearchPage } from "../../src/lib/hey-api/types.gen.ts";
import { openPdf, pdfWords, type MeasureRuns } from "./pdf-words.ts";
import { paintedTextIn, pdfRegionsIn, prefixWidthsIn } from "./reader-dom.ts";
import {
  passageBody,
  pdfRow,
  railStatus,
  railRow,
  summaryOf,
  textRow,
  type Cited,
  type Region,
  type Row,
  type Word,
} from "./score.ts";

/*
 * The citation-locating benchmark (METHOD.md beside this file): every question of the RAG benchmark is asked on
 * the Search page of a running MemoryOS as the benchmark's `exec` account; each of the first results is opened
 * the way a person opens it, and each of its cited passages is selected on the rail. What the deployed reader then
 * shows is read back: the rail's confidence, the regions drawn on the PDF pages, the ranges painted in a text
 * original. It is scored in Node against where the passage really is in the same original bytes.
 */

function required(name: string): string {
  const value = process.env[`MEMORYOS_BENCH_${name}`];
  if (!value) throw new Error(`Missing MEMORYOS_BENCH_${name}`);
  return value;
}

const origin = new URL(process.env.MEMORYOS_BENCH_ORIGIN ?? "https://staging.vadan.app");
const top = Number(process.env.MEMORYOS_BENCH_TOP ?? "5");
const only = new Set((process.env.MEMORYOS_BENCH_ONLY ?? "").split(",").filter(Boolean));
const QUESTIONS = join(import.meta.dirname, "../../../tools/rag-benchmark/corpus/questions.jsonl");

function format(mediaType: string, title: string): string {
  const type = mediaType.toLowerCase();
  if (type === "application/pdf") return "pdf";
  if (type.startsWith("image/")) return "image";
  if (type.includes("wordprocessingml") || /\.docx$/i.test(title)) return "docx";
  if (type === "text/markdown" || /\.md$/i.test(title)) return "markdown";
  if (type.includes("spreadsheetml") || type === "text/csv" || /\.(xlsx|csv)$/i.test(title))
    return "xlsx-csv";
  if (type.startsWith("text/")) return "text";
  // A legacy Word file, a presentation or anything else Search opens in its passages, with no original to mark.
  return "download-only";
}

/** Pages a citation's provenance records, read as the reader reads them (`page_no` at any depth). */
function recorded(provenance: readonly string[]) {
  const pages = new Set<number>();
  let boxes = 0;
  const visit = (value: unknown, depth: number) => {
    if (depth > 4 || value === null || typeof value !== "object") return;
    if (Array.isArray(value)) {
      for (const item of value) visit(item, depth + 1);
      return;
    }
    const record = value as Record<string, unknown>;
    if (Number.isInteger(record.page_no) && (record.page_no as number) > 0) {
      pages.add(record.page_no as number);
      if (record.bbox && typeof record.bbox === "object") boxes += 1;
    }
    if ("source" in record) visit(record.source, depth + 1);
  };
  for (const json of provenance) {
    try {
      visit(JSON.parse(json), 0);
    } catch {
      // Malformed provenance records nothing, as in the reader.
    }
  }
  return { pages: [...pages].sort((a, b) => a - b), boxes };
}

async function getJson<T>(request: APIRequestContext, path: string): Promise<T> {
  const response = await request.get(new URL(path, origin).href, { timeout: 60_000 });
  if (!response.ok()) throw new Error(`HTTP ${response.status()} for ${path.split("?")[0]}`);
  return (await response.json()) as T;
}

/** Originals, and their words, read once per document generation; the bytes are cached on disk across runs. */
class Originals {
  private pdfs = new Map<string, Promise<{ pdf: PDFDocumentProxy; words: Word[] }>>();
  private passages = new Map<string, Promise<SearchDocument>>();
  private readonly request: APIRequestContext;
  private readonly cache: string;
  private readonly measure: MeasureRuns;

  constructor(request: APIRequestContext, cache: string, measure: MeasureRuns) {
    this.request = request;
    this.cache = cache;
    this.measure = measure;
    mkdirSync(cache, { recursive: true });
  }

  passage(result: Result, ordinal: number): Promise<string> {
    const from = Math.max(0, ordinal - 1);
    const key = `${result.documentId}:${result.generation}:${from}`;
    let window = this.passages.get(key);
    if (!window) {
      window = getJson<SearchDocument>(
        this.request,
        `/api/search/documents/${result.documentId}?generation=${result.generation}&from=${from}`,
      );
      this.passages.set(key, window);
    }
    return window.then((data) => {
      const passage = data.passages.find((one) => one.ordinal === ordinal);
      return passage ? passageBody(passage.content) : "";
    });
  }

  pdfWords(result: Result) {
    const key = `${result.documentId}:${result.generation}`;
    let read = this.pdfs.get(key);
    if (!read) {
      read = this.readPdf(result);
      this.pdfs.set(key, read);
    }
    return read;
  }

  private async readPdf(result: Result) {
    // A rebuilt index gives the same original a new generation; the bytes are kept by document, and fetched again
    // only when the served original's size differs from the kept one.
    const file = join(this.cache, `${result.documentId}.pdf`);
    const url = new URL(
      `/api/search/documents/${result.documentId}/original?generation=${result.generation}`,
      origin,
    ).href;
    const head = await this.request.get(url, { headers: { Range: "bytes=0-0" }, timeout: 60_000 });
    if (!head.ok()) throw new Error(`HTTP ${head.status()} for the original`);
    const size = Number(head.headers()["content-range"]?.split("/")[1] ?? Number.NaN);
    if (!existsSync(file) || statSync(file).size !== size) {
      const response = await this.request.get(url, { timeout: 300_000 });
      if (!response.ok()) throw new Error(`HTTP ${response.status()} for the original`);
      writeFileSync(file, await response.body());
    }
    const pdf = await openPdf(new Uint8Array(readFileSync(file)));
    return { pdf, words: await pdfWords(pdf, this.measure) };
  }
}

/**
 * The rail entry's placement, waiting while it still says it is searching, or that it has not been viewed: the reader
 * reports a citation only once it is drawn or could not be, and calls one it has not read yet "not viewed".
 */
async function railConfidence(entry: Locator) {
  const label = entry.locator("p").last();
  let text = "";
  const until = Date.now() + 20_000;
  do {
    text = (await label.textContent())?.trim() ?? "";
    if (railStatus(text) !== "pending") break;
    await entry.page().waitForTimeout(250);
  } while (Date.now() < until);
  const found = railStatus(text);
  return { label: text, confidence: found === "pending" ? "none" : found };
}

/** What the PDF reader drew and placed for the active citation, as fractions of their displayed page. */
async function pdfRegions(
  dialog: Locator,
  pages: readonly number[],
  expectRegion: boolean,
): Promise<{ drawn: Region[]; placed: Region[] }> {
  // The reader opens at the first cited page and renders its neighbours; a passage that runs onto the next page
  // is drawn there too once that page is drawn.
  for (const [index, pageNumber] of (pages.length ? pages : [1]).entries())
    await dialog
      .locator(`figure[data-slot="pdf-page"][data-page="${pageNumber}"][data-rendered] canvas`)
      .first()
      .waitFor({ state: "attached", timeout: index === 0 ? 60_000 : 10_000 })
      .catch(() => undefined);
  const region = dialog.locator('figure[data-slot="pdf-page"] [data-slot$="citation-box"]');
  if (expectRegion)
    await region
      .first()
      .waitFor({ state: "attached", timeout: 8_000 })
      .catch(() => undefined);
  else await dialog.page().waitForTimeout(600);
  return dialog.evaluate(pdfRegionsIn);
}

/** A text original's rendered text and the ranges painted in it, once its marks are drawn. */
async function paintedText(dialog: Locator) {
  await dialog.page().waitForTimeout(400);
  return dialog.evaluate(paintedTextIn);
}

type Question = { id: string; question: string };

test("citation locating on the opened original", async ({ page, context }) => {
  test.setTimeout(0);
  const out = required("OUT");
  const label = required("LABEL");
  // An original's text items are measured in the app's own page, as its reader measures them, a few thousand at a time.
  const measure: MeasureRuns = async (runs) => {
    const widths: number[][] = [];
    for (let from = 0; from < runs.length; from += 4000)
      widths.push(...(await page.evaluate(prefixWidthsIn, runs.slice(from, from + 4000))));
    return widths;
  };
  const originals = new Originals(
    context.request,
    process.env.MEMORYOS_BENCH_CACHE ?? join(process.env.TMPDIR ?? ".", "memoryos-citation-bench"),
    measure,
  );
  const questions = readFileSync(QUESTIONS, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Question)
    .filter((one) => !only.size || only.has(one.id));

  const signIn = async () => {
    await page.goto(new URL("/oauth2/authorization/memoryos", origin).href);
    await page.waitForURL((url) => url.origin === origin.origin, { timeout: 60_000 });
  };
  await signIn();
  // A session the API forgot (it restarted) is signed in again once; a second failure skips the question.
  const search = async (question: Question) => {
    for (let attempt = 0; ; attempt += 1) {
      try {
        const searched = page.waitForResponse(
          (response) =>
            new URL(response.url()).pathname === "/api/search" &&
            response.request().method() === "POST",
          { timeout: 120_000 },
        );
        await page.goto(new URL(`/search?q=${encodeURIComponent(question.question)}`, origin).href);
        const response = await searched;
        if (!response.ok()) throw new Error(`Search answered ${response.status()}`);
        return (await response.json()) as SearchPage;
      } catch (error) {
        if (attempt > 0) throw error;
        await signIn();
      }
    }
  };
  const me = await getJson<{ displayName: string }>(context.request, "/api/identity/me");

  // A run cut short is finished by running it again with MEMORYOS_BENCH_RESUME=1: the questions already in the
  // results file are kept and not asked again.
  const rows: Row[] = [];
  const done = new Set<string>();
  if (process.env.MEMORYOS_BENCH_RESUME === "1" && existsSync(`${out}.jsonl`)) {
    for (const line of readFileSync(`${out}.jsonl`, "utf8").split("\n").filter(Boolean)) {
      const row = JSON.parse(line) as Row;
      rows.push(row);
      done.add(row.question);
    }
  } else rmSync(`${out}.jsonl`, { force: true });
  const errors: { question: string; rank: number; error: string }[] = [];
  const started = Date.now();
  for (const question of questions) {
    if (done.has(question.id)) continue;
    const asked = Date.now();
    let body: SearchPage;
    try {
      body = await search(question);
    } catch (error) {
      errors.push({ question: question.id, rank: 0, error: String(error).slice(0, 200) });
      continue;
    }
    const results = body.results.slice(0, top);
    if (results.length) await page.locator("main article").first().waitFor({ timeout: 30_000 });
    for (const [rank, result] of results.entries()) {
      // A result that failed under load (a page that did not draw in time) is opened once more from a fresh
      // results page; a second failure is reported in the summary.
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          if (attempt > 0) {
            await search(question);
            await page.locator("main article").first().waitFor({ timeout: 30_000 });
          }
          // Nothing a result waits for takes minutes; a hang is reported rather than stopping the run.
          rows.push(
            ...(await Promise.race([
              measureResult(page, originals, question.id, rank, result),
              new Promise<never>((_, reject) =>
                setTimeout(() => reject(new Error("The result took over 5 minutes")), 300_000),
              ),
            ])),
          );
          break;
        } catch (error) {
          await page.keyboard.press("Escape").catch(() => undefined);
          if (attempt > 0)
            errors.push({
              question: question.id,
              rank: rank + 1,
              error: String(error).slice(0, 200),
            });
        }
      }
    }
    appendFileSync(
      `${out}.jsonl`,
      rows
        .filter((row) => row.question === question.id)
        .map((row) => JSON.stringify(row) + "\n")
        .join(""),
    );
    console.info(
      `${question.id}: ${rows.length} citations, ${errors.length} errors, ${Math.round((Date.now() - asked) / 1000)} s`,
    );
  }

  writeFileSync(
    `${out}.json`,
    JSON.stringify(
      {
        label,
        date: new Date().toISOString().slice(0, 10),
        origin: origin.origin,
        build: process.env.MEMORYOS_BENCH_BUILD ?? null,
        account: me.displayName,
        questions: questions.length,
        top,
        minutes: Math.round((Date.now() - started) / 60_000),
        ...summaryOf(rows),
        errors,
      },
      null,
      2,
    ) + "\n",
  );
  expect(rows.length).toBeGreaterThan(0);
});

/** Opens one Search result as a person does and reads every one of its citations from the rail. */
async function measureResult(
  page: Page,
  originals: Originals,
  question: string,
  rank: number,
  result: Result,
): Promise<Row[]> {
  if (!result.documentId || !result.generation) return [];
  const kind = format(result.mediaType ?? "", result.title);
  await page.locator("main article").nth(rank).locator("h3 button").click();
  const dialog = page.getByRole("dialog");
  await dialog.waitFor({ timeout: 30_000 });
  const opened = (await dialog.locator("h2").first().textContent())?.trim();
  if (opened !== result.title) throw new Error(`Opened ${opened}, not result ${rank + 1}`);
  const entries = dialog.locator('[data-slot="citation-rail"] ol > li > button');
  const rail = await entries
    .first()
    .waitFor({ timeout: 30_000 })
    .then(() => true)
    .catch(() => false);
  if (rail && (await entries.count()) !== result.sections.length)
    throw new Error(
      `The rail lists ${await entries.count()} of ${result.sections.length} citations`,
    );
  const rows: Row[] = [];
  for (const [index, section] of result.sections.entries()) {
    const provenance = section.provenance
      .filter((chunk) => chunk.ordinal === section.matchingOrdinal)
      .map((chunk) => chunk.provenanceJson);
    const place = recorded(
      provenance.length ? provenance : section.provenance.map((c) => c.provenanceJson),
    );
    const base: Cited = {
      question,
      rank: rank + 1,
      citation: index + 1,
      documentId: result.documentId,
      document: result.title,
      mediaType: result.mediaType ?? "",
      ordinal: section.matchingOrdinal,
      recordedPages: place.pages,
      recordedBoxes: place.boxes,
    };
    if (!rail) {
      rows.push({
        ...base,
        format: kind,
        confidence: "none",
        railLabel: "no original",
        drawnPages: [],
        truth: "no-original",
      });
      continue;
    }
    const entry = entries.nth(index);
    await entry.click();
    const { confidence, label } = await railConfidence(entry);
    const report = { confidence, label };
    if (kind === "image" || kind === "xlsx-csv" || kind === "download-only") {
      // Only the rail is read for these, so their passage is not fetched.
      rows.push(railRow(base, report, kind));
      continue;
    }
    const passage = await originals.passage(result, section.matchingOrdinal);
    if (kind === "pdf") {
      const regions = await pdfRegions(
        dialog,
        place.pages,
        place.boxes > 0 || confidence !== "none",
      );
      const { words: all } = await originals.pdfWords(result);
      rows.push(pdfRow(base, report, all, passage, regions));
    } else {
      rows.push(textRow(base, report, kind, await paintedText(dialog), passage));
    }
  }
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden", timeout: 15_000 });
  return rows;
}
