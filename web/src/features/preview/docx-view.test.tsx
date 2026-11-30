import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DocxView } from "./docx-view";

// jsdom lays nothing out: docx-preview stands in with one A4 page 794 px wide, and the frame reports the width
// the panel leaves it.
vi.mock("docx-preview", () => ({
  renderAsync: (_blob: Blob, body: HTMLElement) => {
    body.innerHTML = '<section class="docx"><p>Báo cáo tài chính riêng</p></section>';
    return Promise.resolve();
  },
}));

let frame = 0;

beforeEach(() => {
  // Nor constructed stylesheets, which the Word reader adopts docx-preview's styles as.
  document.adoptedStyleSheets = [];
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.matches("section.docx") ? 794 : 0;
  });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      readonly report: ResizeObserverCallback;
      constructor(report: ResizeObserverCallback) {
        this.report = report;
      }
      observe() {
        this.report(
          [{ contentRect: { width: frame } } as ResizeObserverEntry],
          this as unknown as ResizeObserver,
        );
      }
      unobserve() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(document, "adoptedStyleSheets");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function pages(container: HTMLElement) {
  return container.querySelector<HTMLElement>('[data-slot="docx-pages"]')!;
}

it("scales a page wider than its frame down to the frame's width, as Chat's source panel shows it", async () => {
  frame = 358;
  const { container } = render(<DocxView blob={new Blob(["docx"])} onLoad={vi.fn()} />);

  await screen.findByText("Báo cáo tài chính riêng");
  await waitFor(() =>
    expect(Number(pages(container).style.getPropertyValue("--zoom-scale"))).toBeCloseTo(358 / 794),
  );
  expect(pages(container)).toHaveClass("zoom-scaled");
});

it("keeps a page that fits its frame at full size", async () => {
  frame = 900;
  const { container } = render(<DocxView blob={new Blob(["docx"])} onLoad={vi.fn()} />);

  await screen.findByText("Báo cáo tài chính riêng");
  expect(pages(container).style.getPropertyValue("--zoom-scale")).toBe("");
});
