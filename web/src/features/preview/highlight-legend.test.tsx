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

it("lists only the marks the PDF page beside it has drawn, and no bar of the passage being read", async () => {
  render(
    <div data-highlight-scope="">
      <span data-slot="pdf-citation-box" data-variant="hidden" />
      <span data-slot="pdf-citation-focus" />
      <span data-slot="pdf-citation-mark" data-whole="true" />
      <HighlightLegend searched surface="region" />
    </div>,
  );

  const legend = await openLegend();
  expect(rows(legend)).toEqual(["Matches your exact words", "Related text"]);
  expect(legend.querySelector('[data-swatch="pdf-whole"]')).not.toBeNull();
  expect(legend).not.toHaveTextContent(/passage you are reading|margin/i);
  // The words are strong and the sentence or line holding them faint, in the swatch as on the page.
  expect(legend.querySelector('[data-swatch="region-related"] .opacity-25')).not.toBeNull();
  expect(
    within(legend).getByText("The sentence or line holding your words, faintly marked."),
  ).toBeVisible();
  // A match by meaning is only outlined on a page, so the note does not say it may be marked.
  expect(
    within(legend).getByText(
      "Search matches both words and meaning: a passage that shares no word is only outlined.",
    ),
  ).toBeVisible();
});

it("shows a passage cited without a question at its own strength", async () => {
  const { unmount } = render(
    <div data-highlight-scope="">
      <span data-slot="pdf-citation-box" />
      <HighlightLegend searched={false} surface="region" />
    </div>,
  );
  const legend = await openLegend();
  expect(rows(legend)).toEqual(["Cited passage"]);
  expect(legend.querySelector('[data-swatch="region-passage"] .opacity-55')).not.toBeNull();
  expect(legend).not.toHaveTextContent(/faint/i);
  unmount();

  vi.stubGlobal("CSS", { highlights: new Map([["memoryos-citation-passage", {}]]) });
  render(
    <div data-highlight-scope="">
      <HighlightLegend searched={false} surface="text" />
    </div>,
  );
  expect((await openLegend()).querySelector('[data-swatch="text-passage"]')).not.toBeNull();
});

it("reads a scan's strokes and ignores the marks of another viewer on the page", async () => {
  render(
    <>
      <span data-slot="pdf-citation-mark" data-whole="true" />
      <div data-highlight-scope="">
        <svg data-slot="image-citation-box">
          <polygon data-band="" />
          <g data-mark="word" />
        </svg>
        <HighlightLegend searched surface="region" />
      </div>
    </>,
  );

  const legend = await openLegend();
  expect(rows(legend)).toEqual(["Matches some words", "Related text"]);
  expect(legend.querySelector('[data-swatch="scan-word"]')).not.toBeNull();
});

it("reads a text original's marks from the page's highlight registry", async () => {
  vi.stubGlobal("CSS", {
    highlights: new Map([
      ["memoryos-citation", {}],
      ["memoryos-citation-word", {}],
    ]),
  });
  render(
    <div data-highlight-scope="">
      <HighlightLegend searched surface="text" />
    </div>,
  );

  const legend = await openLegend();
  expect(rows(legend)).toEqual(["Matches some words", "Related text"]);
  expect(legend.querySelector('[data-swatch="text-word"]')).not.toBeNull();
  expect(
    within(legend).getByText(
      "The sentence holding your words, faintly marked; when the passage shares none, its closest sentence in meaning, if any.",
    ),
  ).toBeVisible();
  expect(
    within(legend).getByText(
      "Search matches both words and meaning, so a passage may be marked without sharing a word.",
    ),
  ).toBeVisible();
});

it("lists every mark before anything is drawn, and the cited passage alone without a question", async () => {
  const { unmount } = render(<HighlightLegend searched surface="text" />);
  expect(rows(await openLegend())).toEqual([
    "Matches your exact words",
    "Matches some words",
    "Related text",
  ]);
  unmount();

  const region = render(<HighlightLegend searched surface="region" />);
  expect(rows(await openLegend())).toEqual([
    "Matches your exact words",
    "Matches some words",
    "Related text",
  ]);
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
