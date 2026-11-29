import { expect, test } from "@playwright/test";
import { ASSISTANTS_SHOWN } from "../../src/lib/assistants-shown";
import { fixtureModels } from "../fixtures/chat-data.ts";

test.beforeEach(async ({ page }) => {
  await page.route("**/api/identity/me", (route) =>
    route.fulfill({
      json: {
        actorId: "e62a621f-41d2-4853-aa76-b600dafd8e34",
        authorizationVersion: 1,
        uiLanguage: "vi",
        tenant: { displayName: "Test tenant", role: "MEMBER" },
        capabilities: [
          "SYSTEM_BASIC",
          "SEARCH_READ",
          "CHAT_READ",
          "CHAT_WRITE",
          "IMAGE_GENERATE",
          "LLM_GATEWAY_USE",
        ],
        scopedCapabilities: [],
      },
    }),
  );
});

for (const title of ["Chat", "Search"]) {
  test(`shows the saved ${title} title as a plain header title`, async ({ page }) => {
    const session = await (
      await page.request.post("/api/chat/test-fixture", { data: { title } })
    ).json();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/chat/${session.id}`);
    const header = page.getByRole("banner");
    await expect(header.getByRole("button", { name: `Thao tác hội thoại ${title}` })).toBeVisible();
    await expect(header.getByText(title, { exact: true })).toBeVisible();
    // Search has its own sidebar entry; no page offers a header Chat/Search mode menu.
    await expect(header.getByRole("button", { name: /chuyển chế độ/ })).toHaveCount(0);
    await page.goto("/");
    await expect(header).toContainText("Chat");
    await expect(header.getByRole("button", { name: /chuyển chế độ/ })).toHaveCount(0);
    await page.goto("/search");
    await expect(header).toContainText("Tìm tài liệu");
    await expect(header.getByRole("button", { name: /chuyển chế độ/ })).toHaveCount(0);
  });
}

test("keeps the project dialog and draft when the creation response is malformed", async ({
  page,
}) => {
  await page.route("**/api/chat/projects", (route) =>
    route.request().method() === "POST"
      ? route.fulfill({ status: 201, json: { id: "40000000-0000-4000-8000-000000000003" } })
      : route.continue(),
  );
  await page.goto("/projects");
  await page.getByRole("main").getByRole("button", { name: "Tạo dự án", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Tạo dự án" });
  await dialog.getByLabel("Tên dự án").fill("Project draft to preserve");
  await dialog.getByRole("button", { name: "Tạo dự án", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("Chưa xác nhận được kết quả");
  await expect(dialog.getByLabel("Tên dự án")).toHaveValue("Project draft to preserve");
  await expect(page).toHaveURL(/\/projects$/);
  await dialog.getByRole("button", { name: "Đóng", exact: true }).click();
  await expect(dialog).toHaveCount(0);
});

test("does not mark an assistant unavailable while its settings are loading", async ({ page }) => {
  test.skip(!ASSISTANTS_SHOWN, "the web app hides its assistants, and with them this field");
  const session = await (
    await page.request.post("/api/chat/test-fixture", { data: { title: "Loading settings" } })
  ).json();
  let releasePersonas = () => {};
  const pending = new Promise<void>((resolve) => {
    releasePersonas = resolve;
  });
  let available = true;
  await page.route("**/api/chat/personas?*", async (route) => {
    await pending;
    await route.fulfill({
      json: available
        ? [
            {
              id: session.personaId,
              name: "Available assistant",
              builtin: true,
              permissions: { edit: false, delete: false },
              revision: 0,
              description: "",
              instructions: "",
              starterPrompts: [],
              sourceIds: [],
              tools: ["search", "web_search", "image_generation"],
            },
          ]
        : [],
    });
  });
  const openSettings = async () => {
    await page
      .getByRole("banner")
      .getByRole("button", { name: "Thao tác hội thoại Loading settings" })
      .click();
    await page.getByRole("menuitem", { name: "Cấu hình hội thoại" }).click();
  };
  await page.goto(`/chat/${session.id}`);
  await openSettings();
  const dialog = page.getByRole("dialog", { name: "Cấu hình hội thoại" });
  try {
    await expect(dialog.getByRole("button", { name: "Lưu", exact: true })).toBeDisabled();
    await expect(dialog.getByRole("option", { name: "Trợ lý không còn khả dụng" })).toHaveCount(0);
  } finally {
    releasePersonas();
  }
  await expect(dialog.getByRole("option", { name: "Available assistant" })).toHaveCount(1);
  await expect(dialog.getByRole("combobox", { name: "Trợ lý", exact: true })).toHaveValue(
    session.personaId,
  );
  await expect(dialog.getByRole("button", { name: "Lưu", exact: true })).toBeEnabled();
  await dialog.getByRole("button", { name: "Đóng", exact: true }).click();
  available = false;
  await page.reload();
  await openSettings();
  await expect(dialog.getByRole("option", { name: "Trợ lý không còn khả dụng" })).toHaveCount(1);
});

test("opens sessions created through the project endpoint and preserves list pagination", async ({
  page,
}) => {
  const project = await (
    await page.request.post("/api/chat/projects", {
      data: { name: "Project session contract", description: "", instructions: "" },
    })
  ).json();
  const created = [];
  for (const title of ["First project session", "Second project session"]) {
    const response = await page.request.post(`/api/chat/projects/${project.id}/sessions`, {
      data: { title },
    });
    expect(response.status()).toBe(201);
    const session = await response.json();
    expect(session).toMatchObject({ title, projectId: project.id });
    created.push(session);
  }
  const firstPage = await (
    await page.request.get(`/api/chat/projects/${project.id}/sessions?limit=1&offset=0`)
  ).json();
  const secondPage = await (
    await page.request.get(`/api/chat/projects/${project.id}/sessions?limit=1&offset=1`)
  ).json();
  expect(firstPage).toHaveLength(1);
  expect(secondPage).toHaveLength(1);
  expect(new Set([firstPage[0].id, secondPage[0].id])).toEqual(
    new Set(created.map((session) => session.id)),
  );
  await page.goto(`/projects/${project.id}`);
  await page
    .getByRole("main")
    .getByRole("link", { name: /^First project session/ })
    .click();
  await expect(page.getByRole("banner")).toContainText("First project session");
  await expect(page.getByRole("textbox", { name: "Câu hỏi", exact: true })).toBeVisible();
  await page.request.delete(`/api/chat/projects/${project.id}?revision=0`);
});

test("edits, regenerates, selects saved branches, rates, shares, revokes and deletes", async ({
  page,
}) => {
  // Edit, regenerate, branch, rate, share and delete in one session run close to the
  // default budget; the scenario is intentionally long rather than slow to react.
  test.slow();
  const session = await (
    await page.request.post("/api/chat/test-fixture", { data: { title: "Workspace versions" } })
  ).json();
  const ownUrl = `/chat/${session.id}`;
  await page.goto(ownUrl);
  await page.getByRole("textbox", { name: "Câu hỏi", exact: true }).fill("Original question");
  await page.getByRole("button", { name: "Gửi câu hỏi" }).click();
  await expect(page.getByRole("button", { name: "Chỉnh sửa câu hỏi" })).toBeEnabled();
  await page.getByRole("button", { name: "Chỉnh sửa câu hỏi" }).click();
  await page.getByRole("textbox", { name: "Nội dung câu hỏi" }).fill("Edited question");
  await page.getByRole("button", { name: "Lưu và gửi" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("main").getByText("Edited question", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Tạo lại câu trả lời" })).toBeEnabled();
  await page.getByRole("button", { name: "Tạo lại câu trả lời" }).click();
  const answers = page.getByRole("group", { name: "Phiên bản câu trả lời" });
  await expect(answers.getByText("2 / 2")).toBeVisible();
  const branches = await (
    await page.request.get(`/api/chat/sessions/${session.id}/branches`)
  ).json();
  const firstQuestion = branches.find(
    (branch: { parentMessageId: string | null }) =>
      branch.parentMessageId === session.rootMessageId,
  );
  const staleBranch = await page.request.put(`/api/chat/sessions/${session.id}/branch`, {
    data: { messageId: firstQuestion.id, expectedChildId: session.rootMessageId },
  });
  expect(staleBranch.status()).toBe(409);
  await expect(page.getByRole("button", { name: "Không hữu ích" })).toBeEnabled();
  await page.getByRole("button", { name: "Không hữu ích" }).click();
  await page.getByRole("textbox", { name: "Góp ý", exact: true }).fill("Please add details");
  await page.getByRole("dialog").getByRole("button", { name: "Gửi đánh giá" }).click();
  await expect(page.getByRole("button", { name: "Không hữu ích" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await answers.getByRole("button", { name: "Phiên bản trước" }).click();
  await expect(answers.getByText("1 / 2")).toBeVisible();
  await expect(page.getByRole("button", { name: "Không hữu ích" })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  const questions = page.getByRole("group", { name: "Phiên bản câu hỏi" });
  await questions.getByRole("button", { name: "Phiên bản trước" }).click();
  await expect(
    page.getByRole("main").getByText("Original question", { exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("main").getByText("Original question", { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("main").getByText("Edited question", { exact: true })).toHaveCount(0);
  const stats = await (await page.request.get(`/api/chat/sessions/${session.id}/stats`)).json();
  expect(stats.sends).toBe(3);
  await page
    .getByRole("complementary")
    .getByRole("button", { name: "Thao tác hội thoại Workspace versions" })
    .click();
  await page.getByRole("menuitem", { name: "Đổi tên", exact: true }).click();
  const renameField = page.getByRole("textbox", { name: "Tên hội thoại" });
  await renameField.fill("Renamed workspace");
  await renameField.press("Enter");
  await expect(page.getByRole("banner")).toContainText("Renamed workspace");
  await expect(page.getByRole("link", { name: "Renamed workspace" })).toBeVisible();
  await page.getByRole("button", { name: "Chia sẻ", exact: true }).click();
  await page.getByRole("radio", { name: "Chia sẻ trong tổ chức", exact: true }).check();
  await page.getByRole("dialog").getByRole("button", { name: "Tạo liên kết" }).click();
  await expect(page.getByRole("textbox", { name: "Liên kết chỉ đọc" })).toHaveValue(
    new URL(`/shared/${session.id}`, page.url()).href,
  );
  await page.goto(`/shared/${session.id}`);
  await expect(page.getByRole("heading", { name: "Renamed workspace" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Câu hỏi", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Chỉnh sửa câu hỏi" })).toHaveCount(0);
  await page.goto(ownUrl);
  await page.getByRole("button", { name: "Chia sẻ", exact: true }).click();
  await expect(
    page.getByRole("radio", { name: "Chia sẻ trong tổ chức", exact: true }),
  ).toBeChecked();
  await page.getByRole("radio", { name: "Riêng tư", exact: true }).check();
  await page.getByRole("dialog").getByRole("button", { name: "Thu hồi liên kết" }).click();
  await expect(page.getByRole("dialog")).toContainText("Hội thoại đang riêng tư.");
  await page.goto(`/shared/${session.id}`);
  await expect(page.getByRole("alert")).toContainText("Hội thoại không khả dụng");
  await page.goto(ownUrl);
  await page
    .getByRole("banner")
    .getByRole("button", { name: "Thao tác hội thoại Renamed workspace" })
    .click();
  await page.getByRole("menuitem", { name: "Xóa", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Xóa hội thoại" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("link", { name: "Renamed workspace" })).toHaveCount(0);
});

test("rechecks shared access without polling the full transcript and hides revoked content", async ({
  page,
}) => {
  const session = await (
    await page.request.post("/api/chat/test-fixture", { data: { title: "Access polling" } })
  ).json();
  await page.request.put(`/api/chat/sessions/${session.id}/sharing`, {
    data: { enabled: true, revision: 0 },
  });
  let accessReads = 0;
  let historyReads = 0;
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path === `/api/chat/shared/${session.id}`) accessReads++;
    if (path === `/api/chat/shared/${session.id}/messages`) historyReads++;
  });
  await page.clock.install();
  await page.goto(`/shared/${session.id}`);
  await expect(page.getByRole("heading", { name: "Access polling" })).toBeVisible();
  const initialAccess = accessReads;
  const initialHistory = historyReads;
  expect(initialHistory).toBeGreaterThan(0);
  const accessPath = `/api/chat/shared/${session.id}`;
  const reload = page.getByRole("button", { name: "Tải lại hội thoại" });
  const pollResponse = page.waitForResponse(
    (response) => new URL(response.url()).pathname === accessPath,
  );
  await page.clock.fastForward(31000);
  await (await pollResponse).finished();
  await expect(reload).toBeEnabled();
  await expect.poll(() => accessReads).toBeGreaterThan(initialAccess);
  expect(historyReads).toBe(initialHistory);
  const reloadAccess = page.waitForResponse(
    (response) => new URL(response.url()).pathname === accessPath,
  );
  const reloadHistory = page.waitForResponse(
    (response) => new URL(response.url()).pathname === `${accessPath}/messages`,
  );
  await reload.click();
  await Promise.all([
    reloadAccess.then((response) => response.finished()),
    reloadHistory.then((response) => response.finished()),
  ]);
  await expect(reload).toBeEnabled();
  await expect.poll(() => historyReads).toBeGreaterThan(initialHistory);
  await page.request.put(`/api/chat/sessions/${session.id}/sharing`, {
    data: { enabled: false, revision: 1 },
  });
  const denied = page.waitForResponse(
    (response) => new URL(response.url()).pathname === accessPath && response.status() === 404,
  );
  await page.clock.fastForward(31000);
  await (await denied).finished();
  await expect(page.getByRole("alert")).toContainText("Hội thoại không khả dụng");
  await expect(page.getByRole("heading", { name: "Access polling" })).toHaveCount(0);
});

test("reopening sharing waits for the new revision before allowing save", async ({ page }) => {
  const session = await (
    await page.request.post("/api/chat/test-fixture", { data: { title: "Sharing revisions" } })
  ).json();
  await page.goto(`/chat/${session.id}`);
  await page.getByRole("button", { name: "Chia sẻ", exact: true }).click();
  await expect(page.getByRole("radio", { name: "Riêng tư", exact: true })).toBeChecked();
  await page.getByRole("dialog").getByRole("button", { name: "Đóng", exact: true }).click();
  await page.request.put(`/api/chat/sessions/${session.id}/sharing`, {
    data: { enabled: true, revision: 0 },
  });
  const refresh = Promise.withResolvers<void>();
  let waiting = false;
  await page.route(`**/api/chat/sessions/${session.id}/sharing`, async (route) => {
    if (route.request().method() === "GET") {
      waiting = true;
      await refresh.promise;
    }
    await route.continue();
  });
  try {
    await page.getByRole("button", { name: "Chia sẻ", exact: true }).click();
    await expect.poll(() => waiting).toBe(true);
    await expect(
      page
        .getByRole("dialog")
        .getByRole("button", { name: /Tạo liên kết|Sao chép liên kết|Thu hồi liên kết/ }),
    ).toHaveCount(0);
  } finally {
    refresh.resolve();
  }
  await expect(
    page.getByRole("radio", { name: "Chia sẻ trong tổ chức", exact: true }),
  ).toBeChecked();
  await page.getByRole("radio", { name: "Riêng tư", exact: true }).check();
  await page.getByRole("dialog").getByRole("button", { name: "Thu hồi liên kết" }).click();
  await expect(page.getByRole("dialog")).toContainText("Hội thoại đang riêng tư.");
  await expect(page.getByRole("dialog")).toBeVisible();
  const sharing = await (await page.request.get(`/api/chat/sessions/${session.id}/sharing`)).json();
  expect(sharing).toMatchObject({ enabled: false, revision: 2 });
});

test("malformed shared sources show the unavailable state without crashing the page", async ({
  page,
}) => {
  const session = await (
    await page.request.post("/api/chat/test-fixture", { data: { title: "Invalid sources" } })
  ).json();
  await page.request.put(`/api/chat/sessions/${session.id}/sharing`, {
    data: { enabled: true, revision: 0 },
  });
  await page.route(`**/api/chat/shared/${session.id}/messages*`, (route) =>
    route.fulfill({
      json: new URL(route.request().url()).searchParams.has("after")
        ? []
        : [
            {
              id: "60000000-0000-4000-8000-000000000001",
              role: "ASSISTANT",
              status: "COMPLETED",
              content: "Unvalidated answer",
              sources: [{ invalid: true }],
            },
          ],
    }),
  );
  const crashes: string[] = [];
  page.on("pageerror", (error) => crashes.push(error.message));
  await page.goto(`/shared/${session.id}`);
  await expect(page.getByRole("alert")).toContainText("Hội thoại không khả dụng");
  await expect(page.getByText("Unvalidated answer")).toHaveCount(0);
  expect(crashes).toEqual([]);
});

test("creates a project draft, sends once without remounting, edits instructions and preserves chats on deletion", async ({
  page,
}) => {
  const created: Array<{ projectId?: string }> = [];
  const historyReads: string[] = [];
  const streams: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (request.method() === "POST" && path === "/api/chat/sessions")
      created.push(request.postDataJSON());
    if (
      request.method() === "GET" &&
      /\/api\/chat\/sessions\/[0-9a-f-]+(?:\/messages)?$/.test(path)
    )
      historyReads.push(path);
    if (path.endsWith("/events")) streams.push(path);
  });
  await page.goto("/projects");
  await page.getByRole("main").getByRole("button", { name: "Tạo dự án", exact: true }).click();
  await page.getByLabel("Tên dự án").fill("Policy review");
  await expect(page.getByLabel("Hướng dẫn dự án")).toHaveCount(0);
  await page.getByRole("dialog").getByRole("button", { name: "Tạo dự án", exact: true }).click();
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]+$/);
  const projectUrl = page.url();
  const projectId = projectUrl.split("/").at(-1);
  await expect(page.getByRole("heading", { name: "Policy review" })).toBeVisible();
  const input = page.getByRole("textbox", { name: "Câu hỏi", exact: true });
  await input.fill("Draft only");
  expect(created).toHaveLength(0);
  await input.clear();
  await page.getByRole("button", { name: "Thao tác dự án" }).click();
  await page.getByRole("menuitem", { name: "Chỉnh sửa dự án", exact: true }).click();
  await page.getByLabel("Hướng dẫn dự án", { exact: true }).fill("Include effective dates.");
  await page.getByRole("dialog").getByRole("button", { name: "Lưu", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // The page shows no instructions card; the saved text comes back through the editor alone.
  expect(
    (await (await page.request.get(`/api/chat/projects/${projectId}`)).json()).instructions,
  ).toBe("Include effective dates.");
  await expect(page.getByRole("button", { name: /Hướng dẫn dự án/ })).toHaveCount(0);
  await page.reload();
  await page.getByRole("button", { name: "Thao tác dự án" }).click();
  await page.getByRole("menuitem", { name: "Chỉnh sửa dự án", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "Chỉnh sửa dự án" });
  await expect(editor.getByRole("textbox", { name: "Hướng dẫn dự án" })).toHaveValue(
    "Include effective dates.",
  );
  await editor.getByRole("button", { name: "Đóng", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.screenshot({ path: "../.tmp/mem11-ui-project-empty-desktop.png", fullPage: true });
  const composer = await input.elementHandle();
  await input.fill("Project policy question");
  await input.press("Enter");
  await expect(page).toHaveURL(/\/chat\/[0-9a-f-]+$/);
  await expect(page.getByText("Hello 👋", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Dừng trả lời" })).toHaveCount(0);
  expect(created).toEqual([expect.objectContaining({ projectId })]);
  expect(historyReads).toEqual([]);
  expect(streams).toHaveLength(1);
  expect(await composer!.evaluate((element) => element.isConnected)).toBe(true);
  const sessionUrl = page.url();
  const sessionId = sessionUrl.split("/").at(-1);
  await page.goto(projectUrl);
  await expect(
    page.getByRole("main").getByRole("link", { name: /Project policy question/ }),
  ).toBeVisible();
  await page.screenshot({ path: "../.tmp/mem11-ui-project-desktop.png", fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("heading", { name: "Policy review" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.screenshot({ path: "../.tmp/mem11-ui-project-mobile.png", fullPage: true });
  await page.getByRole("button", { name: "Thao tác dự án" }).click();
  await page.getByRole("menuitem", { name: "Xóa dự án", exact: true }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Xóa dự án", exact: true })
    .click();
  await expect(page).toHaveURL(/\/$/);
  await page.goto(sessionUrl);
  await expect(page.getByText("Hello 👋", { exact: true })).toBeVisible();
  const savedSession = await (await page.request.get(`/api/chat/sessions/${sessionId}`)).json();
  expect(savedSession.projectId).toBeNull();
  expect((await page.request.get(`/api/chat/projects/${projectId}`)).status()).toBe(404);
});

test("moves and removes a conversation with keyboard menus and desktop drag and drop", async ({
  page,
}) => {
  const session = await (
    await page.request.post("/api/chat/test-fixture", { data: { title: "Movable conversation" } })
  ).json();
  const project = await (
    await page.request.post("/api/chat/projects", {
      data: { name: "Move destination", description: "", instructions: "Use the project context." },
    })
  ).json();
  await page.goto(`/chat/${session.id}`);
  const headerMenu = page
    .getByRole("banner")
    .getByRole("button", { name: "Thao tác hội thoại Movable conversation" });
  await headerMenu.focus();
  await headerMenu.press("Enter");
  const move = page.getByRole("menuitem", { name: "Chuyển đến dự án", exact: true });
  await move.focus();
  await move.press("ArrowRight");
  await page.getByRole("menuitem", { name: "Move destination", exact: true }).press("Enter");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(headerMenu).toBeFocused();
  await expect
    .poll(
      async () =>
        (await (await page.request.get(`/api/chat/sessions/${session.id}`)).json()).projectId,
    )
    .toBe(project.id);
  await page.goto(`/projects/${project.id}`);
  await expect(
    page.getByRole("main").getByRole("link", { name: /Movable conversation/ }),
  ).toBeVisible();
  await page.goto(`/chat/${session.id}`);
  await headerMenu.click();
  await page.getByRole("menuitem", { name: "Gỡ khỏi dự án", exact: true }).click();
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect
    .poll(
      async () =>
        (await (await page.request.get(`/api/chat/sessions/${session.id}`)).json()).projectId,
    )
    .toBeNull();
  // Out of the Project the sidebar shows the assistant's topics, unless the assistants are hidden; its home holds the
  // Projects and the recent topics.
  if (ASSISTANTS_SHOWN)
    await page
      .getByRole("complementary")
      .getByRole("button", { name: "Về danh sách trợ lý" })
      .click();
  // The sidebar project row stays a drop target for a dragged conversation next to its drag handle.
  const folder = page.locator(`[data-project-id="${project.id}"]`);
  // The row is dragged from Gần đây; the Project's own list may still be dropping it.
  const row = page
    .getByRole("complementary")
    .locator('section[aria-labelledby=sidebar-recent] [data-slot="thread-list-row"]')
    // A recent topic's link also holds its time.
    .filter({ has: page.getByRole("link", { name: /^Movable conversation/ }) });
  await row.dragTo(folder.getByRole("button", { name: "Hội thoại trong Move destination" }));
  await expect
    .poll(
      async () =>
        (await (await page.request.get(`/api/chat/sessions/${session.id}`)).json()).projectId,
    )
    .toBe(project.id);
  const stats = await (await page.request.get(`/api/chat/sessions/${session.id}/stats`)).json();
  expect(stats.sends).toBe(0);
  await page.request.delete(`/api/chat/projects/${project.id}?revision=0`);
});

test("saves a conversation name on blur without action buttons or stealing focus", async ({
  page,
}) => {
  const session = await (
    await page.request.post("/api/chat/test-fixture", { data: { title: "Inline rename" } })
  ).json();
  await page.goto(`/chat/${session.id}`);
  const sidebar = page.getByRole("complementary");
  async function edit(name: string) {
    await sidebar.getByRole("button", { name: `Thao tác hội thoại ${name}` }).click();
    await page.getByRole("menuitem", { name: "Đổi tên", exact: true }).click();
  }
  // A row of Gần đây names its time after the title.
  const named = (name: string) => sidebar.getByRole("link", { name: new RegExp(`^${name}( |$)`) });
  let writes = 0;
  await page.route(`**/api/chat/sessions/${session.id}/title`, async (route) => {
    writes++;
    await route.continue();
  });
  await edit("Inline rename");
  const title = page.getByRole("textbox", { name: "Tên hội thoại" });
  const row = sidebar.locator('[data-slot="thread-list-row"]').filter({ has: title });
  await expect(row.getByRole("button")).toHaveCount(0);
  await title.fill("   Saved outside   ");
  const composer = page.getByRole("textbox", { name: "Câu hỏi", exact: true });
  await composer.click();
  await expect(named("Saved outside")).toBeVisible();
  await expect(composer).toBeFocused();
  expect(writes).toBe(1);

  await edit("Saved outside");
  await title.fill("Saved with Enter");
  await title.press("Enter");
  await expect(named("Saved with Enter")).toBeFocused();
  expect(writes).toBe(2);

  await edit("Saved with Enter");
  await composer.click();
  await expect(title).toHaveCount(0);
  await edit("Saved with Enter");
  await title.fill("   ");
  await composer.click();
  await expect(title).toHaveCount(0);
  await expect(named("Saved with Enter")).toBeVisible();
  expect(writes).toBe(2);
});

test("preserves rename and inline edit drafts after errors and uses the same request ID on retry", async ({
  page,
}) => {
  const session = await (
    await page.request.post("/api/chat/test-fixture", { data: { title: "Draft recovery" } })
  ).json();
  await page.goto(`/chat/${session.id}`);
  const sidebar = page.getByRole("complementary");
  await sidebar.getByRole("button", { name: "Thao tác hội thoại Draft recovery" }).click();
  await page.getByRole("menuitem", { name: "Đổi tên", exact: true }).click();
  const title = page.getByRole("textbox", { name: "Tên hội thoại" });
  await expect(title).toBeFocused();
  await title.fill("Canceled title");
  await title.press("Escape");
  await expect(sidebar.getByRole("link", { name: "Draft recovery", exact: true })).toBeFocused();
  await sidebar.getByRole("button", { name: "Thao tác hội thoại Draft recovery" }).click();
  await page.getByRole("menuitem", { name: "Đổi tên", exact: true }).click();
  await title.fill("Recovered title");
  let failRename = true;
  await page.route(`**/api/chat/sessions/${session.id}/title`, (route) =>
    failRename ? route.fulfill({ status: 503, json: {} }) : route.continue(),
  );
  await title.press("Enter");
  await expect(sidebar.getByRole("alert")).toBeVisible();
  await expect(title).toHaveValue("Recovered title");
  failRename = false;
  await title.press("Enter");
  await expect(page.getByRole("banner")).toContainText("Recovered title");
  await page.getByRole("textbox", { name: "Câu hỏi", exact: true }).fill("Original draft");
  await page.getByRole("button", { name: "Gửi câu hỏi" }).click();
  await expect(page.getByRole("button", { name: "Chỉnh sửa câu hỏi" })).toBeEnabled();
  await expect(page.getByRole("banner")).toContainText("Recovered title");
  await page.getByRole("button", { name: "Chỉnh sửa câu hỏi" }).click();
  const editor = page.getByRole("textbox", { name: "Nội dung câu hỏi" });
  await expect(editor).toBeFocused();
  await editor.fill("Retry this edited draft");
  let failEdit = true;
  const requests: string[] = [];
  await page.route(`**/api/chat/sessions/${session.id}/messages/*/edit`, (route) => {
    requests.push(route.request().postDataJSON().clientRequestId);
    return failEdit ? route.fulfill({ status: 503, json: {} }) : route.continue();
  });
  await page.getByRole("button", { name: "Lưu và gửi" }).click();
  await expect(page.locator('[data-slot="edit-message"]').getByRole("alert")).toBeVisible();
  await expect(editor).toHaveValue("Retry this edited draft");
  await expect(page.getByRole("button", { name: "Hủy", exact: true })).toBeEnabled();
  await page.screenshot({ path: "../.tmp/mem11-ui-inline-error.png", fullPage: true });
  failEdit = false;
  await page.getByRole("button", { name: "Kiểm tra hội thoại" }).click();
  await expect(page.getByRole("button", { name: "Lưu và gửi" })).toBeEnabled();
  await page.getByRole("button", { name: "Lưu và gửi" }).click();
  await expect(
    page.getByRole("main").getByText("Retry this edited draft", { exact: true }),
  ).toBeVisible();
  expect(requests).toHaveLength(2);
  expect(requests[0]).toBe(requests[1]);
  expect(
    (await (await page.request.get(`/api/chat/sessions/${session.id}/stats`)).json()).sends,
  ).toBe(2);
});

test("shares in one dialog with manual copying fallback and restores keyboard focus", async ({
  page,
}) => {
  const session = await (
    await page.request.post("/api/chat/test-fixture", {
      data: { title: "Sharing clipboard fallback" },
    })
  ).json();
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: () => Promise.reject(new DOMException("Denied", "NotAllowedError")) },
    }),
  );
  await page.goto(`/chat/${session.id}`);
  await page.setViewportSize({ width: 390, height: 844 });
  // A phone keeps the title readable: Share waits in the conversation menu, with the files.
  await expect(page.getByRole("banner").getByRole("button", { name: "Chia sẻ" })).toHaveCount(0);
  const share = page
    .getByRole("banner")
    .getByRole("button", { name: "Thao tác hội thoại Sharing clipboard fallback" });
  await share.click();
  await expect(page.getByRole("menuitem", { name: "Tệp trong hội thoại" })).toBeVisible();
  await page.getByRole("menuitem", { name: "Chia sẻ", exact: true }).click();
  const privateChoice = page.getByRole("radio", { name: "Riêng tư", exact: true });
  await expect(privateChoice).toBeChecked();
  await page.getByRole("radio", { name: "Chia sẻ trong tổ chức", exact: true }).check();
  await expect(
    page.getByRole("radio", { name: "Chia sẻ trong tổ chức", exact: true }),
  ).toBeChecked();
  await page.getByRole("button", { name: "Tạo liên kết", exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText("Chưa sao chép được.");
  await expect(page.getByRole("textbox", { name: "Liên kết chỉ đọc" })).toHaveValue(
    new URL(`/shared/${session.id}`, page.url()).href,
  );
  await page.screenshot({ path: "../.tmp/mem11-ui-sharing-mobile.png", fullPage: true });
  await page.getByRole("button", { name: "Đóng", exact: true }).click();
  await expect(share).toBeFocused();
  // The files sheet opened from the same menu returns focus to it too.
  await share.click();
  await page.getByRole("menuitem", { name: "Tệp trong hội thoại" }).click();
  await expect(page.getByRole("dialog", { name: "Tệp trong hội thoại" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(share).toBeFocused();
});

test("keeps feedback drafts on failure, reloads the saved reaction and removes it", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Bạn muốn tìm hiểu điều gì?" })).toBeVisible();
  await page.screenshot({ path: "../.tmp/mem11-ui-new-chat-desktop.png", fullPage: true });
  await page.getByRole("button", { name: "Thành viên", exact: true }).click();
  await page.getByRole("menuitem", { name: "Dùng giao diện tối" }).click();
  await page.keyboard.press("Escape");
  const session = await (
    await page.request.post("/api/chat/test-fixture", { data: { title: "Review the policy" } })
  ).json();
  await page.goto(`/chat/${session.id}`);
  await page
    .getByRole("textbox", { name: "Câu hỏi", exact: true })
    .fill("Summarize the policy for new staff.");
  await page.getByRole("button", { name: "Gửi câu hỏi" }).click();
  const negative = page.getByRole("button", { name: "Không hữu ích", exact: true });
  await expect(negative).toBeEnabled();
  await page.screenshot({ path: "../.tmp/mem11-ui-conversation-dark.png", fullPage: true });
  const menu = page
    .getByRole("banner")
    .getByRole("button", { name: "Thao tác hội thoại Review the policy" });
  await menu.click();
  await page.screenshot({ path: "../.tmp/mem11-ui-conversation-menu.png", fullPage: true });
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Chỉnh sửa câu hỏi" }).click();
  await page.screenshot({ path: "../.tmp/mem11-ui-inline-editor.png", fullPage: true });
  await page.getByRole("button", { name: "Hủy", exact: true }).click();
  await negative.click();
  await page.getByRole("button", { name: "Thiếu thông tin", exact: true }).click();
  await page
    .getByRole("textbox", { name: "Góp ý", exact: true })
    .fill("Explain the effective date.");
  let fail = true;
  await page.route(`**/api/chat/sessions/${session.id}/messages/*/feedback`, (route) =>
    fail ? route.fulfill({ status: 503, json: {} }) : route.continue(),
  );
  await page.getByRole("button", { name: "Gửi đánh giá" }).click();
  await expect(page.getByRole("dialog").getByRole("alert")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Góp ý", exact: true })).toHaveValue(
    "Explain the effective date.",
  );
  fail = false;
  await page.getByRole("button", { name: "Gửi đánh giá" }).click();
  await expect(negative).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await expect(negative).toHaveAttribute("aria-pressed", "true");
  await negative.click();
  await expect(negative).toHaveAttribute("aria-pressed", "false");
  expect(
    await (await page.request.get(`/api/chat/sessions/${session.id}/feedback`)).json(),
  ).toEqual([]);
});

test("regenerates with another catalog model and reveals answer timing on hover", async ({
  page,
}) => {
  const session = await (
    await page.request.post("/api/chat/test-fixture", { data: { title: "Regenerate models" } })
  ).json();
  await page.goto(`/chat/${session.id}`);
  await page.getByRole("textbox", { name: "Câu hỏi", exact: true }).fill("Compare models");
  await page.getByRole("button", { name: "Gửi câu hỏi" }).click();
  // Another model sits in the answer's "…" menu with Branch into a new chat.
  const menu = page.getByRole("button", { name: "Thao tác khác" });
  await expect(menu).toBeEnabled();
  const timing = page.locator('[data-slot="message-timing"]');
  await expect(timing).toHaveCSS("opacity", "0");
  await page.getByText("Hello 👋", { exact: true }).hover();
  await expect(timing).toHaveCSS("opacity", "1");
  // MEM-267: an answer streamed in this session adds assistant-ui's own timing to its time.
  await expect(timing).toHaveText(
    /^\d{1,2}:\d{2} · Bắt đầu trả lời sau [\d,]+ giây · Xong trong [\d,]+ giây$/,
  );
  // A Markdown link renders as a source chip; an unknown host shows the generic globe, never a fetched favicon.
  const link = page.getByRole("link", { name: "Reference" });
  await expect(link).toHaveAttribute("data-slot", "source");
  await expect(link.locator('svg[data-slot="source-icon-fallback"]')).toHaveCount(1);
  await expect(link.locator("img")).toHaveCount(0);
  await menu.click();
  await page.getByRole("menuitem", { name: "Qwen3.5 9B" }).click();
  await expect(
    page.getByRole("group", { name: "Phiên bản câu trả lời" }).getByText("2 / 2"),
  ).toBeVisible();
  const stats = await (await page.request.get(`/api/chat/sessions/${session.id}/stats`)).json();
  const qwen = fixtureModels.find((model) => model.displayName === "Qwen3.5 9B")!;
  expect(stats.selectedModels.at(-1)).toBe(qwen.id);
  await expect(page.getByRole("combobox", { name: "Chọn mô hình" })).toContainText("GPT-5 mini");
});

test("restores an unsent question after reload and forgets it once sent", async ({ page }) => {
  const session = await (
    await page.request.post("/api/chat/test-fixture", { data: { title: "Draft restore" } })
  ).json();
  await page.goto(`/chat/${session.id}`);
  const input = page.getByRole("textbox", { name: "Câu hỏi", exact: true });
  await input.fill("Unsent draft");
  await page.reload();
  await expect(input).toHaveValue("Unsent draft");
  await input.press("Enter");
  await expect(page.getByText("Hello 👋", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Dừng trả lời" })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("main").getByText("Unsent draft", { exact: true })).toBeVisible();
  await expect(input).toHaveValue("");
});

test("quotes a selected answer passage into the next question and keeps it after reload", async ({
  page,
}) => {
  const session = await (
    await page.request.post("/api/chat/test-fixture", { data: { title: "Quote passage" } })
  ).json();
  await page.goto(`/chat/${session.id}`);
  const input = page.getByRole("textbox", { name: "Câu hỏi", exact: true });
  await input.fill("First question");
  await input.press("Enter");
  await expect(page.getByRole("button", { name: "Dừng trả lời" })).toHaveCount(0);
  await page.getByText("Here is an example:", { exact: true }).click({ clickCount: 3 });
  await page.getByRole("button", { name: "Trích dẫn", exact: true }).click();
  await expect(page.getByLabel("Đoạn trích dẫn")).toContainText("Here is an example:");
  await input.fill("Explain this");
  await input.press("Enter");
  await expect(page.getByLabel("Đoạn trích dẫn")).toHaveCount(0);
  const quote = page.getByRole("main").locator('[data-slot="quote-block"]');
  await expect(quote).toContainText("Here is an example:");
  await expect(page.getByRole("button", { name: "Dừng trả lời" })).toHaveCount(0);
  const history = await (
    await page.request.get(`/api/chat/sessions/${session.id}/messages`)
  ).json();
  expect(
    history.find((message: { content: string }) => message.content.endsWith("Explain this"))
      .content,
  ).toBe("> Here is an example:\n\nExplain this");
  await page.reload();
  await expect(quote).toContainText("Here is an example:");
  await expect(page.getByRole("main").getByText("Explain this", { exact: true })).toBeVisible();
});
