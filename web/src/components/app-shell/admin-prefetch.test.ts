import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { ASSISTANTS_SHOWN } from "@/lib/assistants-shown";
import { getCurrentIdentityQueryKey } from "@/lib/hey-api/@tanstack/react-query.gen";
import { adminEntryTo, mayWarmAdminPage } from "./admin-prefetch";

function clientWith(identity?: { capabilities: string[]; scopedCapabilities: string[] }) {
  const client = new QueryClient();
  if (identity) client.setQueryData(getCurrentIdentityQueryKey(), identity);
  return client;
}

describe("admin page warming", () => {
  it("warms only pages the signed-in person may open", () => {
    const groupManager = clientWith({ capabilities: [], scopedCapabilities: ["GROUPS_READ"] });
    expect(mayWarmAdminPage(groupManager, "groups")).toBe(true);
    expect(mayWarmAdminPage(groupManager, "users")).toBe(false);
    expect(mayWarmAdminPage(groupManager, "aiProviders")).toBe(false);
  });

  it("warms nothing before identity is known", () => {
    expect(mayWarmAdminPage(clientWith(), "sources")).toBe(false);
  });
});

describe("a hidden administration address", () => {
  it.each([
    [["SOURCES_READ", "AGENTS_MANAGE"], "/admin"],
    [["MODELS_MANAGE", "AGENTS_MANAGE"], "/admin/ai-providers"],
  ])("leads %j to %s", (capabilities, to) => {
    expect(adminEntryTo(clientWith({ capabilities, scopedCapabilities: [] }))).toBe(to);
  });

  it("leads to the administration's first page before identity is known", () => {
    expect(adminEntryTo(clientWith())).toBe("/admin");
  });

  it.skipIf(ASSISTANTS_SHOWN)("leads a person who only manages agents to their groups", () => {
    const manager = clientWith({ capabilities: ["AGENTS_MANAGE"], scopedCapabilities: [] });
    expect(adminEntryTo(manager)).toBe("/admin/groups");
    expect(mayWarmAdminPage(manager, "agents")).toBe(false);
  });
});
