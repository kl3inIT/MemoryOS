import {
  focusManager,
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { OriginalView } from "./original-view";

afterEach(() => {
  focusManager.setFocused(undefined);
  onlineManager.setOnline(true);
  cleanup();
});

it("reads an opened original once, however often the reader leaves and comes back", async () => {
  const bytes = vi.fn(async () => new Blob(["# Báo cáo quý 3"]));
  render(
    <QueryClientProvider client={new QueryClient()}>
      <OriginalView
        reader={{ url: "/api/search/documents/1/original", bytes, sheets: vi.fn() }}
        filename="bao-cao.md"
        mediaType="text/markdown"
        texts={[]}
      />
    </QueryClientProvider>,
  );
  expect(await screen.findByText("Báo cáo quý 3")).toBeInTheDocument();

  await act(async () => {
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    onlineManager.setOnline(false);
    onlineManager.setOnline(true);
    await Promise.resolve();
  });
  expect(bytes).toHaveBeenCalledTimes(1);
});
