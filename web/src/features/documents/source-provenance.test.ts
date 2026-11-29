// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { matchingProvenance, readSourceLocation, textPagesOf } from "./source-provenance";

describe("matchingProvenance", () => {
  const chunks = [
    { ordinal: 8, provenanceJson: "eight" },
    { ordinal: 9, provenanceJson: "nine" },
    { ordinal: 10, provenanceJson: "ten" },
  ];

  it("leads with the chunk that matched, because that is the passage the reader was shown", () => {
    expect(matchingProvenance(chunks, 10)).toEqual(["ten", "eight", "nine"]);
  });

  it("keeps the recorded order when the matching chunk is not among them", () => {
    expect(matchingProvenance(chunks, 42)).toEqual(["eight", "nine", "ten"]);
  });
});

describe("readSourceLocation", () => {
  it("reads Docling pages and boxes, including table rows wrapping block provenance", () => {
    const location = readSourceLocation([
      '[{"page_no":4,"bbox":{"l":10,"t":700,"r":200,"b":650,"coord_origin":"BOTTOMLEFT"},"charspan":[0,9]}]',
      '{"source":[{"page_no":5,"bbox":{"l":1,"t":2,"r":3,"b":4,"coord_origin":"TOPLEFT"}}],"tableRow":2}',
      '[{"page_no":4}]',
    ]);
    expect(location.pages).toEqual([4, 5]);
    expect(location.boxes).toEqual([
      { page: 4, left: 10, top: 700, right: 200, bottom: 650, origin: "BOTTOMLEFT" },
      { page: 5, left: 1, top: 2, right: 3, bottom: 4, origin: "TOPLEFT" },
    ]);
    expect(location.table).toBe(true);
    expect(readSourceLocation(['[{"page_no":4}]']).table).toBe(false);
  });

  it("draws a cited table once however many of its rows record it", () => {
    // Every row of a Docling table wraps that table's own box, so a cited table of 40 rows records the
    // same region 40 times. Drawing each one stacks 40 translucent highlights until the page reads as a
    // solid block instead of as the document it is pointing at.
    const row = (n: number) =>
      `{"source":[{"page_no":1,"bbox":{"l":10,"t":700,"r":500,"b":100,"coord_origin":"BOTTOMLEFT"}}],"tableRow":${n}}`;
    const location = readSourceLocation(Array.from({ length: 40 }, (_, index) => row(index + 1)));

    expect(location.pages).toEqual([1]);
    expect(location.boxes).toHaveLength(1);
    expect(location.table).toBe(true);
  });

  it("keeps the distinct regions a section's passages record", () => {
    const location = readSourceLocation([
      '[{"page_no":1,"bbox":{"l":72,"t":694,"r":341,"b":675,"coord_origin":"BOTTOMLEFT"}}]',
      '[{"page_no":1,"bbox":{"l":72,"t":634,"r":349,"b":615,"coord_origin":"BOTTOMLEFT"}}]',
    ]);

    expect(location.boxes).toHaveLength(2);
  });

  it("marks a table row only when its source records a page", () => {
    const empty = { pages: [], boxes: [], table: false };
    expect(readSourceLocation(['{"tableRow":2}'])).toEqual(empty);
    expect(readSourceLocation(['{"source":[{"page_no":"5"}],"tableRow":2}'])).toEqual(empty);
    expect(readSourceLocation(['{"source":[{"page_no":5}],"tableRow":"2"}'])).toEqual({
      ...empty,
      pages: [5],
    });
  });

  it("reads the sheet row a workbook citation sits on, so the reader can mark that row", () => {
    const location = readSourceLocation([
      '{"source":{"sheetIndex":0,"sheetName":"Sheet1","visibility":"VISIBLE"},"tableRow":226}',
    ]);
    expect(location.sheet).toBe("Sheet1");
    expect(location.row).toBe(226);
    // A row without a sheet belongs to a document table, which is located by its text, not by a row number.
    expect(readSourceLocation(['{"source":[{"page_no":5}],"tableRow":2}']).row).toBeUndefined();
  });

  it("reads a block's outline onto its box, and the box alone when the outline is malformed", () => {
    const outlined = (polygon: string) =>
      `{"page_no":1,"bbox":{"l":100,"t":100,"r":700,"b":400,"coord_origin":"TOPLEFT","frame_width":1000,"frame_height":800,"polygon":${polygon}}}`;
    expect(
      readSourceLocation([outlined("[[100,340],[650,100],[700,160],[150,400]]")]).boxes,
    ).toEqual([
      {
        page: 1,
        left: 100,
        top: 100,
        right: 700,
        bottom: 400,
        origin: "TOPLEFT",
        frame: { width: 1000, height: 800 },
        outline: [
          [100, 340],
          [650, 100],
          [700, 160],
          [150, 400],
        ],
      },
    ]);
    for (const broken of [
      "[[100,340],[650,100]]",
      '[[100,340],[650,"100"],[700,160]]',
      '"x"',
      "[[1,2,3],[4,5],[6,7]]",
    ]) {
      const [only] = readSourceLocation([outlined(broken)]).boxes;
      expect(only?.outline, broken).toBeUndefined();
      expect(only?.frame, broken).toEqual({ width: 1000, height: 800 });
    }
  });

  it("reads the frame a box is measured in, and no box when the frame is unusable", () => {
    const framed = (frame: string, origin = "TOPLEFT") =>
      `{"page_no":1,"bbox":{"l":158,"t":286,"r":1520,"b":876,"coord_origin":"${origin}"${frame}}}`;
    expect(readSourceLocation([framed(',"frame_width":1685,"frame_height":1191')]).boxes).toEqual([
      {
        page: 1,
        left: 158,
        top: 286,
        right: 1520,
        bottom: 876,
        origin: "TOPLEFT",
        frame: { width: 1685, height: 1191 },
      },
    ]);
    // Half a frame, a frame without a size, or a framed box from the bottom left is not a user-space box.
    for (const broken of [
      framed(',"frame_width":1685'),
      framed(',"frame_width":0,"frame_height":1191'),
      framed(',"frame_width":"1685","frame_height":1191'),
      framed(',"frame_width":1685,"frame_height":1191', "BOTTOMLEFT"),
    ]) {
      const location = readSourceLocation([broken]);
      expect(location.boxes).toEqual([]);
      expect(location.pages).toEqual([1]);
    }
  });

  it("reads spreadsheet sheet names and ignores malformed or unrelated provenance", () => {
    const location = readSourceLocation([
      "not json",
      '{"sheetIndex":1,"sheetName":" Doanh thu "}',
      '{"tabId":"t.0","section":"body","startIndex":1}',
      '[{"page_no":-1},{"page_no":"2"},{"page_no":3,"bbox":{"l":"x"}}]',
    ]);
    expect(location).toEqual({ pages: [3], sheet: "Doanh thu", boxes: [], table: false });
  });
});

describe("textPagesOf", () => {
  it("names the pages of a passage recorded without a region, and none for a region or no page", () => {
    const box = '{"page_no":2,"bbox":{"l":72,"t":700,"r":523,"b":664,"coord_origin":"BOTTOMLEFT"}}';
    expect(textPagesOf(readSourceLocation(['[{"page_no":3},{"page_no":4}]']))).toEqual([3, 4]);
    expect(textPagesOf(readSourceLocation([box]))).toBe(undefined);
    // A Tika fallback records no page: there is nowhere to look, and reindexing is its fix.
    expect(textPagesOf(readSourceLocation(["null"]))).toBe(undefined);
  });
});
