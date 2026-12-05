import { describe, expect, it } from "vitest";
import type { PdfHighlight, PlacedOutline } from "@/features/preview/geometry/pdf-pages";
import {
  bandTones,
  lineMarks,
  linesInBox,
  markedLinesOf,
  markShares,
  narrowRegion,
  readAccents,
  passageRows,
  slab,
  wordCount,
  type ScanLine,
} from "./scan-line-marks";

const picture = { width: 1000, height: 800 };

/** A line of a picture, left to right at `y`, 40 px tall. */
function line(text: string, y: number, left = 110, right = 890): ScanLine {
  return {
    page: 1,
    text,
    origin: "TOPLEFT",
    frame: picture,
    points: [
      [left, y],
      [right, y],
      [right, y + 40],
      [left, y + 40],
    ],
  };
}

const terms = (phrase: string) => ({ phrase, words: phrase.split(/\s+/) });

describe("lineMarks", () => {
  const lines = [
    line("Điều 5. Nghỉ phép năm", 110),
    line("Người lao động được nghỉ phép năm", 160),
    line("hưởng nguyên lương theo hợp đồng.", 210),
    line("Điều 6. Nghỉ ốm", 260),
  ];

  it("places the whole question in the lines that hold it, not where only its words are", () => {
    expect([...lineMarks(lines, terms("nghỉ phép năm"))]).toEqual([
      [0, [{ start: 8, end: 21, whole: true }]],
      [1, [{ start: 20, end: 33, whole: true }]],
    ]);
  });

  it("splits a phrase broken across two lines into its part in each", () => {
    expect([...lineMarks(lines, terms("phép năm hưởng nguyên lương"))]).toEqual([
      [1, [{ start: 25, end: 33, whole: true }]],
      [2, [{ start: 0, end: 18, whole: true }]],
    ]);
  });

  it("falls back to the question's words, each alone, when the phrase is nowhere", () => {
    expect([...lineMarks(lines, terms("ốm đau"))]).toEqual([
      [3, [{ start: 13, end: 15, whole: false }]],
    ]);
  });

  it("compares a question typed without diacritics with the text's diacritics removed", () => {
    expect([...lineMarks(lines, terms("nghi om"))].map(([index]) => index)).toEqual([3]);
  });

  it("marks nothing without a question or a line", () => {
    expect(lineMarks(lines, undefined).size).toBe(0);
    expect(lineMarks(lines, terms("  ")).size).toBe(0);
    expect(lineMarks([], terms("nghỉ")).size).toBe(0);
  });
});

describe("a line's diacritics", () => {
  /** What a question marks in the lines of a passage, as "line: words"; `*` before the whole question. */
  const marked = (texts: readonly string[], passage: string, question: string) => {
    const read = readAccents(
      texts.map((text, index) => line(text, 110 + index * 50)),
      passage,
    );
    return [...lineMarks(read, terms(question))].flatMap(([index, spans]) =>
      spans.map(
        ({ start, end, whole }) =>
          `${whole ? "*" : ""}${index}: ${texts[index]!.slice(start, end)}`,
      ),
    );
  };

  // A page of a scanned report, where the OCR read some lines with their diacritics and dropped them in others.
  const passage = [
    "Chủ tịch báo cáo về chu kỳ hoạt động, kết quả và bảo hành.",
    "Chu kỳ hoạt động của Công ty thường không quá 12 tháng.",
    "Nguyên tắc thẳng hàng: phải trả người bán ngắn hạn 311.",
    "Ban Giám đốc thông qua. No provision was made; total assets 1.234.567, VI.6.",
  ].join("\n");
  const texts = [
    "Chủ tịch báo cáo về chu kỳ hoạt động, kết quả và bảo hành.",
    "Chu ky hoat dong cua Cong ty thuong khong qua 12 thang.",
    "Nguyen tac thang hang: phai tra nguoi ban ngan han 311.",
    "Ban Giám đốc thông qua. No provision was made;",
    "total assets 1.234.567, VI.6.",
  ];

  it.each([
    ["chủ", ["*0: Chủ"]],
    ["chu", ["*0: Chủ", "*0: chu", "*1: Chu"]],
    ["quả", ["*0: quả"]],
    ["quá", ["*1: qua"]],
    ["thẳng", ["*2: thang"]],
    ["tháng", ["*1: thang"]],
    ["bảo", ["*0: bảo"]],
    ["báo", ["*0: báo"]],
    ["bán", ["*2: ban"]],
  ])("marks %s where the page reads it, not where it reads another word", (question, expected) => {
    expect(marked(texts, passage, question)).toEqual(expected);
  });

  it("marks a whole phrase in a line read without diacritics", () => {
    expect(marked(texts, passage, "phải trả người bán")).toEqual(["*2: phai tra nguoi ban"]);
    expect(marked(texts, passage, "không quá 12 tháng")).toEqual(["*1: khong qua 12 thang"]);
  });

  it("marks a phrase broken over a line read with its diacritics and one read without", () => {
    expect(
      marked(
        ["hai bên được chấp thuận về", "nguyen tac, hai ben ky hop dong."],
        "hai bên được chấp thuận về nguyên tắc, hai bên ký hợp đồng.",
        "về nguyên tắc",
      ),
    ).toEqual(["*0: về", "*1: nguyen tac"]);
  });

  it("keeps the words of a line read with its diacritics as the OCR read them", () => {
    // "Chu" is not "Chủ" in a line whose other words kept theirs, whatever the passage says.
    expect(marked(["Chu tịch báo cáo"], "Chủ tịch báo cáo.", "chủ")).toEqual([]);
  });

  it("reads numbers, codes and English lines as they are", () => {
    expect(marked(texts, passage, "nợ")).toEqual([]);
    expect(marked(texts, passage, "1.234.567")).toEqual(["*4: 1.234.567"]);
    expect(marked(texts, passage, "VI.6")).toEqual(["*4: VI.6"]);
    expect(marked(texts, passage, "total assets")).toEqual(["*4: total assets"]);
    // An English line of the block that the passage does not hold is not read as Vietnamese.
    expect(marked(["No further claims"], "Không có nợ quá hạn.", "nợ")).toEqual([]);
    expect(marked(["311 1.234.567"], passage, "thẳng")).toEqual([]);
  });

  it("leaves a word unread where the passage reads it in two ways and its neighbours do not tell which", () => {
    expect(marked(["ban"], "Người bán và Ban Giám đốc.", "bán")).toEqual([]);
    expect(marked(["nguoi ban"], "Người bán và Ban Giám đốc.", "bán")).toEqual(["*0: ban"]);
  });

  it("keeps the lines as they are without a passage", () => {
    const lines = [line("Phai tra nguoi ban", 110)];
    expect(readAccents(lines, "")).toBe(lines);
  });
});

describe("a scan's lines read against the passage's own text", () => {
  /** What a question marks in the lines of a passage, as "line: words"; `*` before the whole question. */
  const marked = (texts: readonly string[], passage: string, question: string) =>
    [
      ...lineMarks(
        readAccents(
          texts.map((text, index) => line(text, 110 + index * 50)),
          passage,
        ),
        terms(question),
        passage,
      ),
    ]
      .sort(([one], [other]) => one - other)
      .flatMap(([index, spans]) =>
        spans.map(
          ({ start, end, whole }) =>
            `${whole ? "*" : ""}${index}: ${texts[index]!.slice(start, end)}`,
        ),
      );

  // A page of a letter: the layout reading is the passage; the line reading misreads a diacritic in its second line.
  const letter =
    "Trong thời hạn 06 tháng kể từ ngày được chấp thuận về nguyên tắc, đề nghị Công ty hoàn tất hồ sơ.";
  const letterLines = [
    "Trong thời hạn 06 tháng kể từ ngày được chấp thuận về",
    "nguyên tác, đề nghị Công ty hoàn tất hồ sơ.",
  ];

  it("marks a phrase broken over two lines though the OCR misread a diacritic of it", () => {
    expect(marked(letterLines, letter, "về nguyên tắc")).toEqual(["*0: về", "*1: nguyên tác"]);
    expect(marked(letterLines, letter, "nguyên tắc")).toEqual(["*1: nguyên tác"]);
    expect(marked(letterLines, letter, "tắc nghẽn")).toEqual(["1: tác"]);
  });

  it("does not mark the word the OCR misread a word as", () => {
    expect(marked(letterLines, letter, "tác")).toEqual([]);
    expect(marked(letterLines, letter, "công tác")).toEqual(["1: Công"]);
  });

  const statement = [
    "Chủ tịch báo cáo về chu kỳ hoạt động và kết quả kinh doanh.",
    "Chu kỳ hoạt động của Công ty thường không quá 12 tháng.",
    "Nguyên tắc thẳng hàng áp dụng cho mọi khoản nợ phải trả.",
  ].join("\n");
  // Every word of a pair is misread as the other: "Chú" for "Chủ", "kết quá" for "kết quả", "thắng" for "thẳng".
  const misread = [
    "Chú tịch báo cáo về chủ kỳ hoạt động và kết quá kinh doanh.",
    "Chủ kỳ hoạt động của Công ty thường không quả 12 thẳng.",
    "Nguyên tắc tháng hàng áp dụng cho mọi khoản nợ phải trả.",
  ];
  it.each([
    ["chủ", ["*0: Chú"]],
    ["chu", ["*0: Chú", "*0: chủ", "*1: Chủ"]],
    ["chu kỳ", ["*0: chủ kỳ", "*1: Chủ kỳ"]],
    ["quả", ["*0: quá"]],
    ["quá", ["*1: quả"]],
    ["thẳng", ["*2: tháng"]],
    ["tháng", ["*1: thẳng"]],
  ])("marks %s where the passage holds it, whatever the OCR read there", (question, expected) => {
    expect(marked(misread, statement, question)).toEqual(expected);
  });

  it("marks a whole sentence one word of which the OCR misread by a letter or two", () => {
    const sentence = "Chu kỳ hoạt động của Công ty thường không quá 12 tháng";
    expect(
      marked(["Chu kỳ hoạt động của Công ty thuờnq không quá 12 tháng."], `${sentence}.`, sentence),
    ).toEqual(["*0: Chu kỳ hoạt động của Công ty thuờnq không quá 12 tháng"]);
    // Another word altogether is not a misreading: its line is marked around it, and it is not the passage's word.
    expect(
      marked(["Chu kỳ hoạt động của Công ty ABCXYZ không quá 12 tháng."], `${sentence}.`, "thường"),
    ).toEqual([]);
  });

  it("marks a phrase in a line that lost every diacritic", () => {
    expect(
      marked(
        ["Trong thoi han 06 thang ke tu ngay duoc chap thuan ve", "nguyen tac, de nghi Cong ty."],
        "Trong thời hạn 06 tháng kể từ ngày được chấp thuận về nguyên tắc, đề nghị Công ty.",
        "về nguyên tắc",
      ),
    ).toEqual(["*0: ve", "*1: nguyen tac"]);
  });

  it("follows the passage over a word the OCR added or left out", () => {
    expect(
      marked(
        ["kể từ ngày được chấp thuận về các nguyên", "tác, đề nghị Công ty hoàn tất hồ sơ."],
        letter,
        "về nguyên tắc",
      ),
    ).toEqual(["*0: về các nguyên", "*1: tác"]);
    expect(
      marked(
        ["kể từ ngày được chấp thuận về tác,", "đề nghị Công ty hoàn tất hồ sơ."],
        letter,
        "về nguyên tắc",
      ),
    ).toEqual(["*0: về tác"]);
  });

  it("follows a passage of several blocks over two pages", () => {
    const passage = [
      "1. Căn cứ pháp lý",
      "Hai bên thống nhất các nội dung được chấp thuận về",
      "nguyên tắc như sau, và chịu trách nhiệm trước pháp luật.",
    ].join("\n\n");
    const texts = [
      "1. Căn cứ pháp lý",
      "Hai bên thông nhất các nội dung được chấp thuận vê",
      "nguyên tác như sau, và chịu trách nhiệm",
      "trước pháp luật.",
    ];
    expect(marked(texts, passage, "về nguyên tắc")).toEqual(["*1: vê", "*2: nguyên tác"]);
    const pages = texts.map((text, index) => ({
      ...line(text, 110 + (index % 2) * 50),
      page: index < 2 ? 1 : 2,
    }));
    expect([...lineMarks(pages, terms("thống nhất"), passage).keys()]).toEqual([1]);
  });

  it("marks each of two passages that read the same, and neither by the other's reading", () => {
    const once = "Giá trị hợp đồng được hai bên xác định theo nguyên tắc thị trường.";
    const heard = "Giá trị hợp đồng được hai bên xác định theo nguyên tác thị trường.";
    // Both are in the passage: each line is its own.
    expect(marked([heard, heard], `${once}\n\n${once}`, "nguyên tắc")).toEqual([
      "*0: nguyên tác",
      "*1: nguyên tác",
    ]);
    // One is: the other line is compared as the OCR read it.
    expect(marked([once, heard], once, "nguyên tắc")).toEqual(["*0: nguyên tắc"]);
  });

  it("reads a scanned table's row by its long cell, and its short cells as the OCR read them", () => {
    const rows = [
      "Row: Giá trị hao mòn lũy kế",
      "TÀI SẢN: Giá trị hao mòn lũy kế",
      "Mã số: 229",
      "Số cuối năm: (120.000.000)",
      "",
      "TÀI SẢN: Nguyên giá",
      "Mã số: 228",
      "Số cuối năm: 799.759.838",
    ].join("\n");
    const texts = [
      "TÀI SẢN Mã số Số cuối năm",
      "Giá trị hao mòn luỹ kê 229 (120.000.000)",
      "Nguyên giá 228 799.759.838",
    ];
    expect(marked(texts, rows, "lũy kế")).toEqual(["*1: luỹ kê"]);
    expect(marked(texts, rows, "nguyên giá")).toEqual(["*2: Nguyên giá"]);
    expect(marked(texts, rows, "số cuối năm")).toEqual(["*0: Số cuối năm"]);
    expect(marked(texts, rows, "799.759.838")).toEqual(["*2: 799.759.838"]);
    // Two words alone do not place a misread cell.
    expect(marked(["Nguyên giả 228"], rows, "nguyên giá")).toEqual(["0: Nguyên"]);
  });

  it("compares a line the passage does not read with its diacritics, and guesses nothing", () => {
    // A block longer than its passage carries lines of its other parts.
    const texts = [...letterLines, "Phụ lục kèm theo: quy tác ứng xử và nguyên tắc chung."];
    expect(marked(texts, letter, "nguyên tắc")).toEqual(["*1: nguyên tác", "*2: nguyên tắc"]);
    expect(marked(["quy tác"], "Quy tắc.", "quy tắc")).toEqual(["0: quy"]);
    // A number is never a misreading of another.
    expect(
      marked(
        ["Tổng cộng tài sản của Công ty là 1.234.568 đồng."],
        "Tổng cộng tài sản của Công ty là 1.234.567 đồng.",
        "1.234.567",
      ),
    ).toEqual([]);
  });
});

describe("markShares", () => {
  const text = "trên bản scan: đoạn văn thẳng, dòng chữ";
  const question = [{ start: 15, end: 29, whole: true }];

  it("takes the question from the start of its first word to the end of its last, as the ink spaced them", () => {
    const spans: [number, number][] = [
      [0, 0.1],
      [0.12, 0.2],
      [0.22, 0.35],
      [0.4, 0.5],
      [0.52, 0.6],
      [0.62, 0.75],
      [0.78, 0.88],
      [0.9, 1],
    ];
    expect(wordCount(text)).toBe(8);
    expect(markShares(text, question, spans)).toEqual([{ from: 0.4, to: 0.75, whole: true }]);
  });

  it("reaches the end of the last word by the width of its letters when the ink did not show every space", () => {
    // Advance widths of Times, in thousandths of an em; a letter with diacritics is as wide as without.
    const WIDTHS: Record<string, number> = { " ": 250, ",": 250, ".": 250, i: 278, t: 278, r: 333 };
    for (const narrow of "aceo") WIDTHS[narrow] = 444;
    const times = (value: string) =>
      Array.from(value.normalize("NFD").replace(/\p{M}/gu, "")).reduce(
        (width, letter) => width + (WIDTHS[letter.toLowerCase()] ?? 500),
        0,
      );
    const broken = "nguyên tắc, hai bên ký hợp đồng.";
    const phrase = [{ start: 0, end: "nguyên tắc".length, whole: true }];
    const [share] = markShares(broken, phrase, undefined, times);
    const end = times("nguyên tắc") / times(broken);
    expect(share).toEqual({ from: 0, to: end, whole: true });
    // By the count of characters the mark would stop before half of the last "c".
    const letter = times("c") / times(broken);
    expect(markShares(broken, phrase, undefined)[0]!.to).toBeLessThan(end - letter / 2);
  });

  it("falls back to the share of the text's characters when the ink did not show every space", () => {
    expect(markShares(text, question, [[0, 1]])).toEqual([
      { from: 15 / text.length, to: 29 / text.length, whole: true },
    ]);
    expect(markShares(text, question, undefined)).toEqual([
      { from: 15 / text.length, to: 29 / text.length, whole: true },
    ]);
  });
});

describe("slab", () => {
  it("cuts a tilted quadrilateral across, between two shares along it", () => {
    const quad: PlacedOutline = [
      [0, 0.4],
      [1, 0],
      [1, 0.2],
      [0, 0.6],
    ];
    expect(slab(quad, 0.25, 0.5)).toEqual([
      [0.25, 0.30000000000000004],
      [0.5, 0.2],
      [0.5, 0.4],
      [0.25, 0.5],
    ]);
  });
});

describe("linesInBox and markedLinesOf", () => {
  const box: PdfHighlight = {
    page: 1,
    left: 100,
    top: 100,
    right: 900,
    bottom: 300,
    origin: "TOPLEFT",
    frame: picture,
  };

  it("keeps the lines of the box's page and frame whose centre it holds", () => {
    const lines = [
      line("trong khối", 110),
      line("khối khác", 400),
      { ...line("trang khác", 110), page: 2 },
      { ...line("khung khác", 110), frame: { width: 500, height: 400 } },
      { ...line("không khung", 110), frame: undefined },
    ];
    expect(linesInBox(box, lines)).toEqual([0]);
  });

  it("places a box's marked lines and the slabs their question takes", () => {
    const lines = [line("Nghỉ phép năm", 110), line("Nghỉ ốm", 160)];
    const marks = lineMarks(lines, terms("phép năm"));
    const spans = new Map([
      [
        0,
        [
          [0, 0.3],
          [0.35, 0.6],
          [0.65, 1],
        ] as [number, number][],
      ],
    ]);
    const placed = markedLinesOf(box, lines, marks, spans, (outlined) =>
      outlined.outline?.map(([x, y]): [number, number] => [(x - 100) / 800, (y - 100) / 200]),
    );
    expect(placed).toHaveLength(1);
    expect(placed[0]!.quad).toEqual([
      [0.0125, 0.05],
      [0.9875, 0.05],
      [0.9875, 0.25],
      [0.0125, 0.25],
    ]);
    expect(placed[0]!.slabs).toEqual([{ slab: slab(placed[0]!.quad, 0.35, 1), whole: true }]);
  });
});

describe("bandTones", () => {
  // A region 800 px wide and 200 px tall; three strokes, one per line, as fractions of it.
  const stroke = (top: number): PlacedOutline => [
    [0.02, top],
    [0.98, top],
    [0.98, top + 0.18],
    [0.02, top + 0.18],
  ];
  const bands = [stroke(0.06), stroke(0.31), stroke(0.56)];

  it("makes the stroke along a marked line its focus and leaves the others faint", () => {
    const quad: PlacedOutline = [
      [0.0125, 0.3],
      [0.9875, 0.3],
      [0.9875, 0.5],
      [0.0125, 0.5],
    ];
    expect(bandTones(bands, [quad], 4)).toEqual(["faint", "focus", "faint"]);
  });

  it("measures a straight stroke along its length, not by the corners of its rounded ends", () => {
    // A stroke as the ink reader draws a straight line: two long edges and eight corners in each rounded end,
    // the ends reaching past the OCR's quadrilateral.
    const cap = (x: number, side: 1 | -1): [number, number][] =>
      Array.from({ length: 8 }, (_, step) => {
        const angle = (Math.PI * (step + 1)) / 9;
        return [x + side * 0.02 * Math.sin(angle), 0.4 - side * 0.08 * Math.cos(angle)];
      });
    const straight: PlacedOutline = [
      [0.05, 0.32],
      [0.95, 0.32],
      ...cap(0.95, 1),
      [0.95, 0.48],
      [0.05, 0.48],
      ...cap(0.05, -1),
    ];
    const quad: PlacedOutline = [
      [0.06, 0.3],
      [0.94, 0.3],
      [0.94, 0.5],
      [0.06, 0.5],
    ];
    expect(bandTones([straight], [quad], 4)).toEqual(["focus"]);
  });

  it("leaves every stroke faint when no line is marked", () => {
    expect(bandTones(bands, [], 4)).toEqual(["faint", "faint", "faint"]);
  });
});

describe("narrowRegion", () => {
  const band: PlacedOutline = [
    [0.02, 0.1],
    [0.98, 0.1],
    [0.98, 0.3],
    [0.02, 0.3],
  ];
  const far: PlacedOutline = [
    [0.02, 0.7],
    [0.98, 0.7],
    [0.98, 0.9],
    [0.02, 0.9],
  ];
  const near: PlacedOutline = [
    [0.01, 0.08],
    [0.99, 0.08],
    [0.99, 0.32],
    [0.01, 0.32],
  ];

  it("keeps the marked line's stroke alone and lays the question over it, following the stroke", () => {
    const part = slab(near, 0.2, 0.5);
    expect(
      narrowRegion([band, far], [{ quad: near, slabs: [{ slab: part, whole: true }] }], 4),
    ).toEqual({ lines: [band], marks: [{ slab: part, band, whole: true }] });
  });

  it("draws a marked line no stroke matched as its quadrilateral, with its slab over it", () => {
    const part = slab(far, 0, 0.5);
    expect(narrowRegion([band], [{ quad: far, slabs: [{ slab: part, whole: false }] }], 4)).toEqual(
      { lines: [far], marks: [{ slab: part, whole: false }] },
    );
    expect(
      narrowRegion(undefined, [{ quad: far, slabs: [{ slab: part, whole: true }] }], 4),
    ).toEqual({ lines: [far], marks: [{ slab: part, whole: true }] });
  });
});

describe("passageRows", () => {
  // A scanned balance sheet: the passage packs two of its rows, and carries every line the OCR found in the table.
  const table = [
    line("TÀI SẢN", 110),
    line("Nguyên giá 228 799.759.838", 160),
    line("Giá trị hao mòn lũy kế 229 (120.000.000)", 210),
    line("Tiền gửi ngân hàng 112 5.000.000", 260),
  ];
  const passage = [
    "Row: Nguyên giá",
    "TÀI SẢN: Nguyên giá",
    "Mã số: 228",
    "Số cuối năm: 799.759.838",
    "",
    "TÀI SẢN: Giá trị hao mòn lũy kế",
    "Mã số: 229",
    "Số cuối năm: (120.000.000)",
  ].join("\n");

  it("keeps the lines of the rows the passage holds, whatever accents the OCR gave them", () => {
    expect(passageRows(table, passage).map((one) => one.text)).toEqual([
      "TÀI SẢN",
      "Nguyên giá 228 799.759.838",
      "Giá trị hao mòn lũy kế 229 (120.000.000)",
    ]);
  });

  it("keeps every line when none can be told apart, or the passage is not read yet", () => {
    expect(passageRows(table, "Báo cáo lưu chuyển tiền tệ")).toBe(table);
    expect(passageRows(table, "")).toBe(table);
  });
});
