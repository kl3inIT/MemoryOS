import type { BrowserContext, Page, Route } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "./axe";
import { expect, test } from "./deployment-policy";

/**
 * BF-01 "Give people access to private sources" as one business flow, with the administrator and the invited
 * person in separate browsers: invite by email (UC-17), activate and sign in into Basic (UC-01), add to the team's
 * group (UC-18), turn on the group's permission (UC-19), attach the team's Private Source to the group (UC-08),
 * find its document in Search (UC-09), then lose it on the next search after leaving the group.
 *
 * The routes below are one small stateful directory shared by both browsers: Group membership decides the
 * signed-in person's capabilities and which Private Source documents a search returns, as the API does. They
 * establish the browser flow; the server's own enforcement is covered by the API and core integration tests.
 */

const ADMIN_GROUP = "00000000-0000-4000-8000-0000000000a1";
const BASIC_GROUP = "00000000-0000-4000-8000-0000000000b1";
const TEAM_GROUP = "00000000-0000-4000-8000-0000000000c1";
const PUBLIC_SOURCE = "00000000-0000-4000-8000-0000000000d1";
const PRIVATE_SOURCE = "00000000-0000-4000-8000-0000000000d2";
const ADMIN_ID = "00000000-0000-4000-8000-0000000000e1";
const PERSON_ID = "00000000-0000-4000-8000-0000000000e2";
const INVITATION_ID = "00000000-0000-4000-8000-0000000000f1";
const PERSON_EMAIL = "nhanvien.moi@example.com";
const PERSON_NAME = "Lê Minh Thư";
const PUBLIC_TITLE = "Nội quy công ty 2026";
const PRIVATE_TITLE = "Bảng lương Phòng Nhân sự tháng 11";

const BASIC = [
  "SYSTEM_BASIC",
  "SEARCH_READ",
  "CHAT_READ",
  "CHAT_WRITE",
  "IMAGE_GENERATE",
  "LLM_GATEWAY_USE",
];
const EVERYTHING = [
  "SYSTEM_ADMIN",
  ...BASIC,
  "USERS_MANAGE",
  "GROUPS_READ",
  "GROUPS_MANAGE",
  "SOURCES_READ",
  "SOURCES_MANAGE",
  "SOURCES_DELETE",
  "MODELS_MANAGE",
  "MCP_MANAGE",
  "AUDIT_READ",
  "CHAT_HISTORY_READ",
];
const REGISTRY = [
  { id: "SYSTEM_ADMIN", editable: false, implies: [] },
  { id: "SYSTEM_BASIC", editable: false, implies: BASIC.slice(1) },
  { id: "USERS_MANAGE", editable: true, implies: [] },
  { id: "GROUPS_MANAGE", editable: true, implies: ["GROUPS_READ"] },
  { id: "SOURCES_MANAGE", editable: true, implies: ["SOURCES_READ", "SOURCES_DELETE"] },
  { id: "MODELS_MANAGE", editable: true, implies: [] },
  { id: "AUDIT_READ", editable: true, implies: [] },
  { id: "CHAT_HISTORY_READ", editable: true, implies: [] },
].map((capability) => ({ ...capability, label: capability.id, description: capability.id }));

type Person = {
  actorId: string;
  displayName: string | null;
  email: string;
  status: "ACTIVE" | "INVITED";
  role: "OWNER" | "MEMBER";
};
type Group = {
  id: string;
  name: string;
  systemKey: "ADMIN" | "BASIC" | null;
  capabilities: string[];
  members: Set<string>;
};
type Source = {
  id: string;
  name: string;
  access: "PUBLIC" | "PRIVATE";
  groups: Set<string>;
  document: string;
};

/** The organization as the server holds it; every write in the flow changes it, every read is derived from it. */
function directory() {
  const people = new Map<string, Person>([
    [
      ADMIN_ID,
      {
        actorId: ADMIN_ID,
        displayName: "Quản trị viên",
        email: "admin@example.com",
        status: "ACTIVE",
        role: "OWNER",
      },
    ],
  ]);
  const groups: Group[] = [
    {
      id: ADMIN_GROUP,
      name: "Admin",
      systemKey: "ADMIN",
      capabilities: ["SYSTEM_ADMIN"],
      members: new Set([ADMIN_ID]),
    },
    {
      id: BASIC_GROUP,
      name: "Basic",
      systemKey: "BASIC",
      capabilities: ["SYSTEM_BASIC"],
      members: new Set(),
    },
    {
      id: TEAM_GROUP,
      name: "Phòng Nhân sự",
      systemKey: null,
      capabilities: [],
      members: new Set(),
    },
  ];
  const sources: Source[] = [
    {
      id: PUBLIC_SOURCE,
      name: "Sổ tay nhân viên",
      access: "PUBLIC",
      groups: new Set(),
      document: PUBLIC_TITLE,
    },
    {
      id: PRIVATE_SOURCE,
      name: "Hồ sơ lương",
      access: "PRIVATE",
      groups: new Set(),
      document: PRIVATE_TITLE,
    },
  ];
  let revision = 1;
  const groupsOf = (actorId: string) => groups.filter((group) => group.members.has(actorId));
  const capabilities = (actorId: string) => {
    const granted = new Set<string>();
    for (const group of groupsOf(actorId))
      for (const capability of group.capabilities) {
        if (capability === "SYSTEM_ADMIN") EVERYTHING.forEach((value) => granted.add(value));
        else if (capability === "SYSTEM_BASIC") BASIC.forEach((value) => granted.add(value));
        else {
          granted.add(capability);
          for (const implied of REGISTRY.find((entry) => entry.id === capability)?.implies ?? [])
            granted.add(implied);
        }
      }
    return [...granted];
  };
  const readable = (actorId: string) => {
    const mine = new Set(groupsOf(actorId).map((group) => group.id));
    return sources.filter(
      (source) =>
        source.access === "PUBLIC" || [...source.groups].some((groupId) => mine.has(groupId)),
    );
  };
  return {
    people,
    groups,
    sources,
    groupsOf,
    capabilities,
    readable,
    changed: () => (revision += 1),
    get revision() {
      return revision;
    },
  };
}
type Directory = ReturnType<typeof directory>;

const page = (items: unknown[]) => ({
  items,
  page: 0,
  size: 20,
  totalItems: items.length,
  totalPages: items.length ? 1 : 0,
});
const groupPermissions = (group: Group) => ({
  manage: group.systemKey === null,
  manageMembers: group.systemKey !== "BASIC",
  delete: group.systemKey === null,
  editPermissions: group.systemKey === null,
  manageSources: group.systemKey === null,
});
const groupSummary = (group: Group) => ({
  id: group.id,
  name: group.name,
  systemKey: group.systemKey,
  memberCount: group.members.size,
  managerCount: 0,
  capabilities: group.capabilities,
  permissions: groupPermissions(group),
});
const sourceSummary = (source: Source) => ({
  id: source.id,
  name: source.name,
  type: "FILE",
  access: source.access,
  status: "SUCCEEDED",
  pendingWork: false,
  documentCount: 1,
  lastSucceededAt: "2026-12-01T08:00:00Z",
  errorCode: null,
  managerActorId: null,
  managerName: null,
  permissions: {
    edit: true,
    delete: true,
    publish: true,
    manageConfiguration: true,
    removeItems: true,
  },
});
const member = (person: Person) => ({
  actorId: person.actorId,
  displayName: person.displayName,
  email: person.email,
  accountType: "STANDARD",
  status: "ACTIVE",
  isManager: false,
  protectedOwner: person.role === "OWNER",
});
const documentId = (source: Source) => source.id.replace(/d(\d)$/, "9$1");
const searchResult = (source: Source) => ({
  documentId: documentId(source),
  generation: "00000000-0000-4000-8000-000000000101",
  title: source.document,
  mediaType: "application/pdf",
  sourceTypes: ["FILE"],
  authors: [],
  providerUrl: null,
  updatedAt: "2026-12-01T08:00:00Z",
  score: 0.8,
  sections: [
    {
      startOrdinal: 1,
      endOrdinal: 1,
      matchingOrdinal: 1,
      score: 0.8,
      content: `${source.document}: chế độ, quy định và hồ sơ liên quan.`,
      matchingContent: `${source.document}: chế độ, quy định và hồ sơ liên quan.`,
      provenance: [{ ordinal: 1, provenanceJson: "[]" }],
    },
  ],
});

/** Serves the directory to one browser, as the person `actorId()` names. */
async function serve(context: BrowserContext, org: Directory, actorId: () => string) {
  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, json: body });
  await context.route("**/api/identity/me", (route) => {
    const person = org.people.get(actorId());
    if (!person || person.status !== "ACTIVE") return json(route, { status: 401 }, 401);
    return json(route, {
      actorId: person.actorId,
      displayName: person.displayName,
      authorizationVersion: org.revision,
      uiLanguage: "vi",
      tenant: { displayName: "Công ty Mẫu", role: person.role },
      capabilities: org.capabilities(person.actorId),
      scopedCapabilities: [],
    });
  });
  await context.route("**/api/users**", (route) => {
    const people = [...org.people.values()];
    return json(route, {
      ...page(
        people.map((person) => ({
          actorId: person.status === "INVITED" ? null : person.actorId,
          invitationId: person.status === "INVITED" ? INVITATION_ID : null,
          displayName: person.displayName,
          email: person.email,
          emailVerified: person.status === "ACTIVE",
          profileIssuer: null,
          role: person.status === "INVITED" ? null : person.role,
          status: person.status,
          accountType: person.status === "INVITED" ? null : "STANDARD",
          groups: org.groupsOf(person.actorId).map(({ id, name, systemKey }) => ({
            id,
            name,
            systemKey,
          })),
          invitationExpiresAt: person.status === "INVITED" ? "2026-12-16T08:00:00Z" : null,
        })),
      ),
      counts: {
        active: people.filter((person) => person.status === "ACTIVE").length,
        inactive: 0,
        invited: people.filter((person) => person.status === "INVITED").length,
      },
    });
  });
  await context.route("**/api/invitations**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/invitations" && route.request().method() === "POST") {
      const { email } = route.request().postDataJSON();
      org.people.set(PERSON_ID, {
        actorId: PERSON_ID,
        displayName: null,
        email,
        status: "INVITED",
        role: "MEMBER",
      });
      return json(
        route,
        {
          invitation: {
            id: INVITATION_ID,
            email,
            status: "PENDING",
            createdAt: "2026-12-09T08:00:00Z",
            expiresAt: "2026-12-16T08:00:00Z",
            acceptedActorId: null,
            acceptedAt: null,
            revokedAt: null,
          },
          invitationUrl: "/invite/demo-invitation",
          delivery: "ACTIVATION_EMAIL_SENT",
        },
        201,
      );
    }
    if (path === "/api/invitations/current")
      return json(route, {
        tenantDisplayName: "Công ty Mẫu",
        expiresAt: "2026-12-16T08:00:00Z",
        continueUrl: "/invite/continue",
      });
    return json(route, { status: 404 }, 404);
  });
  // The invitation link and the sign-in it continues to are server redirects (Keycloak sits between them).
  await context.route("**/invite/demo-invitation", (route) =>
    route.fulfill({ status: 302, headers: { location: "/invitation" } }),
  );
  await context.route("**/invite/continue", (route) => {
    const person = org.people.get(PERSON_ID)!;
    person.status = "ACTIVE";
    person.displayName = PERSON_NAME;
    // UC-01: the first sign-in admits the person into the Basic group only.
    org.groups.find((group) => group.systemKey === "BASIC")!.members.add(PERSON_ID);
    org.changed();
    return route.fulfill({ status: 302, headers: { location: "/" } });
  });
  await context.route("**/api/groups**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const segments = path.split("/").slice(3);
    if (path === "/api/groups") return json(route, page(org.groups.map(groupSummary)));
    if (path === "/api/groups/capabilities") return json(route, { items: REGISTRY });
    const group = org.groups.find((item) => item.id === segments[0]);
    if (!group) return json(route, { status: 404 }, 404);
    if (segments.length === 1) return json(route, groupSummary(group));
    if (segments[1] === "members" && segments.length === 2) {
      if (request.method() === "POST") {
        for (const id of request.postDataJSON().actorIds) group.members.add(id);
        org.changed();
        return route.fulfill({ status: 204 });
      }
      return json(route, page([...group.members].map((id) => member(org.people.get(id)!))));
    }
    if (segments[1] === "members" && segments[3] === "remove") {
      group.members.delete(segments[2]!);
      org.changed();
      return route.fulfill({ status: 204 });
    }
    if (segments[1] === "candidates")
      return json(
        route,
        page(
          [...org.people.values()]
            .filter((person) => person.status === "ACTIVE" && !group.members.has(person.actorId))
            .map(member),
        ),
      );
    if (segments[1] === "capabilities" && request.method() === "POST") {
      group.capabilities = request.postDataJSON().capabilities;
      org.changed();
      return json(route, groupSummary(group));
    }
    if (segments[1] === "sources" && segments.length === 2) {
      const attached = org.sources.filter((source) => source.groups.has(group.id));
      return json(route, {
        items: attached.map(sourceSummary),
        removableSourceIds: attached.map((source) => source.id),
      });
    }
    if (segments[1] === "sources" && segments[3] === "remove") {
      org.sources.find((source) => source.id === segments[2])?.groups.delete(group.id);
      org.changed();
      return route.fulfill({ status: 204 });
    }
    return json(route, { status: 404 }, 404);
  });
  await context.route("**/api/sources**", (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/sources") return json(route, org.sources.map(sourceSummary));
    const [, , , sourceId, part] = path.split("/");
    const source = org.sources.find((item) => item.id === sourceId);
    if (!source || part !== "groups") return json(route, { status: 404 }, 404);
    if (request.method() === "POST") {
      source.groups = new Set(request.postDataJSON().groupIds);
      org.changed();
      return route.fulfill({ status: 204 });
    }
    return json(route, {
      items: org.groups
        .filter((group) => source.groups.has(group.id))
        .map(({ id, name, systemKey }) => ({ id, name, systemKey })),
    });
  });
  // The audit log of the inherited permission: no event recorded yet.
  await context.route("**/api/audit/**", (route) =>
    json(
      route,
      new URL(route.request().url()).pathname === "/api/audit/catalog"
        ? { actions: [] }
        : { items: [], nextCursor: null },
    ),
  );
  await context.route("**/api/search", (route) => {
    const request = route.request().postDataJSON();
    const results = org.readable(actorId()).map(searchResult);
    return json(route, {
      page: request.page ?? 0,
      hasMore: false,
      totalResults: results.length,
      candidateLimit: 500,
      sourceFacets: { total: results.length, types: [{ type: "FILE", count: results.length }] },
      results,
    });
  });
}

/** A named screenshot of a step, kept in the test's output folder as evidence of the flow. */
async function shot(target: Page, name: string) {
  await target.screenshot({ path: test.info().outputPath(`${name}.png`) });
}

async function search(person: Page) {
  await person.goto("/search");
  const query = person.getByRole("textbox", { name: "Tìm tài liệu" });
  await query.fill("chế độ lương thưởng");
  await query.press("Enter");
  await expect(person.getByRole("button", { name: PUBLIC_TITLE, exact: true })).toBeVisible();
}

async function openTeamGroup(admin: Page) {
  await admin.goto(`/admin/groups/${TEAM_GROUP}`);
  await expect(admin.getByRole("heading", { name: "Phòng Nhân sự" })).toBeVisible();
}

async function saveGroup(admin: Page) {
  await admin.getByRole("button", { name: "Lưu thay đổi", exact: true }).click();
  await admin.waitForURL((url) => url.pathname === "/admin/groups");
}

test("BF-01: an invited person reads a team's Private Source only while in its group", async ({
  page: admin,
  newPersonContext,
}) => {
  // Two browsers through invitation, three Group changes and three searches.
  test.slow();
  const org = directory();
  await serve(admin.context(), org, () => ADMIN_ID);
  const personBrowser = await newPersonContext();
  await serve(personBrowser, org, () => PERSON_ID);
  const person = await personBrowser.newPage();

  let invitationLink = "";
  await test.step("UC-17: the administrator invites the person by email", async () => {
    await admin.goto("/admin/users");
    await admin.getByRole("button", { name: "Mời thành viên" }).click();
    await admin.getByRole("textbox", { name: "Địa chỉ email" }).fill(PERSON_EMAIL);
    await admin.getByRole("textbox", { name: "Địa chỉ email" }).press("Enter");
    await expect(admin.getByRole("heading", { name: "Đã gửi email kích hoạt" })).toBeVisible();
    const link = admin.getByRole("dialog").getByRole("textbox").last();
    await expect(link).toHaveValue(/\/invite\/demo-invitation$/);
    invitationLink = new URL(await link.inputValue()).pathname;
    await shot(admin, "bf01-01-admin-invites");
    await expectNoSeriousA11yViolations(admin, '[role="dialog"]');
    await admin.getByRole("dialog").getByRole("button", { name: "Xong" }).click();
    await expect(admin.getByRole("row").filter({ hasText: PERSON_EMAIL })).toBeVisible();
  });

  await test.step("UC-01: the person activates, signs in and is admitted to Basic only", async () => {
    await person.goto(invitationLink);
    await expect(person.getByRole("heading", { name: "Tham gia Công ty Mẫu" })).toBeVisible();
    await shot(person, "bf01-02-invitation-landing");
    await expectNoSeriousA11yViolations(person);
    await person.getByRole("link", { name: "Tiếp tục đăng nhập" }).click();
    await expect(person).toHaveURL(/\/$/);
    await search(person);
    await expect(person.getByRole("button", { name: PRIVATE_TITLE, exact: true })).toHaveCount(0);
    await shot(person, "bf01-03-basic-sees-public-only");
  });

  await test.step("UC-18: the administrator adds the person to the team's group", async () => {
    await openTeamGroup(admin);
    const members = admin.getByRole("region", { name: "Thành viên nhóm", exact: true });
    await members.getByRole("button", { name: "Thêm", exact: true }).click();
    await members.getByRole("checkbox", { name: new RegExp(PERSON_EMAIL) }).check();
    await members.getByRole("button", { name: /Thêm \d|Thêm người đã chọn/ }).click();
    await expect(members.getByText(PERSON_EMAIL)).toBeVisible();
    await shot(admin, "bf01-04-admin-adds-member");
    await expectNoSeriousA11yViolations(admin);
    await saveGroup(admin);
    expect(org.groupsOf(PERSON_ID).map((group) => group.name)).toEqual(["Basic", "Phòng Nhân sự"]);
  });

  await test.step("UC-19: the administrator turns on the group's permission", async () => {
    await openTeamGroup(admin);
    await admin.getByRole("switch", { name: "Xem nhật ký audit" }).check();
    await shot(admin, "bf01-05-admin-grants-permission");
    await saveGroup(admin);
    // Members inherit the permissions of all their groups: the audit log opens for the person.
    await person.goto("/admin/audit");
    await expect(person.getByRole("link", { name: "Nhật ký audit" })).toBeVisible();
    await shot(person, "bf01-06-member-inherits-permission");
  });

  await test.step("UC-08: the group's manager attaches the team's Private Source", async () => {
    await openTeamGroup(admin);
    const sources = admin.getByRole("region", { name: "Nguồn dữ liệu", exact: true });
    await sources.getByRole("searchbox", { name: "Tìm nguồn" }).fill("lương");
    await sources.getByRole("button", { name: /Hồ sơ lương/ }).click();
    await expect(sources.getByRole("button", { name: "Gỡ Hồ sơ lương" })).toBeVisible();
    await shot(admin, "bf01-07-admin-attaches-private-source");
    await saveGroup(admin);
    expect([...org.sources[1]!.groups]).toEqual([TEAM_GROUP]);
  });

  await test.step("UC-09: the member now finds the Private Source's document", async () => {
    await search(person);
    await expect(person.getByRole("button", { name: PRIVATE_TITLE, exact: true })).toBeVisible();
    await shot(person, "bf01-08-member-finds-private-document");
    // The results page is not axe-checked until the app defect below is fixed (no app change here).
    test.info().annotations.push({
      type: "issue",
      description:
        "Search in Vietnamese: the Source filter buttons and the best-match buttons fail axe label-content-name-mismatch (serious).",
    });
  });

  await test.step("UC-18: removed from the group, the person loses it on the next search", async () => {
    await openTeamGroup(admin);
    await admin.getByRole("button", { name: `Xóa ${PERSON_EMAIL} khỏi Phòng Nhân sự` }).click();
    await admin.getByRole("alertdialog").getByRole("button", { name: "Gỡ thành viên" }).click();
    await saveGroup(admin);
    await search(person);
    await expect(person.getByRole("button", { name: PRIVATE_TITLE, exact: true })).toHaveCount(0);
    await shot(person, "bf01-09-removed-member-loses-access");
    // The permission came from the group too, so it goes with it.
    await person.goto("/admin/audit");
    await expect(
      person.getByRole("heading", { name: "Bạn không có quyền truy cập khu vực này." }),
    ).toBeVisible();
    await expect(person.getByRole("link", { name: "Nhật ký audit" })).toHaveCount(0);
  });
});
