import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { HighlightLegend } from "./highlight-legend";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function openLegend() {
  await userEvent.click(screen.getByRole("button", { name: "Legend" }));
  return screen.findByRole("dialog", { name: "What the highlights mean" });
}

const rows = (legend: HTMLElement) =>
  Array.from(legend.querySelectorAll('[data-slot="legend-label"]'), (label) => label.textContent);

it("lists only the marks the PDF page beside it has drawn, and nothing of the passage being read", async () => {
  render(
    <div data-highlight-scope="">
      <span data-slot="pdf-citation-box" data-variant="hidden" />
      <span data-slot="pdf-citation-mark" data-whole="true" />
      <HighlightLegend searched surface="region" />
    </div>,
  );

  const legend = await openLegend();
  expect(rows(legend)).toEqual(["Matches your exact words"]);
  expect(legend.querySelector('[data-swatch="pdf-whole"]')).not.toBeNull();
  expect(legend).not.toHaveTextContent(/passage you are reading|margin/i);
  // No sentence is marked around the words, and a match by meaning is only outlined on a page.
  expect(legend).not.toHaveTextContent(/sentence holding/i);
  expect(
    within(legend).getByText(
      "Search matches both words and meaning: a passage that shares no word is only outlined.",
    ),
  ).toBeVisible();
});

it("says a text original marks the closest sentence of a passage that shares no word", async () => {
  vi.stubGlobal("CSS", { highlights: new Map([["memoryos-citation", {}]]) });
  render(
    <div data-highlight-scope="">
      <HighlightLegend searched surface="text" />
    </div>,
  );

  const legend = await openLegend();
  expect(rows(legend)).toEqual(["Related in meaning"]);
  expect(
    within(legend).getByText("The closest sentence, when the passage shares no word."),
  ).toBeVisible();
  expect(
    within(legend).getByText(
      "Search matches both words and meaning: a passage that shares no word has its closest sentence lightly marked, when there is one.",
    ),
  ).toBeVisible();
});

it("reads a scan's strokes and ignores the marks of another viewer on the page", async () => {
  render(
    <>
      <span data-slot="pdf-citation-mark" data-whole="true" />
      <div data-highlight-scope="">
        <svg data-slot="image-citation-box" data-shape="marks">
          <g data-mark="word" />
        </svg>
        <HighlightLegend searched surface="region" />
      </div>
    </>,
  );

  const legend = await openLegend();
  expect(rows(legend)).toEqual(["Matches some words"]);
  expect(legend.querySelector('[data-swatch="scan-word"]')).not.toBeNull();
});

it("reads a text original's marks from the page's highlight registry", async () => {
  vi.stubGlobal("CSS", {
    highlights: new Map([["memoryos-citation-word", {}]]),
  });
  render(
    <div data-highlight-scope="">
      <HighlightLegend searched surface="text" />
    </div>,
  );

  const legend = await openLegend();
  expect(rows(legend)).toEqual(["Matches some words"]);
  expect(legend.querySelector('[data-swatch="text-word"]')).not.toBeNull();
});

it("lists every mark before anything is drawn, and the cited passage alone without a question", async () => {
  const { unmount } = render(<HighlightLegend searched surface="text" />);
  expect(rows(await openLegend())).toEqual([
    "Matches your exact words",
    "Matches some words",
    "Related in meaning",
  ]);
  unmount();

  const region = render(<HighlightLegend searched surface="region" />);
  expect(rows(await openLegend())).toEqual(["Matches your exact words", "Matches some words"]);
  region.unmount();

  render(<HighlightLegend searched={false} surface="region" />);
  const legend = await openLegend();
  expect(rows(legend)).toEqual(["Cited passage"]);
  expect(within(legend).queryByText(/Search matches both/)).toBeNull();
});

it("names what it opens in a tooltip on keyboard focus", async () => {
  render(<HighlightLegend searched surface="region" />);

  await userEvent.tab();
  expect(screen.getByRole("button", { name: "Legend" })).toHaveFocus();
  expect(await screen.findByRole("tooltip")).toHaveTextContent("What the highlight colours mean");
});

it("closes on Escape and gives the focus back to its button", async () => {
  render(<HighlightLegend searched surface="region" />);
  await openLegend();

  await userEvent.keyboard("{Escape}");
  expect(screen.queryByRole("dialog", { name: "What the highlights mean" })).toBeNull();
  expect(screen.getByRole("button", { name: "Legend" })).toHaveFocus();
});
