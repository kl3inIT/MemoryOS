import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CsvView } from "./csv-view";

const csv = "Khu vực,Doanh thu\nHà Nội,120\nĐà Nẵng,80\nCần Thơ,45\n";

const LAID_OUT = { offsetHeight: 600, offsetWidth: 800, clientHeight: 600, clientWidth: 800 };

// Only the rows inside the scrolling window are rendered, and jsdom lays nothing out, so the window would be
// zero high and the sheet would come out empty. TanStack Virtual sizes the window by its client box and the lines by their offset box (virtual-core 3.19.6).
beforeEach(() => {
  for (const [property, value] of Object.entries(LAID_OUT))
    Object.defineProperty(HTMLElement.prototype, property, { configurable: true, value });
});

afterEach(() => {
  vi.unstubAllGlobals();
  for (const property of Object.keys(LAID_OUT))
    Reflect.deleteProperty(HTMLElement.prototype, property);
});

/** jsdom has no Custom Highlight API; this records what is painted, by highlight name. */
function painted() {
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
  return (name: string) => registry.get(name)?.ranges.map((range) => range.toString()) ?? [];
}

const ROW_FILL = "bg-evidence-highlight-surface";
const cells = (row: HTMLElement | undefined) => Array.from(row?.querySelectorAll("td") ?? []);

describe("CsvView", () => {
  it("marks the cited rows by their sheet row number and says which one is being read", () => {
    // Row 0 is the header line, so the extraction's rows 2 and 3 are the second and third data rows.
    render(<CsvView csv={csv} cited={[2, 3]} active={3} />);

    const rows = screen.getAllByRole("row");
    expect(rows[1]).not.toHaveAttribute("data-cited");
    expect(rows[2]).toHaveAttribute("data-cited", "true");
    expect(rows[3]).toHaveAttribute("data-cited", "true");
    expect(rows[3]).toHaveAttribute("aria-current", "true");
    expect(rows[2]).not.toHaveAttribute("aria-current");
  });

  it("marks nothing when no row was cited", () => {
    render(<CsvView csv={csv} />);
    for (const row of screen.getAllByRole("row")) expect(row).not.toHaveAttribute("data-cited");
  });

  it("marks the question's own words in the row being read, without filling the row or the cell", () => {
    const marks = painted();
    render(
      <CsvView
        csv={"Khu vực,Ghi chú\nHà Nội,Quán cà phê bán hàng tại Hà Nội\nĐà Nẵng,Kho hàng\n"}
        cited={[1]}
        active={1}
        terms={{ phrase: "bán hàng", words: ["bán", "hàng"] }}
      />,
    );
    const row = screen.getAllByRole("row")[1];
    expect(row).toHaveAttribute("aria-current", "true");
    expect(row).toHaveAttribute("data-marked", "true");
    expect(row?.className).not.toContain(ROW_FILL);
    expect(marks("memoryos-citation-term")).toEqual(["bán hàng"]);
    // The light mark lies under the words alone: neither the sentence around them nor the rest of the row.
    expect(marks("memoryos-citation")).toEqual(["bán hàng"]);
  });

  it("marks each word alone when the row does not hold the whole question", () => {
    const marks = painted();
    render(
      <CsvView
        csv={"Khu vực,Ghi chú\nHà Nội,Kho hàng tồn lâu ngày chưa bán\n"}
        cited={[1]}
        active={1}
        terms={{ phrase: "bán hàng", words: ["bán", "hàng"] }}
      />,
    );
    expect(marks("memoryos-citation-word")).toEqual(["hàng", "bán"]);
    expect(marks("memoryos-citation")).toEqual(["hàng", "bán"]);
    expect(screen.getAllByRole("row")[1]?.className).not.toContain(ROW_FILL);
  });

  it("marks the words of every cited row, and fills none of them, not even one holding none", () => {
    const marks = painted();
    render(
      <CsvView
        csv={csv}
        cited={[1, 2, 3]}
        active={1}
        terms={{ phrase: "Nội Nẵng", words: ["Nội", "Nẵng"] }}
      />,
    );
    const rows = screen.getAllByRole("row");
    expect(marks("memoryos-citation-word")).toEqual(["Nội", "Nẵng"]);
    expect(rows[2]).toHaveAttribute("data-marked", "true");
    expect(rows[2]?.className).not.toContain(ROW_FILL);
    expect(rows[3]).not.toHaveAttribute("data-marked");
    expect(rows[3]?.className).not.toContain(ROW_FILL);
  });

  it("shows the whole text of a cell that holds a marked word, and one line of the others", async () => {
    painted();
    const { rerender } = render(
      <CsvView
        csv={csv}
        cited={[2]}
        active={2}
        terms={{ phrase: "Đà Nẵng", words: ["Đà", "Nẵng"] }}
      />,
    );
    const row = screen.getAllByRole("row")[2];
    expect(cells(row)[0]).toHaveAttribute("data-marked", "true");
    expect(cells(row)[0]?.className).toContain("data-marked:whitespace-normal");
    expect(cells(row)[1]).not.toHaveAttribute("data-marked");

    rerender(<CsvView csv={csv} cited={[2]} active={2} terms={{ phrase: "80", words: ["80"] }} />);
    await waitFor(() => expect(cells(row)[1]).toHaveAttribute("data-marked", "true"));
    expect(cells(row)[0]).not.toHaveAttribute("data-marked");
  });

  it("brings the first marked cell of the row being read into view, once", () => {
    painted();
    const scrolled: Element[] = [];
    vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(function (
      this: HTMLElement,
    ) {
      scrolled.push(this);
    });
    const wide = "Khu vực,A,B,C,Ghi chú\nHà Nội,1,2,3,Kho hàng\nĐà Nẵng,4,5,6,Quán bán hàng\n";
    const terms = { phrase: "hàng", words: ["hàng"] };
    const view = (active: number, zoomed = false) => (
      <CsvView csv={wide} cited={[1, 2]} active={active} terms={terms} truncated={zoomed} />
    );
    const { rerender } = render(view(2));
    expect(scrolled.map((cell) => cell.textContent)).toEqual(["Quán bán hàng"]);
    rerender(view(2, true));
    expect(scrolled).toHaveLength(1);
    rerender(view(1));
    expect(scrolled.map((cell) => cell.textContent)).toEqual(["Quán bán hàng", "Kho hàng"]);
    vi.restoreAllMocks();
  });

  it("clears its marks when it leaves the page", () => {
    const marks = painted();
    const { unmount } = render(
      <CsvView csv={csv} cited={[2]} active={2} terms={{ phrase: "Đà Nẵng", words: ["Đà"] }} />,
    );
    expect(marks("memoryos-citation-term")).toEqual(["Đà Nẵng"]);
    unmount();
    expect(marks("memoryos-citation-term")).toEqual([]);
    expect(marks("memoryos-citation")).toEqual([]);
  });

  it("only edges the row being read when it holds none of the question", () => {
    render(
      <CsvView
        csv={csv}
        cited={[2]}
        active={2}
        terms={{ phrase: "lợi nhuận", words: ["lợi", "nhuận"] }}
      />,
    );
    const row = screen.getAllByRole("row")[2];
    expect(row).not.toHaveAttribute("data-marked");
    expect(row?.className).not.toContain(ROW_FILL);
    expect(row?.className).toContain("border-evidence-highlight-border");
  });

  it("fills the cited rows when no question was asked, as Chat cites them", () => {
    render(<CsvView csv={csv} cited={[2, 3]} active={2} />);
    const rows = screen.getAllByRole("row");
    expect(rows[2]?.className).toContain(ROW_FILL);
    expect(rows[3]?.className).toContain(ROW_FILL);
  });

  it("marks a question the row does not hold in the column names above it, when its passage holds it", () => {
    const marks = painted();
    const { rerender } = render(
      <CsvView
        csv={csv}
        cited={[2]}
        active={2}
        terms={{ phrase: "doanh thu", words: ["doanh", "thu"] }}
      />,
    );
    expect(marks("memoryos-citation-term")).toEqual(["Doanh thu"]);
    expect(marks("memoryos-citation")).toEqual(["Doanh thu"]);
    const header = screen.getAllByRole("columnheader");
    expect(header[1]).toHaveAttribute("data-marked", "true");
    expect(header[0]).not.toHaveAttribute("data-marked");

    // A row that holds the question has it marked in the row alone.
    rerender(
      <CsvView
        csv={csv}
        cited={[2]}
        active={2}
        terms={{ phrase: "Đà Nẵng", words: ["Đà", "Nẵng"] }}
      />,
    );
    expect(marks("memoryos-citation-term")).toEqual(["Đà Nẵng"]);

    // A passage whose label says it holds none of the question has nothing marked.
    rerender(
      <CsvView
        csv={csv}
        cited={[2]}
        active={2}
        terms={{ phrase: "doanh thu", words: ["doanh", "thu"] }}
        unsought={[2]}
      />,
    );
    expect(marks("memoryos-citation-term")).toEqual([]);
    expect(header[1]).not.toHaveAttribute("data-marked");
  });
});
