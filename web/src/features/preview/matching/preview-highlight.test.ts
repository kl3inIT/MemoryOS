import { describe, expect, it } from "vitest";
import {
  locatePassage,
  markQuery,
  matchKind,
  normalizeForMatch,
  sentenceAround,
} from "./preview-highlight";

/** What the reader would see highlighted, so the assertions read as the reader's experience. */
function highlighted(raw: string, passage: string, section?: string) {
  const found = locatePassage(normalizeForMatch(raw), passage, section);
  return found.confidence === "none"
    ? { confidence: found.confidence as string }
    : { confidence: found.confidence as string, text: raw.slice(found.start, found.end) };
}

describe("locatePassage", () => {
  it("finds a passage the rendered document contains verbatim", () => {
    const raw = "BÁO CÁO TÀI CHÍNH\n\nDoanh thu quý 3 đạt 412 tỷ đồng.\n\n2. Chi phí\n";
    expect(highlighted(raw, "Doanh thu quý 3 đạt 412 tỷ đồng.")).toEqual({
      confidence: "exact",
      text: "Doanh thu quý 3 đạt 412 tỷ đồng.",
    });
  });

  it("matches across the line breaks the renderer introduces", () => {
    const raw = "Doanh thu quý 3\n   đạt 412 tỷ đồng.";
    expect(highlighted(raw, "Doanh thu quý 3 đạt 412 tỷ đồng.")).toEqual({
      confidence: "exact",
      text: "Doanh thu quý 3\n   đạt 412 tỷ đồng.",
    });
  });

  it("ignores the soft hyphens a justified Word paragraph carries", () => {
    const raw = "Doanh thu quý 3 đạt 412 tỷ đồ­ng.";
    expect(highlighted(raw, "Doanh thu quý 3 đạt 412 tỷ đồng.")).toEqual({
      confidence: "exact",
      text: "Doanh thu quý 3 đạt 412 tỷ đồ­ng.",
    });
  });

  it("matches a heading the document sets in capitals", () => {
    expect(highlighted("BÁO CÁO TÀI CHÍNH QUÝ 3", "Báo cáo tài chính quý 3")).toEqual({
      confidence: "exact",
      text: "BÁO CÁO TÀI CHÍNH QUÝ 3",
    });
  });

  it("matches Vietnamese written with combining marks against composed extraction text", () => {
    // The renderer emits the accents as combining marks; the extraction stored them composed.
    const raw = "Chi phí quản lý doanh nghiệp tăng 12%.";
    const found = locatePassage(normalizeForMatch(raw), "Chi phí quản lý doanh nghiệp tăng 12%.");
    expect(found.confidence).toBe("exact");
  });

  it("finds a row whose cells the extraction flattened onto one line", () => {
    const raw = "Khoản mục\tQuý 3\tQuý 2\nDoanh thu\t412\t388\nChi phí\t301\t295\n";
    expect(highlighted(raw, "Doanh thu 412 388")).toEqual({
      confidence: "exact",
      text: "Doanh thu\t412\t388",
    });
  });

  it("finds a table row the chunker wrote as labelled cells by its cells' values", () => {
    // An income statement as a Word table renders it: the header once, then each row's values.
    const raw =
      "CHỈ TIÊU Mã số Thuyết minh Năm nay Năm trước\n" +
      "7. Chi phí tài chính 22 VI.7 1.020.000 980.000\n" +
      "8. Chi phí bán hàng 25 VI.8 1.234.567 1.111.111\n" +
      "9. Chi phí quản lý doanh nghiệp 26 VI.9 2.000.000 1.800.000";
    const passage = [
      "CHỈ TIÊU: 8. Chi phí bán hàng",
      "Mã số: 25",
      "Thuyết minh: VI.8",
      "Năm nay: 1.234.567",
      "Năm trước: 1.111.111",
    ].join("\n");
    expect(highlighted(raw, passage)).toEqual({
      confidence: "exact",
      text: "8. Chi phí bán hàng 25 VI.8 1.234.567 1.111.111",
    });
    // A row header line repeats a cell, and a column without a header cell reads `Column N`; neither is rendered.
    const unlabelled = [
      "Row: 8. Chi phí bán hàng",
      "Column 1: 8. Chi phí bán hàng",
      "Column 2: 25",
      "Column 3: VI.8",
      "",
      "Row: 9. Chi phí quản lý doanh nghiệp",
      "Column 1: 9. Chi phí quản lý doanh nghiệp",
      "Column 2: 26",
    ].join("\n");
    expect(
      highlighted(
        "8. Chi phí bán hàng 25 VI.8\n9. Chi phí quản lý doanh nghiệp 26 VI.9",
        unlabelled,
      ),
    ).toEqual({
      confidence: "exact",
      text: "8. Chi phí bán hàng 25 VI.8\n9. Chi phí quản lý doanh nghiệp 26",
    });
  });

  it("finds a table's rows merged with the prose around them", () => {
    // Adjacent passages merged, abridged from the committed Word fixture.
    const raw =
      "Chuyến công tác dưới nửa ngày được phụ cấp một nửa mức lưu trú.\n" +
      "Khoản chi Mức tối đa Chứng từ\n" +
      "Vé máy bay Hạng phổ thông Thẻ lên máy bay\n" +
      "Đi lại nội thành 300.000 đồng/ngày Hóa đơn taxi\n" +
      "3. Thanh toán\nHồ sơ thanh toán nộp cho phòng Kế toán.";
    expect(
      highlighted(
        raw,
        "Khoản chi: Đi lại nội thành\nMức tối đa: 300.000 đồng/ngày\nChứng từ: Hóa đơn taxi\n3. Thanh toán",
      ),
    ).toEqual({
      confidence: "exact",
      text: "Đi lại nội thành 300.000 đồng/ngày Hóa đơn taxi\n3. Thanh toán",
    });
    // The header row stands between the prose and the first row, so the ends are what is found.
    const found = highlighted(
      raw,
      "Chuyến công tác dưới nửa ngày được phụ cấp một nửa mức lưu trú.\n" +
        "Khoản chi: Vé máy bay\nMức tối đa: Hạng phổ thông\nChứng từ: Thẻ lên máy bay\n" +
        "Khoản chi: Đi lại nội thành\nMức tối đa: 300.000 đồng/ngày\nChứng từ: Hóa đơn taxi",
    );
    expect(found.confidence).toBe("approximate");
    expect(found.text?.startsWith("Chuyến công tác")).toBe(true);
    expect(found.text?.endsWith("Hóa đơn taxi")).toBe(true);
  });

  // A Word table without a header row, as a staging report gave its passage: the chunker labels each row's cells with
  // the first row's, and the passage opens with the heading the table stands under.
  const board = {
    raw: "BAN KIỂM SOÁT\n- Bà Bùi Thị Như Quỳnh\nTrưởng ban\n- Ông Ngô Hòa\nThành viên\nBAN TỔNG GIÁM ĐỐC",
    passage: "BAN KIỂM SOÁT\n\n- Bà Bùi Thị Như Quỳnh: - Ông Ngô Hòa\nTrưởng ban: Thành viên",
    text: "BAN KIỂM SOÁT\n- Bà Bùi Thị Như Quỳnh\nTrưởng ban\n- Ông Ngô Hòa\nThành viên",
  };

  it("finds a table without a header row by its first row, then the row's values", () => {
    expect(highlighted(board.raw, board.passage)).toEqual({
      confidence: "exact",
      text: board.text,
    });
  });

  it("finds several rows and three columns of a table without a header row", () => {
    const rows = [
      "- Bà Bùi Thị Như Quỳnh Trưởng ban Bổ nhiệm ngày 01/04/2023",
      "- Ông Ngô Hòa Thành viên Bổ nhiệm ngày 01/04/2023",
      "- Bà Trần Thu Hà Thành viên Miễn nhiệm ngày 30/06/2025",
    ];
    const raw = `BAN KIỂM SOÁT\n${rows.join("\n")}\nBAN TỔNG GIÁM ĐỐC`;
    const cells = (name: string, post: string, date: string) =>
      [
        `- Bà Bùi Thị Như Quỳnh: ${name}`,
        `Trưởng ban: ${post}`,
        `Bổ nhiệm ngày 01/04/2023: ${date}`,
      ].join("\n");
    const second = cells("- Ông Ngô Hòa", "Thành viên", "Bổ nhiệm ngày 01/04/2023");
    const third = cells("- Bà Trần Thu Hà", "Thành viên", "Miễn nhiệm ngày 30/06/2025");
    expect(highlighted(raw, `BAN KIỂM SOÁT\n\n${second}\n${third}`)).toEqual({
      confidence: "exact",
      text: `BAN KIỂM SOÁT\n${rows.join("\n")}`,
    });
    // A later row alone is found by its values, as before.
    expect(highlighted(raw, third)).toEqual({ confidence: "exact", text: rows[2] });
  });

  it("tells two tables that read the same by the heading they stand under, and places neither without it", () => {
    const table = board.raw.slice("BAN KIỂM SOÁT\n".length, -"BAN TỔNG GIÁM ĐỐC".length);
    const raw = `NHIỆM KỲ 2020\n${table}NHIỆM KỲ 2025\n${table}KẾT THÚC`;
    const cells = "- Bà Bùi Thị Như Quỳnh: - Ông Ngô Hòa\nTrưởng ban: Thành viên";
    expect(highlighted(raw, cells)).toEqual({ confidence: "none" });
    const found = locatePassage(normalizeForMatch(raw), cells, "NHIỆM KỲ 2025");
    expect(found.confidence).toBe("approximate");
    expect(found.confidence !== "none" && found.start).toBeGreaterThan(raw.indexOf("2025"));
    // Under the heading it opens with, the table is one.
    expect(highlighted(raw, `NHIỆM KỲ 2025\n\n${cells}`)).toEqual({
      confidence: "exact",
      text: `NHIỆM KỲ 2025\n${table}`.trim(),
    });
  });

  // Two rows of one table read the same, so their values cannot say which of them a passage cites.
  const sales = {
    raw: "Sales Name Qty Price Total Alice 10 20 200 Bob 5 6 30 Alice 10 20 200",
    passage: "Row: Alice\nName: Alice\nQty: 10\nPrice: 20\nTotal: 200",
  };

  it("does not place a row whose values the table repeats, even under its heading", () => {
    expect(highlighted(sales.raw, sales.passage, "Sales")).toEqual({ confidence: "none" });
  });

  it("does not read the column labels before the first row as identifying a repeated row", () => {
    expect(highlighted(sales.raw, sales.passage)).toEqual({ confidence: "none" });
  });

  it("keeps a cell whose text runs over two lines with its label", () => {
    // The chunker writes a cell's paragraphs joined by a line break, so the second has no label of its own.
    expect(
      highlighted(
        "Sales\nName Qty Price\nAlice first part second part 3\nBob 4 5 6",
        "Name: Alice\nQty: first part\nsecond part\nPrice: 3",
        "Sales",
      ),
    ).toEqual({ confidence: "exact", text: "Alice first part second part 3" });
  });

  it("places rows merged with the prose between them, which says where they stand", () => {
    const raw = "Sales\nName Qty Price\nAlice 10 20\nPrices changed in May.\nBob 5 6\nAlice 10 20";
    expect(
      highlighted(
        raw,
        "Name: Alice\nQty: 10\nPrice: 20\nPrices changed in May.\nName: Bob\nQty: 5\nPrice: 6",
        "Sales",
      ),
    ).toEqual({ confidence: "exact", text: "Alice 10 20\nPrices changed in May.\nBob 5 6" });
  });

  it("does not place a row by its values where its labels and its heading point at another table", () => {
    // A paragraph before a table without a header, and a heading of the same words before a table with one.
    const raw =
      "Quarterly sales were published.\nAlice 10 20\n" +
      "Quarterly sales were published.\nName Qty Price\nAlice 10 20";
    const passage = "Quarterly sales were published.\n\nName: Alice\nQty: 10\nPrice: 20";
    expect(highlighted(raw, passage, "Quarterly sales were published.")).toEqual({
      confidence: "none",
    });
    expect(highlighted(raw, passage)).toEqual({ confidence: "none" });
  });

  it("does not place a row whose labelled reading another table holds without the row's own values", () => {
    // Table 1's second row reads as the labels and values; the cited row's first cell, "East" over "July", is merged
    // down from the row above in table 2, so its values never stand together there.
    const raw =
      "FullName East July Qty Price 10 20\nName East July Qty Price 10 20\n" +
      "Name Qty Price\nEast\nJuly 99 90\n10 20";
    expect(highlighted(raw, "Name: East\nJuly\nQty: 10\nPrice: 20")).toEqual({
      confidence: "none",
    });
  });

  it("does not take two places that touch at a heading for one", () => {
    // A heading reads as the last row of one table and the first of the next, which is cited with the heading.
    const raw = "Name Qty Price\nBob 5 6\nAlice 12 30\nAlice 12 30\nName Qty Price\nAlice 12 30";
    expect(highlighted(raw, "Alice 12 30\n\nName: Alice\nQty: 12\nPrice: 30")).toEqual({
      confidence: "none",
    });
  });

  describe("a row repeated in two places", () => {
    const table = "- Bà Bùi Thị Như Quỳnh\nTrưởng ban\n- Ông Ngô Hòa\nThành viên\n";
    const raw = `NHIỆM KỲ 2020\n${table}NHIỆM KỲ 2025\n${table}KẾT THÚC`;
    const cells = "- Bà Bùi Thị Như Quỳnh: - Ông Ngô Hòa\nTrưởng ban: Thành viên";
    const at = (heading: string, level: number) => ({ start: raw.indexOf(heading), level });
    const headings = [at("NHIỆM KỲ 2020", 2), at("NHIỆM KỲ 2025", 2), at("KẾT THÚC", 1)];
    const place = (section: string, marks = headings) => {
      const found = locatePassage(normalizeForMatch(raw), cells, section, marks);
      return found.confidence === "none"
        ? found
        : { ...found, text: raw.slice(found.start, found.end) };
    };

    it("is told apart by the heading of each table, when the original shows its headings", () => {
      const first = place("NHIỆM KỲ 2020");
      expect(first).toMatchObject({ confidence: "approximate", text: "- Ông Ngô Hòa\nThành viên" });
      expect(first.confidence !== "none" && first.start).toBeLessThan(raw.indexOf("2025"));
      const second = place("NHIỆM KỲ 2025");
      expect(second).toMatchObject({
        confidence: "approximate",
        text: "- Ông Ngô Hòa\nThành viên",
      });
      expect(second.confidence !== "none" && second.start).toBeGreaterThan(raw.indexOf("2025"));
    });

    it("is not placed when a heading of a lower level is all that stands between them", () => {
      const nested = [at("NHIỆM KỲ 2020", 2), at("NHIỆM KỲ 2025", 3), at("KẾT THÚC", 1)];
      expect(place("NHIỆM KỲ 2020", nested)).toEqual({ confidence: "none" });
      // Without the original's headings the first table's heading bounds nothing.
      expect(place("NHIỆM KỲ 2020", [])).toEqual({ confidence: "none" });
    });

    it("is not placed when it repeats inside one heading's table", () => {
      const sales = "Sales Name Qty Price Total Alice 10 20 200 Bob 5 6 30 Alice 10 20 200 Notes";
      const marks = [
        { start: 0, level: 2 },
        { start: sales.indexOf("Notes"), level: 2 },
      ];
      expect(
        locatePassage(
          normalizeForMatch(sales),
          "Name: Alice\nQty: 10\nPrice: 20\nTotal: 200",
          "Sales",
          marks,
        ),
      ).toEqual({ confidence: "none" });
    });
  });

  describe("a table reading anchored on its ends", () => {
    // The original's prose carries words the extraction dropped, so neither reading is found verbatim.
    const prose = "Chuyến công tác dưới nửa ngày được phụ cấp một nửa mức lưu trú";
    const header = "Khoản chi Mức tối đa Chứng từ\n";
    const rows =
      "Vé máy bay Hạng phổ thông Thẻ lên máy bay\nĐi lại nội thành 300.000 đồng/ngày Hóa đơn taxi\n";
    const raw = `${prose} theo quy định.\n${header}${rows}3. Thanh toán`;
    const passage =
      `${prose}.\n` +
      "Khoản chi: Vé máy bay\nMức tối đa: Hạng phổ thông\nChứng từ: Thẻ lên máy bay\n" +
      "Khoản chi: Đi lại nội thành\nMức tối đa: 300.000 đồng/ngày\nChứng từ: Hóa đơn taxi";

    it("is placed between ends that each occur once", () => {
      const found = highlighted(raw, passage);
      expect(found.confidence).toBe("approximate");
      expect(found.text).toBe(`${prose} theo quy định.\n${header}${rows.trim()}`);
    });

    it("is not placed when its first end occurs twice", () => {
      expect(highlighted(`${raw}\n${prose} khi đi tỉnh.`, passage)).toEqual({ confidence: "none" });
    });

    it("is not placed when its last end occurs twice after its first", () => {
      expect(
        highlighted(`${raw}\nĐi lại nội thành 300.000 đồng/ngày Hóa đơn taxi`, passage),
      ).toEqual({
        confidence: "none",
      });
    });

    it("is not placed when its ends are much farther apart than the passage is long", () => {
      const far = `${prose} theo quy định.\n${header}${"Ghi chú về chứng từ hợp lệ. ".repeat(12)}${rows}`;
      expect(highlighted(far, passage)).toEqual({ confidence: "none" });
    });

    it("is not placed when its ends are much closer than the passage is long", () => {
      const extra = ["Khách sạn", "Ăn uống", "Hội nghị", "Bưu phí", "In ấn", "Quà tặng"]
        .map(
          (item) => `Khoản chi: ${item} công tác\nMức tối đa: 900.000 đồng\nChứng từ: Hóa đơn đỏ`,
        )
        .join("\n");
      const [first, ...rest] = passage.split("\nKhoản chi: Đi lại");
      const long = `${first}\n${extra}\nKhoản chi: Đi lại${rest.join("")}`;
      const near = `${prose} theo quy định.\n${header}Đi lại nội thành 300.000 đồng/ngày Hóa đơn taxi`;
      expect(highlighted(near, long)).toEqual({ confidence: "none" });
    });
  });

  it("finds a row's values only on number boundaries, never inside longer numbers", () => {
    const raw = "Sales A B C 11 2 33 x 1 2 3";
    // "1 2 3" also reads inside "11 2 33", so the offsets, not the text, show which was taken.
    expect(locatePassage(normalizeForMatch(raw), "A: 1\nB: 2\nC: 3", "Sales")).toEqual({
      confidence: "exact",
      start: raw.lastIndexOf("1 2 3"),
      end: raw.length,
    });
    expect(highlighted("Sales A B C 11 2 33", "A: 1\nB: 2\nC: 3", "Sales")).toEqual({
      confidence: "none",
    });
  });

  it("does not read the column without a header as a word of the table's first row", () => {
    expect(
      highlighted(
        "BAN KIỂM SOÁT\n- Bà Bùi Thị Như Quỳnh\n- Ông Ngô Hòa Thành viên",
        "BAN KIỂM SOÁT\n\n- Bà Bùi Thị Như Quỳnh: - Ông Ngô Hòa\nColumn 2: Thành viên",
      ),
    ).toEqual({
      confidence: "exact",
      text: "BAN KIỂM SOÁT\n- Bà Bùi Thị Như Quỳnh\n- Ông Ngô Hòa Thành viên",
    });
  });

  it("keeps prose with a colon as prose beside a table without a header row", () => {
    const raw = `Địa điểm: Hà Nội\n${board.raw}`;
    expect(highlighted(raw, `Địa điểm: Hà Nội\n${board.passage}`)).toEqual({
      confidence: "exact",
      text: `Địa điểm: Hà Nội\n${board.text}`,
    });
    expect(highlighted("Họp tại: phòng số 2\nKết luận: thông qua", "Họp tại: phòng số 3")).toEqual({
      confidence: "none",
    });
  });

  it("keeps a labelled line the document holds, which is prose and not a cell", () => {
    const raw = "Địa điểm: Hà Nội\nVé máy bay Hạng phổ thông Thẻ lên máy bay";
    expect(
      highlighted(
        raw,
        "Địa điểm: Hà Nội\nKhoản chi: Vé máy bay\nMức tối đa: Hạng phổ thông\nChứng từ: Thẻ lên máy bay",
      ),
    ).toEqual({ confidence: "exact", text: raw });
  });

  it("does not read a passage as table cells when no line is labelled or its values are too short", () => {
    const raw = "Mã số 25 VI.8 Doanh thu thuần 1.234.567";
    expect(highlighted(raw, "Mã số: 25")).toEqual({ confidence: "none" });
    expect(highlighted(raw, "Mã số: 25\nDoanh thu thuần 1.234.567 tăng")).toEqual({
      confidence: "none",
    });
  });

  it("anchors on the ends when the rendered text carries words the extraction dropped", () => {
    const raw =
      "Doanh thu hợp nhất quý 3 năm 2026 của công ty mẹ và các công ty con đạt 412 tỷ đồng, " +
      "tăng 6,2% so với cùng kỳ năm trước theo báo cáo đã soát xét.";
    const passage =
      "Doanh thu hợp nhất quý 3 năm 2026 đạt 412 tỷ đồng, " +
      "tăng 6,2% so với cùng kỳ năm trước theo báo cáo đã soát xét.";
    const found = highlighted(raw, passage);
    expect(found.confidence).toBe("approximate");
    expect(found.text).toBe(raw);
  });

  it("refuses a passage the document does not carry", () => {
    const raw = "BÁO CÁO TÀI CHÍNH\n\nDoanh thu quý 3 đạt 412 tỷ đồng.\n";
    expect(highlighted(raw, "Lợi nhuận sau thuế đạt 87 tỷ đồng.")).toEqual({
      confidence: "none",
    });
  });

  it("refuses to span two unrelated places that happen to start and end alike", () => {
    const raw =
      "Doanh thu hợp nhất quý 3 năm 2026 của công ty mẹ được trình bày dưới đây. " +
      "Phần này mô tả chi phí bán hàng, chi phí quản lý, thuế và các khoản mục khác " +
      "trong suốt bốn quý liên tiếp của năm tài chính, kèm thuyết minh chi tiết cho từng khoản. " +
      "tăng 6,2% so với cùng kỳ năm trước theo báo cáo đã soát xét.";
    const passage =
      "Doanh thu hợp nhất quý 3 năm 2026 đạt 412 tỷ đồng, " +
      "tăng 6,2% so với cùng kỳ năm trước theo báo cáo đã soát xét.";
    expect(highlighted(raw, passage)).toEqual({ confidence: "none" });
  });

  it("refuses a passage the document repeats, because which one was cited is unknown", () => {
    const raw =
      "Khoản mục\tQuý 3\tQuý 2\nDoanh thu\t412\t388\n\n— trang 2 —\n" +
      "Khoản mục\tQuý 3\tQuý 2\nDoanh thu\t415\t390\n";
    expect(highlighted(raw, "Khoản mục Quý 3 Quý 2")).toEqual({ confidence: "none" });
    // The row that differs between the two pages is still placed.
    expect(highlighted(raw, "Doanh thu 415 390")).toEqual({
      confidence: "exact",
      text: "Doanh thu\t415\t390",
    });
  });

  it("refuses to anchor a passage whose ends are too few words to identify a place", () => {
    // Not present verbatim, and two words are far too common to say where the citation came from.
    expect(highlighted("Doanh thu quý 3 đạt 412 tỷ đồng.", "Doanh thu 412")).toEqual({
      confidence: "none",
    });
  });

  it("uses the heading a repeated passage was read under to say which occurrence was cited", () => {
    const raw = [
      "3.3. Bao cao tinh hinh tai chinh",
      "19. LNST cua cong ty me\t130.909.072.653",
      "3.4. Bao cao ket qua hoat dong kinh doanh rieng",
      "19. LNST cua cong ty me\t130.909.072.653",
    ].join("\n");

    const found = locatePassage(
      normalizeForMatch(raw),
      "130.909.072.653",
      "3.4. Bao cao ket qua hoat dong kinh doanh rieng",
    );

    expect(found.confidence).toBe("approximate");
    // The occurrence under that heading, not the identical one above it.
    expect(found.confidence !== "none" && found.start).toBeGreaterThan(raw.indexOf("3.4."));
  });

  it("reads the heading trail from its most specific end", () => {
    const raw = [
      "PHAN 3. BAO CAO TAI CHINH RIENG",
      "3.3. Bao cao tinh hinh tai chinh",
      "19. LNST cua cong ty me\t130.909.072.653",
      "3.4. Bao cao ket qua hoat dong kinh doanh rieng",
      "19. LNST cua cong ty me\t130.909.072.653",
    ].join("\n");

    const found = locatePassage(
      normalizeForMatch(raw),
      "130.909.072.653",
      "PHAN 3. BAO CAO TAI CHINH RIENG > 3.4. Bao cao ket qua hoat dong kinh doanh rieng",
    );

    // The outermost heading would have pointed at the first occurrence; the innermost one is the citation's.
    expect(found.confidence !== "none" && found.start).toBeGreaterThan(raw.indexOf("3.4."));
  });

  it("still refuses a repeated passage whose heading does not single out one place", () => {
    const raw = "Tong cong\t412\nTong cong\t412\n";
    expect(highlighted(raw, "Tong cong 412")).toEqual({ confidence: "none" });
    // A heading the document does not carry, and one it carries twice, both say nothing.
    expect(highlighted(raw, "Tong cong 412", "3.9. Khong co")).toEqual({ confidence: "none" });
    expect(highlighted(raw, "Tong cong 412", "Tong cong")).toEqual({ confidence: "none" });
  });

  it("refuses an empty passage and an empty document", () => {
    expect(highlighted("Doanh thu quý 3.", "   ")).toEqual({ confidence: "none" });
    expect(highlighted("", "Doanh thu quý 3.")).toEqual({ confidence: "none" });
  });
});

/** What a reader would see marked, in reading order, with `*` before a mark of the whole question. */
function marked(
  raw: string,
  query: string,
  words?: string[],
  within?: { start: number; end: number },
) {
  const terms = { phrase: query, words: words ?? query.split(" ") };
  return markQuery(normalizeForMatch(raw), terms, within).map(
    (mark) => `${mark.whole ? "*" : ""}${raw.slice(mark.start, mark.end)}`,
  );
}

describe("markQuery on numbers", () => {
  const found = (text: string, phrase: string) =>
    markQuery(normalizeForMatch(text), { phrase, words: [phrase] }).map(({ start, end }) =>
      text.slice(start, end),
    );

  it("finds a number only where it is not part of a longer one", () => {
    expect(found("Mức trần 1.234.567 đồng", "1.234.567")).toEqual(["1.234.567"]);
    expect(found("Mức trần 1.234.567 đồng", "1.234")).toEqual([]);
    expect(found("Mức trần 1.234.567 đồng", "234.567")).toEqual([]);
    expect(found("Mức trần 11.234.567 đồng", "1.234.567")).toEqual([]);
    // A year in a date, a decimal and the end of a sentence are not groups of a longer number.
    expect(found("Ngày 31.12.2026, tăng 12,5 và 2026.", "2026")).toEqual(["2026", "2026"]);
    expect(found("Theo mục VI.6.1 của phụ lục", "VI.6")).toEqual(["VI.6"]);
  });
});

describe("markQuery", () => {
  it("marks only the whole question where it occurs, whatever its capitals", () => {
    expect(marked("Nghỉ phép năm: mỗi năm 12 ngày NGHỈ PHÉP, ngày nghỉ lễ.", "nghỉ phép")).toEqual([
      "*Nghỉ phép",
      "*NGHỈ PHÉP",
    ]);
  });

  it("marks the question's words, the longer first, only when the whole question occurs nowhere", () => {
    expect(
      marked("Ngày nghỉ lễ và ngày phép năm.", "nghỉ phép năm", ["phép năm", "nghỉ", "phép"]),
    ).toEqual(["nghỉ", "phép năm"]);
  });

  it("counts a one-word question as the whole question", () => {
    expect(marked("Số ngày phép còn lại.", "phép")).toEqual(["*phép"]);
  });

  it("finds a word stored with combining marks, a soft hyphen or a line break inside the phrase", () => {
    const decomposed = "nghỉ phép".normalize("NFD");
    expect(marked(`Quy định ${decomposed} năm.`, "nghỉ phép")).toEqual([`*${decomposed}`]);
    expect(marked("Quy định nghỉ­phép", "nghỉphép")).toEqual(["*nghỉ­phép"]);
    expect(marked("Quy định nghỉ\n   phép năm.", "nghỉ phép")).toEqual(["*nghỉ\n   phép"]);
  });

  it("marks whole words only", () => {
    expect(marked("Ban hành quy chế an toàn.", "an", ["an"])).toEqual(["*an"]);
    expect(marked("Ban hành quy chế.", "an", ["an"])).toEqual([]);
  });

  it("compares without diacritics only when the question was typed without any", () => {
    expect(marked("Quy định nghỉ phép năm, đơn xin.", "nghi phep")).toEqual(["*nghỉ phép"]);
    expect(marked("Đơn xin nghỉ.", "don", ["don"])).toEqual(["*Đơn"]);
    // One accent typed is a reader who means the accents: "phẹp" does not mark "phép".
    expect(marked("Quy định nghỉ phép năm.", "nghỉ phẹp", ["phẹp"])).toEqual([]);
  });

  it("stays inside the span it is given", () => {
    const raw = "năm trước. Trong năm nay có 12 ngày. năm sau";
    const start = raw.indexOf("Trong");
    const end = raw.indexOf(" năm sau");
    expect(marked(raw, "năm", ["năm"], { start, end })).toEqual(["*năm"]);
  });

  it("marks nothing for a blank question", () => {
    expect(marked("Quy định nghỉ phép.", "  ", [])).toEqual([]);
  });
});

describe("matchKind", () => {
  const kind = (raw: string, query: string) =>
    matchKind(normalizeForMatch(raw), { phrase: query, words: query.split(" ") });

  it("tells the whole question from some of its words from none", () => {
    expect(kind("Được nghỉ phép năm.", "nghỉ phép")).toBe("exact");
    expect(kind("Số ngày phép còn lại.", "nghỉ phép")).toBe("partial");
    expect(kind("Vắng mặt có lý do.", "nghỉ phép")).toBe("none");
  });
});

describe("sentenceAround", () => {
  const sentence = (
    raw: string,
    word: string,
    within?: { start: number; end: number },
    breaks?: number[],
  ) => {
    const start = raw.indexOf(word);
    const span = sentenceAround(raw, { start, end: start + word.length }, within, breaks);
    return raw.slice(span.start, span.end);
  };

  it("widens a mark to its sentence", () => {
    const raw = "Điều 4. Người lao động được nghỉ phép năm. Thời gian thử việc không tính.";
    expect(sentence(raw, "nghỉ phép")).toBe("Người lao động được nghỉ phép năm.");
  });

  it("does not end a sentence at a decimal point", () => {
    expect(sentence("Mức 12.500 đồng cho nghỉ phép.", "nghỉ phép")).toBe(
      "Mức 12.500 đồng cho nghỉ phép.",
    );
  });

  it("stops at a line break, a block start and the edges of the span", () => {
    expect(sentence("Nghỉ phép năm\nNgười lao động được nghỉ.", "được")).toBe(
      "Người lao động được nghỉ.",
    );
    const raw = "Nghỉ phép năm Người lao động được nghỉ.";
    expect(sentence(raw, "được", undefined, [raw.indexOf("Người")])).toBe(
      "Người lao động được nghỉ.",
    );
    expect(sentence(raw, "được", { start: raw.indexOf("lao"), end: raw.indexOf(" nghỉ.") })).toBe(
      "lao động được",
    );
  });

  it("takes the nearest block starts from more of them than a call can spread", () => {
    const raw = `${"a ".repeat(150_000)}nghỉ phép ${"b ".repeat(150_000)}`;
    const start = raw.indexOf("nghỉ phép");
    // A block start before every word: far beyond the engine's limit on spread arguments.
    const breaks = Array.from({ length: raw.length / 2 }, (_, index) => index * 2);
    const span = sentenceAround(raw, { start, end: start + "nghỉ phép".length }, undefined, breaks);
    expect(raw.slice(span.start, span.end)).toBe("nghỉ phép");
  });

  it("cuts a run-on sentence around the mark at word boundaries", () => {
    const raw = `${"chữ ".repeat(120)}nghỉ phép ${"chữ ".repeat(120)}hết.`;
    const found = sentence(raw, "nghỉ phép");
    expect(found.length).toBeLessThanOrEqual(320);
    expect(found).toContain("nghỉ phép");
    expect(found.startsWith("chữ")).toBe(true);
    expect(found.endsWith("chữ")).toBe(true);
  });
});

describe("normalizeForMatch", () => {
  it("maps every normalized character back to where it started in the source", () => {
    const raw = "  Doanh   thu\nquý 3  ";
    const { text, sources } = normalizeForMatch(raw);
    expect(text).toBe("doanh thu quý 3");
    expect(sources).toHaveLength(text.length);
    expect(raw.charAt(sources[0] ?? -1)).toBe("D");
    expect(raw.charAt(sources[text.indexOf("quý")] ?? -1)).toBe("q");
    expect(raw.charAt(sources[text.length - 1] ?? -1)).toBe("3");
  });
});
