// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  firstDrawn,
  paintCitations,
  placeCitations,
  placementStatus,
  placeQuery,
  revealRange,
} from "./citation-highlight";

function render(html: string) {
  document.body.innerHTML = `<div id="doc">${html}</div>`;
  return document.querySelector("#doc")!;
}

beforeEach(() => {
  document.body.innerHTML = "";
});

describe("placeCitations", () => {
  it("places a passage that the renderer split across two paragraphs", () => {
    const container = render("<p>Doanh thu quý 3 </p><p>đạt 412 tỷ đồng.</p>");
    const [placed] = placeCitations(container, ["Doanh thu quý 3 đạt 412 tỷ đồng."]);
    expect(placed?.confidence).toBe("exact");
    expect(placed?.range?.toString()).toBe("Doanh thu quý 3 đạt 412 tỷ đồng.");
  });

  it("places a passage across blocks whose text holds no space between them", () => {
    const container = render(
      "<p>Lợi nhuận sau thuế đạt 87 tỷ đồng.</p><table><tr><td>Chia cổ tức</td><td>66.620.064.000</td></tr></table>",
    );
    const [placed] = placeCitations(container, [
      "Lợi nhuận sau thuế đạt 87 tỷ đồng.\n\nChia cổ tức 66.620.064.000",
    ]);
    expect(placed?.confidence).toBe("exact");
    expect(placed?.range?.toString()).toBe(
      "Lợi nhuận sau thuế đạt 87 tỷ đồng.Chia cổ tức66.620.064.000",
    );
  });

  it("places a Word table's row passage, written as labelled cells, on the row's cells", () => {
    // docx-preview renders each cell as a paragraph in a table cell.
    const cell = (text: string) => `<td><p><span>${text}</span></p></td>`;
    const container = render(
      `<table><tr>${["CHỈ TIÊU", "Mã số", "Năm nay"].map(cell).join("")}</tr>` +
        `<tr>${["7. Chi phí tài chính", "22", "1.020.000"].map(cell).join("")}</tr>` +
        `<tr>${["8. Chi phí bán hàng", "25", "1.234.567"].map(cell).join("")}</tr></table>`,
    );
    const [placed] = placeCitations(
      container,
      ["CHỈ TIÊU: 8. Chi phí bán hàng\nMã số: 25\nNăm nay: 1.234.567"],
      [],
      { phrase: "chi phí bán hàng", words: ["chi", "phí", "bán", "hàng"] },
    );
    expect(placed?.confidence).toBe("exact");
    expect(placed?.range?.toString()).toBe("8. Chi phí bán hàng251.234.567");
    expect(placed?.marks?.map((mark) => mark.range.toString())).toEqual(["Chi phí bán hàng"]);
  });

  it("places a passage that stops inside a styled run", () => {
    const container = render("<p>Doanh thu <strong>412 tỷ</strong> đồng, tăng 6,2%.</p>");
    const [placed] = placeCitations(container, ["Doanh thu 412 tỷ"]);
    expect(placed?.confidence).toBe("exact");
    expect(placed?.range?.toString()).toBe("Doanh thu 412 tỷ");
  });

  it("gives an absent passage no range at all", () => {
    const container = render("<p>Doanh thu quý 3 đạt 412 tỷ đồng.</p>");
    const [placed] = placeCitations(container, ["Lợi nhuận sau thuế đạt 87 tỷ đồng."]);
    expect(placed).toEqual({ confidence: "none" });
  });

  it("places each passage of a citation, keeping the caller's order", () => {
    const container = render(
      "<p>Doanh thu quý 3 đạt 412 tỷ đồng.</p><p>Chi phí quản lý tăng 12%.</p>",
    );
    const placed = placeCitations(container, [
      "Chi phí quản lý tăng 12%.",
      "Không có trong tài liệu.",
      "Doanh thu quý 3 đạt 412 tỷ đồng.",
    ]);
    expect(placed.map((entry) => entry.confidence)).toEqual(["exact", "none", "exact"]);
    expect(placed[0]?.range?.toString()).toBe("Chi phí quản lý tăng 12%.");
    expect(placed[2]?.range?.toString()).toBe("Doanh thu quý 3 đạt 412 tỷ đồng.");
  });

  it("reads through nested markup without counting it as text", () => {
    const container = render(
      "<section><p><span>Doanh thu </span><em>quý 3</em> đạt <b>412</b> tỷ đồng.</p></section>",
    );
    const [placed] = placeCitations(container, ["Doanh thu quý 3 đạt 412 tỷ đồng."]);
    expect(placed?.confidence).toBe("exact");
    expect(placed?.range?.toString()).toBe("Doanh thu quý 3 đạt 412 tỷ đồng.");
  });

  const question = (phrase: string) => ({ phrase, words: phrase.split(" ") });
  const marks = (placement: ReturnType<typeof placeCitations>[number] | undefined) =>
    placement?.marks?.map((mark) => `${mark.whole ? "*" : ""}${mark.range.toString()}`);

  it("marks the whole question inside a placed passage only, with the sentence that holds it", () => {
    const container = render(
      "<p>Chi phí quản lý tăng.</p><p>Năm nay chi phí <strong>quản lý</strong> tăng 12%. Doanh thu giảm.</p>",
    );
    const placed = placeCitations(
      container,
      ["Năm nay chi phí quản lý tăng 12%. Doanh thu giảm.", "Không có trong tài liệu."],
      [],
      question("chi phí quản lý"),
    );
    // The first paragraph also holds the question, but it is not a cited passage.
    expect(marks(placed[0])).toEqual(["*chi phí quản lý"]);
    expect(placed[0]?.focus?.map((range) => range.toString())).toEqual([
      "Năm nay chi phí quản lý tăng 12%.",
    ]);
    expect(placed[1]).toEqual({ confidence: "none" });
  });

  it("marks the question's words alone where the passage does not hold it", () => {
    const container = render("<p>Chi phí bán hàng tăng 12%.</p>");
    const [placed] = placeCitations(
      container,
      ["Chi phí bán hàng tăng 12%."],
      [],
      question("chi phí quản lý"),
    );
    expect(marks(placed)).toEqual(["Chi", "phí"]);
  });

  it("never runs a sentence from one block into the next", () => {
    // Nothing ends the heading's text but its element.
    const container = render("<h2>Nghỉ phép năm</h2><p> Người lao động được nghỉ 12 ngày.</p>");
    const [placed] = placeCitations(
      container,
      ["Nghỉ phép năm Người lao động được nghỉ 12 ngày."],
      [],
      question("được nghỉ"),
    );
    expect(placed?.focus?.map((range) => range.toString())).toEqual([
      "Người lao động được nghỉ 12 ngày.",
    ]);
  });

  it("marks nothing when no question was asked, and nothing when none of it occurs", () => {
    const container = render("<p>Chi phí quản lý tăng 12%.</p>");
    expect(placeCitations(container, ["Chi phí quản lý tăng 12%."])[0]?.marks).toBeUndefined();
    const [placed] = placeCitations(
      container,
      ["Chi phí quản lý tăng 12%."],
      [],
      question("doanh thu"),
    );
    expect(placed?.marks).toEqual([]);
    expect(placed?.focus).toEqual([]);
  });

  it("points a passage matched by meaning at its closest sentences, and only the active citation", () => {
    const container = render(
      "<p>Nhân viên được nghỉ 12 ngày mỗi năm. Đơn xin nghỉ gửi trưởng phòng trước ba ngày.</p><p>Lương trả ngày 5 hằng tháng.</p>",
    );
    const placed = placeCitations(
      container,
      [
        "Nhân viên được nghỉ 12 ngày mỗi năm. Đơn xin nghỉ gửi trưởng phòng trước ba ngày.",
        "Lương trả ngày 5 hằng tháng.",
      ],
      [],
      question("thời gian phép"),
      { index: 0, sentences: ["Nhân viên được nghỉ 12 ngày mỗi năm.", "Không có ở đây."] },
    );
    expect(placed[0]?.marks).toEqual([]);
    // A sentence the passage does not hold is left out rather than drawn somewhere else.
    expect(placed[0]?.meaning?.map((range) => range.toString())).toEqual([
      "Nhân viên được nghỉ 12 ngày mỗi năm.",
    ]);
    expect(placed[1]?.meaning).toBeUndefined();
  });

  it("keeps the question's own marks over the sentences found by meaning", () => {
    const container = render("<p>Nhân viên được nghỉ 12 ngày mỗi năm.</p>");
    const [placed] = placeCitations(
      container,
      ["Nhân viên được nghỉ 12 ngày mỗi năm."],
      [],
      question("nghỉ"),
      { index: 0, sentences: ["Nhân viên được nghỉ 12 ngày mỗi năm."] },
    );
    expect(marks(placed)).toEqual(["*nghỉ"]);
    expect(placed?.meaning).toBeUndefined();
  });

  it("marks a question a table row repeats from its column names in the header row, and nothing of the row", () => {
    const cell = (text: string) => `<td><p>${text}</p></td>`;
    const container = render(
      `<table><tr>${["Khoản mục", "Số cuối năm"].map(cell).join("")}</tr>` +
        `<tr>${["Tiền mặt", "1.020.000"].map(cell).join("")}</tr>` +
        `<tr>${["Tiền gửi ngân hàng", "1.234.567"].map(cell).join("")}</tr></table>`,
    );
    const [placed] = placeCitations(
      container,
      ["Khoản mục: Tiền gửi ngân hàng\nSố cuối năm: 1.234.567"],
      [],
      question("số cuối năm"),
      undefined,
      ["exact"],
    );
    expect(placed?.range?.toString()).toBe("Tiền gửi ngân hàng1.234.567");
    expect(marks(placed)).toEqual(["*Số cuối năm"]);
    expect(placed?.focus?.map((range) => range.toString())).toEqual(["Số cuối năm"]);
    expect(placementStatus(placed!, "exact")).toBe("exact");
  });

  describe("a Word table without a header row under its heading", () => {
    const cell = (text: string) => `<td><p><span>${text}</span></p></td>`;
    const row = (...cells: string[]) => `<tr>${cells.map(cell).join("")}</tr>`;
    const table = (...rows: string[]) => `<table>${rows.join("")}</table>`;
    const passage =
      "BAN KIỂM SOÁT\n\n- Bà Bùi Thị Như Quỳnh: - Ông Ngô Hòa\nTrưởng ban: Thành viên";

    it("does not end a section at a heading styled inside a table cell", () => {
      // Docling reads a heading in a cell as the table's content, so the table stays under "Sales".
      const container = render(
        `<h2>Sales</h2><table>${row("Name", "Qty")}${row("Alice", "10 20")}` +
          `<tr><td><p class="docx_heading1"><span>Catalogue</span></p></td><td><p>5</p></td></tr>` +
          `${row("Alice", "10 20")}</table>`,
      );
      const [placed] = placeCitations(container, ["Name: Alice\nQty: 10 20"], ["Sales"]);
      expect(placed?.confidence).toBe("none");
    });

    it("tells two tables that read the same by the heading each stands under, in Markdown and Word", () => {
      const board = table(
        row("- Bà Bùi Thị Như Quỳnh", "Trưởng ban"),
        row("- Ông Ngô Hòa", "Thành viên"),
      );
      const cells = "- Bà Bùi Thị Như Quỳnh: - Ông Ngô Hòa\nTrưởng ban: Thành viên";
      // A Markdown heading is an `h2`; docx-preview renders a Word heading as a paragraph of its style's class.
      for (const heading of [
        (text: string) => `<h2>${text}</h2>`,
        (text: string) => `<p class="docx_heading2"><span>${text}</span></p>`,
      ]) {
        const html = `${heading("NHIỆM KỲ 2020")}${board}${heading("NHIỆM KỲ 2025")}${board}`;
        for (const [section, index] of [
          ["NHIỆM KỲ 2020", 0],
          ["NHIỆM KỲ 2025", 1],
        ] as const) {
          const container = render(html);
          const [placed] = placeCitations(container, [cells], [`SVC > ${section}`]);
          expect(placed?.confidence).toBe("approximate");
          expect(placed?.range?.toString()).toBe("- Ông Ngô HòaThành viên");
          const tables = container.querySelectorAll("table");
          expect(placed?.range?.intersectsNode(tables[index]!)).toBe(true);
          expect(placed?.range?.intersectsNode(tables[1 - index]!)).toBe(false);
        }
      }
    });
    const place = (
      html: string,
      query: string,
      kind: "partial" | "none" = "partial",
      text = passage,
    ) =>
      placeCitations(render(html), [text], ["SVC > BAN KIỂM SOÁT"], question(query), undefined, [
        kind,
      ])[0]!;

    it("is located, and the words of the question marked in it", () => {
      const placed = place(
        `<h2>BAN KIỂM SOÁT</h2>${table(
          row("- Bà Bùi Thị Như Quỳnh", "Trưởng ban"),
          row("- Ông Ngô Hòa", "Thành viên"),
        )}<h2>BAN TỔNG GIÁM ĐỐC</h2>`,
        "ban hang",
      );
      expect(placed.confidence).toBe("exact");
      expect(marks(placed)).toEqual(["BAN", "ban"]);
      expect(placementStatus(placed, "partial")).toBe("exact");
    });

    const other = table(row("- Bà Lê Thị Mai", "Chánh văn phòng"));
    it("is opened at its heading when it is not found, with the words the heading holds, and never as marked", () => {
      const placed = place(`<h2>BAN KIỂM SOÁT</h2>${other}`, "ban hang");
      expect(placed.confidence).toBe("none");
      expect(placed.range).toBeUndefined();
      expect(placed.heading?.toString()).toBe("BAN KIỂM SOÁT");
      expect(marks(placed)).toEqual(["BAN"]);
      expect(firstDrawn(placed)?.toString()).toBe("BAN");
      expect(placementStatus(placed, "partial")).toBe("approximate");
    });

    it.each([
      [
        "the heading holds none of the question",
        `<h2>BAN KIỂM SOÁT</h2>${other}`,
        "thành viên",
        "partial",
      ],
      [
        "its label says it holds none of the question",
        `<h2>BAN KIỂM SOÁT</h2>${other}`,
        "ban hang",
        "none",
      ],
    ] as const)("is opened at its heading with nothing marked when %s", (_, html, query, kind) => {
      const placed = place(html, query, kind);
      expect(placed.heading?.toString()).toBe("BAN KIỂM SOÁT");
      expect(placed.marks).toEqual([]);
      expect(placementStatus(placed, kind)).toBe("none");
    });

    it.each([
      ["occurs twice", `<h2>BAN KIỂM SOÁT</h2>${other}<h2>BAN KIỂM SOÁT</h2>`],
      ["is part of a longer one", `<h2>BAN KIỂM SOÁTS</h2>${other}`],
      ["is not in the document", other],
    ])("is not guessed at when its heading %s", (_, html) => {
      expect(place(html, "ban hang")).toEqual({ confidence: "none" });
    });

    it("is not opened at its heading when no question was asked, as Chat cites it", () => {
      const placed = placeCitations(
        render(`<h2>BAN KIỂM SOÁT</h2>${other}`),
        [passage],
        ["SVC > BAN KIỂM SOÁT"],
      );
      expect(placed).toEqual([{ confidence: "none" }]);
    });
  });

  it("marks no word in a passage whose kind says it holds none, and says it is only outlined", () => {
    const container = render("<p>Chi phí quản lý tăng 12%.</p>");
    for (const kind of ["none", "title"] as const) {
      const [placed] = placeCitations(
        container,
        ["Chi phí quản lý tăng 12%."],
        [],
        question("chi phí"),
        undefined,
        [kind],
      );
      expect(placed?.marks).toEqual([]);
      expect(placementStatus(placed!, kind)).toBe("outlined");
    }
  });

  it("says the words were not located when a passage that holds them is placed without them", () => {
    const container = render("<p>Chi phí quản lý tăng 12%.</p>");
    const [placed] = placeCitations(
      container,
      ["Chi phí quản lý tăng 12%."],
      [],
      question("doanh thu"),
      undefined,
      ["partial"],
    );
    expect(placementStatus(placed!, "partial")).toBe("unmatched");
    const [lost] = placeCitations(container, ["Không có."], [], question("doanh thu"));
    expect(placementStatus(lost!, "partial")).toBe("none");
  });

  it("places nothing in an empty container", () => {
    expect(placeCitations(render(""), ["Doanh thu quý 3."])).toEqual([{ confidence: "none" }]);
  });
});

describe("paintCitations", () => {
  let registry: Map<string, { ranges: Range[] }>;
  beforeEach(() => {
    registry = new Map();
    vi.stubGlobal(
      "Highlight",
      class {
        priority = 0;
        ranges: Range[];
        constructor(...ranges: Range[]) {
          this.ranges = ranges;
        }
      },
    );
    vi.stubGlobal("CSS", { highlights: registry });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  const texts = (name: string) => registry.get(name)?.ranges.map((range) => range.toString());
  const paint = (text: string, phrase?: string) => {
    const container = render(`<p>${text}</p>`);
    const terms = phrase ? { phrase, words: phrase.split(" ") } : undefined;
    return paintCitations(placeCitations(container, [text], [], terms), 0);
  };

  it("edges a passage with nothing of the question to mark, and fills it only without a question", () => {
    paint("Chi phí quản lý tăng.", "doanh thu");
    expect(texts("memoryos-citation")).toBeUndefined();
    expect(texts("memoryos-citation-passage")).toBeUndefined();
    expect(texts("memoryos-citation-outline")).toEqual(["Chi phí quản lý tăng."]);
    // A Chat citation passes no question.
    paint("Chi phí quản lý tăng.");
    expect(texts("memoryos-citation-passage")).toEqual(["Chi phí quản lý tăng."]);
    expect(texts("memoryos-citation")).toBeUndefined();
    expect(texts("memoryos-citation-outline")).toBeUndefined();
  });

  it("marks the sentence holding the words faintly, and the words over it", () => {
    paint("Chi phí quản lý tăng. Doanh thu giảm.", "chi phí bán hàng");
    expect(texts("memoryos-citation")).toEqual(["Chi phí quản lý tăng."]);
    expect(texts("memoryos-citation-word")).toEqual(["Chi", "phí"]);
    expect(texts("memoryos-citation-passage")).toBeUndefined();
    const words = registry.get("memoryos-citation-word") as unknown as { priority: number };
    const sentence = registry.get("memoryos-citation") as unknown as { priority: number };
    expect(words.priority).toBeGreaterThan(sentence.priority);
  });

  it("is painted at less than half the strength of a passage cited without a question", () => {
    const css = readFileSync("src/styles/base.css", "utf8");
    const strength = (name: string) =>
      Number(
        new RegExp(`::highlight\\(${name}\\) \\{[^}]*--pdf-highlight\\) (\\d+)%`).exec(css)?.[1],
      );
    expect(strength("memoryos-citation-passage")).toBe(55);
    expect(strength("memoryos-citation")).toBeLessThan(55 / 2);
    expect(strength("memoryos-citation")).toBeGreaterThan(0);
    // A lone word over it keeps the theme's own ink: the document's would not be read on a dark sheet.
    expect(/::highlight\(memoryos-citation-word\) \{[^}]*\bcolor:/.test(css)).toBe(false);
  });

  it("takes back only its own marks, not those another reader has painted since", () => {
    const first = paint("Chi phí quản lý tăng.", "chi phí");
    const second = paint("Doanh thu giảm.", "doanh thu");
    first();
    expect(texts("memoryos-citation-term")).toEqual(["Doanh thu"]);
    second();
    expect(registry.size).toBe(0);
  });
});

describe("revealRange", () => {
  const rect = (top: number, bottom: number) => ({ top, bottom }) as DOMRect;
  /** A paragraph 2000 pixels tall in a view of 400, with "phép" at `top`. */
  function tall(top: number) {
    const view = render("<p>Người lao động được nghỉ phép năm.</p>") as HTMLElement;
    view.style.overflowY = "auto";
    Object.defineProperty(view, "scrollHeight", { value: 2000 });
    Object.defineProperty(view, "clientHeight", { value: 400 });
    view.getBoundingClientRect = () => rect(0, 400);
    const paragraph = view.querySelector("p")!;
    const scrolled = vi.fn();
    paragraph.scrollIntoView = scrolled;
    const range = document.createRange();
    const text = paragraph.firstChild as Text;
    range.setStart(text, text.data.indexOf("phép"));
    range.setEnd(text, text.data.indexOf("phép") + 4);
    range.getBoundingClientRect = () => rect(top, top + 20);
    revealRange(range);
    expect(scrolled).toHaveBeenCalledExactlyOnceWith({ block: "center" });
    return view.scrollTop;
  }

  it("brings a mark that its tall paragraph left out of view to the middle of it", () => {
    expect(tall(900)).toBe(710);
  });

  it("leaves a mark that is in view where it is", () => {
    expect(tall(100)).toBe(0);
  });
});

describe("placeQuery", () => {
  const question = (phrase: string) => ({ phrase, words: phrase.split(" ") });

  it("marks the question and its sentence inside an element that is itself the passage", () => {
    // A passage of the passage list, as Lark and native Google Docs are read.
    const body = render(
      "<p>Điều 4. Người lao động được nghỉ phép năm 12 ngày. Thời gian thử việc không tính.</p>",
    );
    const placed = placeQuery(body, question("nghỉ phép"));
    expect(placed.marks?.map((mark) => `${mark.whole ? "*" : ""}${mark.range.toString()}`)).toEqual(
      ["*nghỉ phép"],
    );
    expect(placed.focus?.map((range) => range.toString())).toEqual([
      "Người lao động được nghỉ phép năm 12 ngày.",
    ]);
  });

  it("marks the cell of a workbook row that holds the question, not the row", () => {
    document.body.innerHTML =
      "<table><tbody><tr id='row'><td>Đà Nẵng</td><td>Doanh thu bán lẻ</td><td>80</td></tr></tbody></table>";
    const placed = placeQuery(document.querySelector("#row")!, question("doanh thu"));
    expect(placed.marks?.map((mark) => mark.range.toString())).toEqual(["Doanh thu"]);
    expect(placed.focus?.map((range) => range.toString())).toEqual(["Doanh thu bán lẻ"]);
  });

  it("finds nothing in a passage matched by meaning, and its closest sentences when given", () => {
    const body = render("<p>Lương trả ngày 5 hằng tháng. Thưởng Tết trả trước 25 tháng Chạp.</p>");
    const placed = placeQuery(body, question("phụ cấp"), ["Thưởng Tết trả trước 25 tháng Chạp."]);
    expect(placed.marks).toEqual([]);
    expect(placed.meaning?.map((range) => range.toString())).toEqual([
      "Thưởng Tết trả trước 25 tháng Chạp.",
    ]);
  });
});
