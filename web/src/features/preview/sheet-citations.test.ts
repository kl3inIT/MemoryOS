import { describe, expect, it } from "vitest";
import { parseCsv } from "@/features/preview/content/preview-kind";
import {
  placeCsvCitations,
  placeSheetCitations,
  renderedRows,
  sheetStatus,
} from "./sheet-citations";

const sheets = [
  { name: "Tổng hợp", csv: "Khu vực,Doanh thu\nHà Nội,120\nĐà Nẵng,80\n", truncated: false },
  { name: "Chi tiết", csv: "Mã,Giá\nA1,10\n", truncated: false },
];

const rendered = renderedRows(sheets.map((sheet) => parseCsv(sheet.csv)));

describe("placeSheetCitations", () => {
  it("counts the body rows each sheet renders", () => {
    expect(rendered).toEqual([2, 1]);
  });

  it("places a citation on the sheet and row the extraction recorded", () => {
    expect(
      placeSheetCitations(sheets, rendered, [
        { sheet: "Chi tiết", row: 1 },
        { sheet: "Tổng hợp", row: 2 },
      ]),
    ).toEqual([
      { sheetIndex: 1, row: 1 },
      { sheetIndex: 0, row: 2 },
    ]);
  });

  it("places nothing it cannot point at, so no citation is drawn on the wrong row", () => {
    expect(
      placeSheetCitations(sheets, rendered, [
        undefined,
        { sheet: "Đã xóa", row: 1 },
        // The header line is not a cited row, and a row past the preview was never rendered.
        { sheet: "Tổng hợp", row: 0 },
        { sheet: "Tổng hợp", row: 3 },
        { row: 1 },
      ]),
    ).toEqual([undefined, undefined, undefined, undefined, undefined]);
  });
});

describe("placeCsvCitations", () => {
  const rows = [
    ["Khu vực", "Doanh thu", "Ghi chú"],
    ["Hà Nội", "120", ""],
    ["Đà Nẵng", "80", "Kho,\nmới mở"],
    ["Cần Thơ", "45", ""],
    ["Cần Thơ", "45", ""],
  ];

  it("places a passage on the one row that holds its values in their columns", () => {
    expect(placeCsvCitations(rows, ["Column 1: Hà Nội\nColumn 2: 120"])).toEqual([1]);
    // A cell of several lines goes on until the next column.
    expect(
      placeCsvCitations(rows, ["Column 1: Đà Nẵng\nColumn 2: 80\nColumn 3: Kho,\nmới mở"]),
    ).toEqual([2]);
  });

  it("places merged rows on the first of them", () => {
    expect(
      placeCsvCitations(rows, ["Column 1: Hà Nội\nColumn 2: 120\nColumn 1: Đà Nẵng\nColumn 2: 80"]),
    ).toEqual([1]);
  });

  it("leaves out a passage two rows hold, one no row holds, the header and one without columns", () => {
    expect(
      placeCsvCitations(rows, [
        "Column 1: Cần Thơ\nColumn 2: 45",
        "Column 2: Hà Nội",
        "Column 1: Khu vực\nColumn 2: Doanh thu",
        "Hà Nội 120",
        "",
      ]),
    ).toEqual([undefined, undefined, undefined, undefined, undefined]);
  });
});

describe("sheetStatus", () => {
  const rows = [
    ["Mặt hàng", "Đơn giá"],
    ["Xi măng", "1.234.567"],
  ];
  const ask = (phrase: string) => ({ phrase, words: phrase.split(" ") });

  it("says a row is marked only when the question is in its cells or in its column names", () => {
    expect(sheetStatus(rows, 1, ask("xi măng"), "exact")).toBe("exact");
    expect(sheetStatus(rows, 1, ask("đơn giá"), "exact")).toBe("exact");
    expect(sheetStatus(rows, 1, ask("thép cuộn"), "partial")).toBe("unmatched");
    expect(sheetStatus(rows, 1, ask("đơn giá"), "title")).toBe("outlined");
    expect(sheetStatus(rows, 1, ask("thép cuộn"), "none")).toBe("outlined");
  });

  it("says a placed row is marked when no question was asked, and an unplaced one is not found", () => {
    expect(sheetStatus(rows, 1, undefined, undefined)).toBe("exact");
    expect(sheetStatus(rows, undefined, ask("xi măng"), "exact")).toBe("none");
  });
});
