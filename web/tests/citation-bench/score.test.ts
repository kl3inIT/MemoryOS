import { expect, test } from "@playwright/test";
import { paintedTextIn } from "./reader-dom.ts";
import {
  coverage,
  locateTruth,
  passageBody,
  pdfRow,
  railRow,
  summarize,
  summaryOf,
  textRow,
  words,
  wordsInRanges,
  wordsInRegions,
  type Cited,
  type Row,
  type Word,
} from "./score.ts";

/** Words of a page laid out one line each, `x` across and `y` down the page. */
function page(unit: number, lines: string[]): Word[] {
  return lines.flatMap((line, row) =>
    words(line).map((word, column) => ({
      text: word.text,
      unit,
      x: 0.1 + column * 0.05,
      y: 0.1 + row * 0.05,
    })),
  );
}

const pageOne = page(1, [
  "CÔNG TY CỔ PHẦN SAVICO",
  "Điều 1. Thông qua phương án phân phối lợi nhuận năm 2025",
  "Tỷ lệ chi trả cổ tức là năm phần trăm bằng tiền mặt",
  "Điều 2. Thông qua thù lao Hội đồng quản trị năm 2026 là",
]);
const pageTwo = page(2, [
  "CÔNG TY CỔ PHẦN SAVICO",
  "350.000.000 đồng cho cả năm",
  "Điều 3. Thông qua thù lao Ban kiểm soát năm 2026 là 120.000.000 đồng",
]);
const original = [...pageOne, ...pageTwo];

test("a passage is found on its page, without the page's header", () => {
  const truth = locateTruth(
    original,
    "Điều 1. Thông qua phương án phân phối lợi nhuận năm 2025\nTỷ lệ chi trả cổ tức là năm phần trăm bằng tiền mặt",
  );
  expect(truth.found && truth.units).toEqual([1]);
  expect(truth.found && truth.words.size).toBe(25);
});

test("a passage that runs onto the next page is found across both, past the next page's header", () => {
  const truth = locateTruth(
    original,
    "Điều 2. Thông qua thù lao Hội đồng quản trị năm 2026 là 350.000.000 đồng cho cả năm",
  );
  expect(truth.found && truth.units).toEqual([1, 2]);
  // The header between the two halves is not the passage's.
  expect(truth.found && [...truth.words].some((index) => original[index]!.text === "savico")).toBe(
    false,
  );
});

test("a figure is one word, so the figures of a statement do not all share their 000", () => {
  expect(words("Số cuối kỳ: 122.292.000; 1,5 tỷ").map((word) => word.text)).toEqual([
    "số",
    "cuối",
    "kỳ",
    "122.292.000",
    "1,5",
    "tỷ",
  ]);
});

test("a passage not in the text, or too short to place, has no truth", () => {
  expect(locateTruth(original, "Báo cáo kiểm toán độc lập về báo cáo tài chính hợp nhất")).toEqual({
    found: false,
    reason: "not-in-text",
  });
  expect(locateTruth(original, "Điều 1")).toEqual({ found: false, reason: "too-short" });
  expect(locateTruth([], "Điều 1. Thông qua phương án phân phối")).toEqual({
    found: false,
    reason: "not-in-text",
  });
});

test("a decomposed accent is the same word", () => {
  expect(words("Thu\u0300 lao")[0]!.text).toBe("thù");
});

test("drawn words are those whose centre is inside a region of their page", () => {
  const truth = locateTruth(original, "Tỷ lệ chi trả cổ tức là năm phần trăm bằng tiền mặt");
  // A region over the third line of page 1 only, wider than the line.
  const drawn = wordsInRegions(original, [{ page: 1, left: 0, top: 0.2, right: 1, bottom: 0.21 }]);
  expect(drawn.size).toBe(13);
  expect(truth.found && coverage(drawn, truth.words)).toEqual({ precision: 1, recall: 1 });
  // The same region on page 2 draws nothing of the passage.
  const elsewhere = wordsInRegions(original, [{ page: 2, left: 0, top: 0, right: 1, bottom: 1 }]);
  expect(truth.found && coverage(elsewhere, truth.words)).toEqual({ precision: 0, recall: 0 });
  expect(truth.found && coverage(new Set(), truth.words)).toEqual({
    precision: undefined,
    recall: 0,
  });
});

test("painted character ranges cover the words they touch", () => {
  const text = "Khoản chi: vé máy bay | Mức chi: theo thực tế";
  const all = words(text).map((word) => ({ ...word, unit: 1 }));
  const start = text.indexOf("vé");
  expect(wordsInRanges(all, [[start, start + "vé máy".length - 1]]).size).toBe(2);
});

test("the chunk's header lines are not the passage", () => {
  expect(passageBody("Title: a.pdf\nSection: Điều 1\nNội dung")).toBe("Nội dung");
  expect(passageBody("Title: a.pdf\nNội dung")).toBe("Nội dung");
  expect(passageBody("Nội dung")).toBe("Nội dung");
});

test("a summary counts precision over what was drawn and recall over every found passage", () => {
  const row = (part: Partial<Row>): Row => ({
    question: "q",
    rank: 1,
    citation: 1,
    documentId: "4f7f8a4e-8f43-4a8e-9b1f-0d6a1c2b3e4f",
    document: "d.pdf",
    mediaType: "application/pdf",
    format: "pdf-text",
    ordinal: 1,
    recordedPages: [1],
    recordedBoxes: 1,
    confidence: "exact",
    railLabel: "Đã đánh dấu",
    drawnPages: [1],
    truth: "found",
    ...part,
  });
  const summary = summarize([
    row({ pageCorrect: true, precision: 0.8, recall: 1 }),
    row({ ordinal: 2, confidence: "none", drawnPages: [], pageCorrect: false, recall: 0 }),
    row({ ordinal: 3, confidence: "none", drawnPages: [], truth: "not-in-text" }),
  ]);
  expect(summary).toMatchObject({
    citations: 3,
    passages: 3,
    withTruth: 2,
    pageAccuracy: { n: 2, mean: 0.5 },
    precision: { n: 1, mean: 0.8 },
    recall: { n: 2, mean: 0.5 },
  });
  expect(summary.exact).toBeCloseTo(1 / 3);
});

const cited = (recordedPages: number[], ordinal = 1): Cited => ({
  question: "q",
  rank: 1,
  citation: 1,
  documentId: "4f7f8a4e-8f43-4a8e-9b1f-0d6a1c2b3e4f",
  document: "d.pdf",
  mediaType: "application/pdf",
  ordinal,
  recordedPages,
  recordedBoxes: recordedPages.length,
});
const exact = { confidence: "exact" as const, label: "Đã đánh dấu" };

test("a table row's region is its whole table: recall is whole and precision is the row's share", () => {
  // A balance sheet: a title, the header row and six rows, in the reading order pdf.js gives them.
  const table = page(1, [
    "BẢNG CÂN ĐỐI KẾ TOÁN",
    "Chỉ tiêu Mã số Số cuối kỳ Số đầu năm",
    "Tiền 110 1.234.000 987.000",
    "Hàng 140 2.000.000 1.500.000",
    "Thuế 150 3.100.000 2.900.000",
    "Vốn 410 4.200.000 4.000.000",
    "Quỹ 418 5.300.000 5.100.000",
    "Nợ 300 6.400.000 6.200.000",
  ]);
  // The cited row as the chunker writes it, labelled by the header's cells.
  const passage = "Chỉ tiêu: Tiền\nMã số: 110\nSố cuối kỳ: 1.234.000\nSố đầu năm: 987.000";
  // Provenance gives the row its table's box: the header and the six rows, not the title.
  const region = { page: 1, left: 0, top: 0.13, right: 1, bottom: 0.46 };
  const row = pdfRow(cited([1]), exact, table, passage, [region]);
  expect(row).toMatchObject({
    format: "pdf-text",
    truth: "found",
    truthPages: [1],
    pageCorrect: true,
  });
  // The passage is the header's 10 words and the row's 4; the region holds the header and 6 rows of 4.
  expect(row.recall).toBe(1);
  expect(row.precision).toBeCloseTo(14 / 34, 10);
});

test("a citation into a scanned page is a scan row even when its words are found on a text page", () => {
  const passage = "Tỷ lệ chi trả cổ tức là năm phần trăm bằng tiền mặt";
  // The cited page 3 has no text layer; the same words are on page 1's.
  const row = pdfRow(cited([3]), exact, original, passage, [
    { page: 3, left: 0, top: 0, right: 1, bottom: 1 },
  ]);
  expect(row).toMatchObject({
    format: "pdf-scan",
    truth: "found",
    truthPages: [1],
    pageCorrect: false,
    drawnPages: [3],
  });
  // It counts in the rail's shares, never in the text measures.
  const text = pdfRow(cited([1], 2), exact, original, passage, [
    { page: 1, left: 0, top: 0.2, right: 1, bottom: 0.21 },
  ]);
  const summary = summaryOf([row, text]);
  expect(summary.overall).toMatchObject({
    citations: 2,
    exact: 1,
    withTruth: 1,
    pageAccuracy: { n: 1, mean: 1 },
    precision: { n: 1, mean: 1 },
    recall: { n: 1, mean: 1 },
  });
  expect(summary.byFormat["pdf-scan"]).toMatchObject({
    citations: 1,
    withTruth: 0,
    pageAccuracy: { n: 0 },
    recall: { n: 0 },
  });
});

test("a PDF citation that records no page is a no-page row, wherever its words are found", () => {
  const row = pdfRow(
    cited([]),
    { confidence: "none", label: "Không tìm thấy" },
    original,
    "Tỷ lệ chi trả cổ tức là năm phần trăm bằng tiền mặt",
    [],
  );
  expect(row).toMatchObject({
    format: "pdf-no-page",
    truth: "found",
    pageCorrect: false,
    recall: 0,
  });
});

test("a picture's citation reports the rail alone", () => {
  const row = railRow(cited([1]), exact, "image");
  expect(row).toMatchObject({ truth: "rail-only", drawnPages: [] });
  expect(summarize([row])).toMatchObject({ citations: 1, exact: 1, withTruth: 0 });
});

test("a Word original's painted ranges are read from the dialog's text, without its header and rail", async ({
  page: browser,
}) => {
  // The dialog as the reader renders a Word original with docx-preview: runs split inside a paragraph, a table.
  // docx-preview writes no whitespace between its elements, so neither does the fixture.
  await browser.setContent(
    [
      '<div role="dialog">',
      "<header><h2>quy-che-cong-tac-phi.docx</h2></header>",
      '<section class="docx"><article>',
      "<p><span>Điều 1. </span><span>Phạm vi</span></p>",
      '<p id="cited"><span>Quy chế này </span><span>áp dụng cho chuyến công tác.</span></p>',
      '<table><tr><td>Khoản chi</td><td id="term">Vé máy bay</td></tr></table>',
      "</article></section>",
      '<div data-slot="preview-toolbar"><span>Chú thích</span></div>',
      '<aside data-slot="citation-rail"><p>Quy chế này áp dụng cho chuyến công tác.</p><p>Đã đánh dấu</p></aside>',
      "</div>",
    ].join(""),
  );
  // The reader's marks: the passage's sentence in the related highlight, a lone phrase in the term highlight.
  await browser.evaluate(() => {
    const range = (id: string) => {
      const found = document.createRange();
      found.selectNodeContents(document.getElementById(id)!);
      return found;
    };
    CSS.highlights.set("memoryos-citation", new Highlight(range("cited")));
    CSS.highlights.set("memoryos-citation-term", new Highlight(range("term")));
  });
  const rendered = await browser.locator('[role="dialog"]').evaluate(paintedTextIn);
  // Blocks are joined by one space, runs of one block by none; the header, toolbar and rail are not the original.
  expect(rendered.raw).toBe(
    "Điều 1. Phạm vi Quy chế này áp dụng cho chuyến công tác. Khoản chi Vé máy bay",
  );
  expect(rendered.painted.map(([start, end]) => rendered.raw.slice(start, end))).toEqual([
    "Quy chế này ",
    "áp dụng cho chuyến công tác.",
    "Vé máy bay",
  ]);
  const row = textRow(
    cited([], 3),
    { confidence: "exact", label: "Đã đánh dấu" },
    "docx",
    rendered,
    "Quy chế này áp dụng cho chuyến công tác.",
  );
  // The passage's 9 words are painted, and so are the 3 of the marked phrase outside it.
  expect(row).toMatchObject({ truth: "found", drawnPages: [1], recall: 1 });
  expect(row.precision).toBeCloseTo(9 / 12, 10);
});
