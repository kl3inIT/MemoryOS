import { cleanup, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { queryTerms } from "@/features/search/results/search-presentation";
import { DocumentPreviewContent } from "./document-preview-content";
import type { DocumentSelection } from "./document-preview-dialog";
import type { DocumentReading } from "./document-reading";

const PASSAGES = [
  {
    ordinal: 0,
    content: "Title: Quy chế nghỉ phép\nĐiều 4. Người lao động được nghỉ phép năm 12 ngày.",
  },
  { ordinal: 1, content: "Title: Quy chế nghỉ phép\nĐơn gửi trưởng phòng trước ba ngày làm việc." },
];

function show(query: string, title = "Quy chế nghỉ phép", ordinal = 0) {
  const match = { from: 0, matchingOrdinal: ordinal };
  const selection: DocumentSelection = {
    documentId: "d",
    generation: "g",
    title,
    matches: [match],
    activeMatchIndex: 0,
    terms: queryTerms(query),
  };
  // The passage list reads only these members of the reading it shares with the original.
  const reading = {
    activeMatchIndex: 0,
    activeMatch: match,
    from: 0,
    detail: {
      isPending: false,
      isError: false,
      data: { passages: PASSAGES, hasMore: false },
    },
    page: vi.fn(),
    select: vi.fn(),
  } as unknown as DocumentReading;
  render(<DocumentPreviewContent selection={selection} reading={reading} />);
  return screen.getByRole("article", { name: "Selected passage" });
}

describe("DocumentPreviewContent", () => {
  it("opens the selected passage at its first mark, and at its head when it holds none", () => {
    const scrolled: Element[] = [];
    vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(function (
      this: HTMLElement,
    ) {
      scrolled.push(this);
    });
    const marked = show("nghỉ phép");
    expect(scrolled.at(-1)).toBe(marked.querySelector("[data-passage-body]"));
    cleanup();

    const unmarked = show("mức lương", "Quy chế nghỉ phép", 1);
    expect(scrolled.at(-1)).toBe(unmarked);
    vi.restoreAllMocks();
  });

  it("marks the question inside the selected passage instead of filling it", () => {
    const passage = show("nghỉ phép");
    expect(passage).toHaveAttribute("data-marked", "true");
    expect(passage.className).toContain("bg-surface-base");
    expect(passage).toHaveTextContent("Selected passage");
  });

  it("says a passage holding none of the question was found by the title, outlined and not filled", () => {
    const passage = show("nghỉ phép", "Quy chế nghỉ phép", 1);
    expect(passage).not.toHaveAttribute("data-marked");
    expect(passage.className).toContain("border-evidence-highlight-border");
    expect(passage.className).not.toContain("bg-evidence-highlight-surface");
    expect(passage).toHaveTextContent("Title match");
  });

  it("says a passage holding none of the question and none in the title is related in meaning", () => {
    const passage = show("mức lương tối thiểu", "Quy chế nghỉ phép", 1);
    expect(passage).not.toHaveAttribute("data-marked");
    expect(passage).toHaveTextContent("Related in meaning");
  });
});
