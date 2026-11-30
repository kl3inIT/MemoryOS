import { expect, test } from "@playwright/test";
import {
  coverage,
  locateTruth,
  passageBody,
  summarize,
  words,
  wordsInRanges,
  wordsInRegions,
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
