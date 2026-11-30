import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { CitationRegion } from "./citation-region";

afterEach(cleanup);

const outline: [number, number][] = [
  [0, 0.8],
  [0.9, 0],
  [1, 0.2],
  [0.1, 1],
];

it("draws the OCR's outline until the lines are read, then one polygon per line in its place", () => {
  const { rerender } = render(
    <CitationRegion slot="image-citation-box" label="Vùng" style={{}} outline={outline} />,
  );
  const region = screen.getByRole("img", { name: "Vùng" });
  expect(region).toHaveAttribute("data-shape", "outline");
  expect(region.querySelectorAll("polygon")).toHaveLength(1);

  rerender(
    <CitationRegion
      slot="image-citation-box"
      label="Vùng"
      style={{}}
      outline={outline}
      lines={[
        [
          [0, 0.1],
          [1, 0.1],
          [1, 0.3],
          [0, 0.3],
        ],
        [
          [0, 0.6],
          [0.7, 0.6],
          [0.7, 0.8],
          [0, 0.8],
        ],
      ]}
    />,
  );
  const lines = screen.getByRole("img", { name: "Vùng" });
  expect(lines).toHaveAttribute("data-shape", "lines");
  expect(lines).toHaveAttribute("data-slot", "image-citation-box");
  expect(
    Array.from(lines.querySelectorAll("polygon[data-band]"), (band) => band.getAttribute("points")),
  ).toEqual(["0,0.1 1,0.1 1,0.3 0,0.3", "0,0.6 0.7,0.6 0.7,0.8 0,0.8"]);
  // The strokes are cut to the OCR's outline, which stays the boundary, and have no edge of their own.
  const clip = lines.querySelector("clipPath");
  expect(clip?.querySelector("polygon")?.getAttribute("points")).toBe("0,0.8 0.9,0 1,0.2 0.1,1");
  expect(lines.querySelector("g")?.getAttribute("clip-path")).toBe(`url(#${clip?.id})`);
  // No question was asked: nothing is faint.
  expect(lines.querySelector("[data-faint]")).toBeNull();
  expect(lines.querySelector("polygon[data-band]")?.getAttribute("class")).not.toContain("stroke");
});

it("keeps the rounded box for a region with neither outline nor lines", () => {
  render(<CitationRegion slot="pdf-citation-box" label="Vùng" style={{}} />);
  expect(screen.getByRole("img", { name: "Vùng" }).tagName.toLowerCase()).toBe("span");
});

it("draws the question over the lines that hold it, which are marked faintly", () => {
  const line: [number, number][] = [
    [0, 0.1],
    [1, 0.1],
    [1, 0.3],
    [0, 0.3],
  ];
  const other: [number, number][] = [
    [0, 0.6],
    [0.7, 0.6],
    [0.7, 0.8],
    [0, 0.8],
  ];
  const slab: [number, number][] = [
    [0.2, 0.08],
    [0.5, 0.08],
    [0.5, 0.32],
    [0.2, 0.32],
  ];
  render(
    <CitationRegion
      slot="image-citation-box"
      label="Vùng"
      style={{}}
      outline={outline}
      lines={[line, other]}
      marks={[
        { slab, band: line, whole: true },
        { slab: other, whole: false },
      ]}
    />,
  );
  const region = screen.getByRole("img", { name: "Vùng" });
  // The lines are drawn as one group, at less than half their strength without a question, under the marks.
  const faint = region.querySelector("g[data-faint]");
  expect(Number(faint?.getAttribute("opacity"))).toBeLessThan(0.5);
  expect(Number(faint?.getAttribute("opacity"))).toBeGreaterThan(0);
  expect(faint?.querySelectorAll("polygon[data-band]")).toHaveLength(2);
  expect(faint?.querySelector("[data-mark]")).toBeNull();
  // Every stroke drawn is the one light mark.
  const strokes = [...region.querySelectorAll("polygon[data-band]")];
  expect(strokes.map((stroke) => stroke.getAttribute("class"))).toEqual([
    "fill-pdf-highlight",
    "fill-pdf-highlight",
  ]);
  // The whole question follows its line's stroke, cut to its slab, in the highlighter's darker step, at full strength.
  const [whole, word] = region.querySelectorAll("[data-mark]");
  expect(whole).toHaveAttribute("data-mark", "whole");
  const filled = whole!.querySelector("polygon")!;
  expect(filled.getAttribute("points")).toBe("0,0.1 1,0.1 1,0.3 0,0.3");
  expect(filled.getAttribute("class")).toBe("fill-pdf-highlight-border");
  const cut = filled.getAttribute("clip-path")!.slice(5, -1);
  expect(region.querySelector(`clipPath[id="${cut}"] polygon`)?.getAttribute("points")).toBe(
    "0.2,0.08 0.5,0.08 0.5,0.32 0.2,0.32",
  );
  expect(whole!.querySelector("polyline")).toBeNull();
  // A lone word is only underlined, along the slab's straight foot, as the Search card underlines it.
  expect(word).toHaveAttribute("data-mark", "word");
  expect(word!.querySelector("polygon")).toBeNull();
  expect(word!.querySelector("polyline")?.getAttribute("points")).toBe("0,0.8 0.7,0.8");
});

it.each(["hidden", "outline"] as const)(
  "never fills a region that holds none of the question (%s)",
  (variant) => {
    const { container, rerender } = render(
      <CitationRegion slot="pdf-citation-box" label="Vùng" style={{}} variant={variant} />,
    );
    const region = () => container.querySelector('[data-slot="pdf-citation-box"]');
    expect(region()).toHaveAttribute("data-variant", variant);
    expect(container.innerHTML).not.toMatch(/(bg|fill)-pdf-highlight[" ]/);

    // A tilted block is told by its own outline, as it would be filled in it.
    rerender(
      <CitationRegion
        slot="pdf-citation-box"
        label="Vùng"
        style={{}}
        outline={outline}
        variant={variant}
      />,
    );
    expect(container.innerHTML).not.toMatch(/(bg|fill)-pdf-highlight[" ]/);
    const edge = container.querySelector("polygon");
    if (variant === "hidden") {
      // It only takes the region's place, for the reader to be scrolled to: nothing of it is drawn or named.
      expect(region()).toBeEmptyDOMElement();
      expect(screen.queryByRole("img")).toBeNull();
    } else {
      expect(screen.getByRole("img", { name: "Vùng" })).toBe(region());
      expect(edge?.getAttribute("points")).toBe("0,0.8 0.9,0 1,0.2 0.1,1");
      expect(edge?.getAttribute("class")).toContain("fill-none");
    }
  },
);

it("draws a lone word along a stroke as an underline, never as a fill", () => {
  const line: [number, number][] = [
    [0, 0.1],
    [1, 0.1],
    [1, 0.3],
    [0, 0.3],
  ];
  const slab: [number, number][] = [
    [0.2, 0.08],
    [0.5, 0.08],
    [0.5, 0.32],
    [0.2, 0.32],
  ];
  render(
    <CitationRegion
      slot="image-citation-box"
      label="Vùng"
      style={{}}
      outline={line}
      lines={[line]}
      marks={[{ slab, band: line, whole: false }]}
    />,
  );
  const word = screen.getByRole("img", { name: "Vùng" }).querySelector('[data-mark="word"]')!;
  expect(word.querySelector("polygon")).toBeNull();
  expect(word.querySelector("polyline")?.getAttribute("points")).toBe("0.2,0.32 0.5,0.32");
});
