import { describe, expect, it } from "vitest";
import {
  locatePdfPassage,
  markPdfPage,
  markPdfRegions,
  placeTextItems,
  type Rect,
} from "./pdf-text-marks";

// A Letter page as displayed at scale 1: y grows downwards from the top of the page.
const VIEWPORT = [1, 0, 0, -1, 0, 792];
const STYLES = { F1: { fontFamily: "serif", ascent: 0.8 } };
const item = (str: string, x: number, baseline: number, hasEOL = true) => ({
  str,
  transform: [12, 0, 0, 12, x, baseline],
  // One unit of width a character, as the measure below counts them.
  width: str.length * 6,
  height: 12,
  fontName: "F1",
  hasEOL,
});
const items = [
  item("Điều 4. Nghỉ phép năm", 72, 700),
  item("Người lao động làm việc đủ 12 tháng được nghỉ", 72, 680, false),
  item(" phép", 72 + 45 * 6, 680),
  item("năm 12 ngày. Thời gian thử việc không tính.", 72, 666),
  item("Điều 5. Vắng mặt có lý do", 72, 600),
];
const page = { items: placeTextItems(items, STYLES, VIEWPORT), width: 612, height: 792 };
const byCharacters = (text: string) => text.length;
const question = (phrase: string) => ({ phrase, words: phrase.split(" ") });
/** The region a block's box covers on the page, at scale 1. */
const box = (top: number, bottom: number): Rect => ({
  left: 70,
  top: 792 - top,
  width: 400,
  height: top - bottom,
});
const heading = box(712, 698);
const paragraph = box(692, 662);

describe("placeTextItems", () => {
  it("places a run from its baseline up by the font's ascent, as the page is displayed", () => {
    expect(page.items[0]).toMatchObject({
      str: "Điều 4. Nghỉ phép năm",
      left: 72,
      top: 792 - 700 - 12 * 0.8,
      height: 12,
      width: 21 * 6,
      eol: true,
    });
  });

  it("leaves out empty runs, marked content and runs that are not upright", () => {
    const placed = placeTextItems(
      [
        { type: "beginMarkedContent" },
        { ...item("", 0, 0), hasEOL: true },
        { ...item("Nghiêng", 72, 500), transform: [8.5, 8.5, -8.5, 8.5, 72, 500] },
      ],
      STYLES,
      VIEWPORT,
    );
    expect(placed).toEqual([]);
  });
});

describe("markPdfRegions", () => {
  it("marks the whole question inside the region and its sentence across the lines it wraps", () => {
    const found = markPdfRegions(page, [paragraph], 1, question("nghỉ phép"), byCharacters);
    // The phrase is split across two runs of one line: one rectangle covers both.
    expect(found?.marks).toHaveLength(1);
    expect(found?.marks[0]).toMatchObject({ whole: true });
    const [mark] = found?.marks ?? [];
    expect(mark?.left).toBeCloseTo(72 + 41 * 6 - 1);
    expect(mark?.width).toBeCloseTo("nghỉ phép".length * 6 + 2);
    // "Người … nghỉ phép" on one line, "năm 12 ngày." on the next; the sentence after it is left out.
    expect(found?.focus).toHaveLength(2);
    expect(found?.focus[1]?.width).toBeCloseTo(12 * 6 + 4);
  });

  it("never runs a sentence from one recorded block into the next", () => {
    const found = markPdfRegions(
      page,
      [heading, paragraph],
      1,
      question("nghỉ phép"),
      byCharacters,
    );
    expect(found?.marks).toHaveLength(2);
    // The heading's sentence stops at its own block: it does not reach into the paragraph.
    expect(found?.focus[0]?.top).toBeCloseTo(792 - 700 - 9.6 - 2);
    expect(found?.focus[0]?.height).toBeCloseTo(12 + 4);
  });

  it("scales the text onto the rendering", () => {
    const scaled = (rect: Rect) => ({
      left: rect.left * 2,
      top: rect.top * 2,
      width: rect.width * 2,
      height: rect.height * 2,
    });
    const found = markPdfRegions(page, [scaled(paragraph)], 2, question("nghỉ phép"), byCharacters);
    expect(found?.marks[0]?.left).toBeCloseTo((72 + 41 * 6) * 2 - 1);
  });

  it("marks the question's words alone when the region does not hold it", () => {
    // "làm việc", then "phép", "thử" and "việc" again; none of them is the whole question.
    const found = markPdfRegions(page, [paragraph], 1, question("thử việc phép"), byCharacters);
    expect(found?.marks.map((mark) => mark.whole)).toEqual([false, false, false, false]);
  });

  it("finds nothing to mark in a match found by meaning, and nothing at all on a scan", () => {
    expect(markPdfRegions(page, [paragraph], 1, question("vắng mặt"), byCharacters)).toEqual({
      focus: [],
      marks: [],
    });
    expect(markPdfRegions(page, [box(300, 200)], 1, question("nghỉ phép"), byCharacters)).toBe(
      undefined,
    );
  });
});

describe("locatePdfPassage", () => {
  it("draws a verified sentence as its own characters, and nothing where its text is not there once (#1006)", () => {
    // The sentence ends mid-line: only its characters are drawn, not the line or the block it sits in.
    const sentence = locatePdfPassage(
      [{ ...page, page: 4 }],
      "năm 12 ngày.",
      undefined,
      byCharacters,
      true,
    );
    expect(sentence).toHaveLength(1);
    expect(sentence?.[0]?.left).toBeCloseTo(72);
    expect(sentence?.[0]?.right).toBeCloseTo(72 + 12 * 6);
    // Twice on the page, it cannot be told apart: an exact place is not claimed and nothing is drawn.
    const twice = {
      ...page,
      items: [...page.items, ...placeTextItems([item("năm 12 ngày.", 72, 560)], STYLES, VIEWPORT)],
    };
    expect(
      locatePdfPassage([{ ...twice, page: 4 }], "năm 12 ngày.", undefined, byCharacters, true),
    ).toBeUndefined();
    // A scan's page has no text of its own: nothing is placed.
    expect(
      locatePdfPassage(
        [{ items: [], width: 612, height: 792, page: 4 }],
        "năm 12 ngày.",
        undefined,
        byCharacters,
        true,
      ),
    ).toBeUndefined();
  });

  it("draws a passage recorded with its page and no region over the lines that hold it", () => {
    const found = locatePdfPassage(
      [{ ...page, page: 4 }],
      "Người lao động làm việc đủ 12 tháng được nghỉ phép\nnăm 12 ngày.",
      undefined,
      byCharacters,
    );
    // One region a line, in the displayed page's own frame; the second line only as far as the passage goes.
    expect(found).toHaveLength(2);
    expect(found?.[0]).toMatchObject({
      page: 4,
      left: 72,
      top: 792 - 680 - 9.6,
      origin: "TOPLEFT",
      frame: { width: 612, height: 792 },
    });
    expect(found?.[0]?.right).toBeCloseTo(72 + 50 * 6);
    expect(found?.[1]?.top).toBeCloseTo(792 - 666 - 9.6);
    expect(found?.[1]?.right).toBeCloseTo(72 + 12 * 6);
  });

  it("follows a passage over a page break onto the next page", () => {
    const next = {
      items: placeTextItems([item("Thời gian nghỉ được trả lương.", 72, 740)], STYLES, VIEWPORT),
      width: 612,
      height: 792,
    };
    const found = locatePdfPassage(
      [
        { ...page, page: 2 },
        { ...next, page: 3 },
      ],
      "Điều 5. Vắng mặt có lý do Thời gian nghỉ được trả lương.",
      undefined,
      byCharacters,
    );
    expect(found?.map((box) => box.page)).toEqual([2, 3]);
  });

  it("draws nothing for a table row whose values the page repeats", () => {
    const table = {
      items: placeTextItems(
        [
          item("Sales", 72, 740),
          item("Name Qty Price Total", 72, 720),
          item("Alice 10 20 200", 72, 700),
          item("Bob 5 6 30", 72, 680),
          item("Alice 10 20 200", 72, 660),
        ],
        STYLES,
        VIEWPORT,
      ),
      width: 612,
      height: 792,
    };
    const row = "Row: Alice\nName: Alice\nQty: 10\nPrice: 20\nTotal: 200";
    expect(locatePdfPassage([{ ...table, page: 1 }], row, "Sales", byCharacters)).toBe(undefined);
    expect(locatePdfPassage([{ ...table, page: 1 }], row, undefined, byCharacters)).toBe(undefined);
    // The row the table holds once is drawn on its own line.
    const bob = locatePdfPassage(
      [{ ...table, page: 1 }],
      "Row: Bob\nName: Bob\nQty: 5\nPrice: 6\nTotal: 30",
      "Sales",
      byCharacters,
    );
    expect(bob).toHaveLength(1);
    expect(bob?.[0]?.top).toBeCloseTo(792 - 680 - 9.6);
  });

  it("draws a table's first row cited with its heading past a column the row leaves empty", () => {
    const table = {
      items: placeTextItems(
        [
          item("Sales", 72, 740),
          item("Name Qty Price Obsolete", 72, 720),
          item("Alice 10 20", 72, 700),
          item("Bob 5 6", 72, 680),
        ],
        STYLES,
        VIEWPORT,
      ),
      width: 612,
      height: 792,
    };
    // The chunker leaves the empty `Obsolete` cell out, so the labels do not read as the header row.
    const found = locatePdfPassage(
      [{ ...table, page: 1 }],
      "Sales\n\nName: Alice\nQty: 10\nPrice: 20",
      "Sales",
      byCharacters,
    );
    expect(found?.map((box) => box.top)).toEqual(
      [740, 720, 700].map((baseline) => expect.closeTo(792 - baseline - 9.6)),
    );
  });

  it("finds nothing for a passage not on the page, nor on a scan", () => {
    const elsewhere = "Phụ cấp lưu trú được tính theo số đêm thực tế.";
    expect(locatePdfPassage([{ ...page, page: 1 }], elsewhere, undefined, byCharacters)).toBe(
      undefined,
    );
    expect(
      locatePdfPassage(
        [{ items: [], width: 612, height: 792, page: 1 }],
        "Điều 4. Nghỉ phép năm",
        undefined,
        byCharacters,
      ),
    ).toBe(undefined);
  });
});

describe("markPdfPage", () => {
  it("finds the question elsewhere on the page when the cited region holds no text", () => {
    // The recorded region lies on a figure; the page's own text still holds the question.
    expect(markPdfRegions(page, [box(300, 200)], 1, question("vắng mặt"), byCharacters)).toBe(
      undefined,
    );
    const found = markPdfPage(page, 1, question("vắng mặt"), byCharacters);
    expect(found?.marks).toHaveLength(1);
    expect(found?.marks[0]).toMatchObject({ whole: true });
    expect(found?.marks[0]?.top).toBeCloseTo(792 - 600 - 9.6 - 1);
  });

  it("finds nothing on a page whose text holds none of the question, and nothing on a scan", () => {
    expect(markPdfPage(page, 1, question("bảo hiểm"), byCharacters)).toEqual({
      focus: [],
      marks: [],
    });
    expect(
      markPdfPage({ items: [], width: 612, height: 792 }, 1, question("nghỉ phép"), byCharacters),
    ).toBe(undefined);
  });
});

describe("a table's cited region", () => {
  // Three columns far apart: a table, whose rows end no sentence.
  const row = (cells: readonly string[], baseline: number) =>
    cells.map((cell, index) => item(cell, 72 + index * 160, baseline, index === cells.length - 1));
  const table = {
    items: placeTextItems(
      [
        ...row(["Hạng mục", "Đơn vị", "Số tiền"], 500),
        ...row(["Phụ cấp ăn trưa", "VNĐ/tháng", "730.000"], 486),
        ...row(["Phụ cấp xăng xe", "VNĐ/tháng", "500.000"], 472),
      ],
      STYLES,
      VIEWPORT,
    ),
    width: 612,
    height: 792,
  };
  const whole: Rect = { left: 60, top: 792 - 512, width: 480, height: 48 };

  it("narrows the sentence to the row that holds the question, not the whole table", () => {
    const found = markPdfRegions(table, [whole], 1, question("ăn trưa"), byCharacters);
    expect(found?.marks).toHaveLength(1);
    // Every rectangle of the focus lies on the second row only.
    const rowTop = 792 - 486 - 9.6;
    expect(found?.focus.length).toBeGreaterThan(0);
    for (const rect of found?.focus ?? []) expect(rect.top).toBeCloseTo(rowTop - 2);
  });
});
