import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import { ActionNotifications } from "@/components/ui/action-notifications";
import { handleCreateLarkCredential, handleListLarkCredentials } from "@/lib/hey-api/msw.gen";
import type { LarkCredentialRequest, LarkCredentialResponse } from "@/lib/hey-api/types.gen";
import { server } from "@/test/msw";
import { LarkCredentialSection } from "./lark-credential-section";

const saved: LarkCredentialResponse = {
  id: "5d0f6a4e-9a55-4a0f-9a3b-6d9a2a3c1f10",
  name: "Contoso Lark",
  region: "LARK",
  appId: "cli_a1b2c3d4e5f6a7b8",
  status: "ACTIVE",
  botName: "MemoryOS",
  missingScopes: [],
  credentialRevision: 1,
  createdAt: "2026-10-01T10:00:00Z",
  updatedAt: "2026-10-01T10:00:00Z",
  sourceCount: 0,
  actions: ["test", "rename", "replace_secret", "delete"],
};

describe("Lark credential step", () => {
  // The step reports the dialog's own save back to it as busy, so only the real wiring shows
  // whether that save still reaches the server.
  it("sends a new credential from its dialog", async () => {
    const sent: LarkCredentialRequest[] = [];
    server.use(
      handleListLarkCredentials({ body: [] }),
      handleCreateLarkCredential(async ({ request }) => {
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
          <LarkCredentialSection selectedId={undefined} onSelect={onSelect} />
        </ActionNotifications>
      </QueryClientProvider>,
    );

    const create = screen.getByRole("button", { name: "Create New" });
    await waitFor(() => expect(create).toBeEnabled());
    await user.click(create);
    await user.type(screen.getByRole("textbox", { name: "Credential name" }), saved.name);
    await user.type(screen.getByRole("textbox", { name: "App ID" }), saved.appId);
    await user.click(screen.getByLabelText("App Secret"));
    await user.paste("synthetic-app-secret");
    await user.click(screen.getByRole("button", { name: "Verify and save" }));

    await waitFor(() => expect(onSelect).toHaveBeenCalledWith(saved.id));
    expect(sent).toEqual([
      {
        name: saved.name,
        region: "LARK",
        appId: saved.appId,
        appSecret: "synthetic-app-secret",
      },
    ]);
  });
});
