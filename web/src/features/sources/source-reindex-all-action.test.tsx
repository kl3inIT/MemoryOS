import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ActionNotifications } from "@/components/ui/action-notifications";
import { handleReindexSource } from "@/lib/hey-api/msw.gen";
import { server } from "@/test/msw";
import { SourceReindexAllAction } from "./source-reindex-all-action";

const sourceId = "46337ebd-a134-41de-b322-196cd9be22c4";

afterEach(cleanup);

function setup(response: () => Response) {
  const posts: Request[] = [];
  server.use(
    handleReindexSource(({ request }) => {
      posts.push(request);
      return response();
    }),
  );
  const onRequested = vi.fn();
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ActionNotifications>
        <SourceReindexAllAction
          sourceId={sourceId}
          sourceName="Team Drive"
          disabled={false}
          onRequested={onRequested}
        />
      </ActionNotifications>
    </QueryClientProvider>,
  );
  return { user: userEvent.setup(), posts, onRequested };
}

describe("SourceReindexAllAction", () => {
  it("cancelling the confirmation posts nothing", async () => {
    const { user, posts } = setup(() =>
      HttpResponse.json({ queued: 1, alreadyQueued: 0, skipped: 0 }, { status: 202 }),
    );
    await user.click(screen.getByRole("button", { name: "Reindex all" }));
    expect(screen.getByRole("alertdialog")).toHaveTextContent(
      "Every file in Team Drive is indexed again from its stored content.",
    );
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(posts).toHaveLength(0);
  });

  it("confirming posts once and reports what was queued and skipped", async () => {
    const { user, posts, onRequested } = setup(() =>
      HttpResponse.json({ queued: 3, alreadyQueued: 0, skipped: 1 }, { status: 202 }),
    );
    await user.click(screen.getByRole("button", { name: "Reindex all" }));
    await user.click(screen.getAllByRole("button", { name: "Reindex all" }).at(-1) as HTMLElement);
    expect(await screen.findByText("3 files queued for reindexing. 1 skipped.")).toBeVisible();
    expect(posts).toHaveLength(1);
    expect(posts[0]?.headers.get("X-MemoryOS-CSRF")).toBe("1");
    expect(onRequested).toHaveBeenCalledTimes(1);
  });

  it("keeps the dialog open with safe copy when the Source is paused", async () => {
    const { user, onRequested } = setup(() =>
      HttpResponse.json(
        { type: "about:blank", title: "Conflict", status: 409, code: "SOURCE_CONFLICT" },
        { status: 409 },
      ),
    );
    await user.click(screen.getByRole("button", { name: "Reindex all" }));
    await user.click(screen.getAllByRole("button", { name: "Reindex all" }).at(-1) as HTMLElement);
    expect(await screen.findByRole("alertdialog")).toBeVisible();
    expect(screen.getByRole("alertdialog")).not.toHaveTextContent("SOURCE_CONFLICT");
    expect(onRequested).not.toHaveBeenCalled();
  });
});
