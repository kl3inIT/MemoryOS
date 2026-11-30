import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { expect, it, vi } from "vitest";
import type {
  ApplicationCapability,
  ApplicationSession,
} from "@/features/identity/application-session-context";
import { ApplicationSessionProvider } from "@/features/identity/application-session-provider";
import { ThemeProvider } from "@/features/theme/theme-provider";
import { ASSISTANTS_SHOWN } from "@/lib/assistants-shown";
import { AppShell } from "./app-shell";

function session(
  capabilities: ApplicationCapability[],
  displayName: string | null = null,
): ApplicationSession {
  return {
    actorId: "7b9f56d0-3026-4d2d-8e5f-1d6af6da93a1",
    authorizationVersion: 1,
    uiLanguage: "en",
    displayName,
    tenant: { displayName: "Công ty Mẫu", role: "MEMBER" },
    capabilities,
    scopedCapabilities: [],
  };
}
async function renderShell(
  path: string,
  capabilities: ApplicationCapability[],
  displayName: string | null = null,
) {
  vi.stubGlobal("scrollTo", vi.fn());
  const root = createRootRoute();
  const authenticated = createRoute({
    getParentRoute: () => root,
    id: "_authenticated",
    // As the real layout: a read before every load and an opening screen shown at once while it is pending.
    beforeLoad: async () => {
      await Promise.resolve();
    },
    pendingMs: 0,
    pendingMinMs: 0,
    pendingComponent: () => <p>Opening</p>,
    component: () => (
      <ApplicationSessionProvider session={session(capabilities, displayName)}>
        <ThemeProvider>
          <AppShell>
            <Outlet />
          </AppShell>
        </ThemeProvider>
      </ApplicationSessionProvider>
    ),
  });
  const admin = createRoute({ getParentRoute: () => authenticated, path: "admin" });
  const page = (parent: typeof admin, pagePath: string, text: string) =>
    createRoute({
      getParentRoute: () => parent,
      path: pagePath,
      component: () => (
        <>
          <p>{text}</p>
          <Link to="/admin/audit">Open audit</Link>
        </>
      ),
    });
  const router = createRouter({
    routeTree: root.addChildren([
      authenticated.addChildren([
        admin.addChildren([
          page(admin, "audit", "Audit page"),
          page(admin, "chat-history", "History page"),
          page(admin, "users", "Users page"),
        ]),
      ]),
    ]),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  await router.load();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

it("shows only the administration pages the session may open, in their sections", async () => {
  await renderShell("/admin/chat-history", ["AUDIT_READ", "CHAT_HISTORY_READ"]);

  const navigation = await screen.findByRole("navigation", { name: "Administration navigation" });
  expect(
    within(navigation)
      .getAllByRole("link")
      .map((link) => link.textContent),
  ).toEqual(["Groups", "Conversation history", "Audit log"]);
  expect(within(navigation).getByRole("link", { name: "Conversation history" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  expect(screen.getByText("History page")).toBeInTheDocument();
});

it("lists every administration section open, with no control to fold one", async () => {
  await renderShell("/admin/chat-history", ["AUDIT_READ", "CHAT_HISTORY_READ"]);

  const navigation = await screen.findByRole("navigation", { name: "Administration navigation" });
  expect(within(navigation).getByRole("group", { name: "Organization" })).toBeInTheDocument();
  expect(within(navigation).getByRole("group", { name: "Monitoring" })).toBeInTheDocument();
  expect(within(navigation).queryByRole("button")).not.toBeInTheDocument();
});

it.skipIf(ASSISTANTS_SHOWN)(
  "lists no agents page and names its section for the tools left",
  async () => {
    await renderShell("/admin/audit", ["AUDIT_READ", "AGENTS_MANAGE", "MCP_MANAGE"]);

    const navigation = await screen.findByRole("navigation", { name: "Administration navigation" });
    const tools = within(navigation).getByRole("group", { name: "Tools" });
    expect(
      within(tools)
        .getAllByRole("link")
        .map((link) => link.getAttribute("href")),
    ).toEqual(["/admin/mcp", "/admin/mcp-endpoint"]);
  },
);

it("names the person on the account button and keeps the role in its menu", async () => {
  const user = userEvent.setup();
  await renderShell("/admin/audit", ["AUDIT_READ"], "Nhữ Nhật");

  await user.click(await screen.findByRole("button", { name: "Nhữ Nhật" }));

  expect(await screen.findByText("Member")).toBeInTheDocument();
});

it("names the role on the account button when the identity provider sent a blank name", async () => {
  await renderShell("/admin/audit", ["AUDIT_READ"], "   ");

  expect(await screen.findByRole("button", { name: "Member" })).toBeInTheDocument();
});
it("keeps the sidebar mounted while moving between administration pages", async () => {
  const user = userEvent.setup();
  await renderShell("/admin/chat-history", ["AUDIT_READ", "CHAT_HISTORY_READ"]);

  expect(await screen.findByRole("img", { name: "MemoryOS" })).toBeVisible();
  await user.click(await screen.findByRole("button", { name: "Collapse sidebar" }));
  expect(
    within(screen.getByRole("button", { name: "Expand sidebar" })).getByRole("img", {
      name: "MemoryOS",
    }),
  ).toBeVisible();
  await user.click(screen.getByRole("link", { name: "Open audit" }));

  expect(await screen.findByText("Audit page")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Expand sidebar" })).toBeInTheDocument();
  expect(screen.queryByText("Opening")).not.toBeInTheDocument();
});

it("refuses an administration page the session may not open, without the administration frame", async () => {
  await renderShell("/admin/users", ["AUDIT_READ"]);

  expect(await screen.findByRole("heading", { level: 1 })).toBeInTheDocument();
  expect(screen.queryByText("Users page")).not.toBeInTheDocument();
  expect(
    screen.queryByRole("navigation", { name: "Administration navigation" }),
  ).not.toBeInTheDocument();
});
