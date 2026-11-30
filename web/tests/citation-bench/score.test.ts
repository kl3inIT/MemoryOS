import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { vietnameseUi } from "../../src/i18n/app-translations.en.ts";
import { openPdf, pageWords, readPdfPage, type PdfPage } from "./pdf-words.ts";
import { paintedTextIn, pdfRegionsIn, prefixWidthsIn } from "./reader-dom.ts";
import {
  coverage,
  locateTruth,
  passageBody,
  pdfRow,
  RAIL_LABELS,
  railRow,
  railStatus,
  summarize,
  summaryOf,
  textRow,
  words,
  wordsInRanges,
  wordsInRegions,
  type Cited,
  type Region,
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
/** Regions both placed and drawn, as a filled region is. */
const filled = (regions: Region[]) => ({ drawn: regions, placed: regions });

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
  const row = pdfRow(cited([1]), exact, table, passage, filled([region]));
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
  const row = pdfRow(
    cited([3]),
    exact,
    original,
    passage,
    filled([{ page: 3, left: 0, top: 0, right: 1, bottom: 1 }]),
  );
  expect(row).toMatchObject({
    format: "pdf-scan",
    truth: "found",
    truthPages: [1],
    pageCorrect: false,
    drawnPages: [3],
  });
  // It counts in the rail's shares, never in the text measures.
  const text = pdfRow(
    cited([1], 2),
    exact,
    original,
    passage,
    filled([{ page: 1, left: 0, top: 0.2, right: 1, bottom: 0.21 }]),
  );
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
    filled([]),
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

test("every placement the rail can show is read, in both languages", () => {
  // The labels `Placement` in the citation rail shows, read from its source as the reader ships it.
  const rail = readFileSync(
    join(import.meta.dirname, "../../src/features/documents/citation-rail.tsx"),
    "utf8",
  );
  const placement = rail.slice(rail.indexOf("function Placement("));
  const shown = [...placement.matchAll(/ui\("([^"]+)"\)/g)].map((match) => match[1]!);
  expect(shown).toEqual(
    expect.arrayContaining(["Đã đánh dấu", "Gần đúng", "Chưa xem", "Chưa định vị được từ"]),
  );
  for (const label of shown) {
    expect(Object.keys(RAIL_LABELS)).toContain(label);
    // The English catalog's words say the same.
    expect(railStatus(vietnameseUi[label]!)).toBe(railStatus(label));
  }
  // Not viewed and still searching are waited out, never counted as a placement.
  expect(railStatus("Chưa xem")).toBe("pending");
  expect(railStatus("Not viewed yet")).toBe("pending");
  expect(railStatus("Gần đúng")).toBe("approximate");
  expect(railStatus("Chỉ khoanh đoạn")).toBe("outlined");
});

test("a hidden region is placed but not drawn; a filled or outlined one, the lit sentences and the marks are drawn", async ({
  page: browser,
}) => {
  // A 600 × 800 page as main's reader draws it: a filled region, one hidden (an unseen placeholder: its page's text
  // still being read, or its question located there and its sentences lit instead), one outlined, and the sentences
  // lit for the question.
  await browser.setContent(
    [
      '<div role="dialog" style="margin:0">',
      '<figure data-slot="pdf-page" data-page="4" style="margin:0">',
      '<div style="position:relative;width:600px;height:800px">',
      '<span data-slot="pdf-citation-box" style="position:absolute;left:60px;top:80px;width:300px;height:40px"></span>',
      '<span data-slot="pdf-citation-box" data-variant="hidden" style="position:absolute;left:0;top:400px;width:600px;height:80px"></span>',
      '<span data-slot="pdf-citation-box" data-variant="outline" style="position:absolute;left:300px;top:720px;width:150px;height:40px"></span>',
      '<span data-slot="pdf-citation-focus" style="position:absolute;left:60px;top:400px;width:240px;height:40px"></span>',
      // A match that runs past the lit sentence's end: its mark lies outside every lit sentence.
      '<span data-slot="pdf-citation-mark" data-whole="true" style="position:absolute;left:300px;top:400px;width:60px;height:40px"></span>',
      "</div></figure></div>",
    ].join(""),
  );
  const regions = await browser.locator('[role="dialog"]').evaluate(pdfRegionsIn);
  const filledBox = { page: 4, left: 0.1, top: 0.1, right: 0.6, bottom: 0.15 };
  const hiddenBox = { page: 4, left: 0, top: 0.5, right: 1, bottom: 0.6 };
  const outlinedBox = { page: 4, left: 0.5, top: 0.9, right: 0.75, bottom: 0.95 };
  const litSentence = { page: 4, left: 0.1, top: 0.5, right: 0.5, bottom: 0.55 };
  const markPast = { page: 4, left: 0.5, top: 0.5, right: 0.6, bottom: 0.55 };
  expect(regions.drawn).toEqual([filledBox, outlinedBox, litSentence, markPast]);
  expect(regions.placed).toEqual([filledBox, hiddenBox, outlinedBox]);
});

test("a citation whose only region is hidden is placed but nothing of it is drawn", async ({
  page: browser,
}) => {
  // Its page's text is still being read: the region is there, unseen, and nothing else is drawn.
  await browser.setContent(
    [
      '<div role="dialog" style="margin:0">',
      '<figure data-slot="pdf-page" data-page="1" style="margin:0">',
      '<div style="position:relative;width:600px;height:800px">',
      '<span data-slot="pdf-citation-box" data-variant="hidden" style="position:absolute;left:0;top:160px;width:600px;height:8px"></span>',
      "</div></figure></div>",
    ].join(""),
  );
  const regions = await browser.locator('[role="dialog"]').evaluate(pdfRegionsIn);
  const row = pdfRow(
    cited([1]),
    exact,
    original,
    "Tỷ lệ chi trả cổ tức là năm phần trăm bằng tiền mặt",
    regions,
  );
  expect(row).toMatchObject({
    drawnPages: [],
    placedPages: [1],
    truth: "found",
    pageCorrect: false,
    recall: 0,
  });
  expect(row.precision).toBeUndefined();
  expect(summarize([row])).toMatchObject({ drawn: 0, recall: { n: 1, mean: 0 } });
});

test("a text original's passage and outline highlights count as painted", async ({
  page: browser,
}) => {
  await browser.setContent(
    [
      '<div role="dialog">',
      '<article><p id="one">Điều 1. Phạm vi điều chỉnh của quy chế.</p>',
      '<p id="two">Điều 2. Đối tượng áp dụng là người lao động.</p></article>',
      "</div>",
    ].join(""),
  );
  await browser.evaluate(() => {
    const range = (id: string) => {
      const found = document.createRange();
      found.selectNodeContents(document.getElementById(id)!);
      return found;
    };
    // Without a question the reader paints the passage; with one that holds none of it, it outlines the passage.
    CSS.highlights.set("memoryos-citation-passage", new Highlight(range("one")));
    CSS.highlights.set("memoryos-citation-outline", new Highlight(range("two")));
  });
  const rendered = await browser.locator('[role="dialog"]').evaluate(paintedTextIn);
  expect(rendered.painted.map(([start, end]) => rendered.raw.slice(start, end))).toEqual([
    "Điều 1. Phạm vi điều chỉnh của quy chế.",
    "Điều 2. Đối tượng áp dụng là người lao động.",
  ]);
});

test("the rail's newer placements are their own shares, and a file shown in its passages reports the rail alone", () => {
  const rows = [
    {
      ...railRow(
        cited([1]),
        { confidence: "unmatched", label: "Chưa định vị được từ" },
        "pdf-text",
      ),
      drawnPages: [1],
      truth: "found" as const,
      pageCorrect: true,
      recall: 1,
    },
    {
      ...railRow(cited([1], 2), { confidence: "outlined", label: "Chỉ khoanh đoạn" }, "pdf-text"),
      drawnPages: [1],
      truth: "found" as const,
      pageCorrect: true,
      recall: 1,
    },
    {
      ...railRow(cited([], 3), exact, "download-only"),
      truth: "found" as const,
      pageCorrect: true,
      recall: 1,
    },
  ];
  // The passages-only file's drawing is not read, so it is not in the drawn share's denominator.
  expect(summarize(rows).drawn).toBe(1);
  expect(summarize(rows)).toMatchObject({
    citations: 3,
    unmatched: 1 / 3,
    outlined: 1 / 3,
    exact: 1 / 3,
    none: 0,
    withTruth: 2,
  });
});

test("each word of a text item is placed on its own, so a lit sentence covers only its own words", async ({
  page: browser,
}) => {
  // One pdf.js item holding two sentences on page 3; the question "leave needs approval" lights the second only.
  const line = "Staff get twenty days of leave. Annual leave needs approval.";
  const page3: PdfPage = {
    page: 3,
    width: 600,
    height: 800,
    items: [
      // Upright, 12 units high, its baseline at y 112 from x 60, 480 long (the viewport's y runs down).
      {
        str: line,
        fontFamily: "sans-serif",
        transform: [12, 0, 0, -12, 60, 112],
        advance: 480,
        vertical: false,
        eol: true,
      },
    ],
  };
  const prefixes = await browser.evaluate(prefixWidthsIn, page3.items);
  const original = pageWords(page3, prefixes);
  expect(original.map((word) => word.text)).toHaveLength(10);
  // The words run left to right across the item, each at its own centre, not all at the item's.
  const xs = original.map((word) => word.x!);
  expect(xs).toEqual([...xs].sort((a, b) => a - b));
  expect(new Set(xs).size).toBe(10);
  // The lit sentence, placed as the reader places a mark: the item's width shared by measured letters.
  const item = page3.items[0]!;
  const whole = prefixes[0]![line.length]!;
  const at = (index: number) => 60 + (prefixes[0]![index]! / whole) * item.advance;
  const start = line.indexOf("Annual");
  const lit = {
    page: 3,
    left: (at(start) - 2) / 600,
    top: (112 - 12 - 2) / 800,
    right: (at(line.length) + 2) / 600,
    bottom: (112 + 2) / 800,
  };
  const row = pdfRow(cited([3]), exact, original, line, {
    drawn: [lit],
    placed: [{ page: 3, left: 0, top: 0, right: 1, bottom: 1 }],
  });
  // The passage is the whole line; the four words lit are its last four.
  expect(row).toMatchObject({ truth: "found", pageCorrect: true, precision: 1 });
  expect(row.recall).toBeCloseTo(4 / 10, 10);
});

/** A one-page PDF of 600 × 800 points, turned by `/Rotate`, with one line of Helvetica at (60, 700). */
function turnedPdf(rotate: number, line: string): Uint8Array {
  const stream = `BT /F1 12 Tf 60 700 Td (${line}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Rotate ${rotate} /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>`,
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let body = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((object, index) => {
    offsets.push(body.length);
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) body += `${String(offset).padStart(10, "0")} 00000 n \n`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(body);
}

test("the words of a page turned by /Rotate 90 lie on the page as displayed, along their turned line", async ({
  page: browser,
}) => {
  const line = "Staff get twenty days of leave. Annual leave needs approval.";
  const pdf = await openPdf(turnedPdf(90, line));
  const page1 = await readPdfPage(pdf, 1);
  // Displayed turned: 800 wide and 600 high, and the line runs down the page.
  expect([page1.width, page1.height]).toEqual([800, 600]);
  const original = pageWords(page1, await browser.evaluate(prefixWidthsIn, page1.items));
  expect(original).toHaveLength(10);
  for (const word of original) {
    expect(word.x).toBeGreaterThanOrEqual(0);
    expect(word.x).toBeLessThanOrEqual(1);
    expect(word.y).toBeGreaterThanOrEqual(0);
    expect(word.y).toBeLessThanOrEqual(1);
  }
  const xs = original.map((word) => word.x!);
  const ys = original.map((word) => word.y!);
  expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(0.02);
  expect(ys).toEqual([...ys].sort((a, b) => a - b));
  // A box over the whole displayed page holds the whole passage.
  const row = pdfRow(
    cited([1]),
    exact,
    original,
    line,
    filled([{ page: 1, left: 0, top: 0, right: 1, bottom: 1 }]),
  );
  expect(row).toMatchObject({ truth: "found", pageCorrect: true, precision: 1, recall: 1 });
  expect(row.unplacedWords).toBeUndefined();
});

test("a vertical item's words run down its vertical axis", async ({ page: browser }) => {
  const page1: PdfPage = {
    page: 1,
    width: 600,
    height: 800,
    items: [
      // Set top to bottom from (300, 100), 12 units wide, 240 long.
      {
        str: "Annual leave needs approval",
        fontFamily: "sans-serif",
        transform: [12, 0, 0, -12, 300, 100],
        advance: 240,
        vertical: true,
        eol: true,
      },
    ],
  };
  const original = pageWords(page1, await browser.evaluate(prefixWidthsIn, page1.items));
  expect(original.map((word) => word.x)).toEqual([0.5, 0.5, 0.5, 0.5]);
  const ys = original.map((word) => word.y!);
  expect(ys).toEqual([...ys].sort((a, b) => a - b));
  expect(ys[0]).toBeGreaterThan(100 / 800);
  expect(ys[3]).toBeLessThan(340 / 800);
});

test("a word split across two items is placed at the centre of its whole extent", async ({
  page: browser,
}) => {
  const page1: PdfPage = {
    page: 1,
    width: 600,
    height: 800,
    items: [
      {
        str: "S",
        fontFamily: "sans-serif",
        transform: [12, 0, 0, -12, 60, 112],
        advance: 8,
        vertical: false,
        eol: false,
      },
      {
        str: "taff get leave.",
        fontFamily: "sans-serif",
        transform: [12, 0, 0, -12, 68, 112],
        advance: 90,
        vertical: false,
        eol: true,
      },
    ],
  };
  const prefixes = await browser.evaluate(prefixWidthsIn, page1.items);
  const original = pageWords(page1, prefixes);
  expect(original.map((word) => word.text)).toEqual(["staff", "get", "leave"]);
  // "S" starts at 60; "taff" ends where its four letters end in the second item.
  const tail = prefixes[1]!;
  const taffEnd = 68 + (tail[4]! / tail[15]!) * 90;
  expect(original[0]!.x! * 600).toBeCloseTo((60 + taffEnd) / 2, 6);
});

test("a word whose item gives no direction is not placed and not scored", () => {
  const passage = "Annual leave needs approval in writing";
  const page1: PdfPage = {
    page: 1,
    width: 600,
    height: 800,
    items: [
      // A degenerate matrix: no direction to lay its words along.
      {
        str: passage,
        fontFamily: "sans-serif",
        transform: [0, 0, 0, 0, 60, 112],
        advance: 240,
        vertical: false,
        eol: true,
      },
    ],
  };
  const original = pageWords(page1, [[]]);
  expect(original.every((word) => word.x === undefined)).toBe(true);
  const row = pdfRow(
    cited([1]),
    exact,
    original,
    passage,
    filled([{ page: 1, left: 0, top: 0, right: 1, bottom: 1 }]),
  );
  expect(row).toMatchObject({ truth: "found", unplacedWords: 6, recall: 0 });
  expect(summarize([row]).unplacedWords).toBe(6);
});
