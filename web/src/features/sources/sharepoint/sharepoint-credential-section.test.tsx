import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import { ActionNotifications } from "@/components/ui/action-notifications";
import {
  handleCreateSharePointCredential,
  handleListSharePointCredentials,
} from "@/lib/hey-api/msw.gen";
import type {
  SharePointCredentialRequest,
  SharePointCredentialResponse,
} from "@/lib/hey-api/types.gen";
import { server } from "@/test/msw";
import { SharePointCredentialSection } from "./sharepoint-credential-section";

const saved: SharePointCredentialResponse = {
  id: "81c51573-31a9-4e67-91c5-f276960c94af",
  name: "Contoso SharePoint app",
  directoryId: "d1f4a9b0-0000-4000-8000-000000000001",
  clientId: "d1f4a9b0-0000-4000-8000-000000000002",
  cloud: "GLOBAL",
  authMethod: "CLIENT_SECRET",
  status: "ACTIVE",
  credentialRevision: 1,
  createdAt: "2026-09-01T10:00:00Z",
  updatedAt: "2026-09-01T10:00:00Z",
  sourceCount: 0,
  actions: ["test", "rename", "replace_authentication", "delete"],
};

describe("SharePoint credential step", () => {
  // The step reports the dialog's own save back to it as busy, so only the real wiring shows
  // whether that save still reaches the server.
  it("sends a new credential from its dialog", async () => {
    const sent: SharePointCredentialRequest[] = [];
    server.use(
      handleListSharePointCredentials({ body: [] }),
      handleCreateSharePointCredential(async ({ request }) => {
        sent.push(await request.json());
        return HttpResponse.json(saved, { status: 201 });
      }),
    );
    const onSelect = vi.fn<(credentialId: string) => void>();
    const user = userEvent.setup();
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <ActionNotifications>
          <SharePointCredentialSection selectedId={undefined} onSelect={onSelect} />
        </ActionNotifications>
      </QueryClientProvider>,
    );

    const create = screen.getByRole("button", { name: "Create New" });
    await waitFor(() => expect(create).toBeEnabled());
    await user.click(create);
    await user.type(screen.getByRole("textbox", { name: "Credential name" }), saved.name);
    await user.type(
      screen.getByRole("textbox", { name: "Directory (tenant) ID" }),
      saved.directoryId,
    );
    await user.type(
      screen.getByRole("textbox", { name: "Application (client) ID" }),
      saved.clientId,
    );
    await user.click(screen.getByLabelText("Client secret Value"));
    await user.paste("synthetic-secret-value");
    await user.click(screen.getByRole("button", { name: "Verify and save" }));

    await waitFor(() => expect(onSelect).toHaveBeenCalledWith(saved.id));
    expect(sent).toEqual([
      {
        name: saved.name,
        directoryId: saved.directoryId,
        clientId: saved.clientId,
        cloud: "GLOBAL",
        authMethod: "CLIENT_SECRET",
        clientSecret: "synthetic-secret-value",
      },
    ]);
  });
});
