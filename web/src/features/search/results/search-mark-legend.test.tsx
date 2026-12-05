import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it } from "vitest";
import { SearchMarkLegend } from "./search-mark-legend";

afterEach(cleanup);

it("explains each match badge with the mark its excerpt carries", async () => {
  render(<SearchMarkLegend />);

  await userEvent.click(screen.getByRole("button", { name: "Legend" }));
  const legend = await screen.findByRole("dialog", { name: "How to read the results" });
  const [exact, partial, none] = within(legend).getAllByRole("listitem");
  expect(within(exact!).getByText("Exact match")).toBeVisible();
  expect(within(exact!).getByText("The document holds your whole question.")).toBeVisible();
  expect(exact!.querySelector("mark")?.className).toContain("bg-pdf-highlight");
  expect(within(partial!).getByText("Partial match")).toBeVisible();
  expect(partial!.querySelector("mark")?.className).toContain("underline");
  expect(within(none!).getByText("Related in meaning")).toBeVisible();
  expect(
    within(none!).getByText(
      "No shared words but the same meaning; the opened document lightly marks the closest sentence.",
    ),
  ).toBeVisible();
});
