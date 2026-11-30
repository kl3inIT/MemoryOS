import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse } from "msw";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GoogleDriveBrowseItemResponse } from "@/lib/hey-api/types.gen";
import { handleBrowseGoogleDriveCredential } from "@/lib/hey-api/msw.gen";
import { server } from "@/test/msw";
import { GoogleDrivePicker } from "./google-drive-picker";
import type { PickedItem } from "./google-drive-picker-selection";

const credentialId = "81c51573-31a9-4e67-91c5-f276960c94af";
const folder = (id: string, name: string): GoogleDriveBrowseItemResponse => ({
  id,
  name,
  mimeType: "application/vnd.google-apps.folder",
  kind: "FOLDER",
  selectable: true,
  supported: false,
  expandable: true,
});
const file = (id: string, name: string, supported = true): GoogleDriveBrowseItemResponse => ({
  id,
  name,
  mimeType: supported ? "text/plain" : "application/zip",
  kind: "FILE",
  selectable: supported,
  supported,
  expandable: false,
});
const pages: Record<string, { items: GoogleDriveBrowseItemResponse[]; nextCursor: string | null }> =
  {
    "|": {
      items: [
        {
          id: "my-drive",
          name: "My Drive",
          mimeType: "application/vnd.google-apps.folder",
          kind: "MY_DRIVE",
          selectable: false,
          supported: false,
          expandable: true,
        },
        ...["Finance", "Handbook"].map((name) => ({
          id: name.toLowerCase(),
          name,
          mimeType: null,
          kind: "SHARED_DRIVE" as const,
          selectable: false,
          supported: false,
          expandable: true,
        })),
      ],
      nextCursor: null,
    },
    "my-drive|": {
      items: [
        folder("contracts", "Contracts"),
        file("notes", "Notes.txt"),
        file("archive", "Archive.zip", false),
      ],
      nextCursor: "page-2",
    },
    "my-drive|page-2": { items: [file("later", "Later.txt")], nextCursor: null },
    "contracts|": { items: [file("deal", "Deal.txt")], nextCursor: null },
  };
const requests: string[] = [];

afterEach(() => {
  cleanup();
  requests.length = 0;
});

function setup(
  initial: { picked?: PickedItem[]; pastedText?: string } = {},
  onCredentialProblem?: () => void,
) {
  server.use(
    handleBrowseGoogleDriveCredential(({ request }) => {
      const url = new URL(request.url);
      const key = `${url.searchParams.get("parentId") ?? ""}|${url.searchParams.get("cursor") ?? ""}`;
      requests.push(key);
      const page = pages[key];
      return page
        ? HttpResponse.json({ credentialRevision: 1, ...page })
        : HttpResponse.json(
            { type: "about:blank", title: "Not found", status: 404, code: "SOURCE_NOT_FOUND" },
            { status: 404 },
          );
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let latest = { picked: initial.picked ?? [], pastedText: initial.pastedText ?? "" };
  function Harness() {
    const [value, setValue] = useState(latest);
    return (
      <GoogleDrivePicker
        credentialId={credentialId}
        policy={undefined}
        picked={value.picked}
        pastedText={value.pastedText}
        disabled={false}
        onCredentialProblem={onCredentialProblem}
        onChange={(next) => {
          latest = next;
          setValue(next);
        }}
      />
    );
  }
  render(
    <QueryClientProvider client={client}>
      <Harness />
    </QueryClientProvider>,
  );
  return { user: userEvent.setup(), value: () => latest };
}

async function openMyDrive(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: "Expand My Drive" }));
  await screen.findByText("Contracts");
}

describe("GoogleDrivePicker", () => {
  it("lists My Drive and each Shared drive at the top, none of them tickable", async () => {
    setup();
    for (const name of ["My Drive", "Finance", "Handbook"]) {
      expect(await screen.findByText(name)).toBeVisible();
      expect(screen.queryByRole("checkbox", { name: `Choose ${name}` })).toBeNull();
    }
  });

  it("opens a folder and lists its children", async () => {
    const { user } = setup();
    await openMyDrive(user);
    expect(screen.getByRole("checkbox", { name: "Choose Contracts" })).toBeEnabled();
    expect(screen.getByRole("checkbox", { name: "Choose Notes.txt" })).toBeEnabled();
  });

  it("ticking an opened folder ticks and disables its children and lists it as selected", async () => {
    const { user, value } = setup();
    await openMyDrive(user);
    await user.click(screen.getByRole("button", { name: "Expand Contracts" }));
    await user.click(await screen.findByRole("checkbox", { name: "Choose Deal.txt" }));
    await user.click(screen.getByRole("checkbox", { name: "Choose Contracts" }));
    const child = screen.getByRole("checkbox", { name: "Choose Deal.txt" });
    expect(child).toBeChecked();
    expect(child).toBeDisabled();
    expect(value().picked.map((item) => item.id)).toEqual(["contracts"]);
    const selected = screen.getByRole("list", { name: "Selected (1)" });
    expect(within(selected).getByText("Contracts")).toBeVisible();
  });

  it("loads the next page of a folder", async () => {
    const { user } = setup();
    await openMyDrive(user);
    await user.click(screen.getByRole("button", { name: "Load more items in My Drive" }));
    expect(await screen.findByText("Later.txt")).toBeVisible();
    expect(screen.getAllByText("Notes.txt")).toHaveLength(1);
    expect(requests.filter((key) => key === "my-drive|page-2")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Load more items in My Drive" })).toBeNull();
  });

  it("marks an unsupported file and offers no checkbox for it", async () => {
    const { user } = setup();
    await openMyDrive(user);
    const row = screen.getByText("Archive.zip").closest("li") as HTMLElement;
    expect(within(row).getByText("Unsupported")).toBeVisible();
    expect(screen.queryByRole("checkbox", { name: "Choose Archive.zip" })).toBeNull();
  });

  it("shows a loaded file named by a pasted link as ticked, and unticking removes the link", async () => {
    const { user, value } = setup({
      pastedText:
        "https://drive.google.com/file/d/notes/view\nhttps://drive.google.com/drive/folders/elsewhere",
    });
    await openMyDrive(user);
    const notes = screen.getByRole("checkbox", { name: "Choose Notes.txt" });
    expect(notes).toBeChecked();
    await user.click(notes);
    expect(value().pastedText).toBe("https://drive.google.com/drive/folders/elsewhere");
  });

  it("reports a credential that needs reconnecting once and does not retry on its own", async () => {
    const onCredentialProblem = vi.fn();
    setup({}, onCredentialProblem);
    server.use(
      handleBrowseGoogleDriveCredential(() => {
        requests.push("refused");
        return HttpResponse.json(
          {
            type: "about:blank",
            title: "Conflict",
            status: 409,
            code: "SOURCE_GOOGLE_AUTHENTICATION",
          },
          { status: 409 },
        );
      }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("Reconnect the Google account");
    expect(onCredentialProblem).toHaveBeenCalledTimes(1);
    expect(requests).toEqual(["refused"]);
  });

  it("removes a selected item from the selected list", async () => {
    const { user, value } = setup({
      picked: [{ id: "notes", name: "Notes.txt", kind: "FILE", mimeType: "text/plain" }],
    });
    await user.click(await screen.findByRole("button", { name: "Remove Notes.txt" }));
    expect(value().picked).toEqual([]);
  });
});
