import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as CodeRenderers from "@/components/assistant-ui/elements/code-renderers.aui";
import { i18n } from "@/i18n/index";
import { FilePreview, type PreviewCitations } from "./file-preview";
import type { PreviewContent } from "@/features/preview/content/preview-content";

// jsdom runs neither pdf.js nor its worker. The PDF reader's own frame and toolbar are what is rendered here;
// the end-to-end cases draw the pages.
vi.mock("react-pdf", () => ({
  Document: () => null,
  Page: () => null,
  pdfjs: { version: "0", PDFDataRangeTransport: class {} },
}));
vi.mock("@/features/preview/readers/pdf/loading/pdf-reader-worker", () => ({
  useReaderWorker: () => undefined,
}));
// Source is drawn plain and then again as other markup of the same text, as the syntax highlighter does once
// it has loaded; here the second rendering arrives on a timer instead of with a grammar.
vi.mock("@/components/assistant-ui/elements/code-renderers.aui", async (importOriginal) => {
  const { useEffect, useState } = await import("react");
  return {
    ...(await importOriginal<typeof CodeRenderers>()),
    HighlightedCode: ({ code }: { code: string }) => {
      const [highlighted, setHighlighted] = useState(false);
      useEffect(() => {
        const loaded = setTimeout(() => setHighlighted(true), 20);
        return () => clearTimeout(loaded);
      }, []);
      return (
        <pre data-highlighted={highlighted || undefined}>
          {highlighted ? (
            code.split("\n").map((line) => <span key={line}>{`${line}\n`}</span>)
          ) : (
            <code>{code}</code>
          )}
        </pre>
      );
    },
  };
});

// jsdom cannot lay out a Word file; the stand-in draws the blob's text as one paragraph per line.
vi.mock("docx-preview", () => ({
  renderAsync: async (blob: Blob, body: HTMLElement) => {
    const lines = (await blob.text()).split("\n");
    body.replaceChildren(
      ...lines.map((line) => Object.assign(document.createElement("p"), { textContent: line })),
    );
  },
}));

beforeEach(async () => {
  await i18n.changeLanguage("vi");
  // jsdom has no layout; the located passage is scrolled to in a real browser.
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  cleanup();
});

it("reports each citation where the locator placed it, and a passage not in the file as unlocated", async () => {
  const onPlaced = vi.fn();
  const text = "Doanh thu quý 3 đạt 412 tỷ đồng.\nChi phí quản lý tăng 12%.";
  const texts = ["Chi phí quản lý tăng 12%.", "Lợi nhuận sau thuế đạt 87 tỷ đồng."];
  // Markdown renders once: plain text is swapped for the highlighter's markup whenever the highlighter has
  // loaded, and its passages are placed again then, which would make the count below depend on timing.
  const preview = () => (
    <FilePreview
      content={{ kind: "markdown", text, truncated: false, bytes: text.length }}
      filename="bao-cao.md"
      download="/api/files/1/content"
      citations={{ texts, onPlaced }}
    />
  );
  const { rerender } = render(preview());

  await waitFor(() => expect(onPlaced).toHaveBeenCalledWith(["exact", "none"]));
  // The same citations on the next render are neither placed nor scrolled to again.
  rerender(preview());
  expect(onPlaced).toHaveBeenCalledTimes(1);
});

it("paints the reader's words over the located passage, above the related mark", async () => {
  // jsdom has no Custom Highlight API; this registry records what the preview registers.
  const registry = new Map<string, { ranges: Range[]; priority: number }>();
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
  const text = "Doanh thu quý 3 đạt 412 tỷ đồng.\nChi phí quản lý tăng 12%.";
  render(
    <FilePreview
      content={{ kind: "text", text, truncated: false, bytes: text.length }}
      filename="bao-cao.txt"
      download="/api/files/1/content"
      citations={{
        texts: ["Chi phí quản lý tăng 12%."],
        terms: { phrase: "doanh thu quản lý", words: ["doanh", "thu", "quản", "lý"] },
      }}
    />,
  );

  // "Doanh thu" is in the file but outside the cited passage, so it is left alone. The marks are placed again when the
  // highlighter's rendering takes the place of the plain one.
  await waitFor(() => {
    expect(registry.get("memoryos-citation-word")?.ranges.map((range) => range.toString())).toEqual(
      ["quản", "lý"],
    );
    // The passage is pointed at by the sentence holding the words, and the words sit over it.
    expect(registry.get("memoryos-citation")?.ranges.map((range) => range.toString())).toEqual([
      "Chi phí quản lý tăng 12%.",
    ]);
  });
  const words = registry.get("memoryos-citation-word");
  expect(words?.priority).toBeGreaterThan(registry.get("memoryos-citation")?.priority ?? 0);
  vi.unstubAllGlobals();
});

describe("a question's words in every text original", () => {
  const text = "Doanh thu quý 3 đạt 412 tỷ đồng.\nChi phí quản lý tăng 12%. Lãi vay giảm.";
  const csv = "Khoản mục,Ghi chú\nChi phí quản lý,tăng 12%\n";
  const laidOut = { offsetHeight: 600, offsetWidth: 800, clientHeight: 600, clientWidth: 800 };
  const row = { texts: ["Column 1: Chi phí quản lý\nColumn 2: tăng 12%"] };
  const passage = { texts: ["Chi phí quản lý tăng 12%. Lãi vay giảm."] };
  const sentence = "Chi phí quản lý tăng 12%.";
  let registry: Map<string, { ranges: Range[] }>;
  beforeEach(() => {
    for (const [property, value] of Object.entries(laidOut))
      Object.defineProperty(HTMLElement.prototype, property, { configurable: true, value });
    document.adoptedStyleSheets = [];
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
    for (const property of Object.keys(laidOut))
      Reflect.deleteProperty(HTMLElement.prototype, property);
  });

  const bytes = text.length;
  it.each<[string, PreviewContent, PreviewCitations, string | undefined]>([
    ["Word", { kind: "docx", blob: new Blob([text]) }, passage, sentence],
    ["Markdown", { kind: "markdown", text, truncated: false, bytes }, passage, sentence],
    ["plain text", { kind: "text", text, truncated: false, bytes }, passage, sentence],
    ["source", { kind: "code", text, truncated: false, bytes }, passage, sentence],
    // A sheet's faint mark lies under the words alone, never under their cell or row.
    ["CSV", { kind: "csv", text: csv, truncated: false, bytes }, row, undefined],
    [
      "Excel",
      { kind: "xlsx", sheets: [{ name: "Chi", csv, truncated: false }] },
      { ...row, rows: [{ sheet: "Chi", row: 1 }] },
      undefined,
    ],
  ])("are marked over their faintly marked sentence: %s", async (_, content, citations, around) => {
    const painted = (name: string) => registry.get(name)?.ranges.map((range) => range.toString());
    const show = (phrase?: string) =>
      render(
        <FilePreview
          content={content}
          filename="bao-cao"
          download="/api/files/1/content"
          citations={{
            ...citations,
            kinds: ["partial"],
            terms: phrase ? { phrase, words: phrase.split(" ") } : undefined,
          }}
        />,
      );
    const asked = show("chi phí quản lý");
    await waitFor(() => expect(painted("memoryos-citation-term")).toEqual(["Chi phí quản lý"]));
    expect(painted("memoryos-citation")).toEqual([around ?? "Chi phí quản lý"]);
    expect(painted("memoryos-citation-passage")).toBeUndefined();
    asked.unmount();

    const some = show("chi phí bán hàng");
    await waitFor(() => expect(painted("memoryos-citation-word")).toEqual(["Chi", "phí"]));
    expect(painted("memoryos-citation")).toEqual(around ? [around] : ["Chi", "phí"]);
    some.unmount();

    // A Chat citation asks no question: its passage keeps its own strength, and a sheet its row.
    show();
    if (!around) return;
    await waitFor(() => expect(painted("memoryos-citation-passage")).toEqual(passage.texts));
    expect(painted("memoryos-citation")).toBeUndefined();
  });
});

it("draws only the citation being read, and only edges a passage that holds none of the question", async () => {
  const registry = new Map<string, { ranges: Range[] }>();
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
  const text = "Doanh thu quý 3 đạt 412 tỷ đồng.\nChi phí quản lý tăng 12%.";
  const painted = (name: string) => registry.get(name)?.ranges.map((range) => range.toString());
  render(
    <FilePreview
      content={{ kind: "text", text, truncated: false, bytes: text.length }}
      filename="bao-cao.txt"
      download="/api/files/1/content"
      citations={{
        texts: ["Doanh thu quý 3 đạt 412 tỷ đồng.", "Chi phí quản lý tăng 12%."],
        terms: { phrase: "lợi nhuận", words: ["lợi", "nhuận"] },
        active: 1,
      }}
    />,
  );

  // The passage holds nothing of the question, so it is edged and never filled; the other is not drawn.
  await waitFor(() =>
    expect(painted("memoryos-citation-outline")).toEqual(["Chi phí quản lý tăng 12%."]),
  );
  expect(registry.has("memoryos-citation")).toBe(false);
  expect(registry.has("memoryos-citation-term")).toBe(false);
  expect(registry.has("memoryos-citation-word")).toBe(false);
  vi.unstubAllGlobals();
});

it("keeps a passage marked in source once the highlighter has replaced the plain rendering", async () => {
  const registry = new Map<string, { ranges: Range[] }>();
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
  const text = "Doanh thu quý 3 đạt 412 tỷ đồng.\nChi phí quản lý tăng 12%.";
  const { container } = render(
    <FilePreview
      content={{ kind: "text", text, truncated: false, bytes: text.length }}
      filename="bao-cao.txt"
      download="/api/files/1/content"
      citations={{ texts: ["Chi phí quản lý tăng 12%."] }}
    />,
  );
  const marked = () => registry.get("memoryos-citation-passage")?.ranges[0];
  await waitFor(() => expect(marked()?.toString()).toBe("Chi phí quản lý tăng 12%."));

  // The highlighter's own markup takes the place of the plain text the passage was first found in.
  await waitFor(() => expect(container.querySelector("pre[data-highlighted]")).not.toBeNull());
  await waitFor(() => expect(marked()?.toString()).toBe("Chi phí quản lý tăng 12%."));
  expect(marked()?.collapsed).toBe(false);
  vi.unstubAllGlobals();
});

it("keeps a passage marked when a Word file is drawn again, without scrolling the reader back to it", async () => {
  const registry = new Map<string, { ranges: Range[] }>();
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
  // jsdom has no constructed stylesheets; the Word view adopts the document's own.
  document.adoptedStyleSheets = [];
  const texts = ["Chi phí quản lý tăng 12%.", "Doanh thu quý 3 đạt 412 tỷ đồng."];
  const preview = (blob: Blob, active = 0) => (
    <FilePreview
      content={{ kind: "docx", blob }}
      filename="bao-cao.docx"
      download="/api/files/1/content"
      citations={{ texts, active }}
    />
  );
  const bytes = () => new Blob([texts.join("\n")]);
  const marked = () => registry.get("memoryos-citation-passage")?.ranges[0];
  const scrolled = vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => {});

  const first = bytes();
  const { container, rerender } = render(preview(first));
  await waitFor(() => expect(marked()?.toString()).toBe(texts[0]));
  expect(scrolled).toHaveBeenCalledTimes(1);
  const drawn = container.querySelector("[data-slot=docx-preview] p");

  // The same file arrives as another blob, so its text is replaced.
  const second = bytes();
  rerender(preview(second));
  await waitFor(() => expect(container.contains(drawn)).toBe(false));
  await waitFor(() => expect(container.contains(marked()?.startContainer ?? null)).toBe(true));
  expect(marked()?.toString()).toBe(texts[0]);
  expect(scrolled).toHaveBeenCalledTimes(1);

  // Choosing another citation still opens it.
  rerender(preview(second, 1));
  await waitFor(() => expect(marked()?.toString()).toBe(texts[1]));
  expect(scrolled).toHaveBeenCalledTimes(2);
  scrolled.mockRestore();
  vi.unstubAllGlobals();
});

it.each([
  ["a word of it", "lợi nhuận", undefined, "Lợi nhuận sau thuế đạt 87 tỷ đồng."],
  [
    "its sentence closest in meaning",
    "cổ tức",
    ["Chi phí quản lý tăng 12%."],
    "Chi phí quản lý tăng 12%.",
  ],
] as const)(
  "opens a passage of a text original at the first mark in it, not at its head: %s",
  async (_, phrase, meaning, opened) => {
    document.adoptedStyleSheets = [];
    const lines = [
      "Doanh thu quý 3 đạt 412 tỷ đồng.",
      "Chi phí quản lý tăng 12%.",
      "Lợi nhuận sau thuế đạt 87 tỷ đồng.",
    ];
    const scrolled: Element[] = [];
    const watched = vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(function (
      this: HTMLElement,
    ) {
      scrolled.push(this);
    });
    render(
      <FilePreview
        content={{ kind: "docx", blob: new Blob([lines.join("\n")]) }}
        filename="bao-cao.docx"
        download="/api/files/1/content"
        citations={{
          texts: [lines.join("\n")],
          terms: { phrase, words: phrase.split(" ") },
          kinds: [meaning ? "none" : "exact"],
          meaning,
        }}
      />,
    );
    await waitFor(() => expect(scrolled.at(-1)?.textContent).toBe(opened));
    watched.mockRestore();
  },
);

it("opens a Word passage that is not found at its heading, with its words marked and never as marked", async () => {
  const registry = new Map<string, { ranges: Range[] }>();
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
  document.adoptedStyleSheets = [];
  const scrolled: Element[] = [];
  const watched = vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(function (
    this: HTMLElement,
  ) {
    scrolled.push(this);
  });
  const onPlaced = vi.fn();
  const citations: PreviewCitations = {
    texts: ["BAN KIỂM SOÁT\n\n- Bà Bùi Thị Như Quỳnh: - Ông Ngô Hòa\nTrưởng ban: Thành viên"],
    sections: ["BAN KIỂM SOÁT"],
    terms: { phrase: "ban hang", words: ["ban", "hang"] },
    kinds: ["partial"],
    onPlaced,
  };
  render(
    <FilePreview
      content={{
        kind: "docx",
        blob: new Blob(["SVC\nBAN KIỂM SOÁT\n- Bà Lê Thị Mai\nChánh văn phòng"]),
      }}
      filename="bao-cao.docx"
      download="/api/files/1/content"
      citations={citations}
    />,
  );

  await waitFor(() => expect(onPlaced).toHaveBeenLastCalledWith(["approximate"]));
  expect(scrolled.at(-1)?.textContent).toBe("BAN KIỂM SOÁT");
  expect(registry.get("memoryos-citation-word")?.ranges.map(String)).toEqual(["BAN"]);
  expect(registry.has("memoryos-citation")).toBe(false);
  expect(registry.has("memoryos-citation-outline")).toBe(false);
  watched.mockRestore();
  vi.unstubAllGlobals();
});

it("steps between the cited passages of a PDF from the reader's own toolbar", async () => {
  const onActive = vi.fn();
  render(
    <FilePreview
      content={{ kind: "pdf", file: new Blob(["%PDF-"], { type: "application/pdf" }) }}
      filename="bao-cao.pdf"
      download="/api/files/3/content"
      citations={{ texts: ["Đoạn một.", "Đoạn hai.", "Đoạn ba."], active: 1, onActive }}
    />,
  );

  const toolbar = await screen.findByRole("toolbar", { name: "Điều khiển tài liệu" });
  // One toolbar: the steps sit beside the page and zoom controls, not in a second bar over them.
  expect(screen.getAllByRole("toolbar")).toHaveLength(1);
  expect(within(toolbar).getByText("2 / 3")).toBeVisible();
  expect(within(toolbar).getByRole("button", { name: "Thu nhỏ" })).toBeInTheDocument();
  await userEvent.click(within(toolbar).getByRole("button", { name: "Đoạn sau" }));
  await userEvent.click(within(toolbar).getByRole("button", { name: "Đoạn trước" }));
  expect(onActive.mock.calls).toEqual([[2], [0]]);
});

it("offers no steps for a PDF with one cited passage", async () => {
  render(
    <FilePreview
      content={{ kind: "pdf", file: new Blob(["%PDF-"], { type: "application/pdf" }) }}
      filename="bao-cao.pdf"
      download="/api/files/3/content"
      citations={{ texts: ["Đoạn một."], onActive: vi.fn() }}
    />,
  );

  const toolbar = await screen.findByRole("toolbar", { name: "Điều khiển tài liệu" });
  expect(within(toolbar).queryByRole("button", { name: "Đoạn sau" })).not.toBeInTheDocument();
});

it("offers the download for a file it cannot show", () => {
  render(
    <FilePreview content={{ kind: "doc" }} filename="cu.doc" download="/api/files/2/content" />,
  );

  expect(
    screen.getByText("Không xem trước được tệp .doc cũ. Hãy tải tệp xuống để mở."),
  ).toBeVisible();
  expect(screen.getByRole("link", { name: "Tải xuống" })).toHaveAttribute(
    "href",
    "/api/files/2/content",
  );
});

it("marks a picture's cited region and reports the citations as located, or not when the picture differs", async () => {
  // jsdom has no object URLs.
  URL.createObjectURL = () => "blob:picture";
  URL.revokeObjectURL = vi.fn();
  const onPlaced = vi.fn();
  const boxes = [
    {
      page: 1,
      left: 100,
      top: 300,
      right: 500,
      bottom: 900,
      origin: "TOPLEFT",
      frame: { width: 1000, height: 2000 },
    } as const,
  ];
  const show = (width: number) => {
    const { unmount } = render(
      <FilePreview
        content={{ kind: "image", blob: new Blob(["picture"], { type: "image/png" }) }}
        filename="hoa-don.png"
        download="/api/files/3/content"
        citations={{ texts: ["Tổng cộng 1.200.000"], boxes, onPlaced }}
      />,
    );
    const picture = screen.getByRole("img", { name: "hoa-don.png" });
    Object.defineProperty(picture, "naturalWidth", { value: width });
    Object.defineProperty(picture, "naturalHeight", { value: 2000 });
    fireEvent.load(picture);
    return unmount;
  };

  const unmount = show(1000);
  await waitFor(() => expect(onPlaced).toHaveBeenLastCalledWith(["exact"]));
  expect(screen.getByRole("img", { name: "Vùng được trích dẫn trên ảnh" })).toBeInTheDocument();
  unmount();

  show(1001);
  await waitFor(() => expect(onPlaced).toHaveBeenLastCalledWith(["none"]));
  expect(screen.queryByRole("img", { name: "Vùng được trích dẫn trên ảnh" })).toBeNull();
  Reflect.deleteProperty(URL, "createObjectURL");
  Reflect.deleteProperty(URL, "revokeObjectURL");
});

it("places a CSV citation on its row however far down the file, and marks the words of the one drawn", async () => {
  const laidOut = { offsetHeight: 600, offsetWidth: 800, clientHeight: 600, clientWidth: 800 };
  for (const [property, value] of Object.entries(laidOut))
    Object.defineProperty(HTMLElement.prototype, property, { configurable: true, value });
  // A row below the window is drawn once scrolled to, which jsdom does not do, so only its placement is checked.
  const registry = new Map<string, { ranges: Range[] }>();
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
  const body = Array.from({ length: 400 }, (_, index) => `Chi nhánh ${index + 1},${index * 7}`);
  const text = ["Khu vực,Doanh thu", ...body].join("\n");
  const onPlaced = vi.fn();
  render(
    <FilePreview
      content={{ kind: "csv", text, truncated: false, bytes: text.length }}
      filename="doanh-thu.csv"
      download="/api/files/4/content"
      citations={{
        texts: [
          "Column 1: Chi nhánh 2\nColumn 2: 7",
          "Column 1: Chi nhánh 390\nColumn 2: 2723",
          "Column 1: Không có\nColumn 2: 1",
        ],
        terms: { phrase: "nhánh", words: ["nhánh"] },
        onPlaced,
      }}
    />,
  );

  await waitFor(() => expect(onPlaced).toHaveBeenLastCalledWith(["exact", "exact", "none"]));
  await waitFor(() =>
    expect(registry.get("memoryos-citation-term")?.ranges.map((range) => range.toString())).toEqual(
      ["nhánh"],
    ),
  );
  expect(registry.get("memoryos-citation")?.ranges.map((range) => range.toString())).toEqual([
    "nhánh",
  ]);
  for (const property of Object.keys(laidOut))
    Reflect.deleteProperty(HTMLElement.prototype, property);
  vi.unstubAllGlobals();
});

it("marks a question opened on a CSV without a citation by its words, not by the cells around them", async () => {
  const laidOut = { offsetHeight: 600, offsetWidth: 800, clientHeight: 600, clientWidth: 800 };
  for (const [property, value] of Object.entries(laidOut))
    Object.defineProperty(HTMLElement.prototype, property, { configurable: true, value });
  const registry = new Map<string, { ranges: Range[] }>();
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
  const text = "Khu vực,Ghi chú\nHà Nội,Quán cà phê bán hàng tại Hà Nội\n";
  const { container } = render(
    <FilePreview
      content={{ kind: "csv", text, truncated: false, bytes: text.length }}
      filename="doanh-thu.csv"
      download="/api/files/4/content"
      citations={{ texts: [], terms: { phrase: "bán hàng", words: ["bán", "hàng"] } }}
    />,
  );

  await waitFor(() =>
    expect(registry.get("memoryos-citation")?.ranges.map((range) => range.toString())).toEqual([
      "bán hàng",
    ]),
  );
  const marked = container.querySelectorAll("td[data-marked]");
  expect(Array.from(marked, (cell) => cell.textContent)).toEqual([
    "Quán cà phê bán hàng tại Hà Nội",
  ]);
  for (const property of Object.keys(laidOut))
    Reflect.deleteProperty(HTMLElement.prototype, property);
  vi.unstubAllGlobals();
});

it.each([
  ["the row holds it", "Xi măng", "exact", "exact"],
  ["its column names hold it", "đơn giá", "exact", "exact"],
  ["neither the row nor its column names hold it", "thép cuộn", "partial", "unmatched"],
  ["the passage holds none of it", "thép cuộn", "none", "outlined"],
] as const)(
  "says of a workbook's cited row what its sheet marks of the question, and never fills it: %s",
  async (_, phrase, kind, found) => {
    const laidOut = { offsetHeight: 600, offsetWidth: 800, clientHeight: 600, clientWidth: 800 };
    for (const [property, value] of Object.entries(laidOut))
      Object.defineProperty(HTMLElement.prototype, property, { configurable: true, value });
    const onPlaced = vi.fn();
    const { container } = render(
      <FilePreview
        content={{
          kind: "xlsx",
          sheets: [{ name: "Giá", csv: "Mặt hàng,Đơn giá\nXi măng,1.234.567\n", truncated: false }],
        }}
        filename="bang-gia.xlsx"
        download="/api/files/5/content"
        citations={{
          texts: ["Mặt hàng: Xi măng\nĐơn giá: 1.234.567"],
          rows: [{ sheet: "Giá", row: 1 }],
          terms: { phrase, words: phrase.split(" ") },
          kinds: [kind],
          onPlaced,
        }}
      />,
    );

    await waitFor(() => expect(onPlaced).toHaveBeenLastCalledWith([found]));
    const row = container.querySelector('tr[aria-current="true"]');
    expect(row).not.toBeNull();
    expect(row?.className).not.toContain("bg-evidence-highlight-surface");
    for (const property of Object.keys(laidOut))
      Reflect.deleteProperty(HTMLElement.prototype, property);
  },
);

describe("verified evidence (#1006)", () => {
  it("is drawn only where its text is placed exactly, and reported unplaced otherwise", async () => {
    const registry = new Map<string, { ranges: Range[] }>();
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
    // The same row twice, under two headings: the locator would take the one under the heading the passage was read
    // under, approximately, which verified evidence never draws.
    const text = "Kế hoạch: Doanh thu 1.450\nThực hiện: Doanh thu 1.450\nLợi nhuận 182 tỷ đồng.";
    const placed = vi.fn();
    const preview = (texts: string[], sections: (string | undefined)[]) => (
      <FilePreview
        content={{ kind: "text", text, truncated: false, bytes: text.length }}
        filename="ke-hoach.txt"
        download="/api/files/1/content"
        citations={{ texts, sections, exactOnly: true, onPlaced: placed }}
      />
    );
    const view = render(preview(["Doanh thu 1.450"], ["Thực hiện"]));
    await waitFor(() => expect(placed).toHaveBeenLastCalledWith(["none"]));
    expect(registry.get("memoryos-citation-passage")?.ranges ?? []).toHaveLength(0);

    view.rerender(preview(["Lợi nhuận 182 tỷ đồng."], [undefined]));
    // The view swaps its plain text for the highlighted one, so the range is read once it settled on the new text.
    await waitFor(() => {
      expect(placed).toHaveBeenLastCalledWith(["exact"]);
      expect(
        registry.get("memoryos-citation-passage")?.ranges.map((range) => range.toString()),
      ).toEqual(["Lợi nhuận 182 tỷ đồng."]);
    });
    vi.unstubAllGlobals();
  });
});
