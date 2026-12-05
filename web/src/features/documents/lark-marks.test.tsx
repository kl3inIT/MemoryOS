import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { i18n } from "@/i18n/index";
import { layOutPage, openResult, recordHighlights, type Passage } from "@/test/search-reader";

/**
 * A Lark Docx and a Lark Sheet have no file this app can show, so they are read in the passage list. The passages are
 * the Lark readers' and the chunker's own output (`LarkCitationChunksTest`), never written by hand.
 */
type LarkDocument = { title: string; mediaType: string; passages: Passage[] };
const { docx, recordedDocx, sheet } = JSON.parse(
  readFileSync("src/features/documents/lark-fixtures/chunks.json", "utf8"),
) as Record<"docx" | "recordedDocx" | "sheet", LarkDocument>;

let marks: ReturnType<typeof recordHighlights>;
let takeBack: () => void;
beforeEach(async () => {
  await i18n.changeLanguage("vi");
  marks = recordHighlights();
  takeBack = layOutPage();
});
afterEach(() => {
  takeBack();
  vi.unstubAllGlobals();
});

type Expected = {
  kind: "exact" | "partial" | "title" | "none";
  phrases?: string[];
  words?: string[];
  /** What takes the light mark: the sentences holding the words, or the sentence closest in meaning. */
  light?: string[];
  status: string;
};

/** Opens a passage with a question and reads what its badge says, what is drawn and what the rail says of it. */
async function expectMarks(
  document: LarkDocument,
  ordinal: number,
  query: string,
  expected: Expected,
  sentences: string[] = [],
) {
  const reader = openResult({
    ...document,
    sourceTypes: ["LARK"],
    query,
    matched: [ordinal],
    sentences,
  });
  expect(reader.label()).toBe(expected.kind);
  const passage = await screen.findByRole("article", { name: "Đoạn được chọn" });
  await waitFor(() => expect(reader.status()).toBe(expected.status));
  expect(marks.phrases()).toEqual(expected.phrases ?? []);
  expect(marks.words()).toEqual(expected.words ?? []);
  if (expected.light) expect(marks.filled()).toEqual(expected.light);
  else if (!expected.phrases && !expected.words) expect(marks.filled()).toEqual([]);
  // Whatever the label, the passage itself is never filled: only its words or its closest sentence are.
  expect(passage.className).not.toContain("bg-evidence-highlight-surface");
  return { reader, passage };
}

const MARKED = "Đã đánh dấu";
const OUTLINED = "Chỉ khoanh đoạn";
const row = (ordinal: number) => sheet.passages[ordinal]!;

describe("Lark Docx, read in the passage list", () => {
  it.each<[string, number, string, Expected]>([
    [
      "a whole phrase with accents",
      0,
      "người bán",
      { kind: "exact", phrases: ["người bán"], status: MARKED },
    ],
    [
      "some words",
      0,
      "người mua bán lẻ",
      { kind: "partial", words: ["người", "bán"], status: MARKED },
    ],
    [
      "a phrase typed without accents",
      0,
      "nguoi ban",
      { kind: "exact", phrases: ["người bán"], status: MARKED },
    ],
    [
      "some words typed without accents",
      0,
      "nguoi mua ban le",
      // Typed without accents, "ban" reads "Ban Giám đốc" too, as the index's folded analyzer does.
      { kind: "partial", words: ["người", "bán", "Ban"], status: MARKED },
    ],
    [
      "a phrase in capitals",
      0,
      "NGƯỜI BÁN",
      { kind: "exact", phrases: ["người bán"], status: MARKED },
    ],
    [
      "a phrase typed with combining marks",
      0,
      "người bán".normalize("NFD"),
      { kind: "exact", phrases: ["người bán"], status: MARKED },
    ],
    [
      "a phrase the document stores with combining marks",
      0,
      "chi phí quản lý",
      { kind: "exact", phrases: ["Chi phí quản lý".normalize("NFD")], status: MARKED },
    ],
    [
      "a phrase broken over two lines of a paragraph",
      0,
      "nghỉ phép",
      { kind: "exact", phrases: ["nghỉ\nphép"], status: MARKED },
    ],
    [
      "a phrase across two runs of different style",
      0,
      "phải trả người bán ngắn hạn",
      { kind: "exact", phrases: ["phải trả người bán ngắn hạn"], status: MARKED },
    ],
    ["a word of one character", 1, "A", { kind: "exact", phrases: ["A"], status: MARKED }],
    [
      "words of which one has one character",
      1,
      "hạng C",
      { kind: "partial", words: ["Hạng", "hạng"], status: MARKED },
    ],
    ["an amount", 1, "1.234.567", { kind: "exact", phrases: ["1.234.567"], status: MARKED }],
    ["a code", 1, "VI.6", { kind: "exact", phrases: ["VI.6"], status: MARKED }],
    [
      "the title of a mentioned document",
      1,
      "đề nghị tạm ứng",
      { kind: "exact", phrases: ["đề nghị tạm ứng"], status: MARKED },
    ],
    [
      "a value of a table with a header row",
      2,
      "tiền phòng nghỉ",
      { kind: "exact", phrases: ["Tiền phòng nghỉ"], status: MARKED },
    ],
    [
      "a column name of a table with a header row",
      2,
      "khoản chi",
      { kind: "exact", phrases: ["Khoản chi"], status: MARKED },
    ],
    [
      "a row of a table without a header row",
      4,
      "tiền gửi ngân hàng",
      { kind: "exact", phrases: ["Tiền gửi ngân hàng"], status: MARKED },
    ],
    [
      "a row of an embedded sheet",
      8,
      "thuê xe",
      { kind: "exact", phrases: ["Thuê xe"], status: MARKED },
    ],
    [
      "a heading in the text of the passage it opens",
      9,
      "chu kỳ sản xuất",
      { kind: "exact", phrases: ["Chu kỳ sản xuất"], status: MARKED },
    ],
    [
      "a heading of two lines in the text of the passage it opens",
      10,
      "thanh toán",
      { kind: "exact", phrases: ["Thanh\ntoán"], status: MARKED },
    ],
  ])("marks %s and nothing else", async (_, ordinal, query, expected) => {
    await expectMarks(docx, ordinal, query, expected);
  });

  it.each<[string, number, string, Expected]>([
    // The document's title heading opens the first passage, so the second is one only the title holds.
    ["only the document's title holds", 1, "nội bộ", { kind: "title", status: OUTLINED }],
    // A table under a heading is a passage the heading does not open: the heading is in its header only.
    ["only the heading above holds", 2, "công tác phí", { kind: "none", status: OUTLINED }],
    [
      "only a heading of two lines above holds",
      11,
      "thanh toán",
      { kind: "none", status: OUTLINED },
    ],
    ["only its meaning holds", 0, "nhà cung cấp", { kind: "none", status: OUTLINED }],
    ["another amount holds inside it", 4, "063.864", { kind: "none", status: OUTLINED }],
    ["a longer code holds inside it", 1, "VI.61", { kind: "none", status: OUTLINED }],
    ["a longer word holds inside it", 1, "hạn", { kind: "none", status: OUTLINED }],
    [
      "an accented question reads as another word",
      0,
      "người bạn",
      { kind: "partial", words: ["người"], status: MARKED },
    ],
  ])(
    "draws no word the passage does not hold when %s the question",
    async (_, ordinal, query, expected) => {
      await expectMarks(docx, ordinal, query, expected);
    },
  );

  it("marks the sentence closest in meaning and leaves the rest of the passage unfilled", async () => {
    const near = "Công nợ quá hạn báo cáo Ban Giám đốc.";
    await expectMarks(docx, 0, "nhà cung cấp", { kind: "none", light: [near], status: MARKED }, [
      near,
    ]);
    expect(screen.getAllByText("Liên quan về nghĩa").length).toBeGreaterThan(0);
  });

  it("marks the sentence closest in meaning of a passage found by its title", async () => {
    const near = "Mức trần một chuyến là 1.234.567 đồng, theo mục VI.6 của phụ lục.";
    await expectMarks(docx, 1, "nội bộ", { kind: "title", light: [near], status: MARKED }, [near]);
  });

  it("marks the passages a recorded Lark document really reads", async () => {
    await expectMarks(recordedDocx, 5, "khách hàng ngân hàng", {
      kind: "exact",
      phrases: ["khách hàng ngân hàng"],
      light: ["Khu vực Hà Nội tăng mạnh nhất nhờ hợp đồng với hai khách hàng ngân hàng mới."],
      status: MARKED,
    });
  });

  it("judges the label by the passage, whatever the document is called now", async () => {
    const reader = openResult({
      ...docx,
      shownTitle: "Tên mới".normalize("NFD"),
      query: "nội bộ",
      matched: [1],
    });
    expect(reader.label()).toBe("none");
  });
});

describe("Lark Sheet, read in the passage list", () => {
  it.each<[string, number, string, Expected]>([
    [
      "a whole phrase with accents",
      1,
      "tư vấn triển khai",
      { kind: "exact", phrases: ["Tư vấn triển khai"], status: MARKED },
    ],
    [
      "some words",
      1,
      "triển khai phần mềm",
      { kind: "partial", words: ["triển", "khai"], status: MARKED },
    ],
    [
      "a phrase typed without accents",
      1,
      "tu van trien khai",
      { kind: "exact", phrases: ["Tư vấn triển khai"], status: MARKED },
    ],
    [
      "some words typed without accents",
      1,
      "trien khai phan mem",
      { kind: "partial", words: ["triển", "khai"], status: MARKED },
    ],
    ["a phrase in capitals", 1, "TƯ VẤN", { kind: "exact", phrases: ["Tư vấn"], status: MARKED }],
    [
      "a phrase typed with combining marks",
      1,
      "tư vấn".normalize("NFD"),
      { kind: "exact", phrases: ["Tư vấn"], status: MARKED },
    ],
    [
      "a value the sheet stores with combining marks",
      3,
      "bảo trì hệ thống",
      { kind: "exact", phrases: ["Bảo trì hệ thống".normalize("NFD")], status: MARKED },
    ],
    [
      "a phrase inside a longer cell",
      1,
      "yêu cầu của người mua",
      { kind: "exact", phrases: ["yêu cầu của người mua"], status: MARKED },
    ],
    [
      "a cell of linked segments",
      2,
      "xem hợp đồng mẫu",
      { kind: "exact", phrases: ["Xem hợp đồng mẫu"], status: MARKED },
    ],
    ["a cell of one character", 3, "A", { kind: "exact", phrases: ["A"], status: MARKED }],
    ["an amount", 1, "1.234.567", { kind: "exact", phrases: ["1.234.567"], status: MARKED }],
    [
      "an amount the sheet stores as a number",
      2,
      "6500000",
      { kind: "exact", phrases: ["6500000"], status: MARKED },
    ],
    ["a code", 1, "VI.6", { kind: "exact", phrases: ["VI.6"], status: MARKED }],
    [
      "the column names' own row",
      0,
      "mã số",
      { kind: "exact", phrases: ["Mã số"], status: MARKED },
    ],
  ])("marks %s and nothing else", async (_, ordinal, query, expected) => {
    await expectMarks(sheet, ordinal, query, expected);
  });

  it.each<[string, number, string, Expected]>([
    ["only the sheet's title holds", 2, "dịch vụ 2026", { kind: "title", status: OUTLINED }],
    [
      "only the column's name, in another row, holds",
      1,
      "mã số",
      { kind: "none", status: OUTLINED },
    ],
    ["only its meaning holds", 1, "lắp đặt", { kind: "none", status: OUTLINED }],
    ["a longer amount holds inside it", 3, "1.234.567", { kind: "none", status: OUTLINED }],
    ["an amount holds the end of", 1, "234.567", { kind: "none", status: OUTLINED }],
    ["an amount holds the start of", 1, "1.234", { kind: "none", status: OUTLINED }],
    ["a code holds the start of", 2, "VI.71", { kind: "none", status: OUTLINED }],
    [
      "the reader's own name of its first column holds",
      1,
      "Column 1",
      { kind: "none", status: OUTLINED },
    ],
  ])(
    "draws no word the row does not hold when %s the question",
    async (_, ordinal, query, expected) => {
      await expectMarks(sheet, ordinal, query, expected);
    },
  );

  it("marks the cell closest in meaning and leaves the rest of the row unfilled", async () => {
    const near = "[D2] Báo giá theo yêu cầu của người mua";
    await expectMarks(sheet, 1, "lắp đặt", { kind: "none", light: [near], status: MARKED }, [near]);
  });

  it("lights the line that holds the words, not the row", async () => {
    await expectMarks(sheet, 1, "VI.6", {
      kind: "exact",
      phrases: ["VI.6"],
      light: ["[B2] VI.6"],
      status: MARKED,
    });
    expect(row(1).content).toContain("[C2] 1.234.567");
  });
});

describe("a Lark document opened from Search", () => {
  it.each([
    ["lark-docx", "Báo cáo quý.docx"],
    ["lark-docx", "Báo cáo quý.pdf"],
    ["lark-docx", "Ghi chép.md"],
    ["lark-docx", "cau-hinh.json"],
    ["lark-docx", "ghi-chu.txt"],
    ["lark-docx", "Hợp đồng.doc"],
    ["lark-sheet", "Bảng giá.xlsx"],
    ["lark-sheet", "Bảng giá.csv"],
  ])(
    "opens a %s named %s on its passages, not on the viewer of that extension",
    async (type, name) => {
      const document = type === "lark-docx" ? docx : sheet;
      const ordinal = type === "lark-docx" ? 0 : 1;
      const reader = openResult({
        ...document,
        shownTitle: name,
        sourceTypes: ["LARK"],
        query: type === "lark-docx" ? "người bán" : "VI.6",
        matched: [ordinal],
      });
      const passage = await screen.findByRole("article", { name: "Đoạn được chọn" });
      expect(passage).toBeInTheDocument();
      await waitFor(() => expect(reader.status()).toBe(MARKED));
      expect(marks.phrases()).toEqual([type === "lark-docx" ? "người bán" : "VI.6"]);
    },
  );

  it("moves the marks with the passage being read and takes the last ones away", async () => {
    const reader = openResult({ ...docx, query: "người bán VI.6", matched: [0, 1, 9] });
    await screen.findByRole("article", { name: "Đoạn được chọn" });
    await waitFor(() => expect(marks.words()).toEqual(["người", "bán"]));
    expect([reader.status(0), reader.status(1), reader.status(2)]).toEqual([
      MARKED,
      "Chưa xem",
      "Chưa xem",
    ]);

    await userEvent.click(reader.cards()[1]!);
    await waitFor(() => expect(marks.words()).toEqual(["VI.6"]));
    await waitFor(() => expect(reader.status(1)).toBe(MARKED));
    // The first keeps what was found of it.
    expect(reader.status(0)).toBe(MARKED);

    await userEvent.click(reader.cards()[2]!);
    await waitFor(() => expect(reader.status(2)).toBe(OUTLINED));
    expect([marks.words(), marks.phrases(), marks.filled()]).toEqual([[], [], []]);

    await userEvent.click(reader.cards()[0]!);
    await waitFor(() => expect(marks.words()).toEqual(["người", "bán"]));
  });

  it("marks one of two passages read in the same window, whichever is chosen", async () => {
    const reader = openResult({ ...docx, query: "định mức", matched: [0, 1] });
    await screen.findByRole("article", { name: "Đoạn được chọn" });
    await userEvent.click(reader.cards()[1]!);
    await waitFor(() =>
      expect(screen.getByRole("article", { name: "Đoạn được chọn" })).toHaveTextContent("Mức trần"),
    );
    expect(screen.getAllByRole("article", { name: "Đoạn được chọn" })).toHaveLength(1);
  });

  it("takes the marks away while another page of passages is read and brings them back", async () => {
    const many: Passage[] = Array.from({ length: 45 }, (_, ordinal) => ({
      ordinal,
      content: `Title: ${docx.title}\nĐoạn số ${ordinal} của quy chế.`,
      provenanceJson: "null",
    }));
    openResult({ ...docx, passages: many, query: "đoạn số 3", matched: [3] });
    await waitFor(() => expect(marks.phrases()).toEqual(["Đoạn số 3"]));
    await userEvent.click(screen.getByRole("button", { name: "Phần tiếp" }));
    await screen.findByText("Đoạn số 25 của quy chế.");
    expect([marks.phrases(), marks.words(), marks.filled()]).toEqual([[], [], []]);
    await userEvent.click(screen.getByRole("button", { name: "Phần trước" }));
    await waitFor(() => expect(marks.phrases()).toEqual(["Đoạn số 3"]));
  });

  it("marks a passage merged from several paragraphs in each paragraph that holds a word", async () => {
    await expectMarks(docx, 0, "phép quản lý", {
      kind: "partial",
      words: ["phép", "quản".normalize("NFD"), "lý".normalize("NFD")],
      status: MARKED,
    });
  });

  it("takes its marks away when the reader closes", async () => {
    const { dialog } = openResult({ ...docx, query: "người bán", matched: [0] });
    await waitFor(() => expect(marks.phrases()).toEqual(["người bán"]));
    const { cleanup } = await import("@testing-library/react");
    cleanup();
    expect(dialog.isConnected).toBe(false);
    expect([marks.phrases(), marks.filled()]).toEqual([[], []]);
  });

  it("says nothing is marked when the passages cannot be read", async () => {
    const reader = openResult({ ...docx, passages: [], query: "người bán", matched: [0] });
    await waitFor(() => expect(within(reader.dialog).queryByRole("article")).toBeNull());
    await waitFor(() => expect(reader.status()).toBe("Không tìm thấy"));
    expect(marks.phrases()).toEqual([]);
  });

  it("offers the stored snapshot's download behind the passages", async () => {
    const reader = openResult({ ...docx, query: "người bán", matched: [0] });
    await screen.findByRole("article", { name: "Đoạn được chọn" });
    expect(within(reader.dialog).getByRole("button", { name: "Tệp gốc" })).toBeInTheDocument();
  });
});
