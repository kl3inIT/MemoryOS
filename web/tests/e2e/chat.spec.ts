import { expect, test } from "@playwright/test";
import { ASSISTANTS_SHOWN } from "../../src/lib/assistants-shown";
import { fulfillPdfRange, rangedBytes, rangedHandbookPdf } from "../fixtures/ranged-pdf";
import { fixtureFingerprints, fixtureModels, fixtureSource } from "../fixtures/chat-data";
import { expectNoSeriousA11yViolations } from "./axe";

const identity = {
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
};

/**
 * What the Chat passage reader answers of a saved citation (#1005): another generation served than the cited one,
 * or, in the window holding the named passage, whether its fingerprint is the saved one.
 */
function citationOf(
  url: URL,
  passages: readonly { ordinal: number }[],
  served = { generation: fixtureSource.generation!, prints: fixtureFingerprints },
) {
  if (url.searchParams.get("generation") !== served.generation) return "DOCUMENT_CHANGED";
  const ordinal = url.searchParams.get("ordinal");
  if (ordinal === null || !passages.some((passage) => passage.ordinal === Number(ordinal)))
    return null;
  return url.searchParams.get("fingerprint") === served.prints[Number(ordinal)]
    ? "CITED"
    : "UNCONFIRMED";
}

test("shows the concrete inherited Luna model grouped under its provider", async ({ page }) => {
  await page.route("**/api/identity/me", (route) => route.fulfill({ json: identity }));
  await page.route("**/api/chat/models*", (route) =>
    route.fulfill({
      json: [
        {
          ...fixtureModels[0],
          modelName: "gpt-5.6-luna",
          displayName: "GPT-5.6 Luna",
          providerName: "Deployment OpenAI",
          contextWindow: 36096,
        },
        { ...fixtureModels[1], contextWindow: 32000 },
      ],
    }),
  );
  await page.goto("/");
  const picker = page.getByRole("combobox", { name: "Chọn mô hình" });
  await expect(picker).toContainText("GPT-5.6 Luna");
  await picker.click();
  // Two providers are listed under their names, as Onyx groups models; options carry no provider label.
  await expect(page.getByText("Deployment OpenAI", { exact: true })).toHaveCount(1);
  await expect(page.getByText("Office inference", { exact: true })).toHaveCount(1);
  await expect(page.getByRole("option", { name: /GPT-5.6 Luna/ })).not.toContainText(
    "Deployment OpenAI",
  );
  await expect(page.getByRole("option", { name: "Tự động", exact: true })).toHaveCount(0);
  await expect(page.getByRole("option", { name: /GPT-5.6 Luna/ })).not.toContainText(/36[.,]096/);
  await page.screenshot({ path: "../output/playwright/model-selector-desktop.png" });
  await page.keyboard.press("Escape");
  await expect(picker).toBeFocused();
  await page.setViewportSize({ width: 390, height: 844 });
  await picker.click();
  const bounds = await page.locator('[data-slot="model-selector-content"]').boundingBox();
  expect(bounds).not.toBeNull();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(390);
  await page.screenshot({ path: "../output/playwright/model-selector-mobile.png" });
  await page.getByRole("option", { name: /Qwen3.5 9B/ }).click();
  await expect(picker).toContainText("Qwen3.5 9B");
  await page.reload();
  await expect(picker).toContainText("Qwen3.5 9B");
});

for (const language of ["en", "vi"] as const)
  test(`Shiki, Mermaid and persisted read-only presentation in ${language}`, async ({ page }) => {
    const mobile = language === "vi";
    await page.setViewportSize(
      mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 },
    );
    await page.route("**/api/identity/me", (route) =>
      route.fulfill({ json: { ...identity, uiLanguage: language } }),
    );
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const session = await (
      await page.request.post("/api/chat/test-fixture", {
        data: { mode: "renderers", title: "Renderers" },
      })
    ).json();
    await page.goto(`/chat/${session.id}`);
    const input = page.getByRole("textbox", {
      name: language === "vi" ? "Câu hỏi" : "Question",
      exact: true,
    });
    await input.fill("Show a revenue card and process diagram");
    await input.press("Enter");
    await expect(page.locator(".aui-shiki-base code span[style]").first()).toBeVisible();
    const diagram = page.locator('[data-slot="mermaid-diagram"] img');
    await expect(diagram).toBeVisible();
    expect(
      await diagram.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0),
    ).toBe(true);
    await page
      .getByRole("button", { name: language === "vi" ? "Mở rộng sơ đồ" : "Expand diagram" })
      .click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page
      .getByRole("button", { name: language === "vi" ? "Phóng to" : "Zoom in", exact: true })
      .click();
    await page.keyboard.press("Escape");
    await input.fill("Keep this draft");
    const card = page.getByRole("button", { name: /^(Open presentation|Mở bản trình bày):/ });
    await expect(card).toBeVisible();
    await card.click();
    const panel = page.getByRole(mobile ? "dialog" : "complementary");
    await expect(panel.getByRole("cell", { name: "ORION" })).toBeVisible();
    await expect(
      panel.getByText("<script>alert('never execute')</script>", { exact: true }),
    ).toBeVisible();
    await expect(panel.locator("script,iframe")).toHaveCount(0);
    await expect(page.locator("html")).toHaveAttribute("lang", language);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({
      path: `../output/playwright/renderers-${language}.png`,
      fullPage: true,
    });
    await page.keyboard.press("Escape");
    await expect(input).toHaveValue("Keep this draft");
    await expect(card).toBeFocused();
    await page.reload();
    await card.click();
    await expect(panel.getByRole("cell", { name: "ORION" })).toBeVisible();
    const stats = await (await page.request.get(`/api/chat/sessions/${session.id}/stats`)).json();
    expect(stats.sends).toBe(1);
    expect(errors).toEqual([]);
  });
test.beforeEach(async ({ page }) => {
  await page.route("**/api/identity/me", (route) => route.fulfill({ json: identity }));
});

for (const width of [1440, 390])
  test(`compact question editing and navigation at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const session = await (
      await page.request.post("/api/chat/test-fixture", {
        data: { title: "Kiểm tra báo cáo tài chính" },
      })
    ).json();
    await page.goto(`/chat/${session.id}`);
    const question = "Vậy có HUT Q1 2026 không?";
    await page.getByRole("textbox", { name: "Câu hỏi", exact: true }).fill(question);
    await page.getByRole("button", { name: "Gửi câu hỏi" }).click();
    const edit = page.getByRole("button", { name: "Chỉnh sửa câu hỏi" });
    await expect(edit).toBeEnabled();
    await edit.click();
    const form = page.locator('[data-slot="edit-message"]');
    const input = form.getByRole("textbox");
    await expect(input).toBeFocused();
    await expect(input).toHaveCSS("resize", "none");
    const short = await input.boundingBox();
    expect(short!.height).toBeLessThan(70);
    const attach = await form.getByRole("button", { name: "Đính kèm tệp" }).boundingBox();
    const save = await form.getByRole("button", { name: "Lưu và gửi" }).boundingBox();
    expect(Math.abs(attach!.y - save!.y)).toBeLessThan(2);
    expect(attach!.x).toBeLessThan(save!.x);
    await input.fill(
      Array.from({ length: 15 }, (_, n) => `Dòng ${n + 1}: Kiểm tra báo cáo tài chính.`).join("\n"),
    );
    expect((await input.boundingBox())!.height).toBeGreaterThan(short!.height);
    expect((await input.boundingBox())!.height).toBeLessThan(230);
    await input.fill(question);
    await page.screenshot({ path: `../output/playwright/edit-question-${width}.png` });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await input.press("Escape");
    await expect(form).toHaveCount(0);
    await expect(page.getByText(question, { exact: true })).toBeVisible();
    await edit.click();
    await form.getByRole("textbox").fill("Đọc báo cáo quý I 2026");
    await form.getByRole("textbox").press("Control+Enter");
    await expect(form).toHaveCount(0);
    await expect(page.getByText("Đọc báo cáo quý I 2026", { exact: true })).toBeVisible();
    const branches = await (
      await page.request.get(`/api/chat/sessions/${session.id}/branches`)
    ).json();
    expect(branches.filter((entry: { role?: string }) => entry.role === "USER")).toHaveLength(2);
  });

test("shows effective search queries, open time bounds and selected documents before citations", async ({
  page,
}) => {
  const session = await (
    await page.request.post("/api/chat/test-fixture", {
      data: { mode: "grounded-progress", title: "Search progress" },
    })
  ).json();
  await page.goto(`/chat/${session.id}`);
  await page
    .getByRole("textbox", { name: "Câu hỏi", exact: true })
    .fill("Find the latest annual leave policy");
  await page.getByRole("button", { name: "Gửi câu hỏi" }).click();
  // The activity timeline stays open while the assistant works and names the current step.
  await expect(page.getByRole("button", { name: /Đang đọc ngữ cảnh tài liệu…/ })).toBeVisible();
  await expect(page.getByText("Checking the latest HR policy before answering.")).toBeVisible();
  await expect(page.getByText("annual leave policy", { exact: true })).toBeVisible();
  await expect(page.getByText("HR-2026", { exact: true })).toBeVisible();
  // Filters read as the step scope, like the Onyx search step, not as separate debug lines.
  await expect(page.getByText(/Đang tìm trong Tệp tải lên \(từ 1 thg 9, 2026\)…/)).toBeVisible();
  await expect(page.getByText("Đang đọc", { exact: true })).toBeVisible();
  await expect(page.getByText(fixtureSource.title, { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /1 source/i })).toHaveCount(0);
  await page.screenshot({ path: "../.tmp/chat-search-progress.png", fullPage: true });
  await page.getByRole("button", { name: "Dừng trả lời" }).click();
  await expect(page.getByText("Đang đọc", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Đã dừng suy nghĩ.*2 bước/ })).toBeVisible();
});

test("keeps the new conversation mounted through server ID promotion and resets only when switching", async ({
  page,
}) => {
  const historyReads: string[] = [];
  const streams: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (request.method() !== "GET") return;
    if (/\/api\/chat\/sessions\/[0-9a-f-]+(?:\/messages)?$/.test(path)) historyReads.push(path);
    if (path.endsWith("/events")) streams.push(path);
  });
  await page.goto("/");
  const input = page.getByRole("textbox", { name: "Câu hỏi", exact: true });
  await input.fill("Keep this conversation visible");
  const composer = await input.elementHandle();
  await input.press("Enter");
  await expect(page).toHaveURL(/\/chat\/[0-9a-f-]+$/);
  await expect(page.getByText("Hello 👋", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Dừng trả lời" })).toHaveCount(0);
  expect(await composer!.evaluate((element) => element.isConnected)).toBe(true);
  expect(historyReads).toEqual([]);
  expect(streams).toHaveLength(1);
  await expect(
    page.getByRole("button", { name: "Sao chép câu trả lời", exact: true }),
  ).toBeVisible();
  const sessionUrl = page.url();

  await page.getByRole("link", { name: "Chủ đề mới", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Bạn muốn tìm hiểu điều gì?" })).toBeVisible();
  await expect(
    page.getByRole("main").getByText("Keep this conversation visible", { exact: true }),
  ).toHaveCount(0);
  expect(await composer!.evaluate((element) => element.isConnected)).toBe(false);
  await page.goBack();
  await expect(page).toHaveURL(sessionUrl);
  await expect(page.getByText("Hello 👋", { exact: true })).toBeVisible();
  expect(historyReads.length).toBeGreaterThan(0);
  await input.fill("A follow-up after switching back");
  await input.press("Enter");
  await expect(page.getByText("Hello 👋", { exact: true })).toHaveCount(2);
});

for (const mode of ["waiting", "grounded-waiting"]) {
  test(`shows one waiting indicator and no empty copy action for ${mode}`, async ({ page }) => {
    const session = await (
      await page.request.post("/api/chat/test-fixture", { data: { mode, title: mode } })
    ).json();
    await page.goto(`/chat/${session.id}`);
    await page.getByRole("textbox", { name: "Câu hỏi", exact: true }).fill("Wait for evidence");
    await page.getByRole("button", { name: "Gửi câu hỏi" }).click();
    const indicator =
      mode === "waiting"
        ? page.getByRole("status").filter({ hasText: "Đang suy nghĩ…" })
        : page.getByRole("button", { name: /Đang tìm trong tài liệu…/ });
    await expect(indicator).toHaveCount(1);
    await expect(page.locator(".aui-md")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Sao chép câu trả lời", exact: true }),
    ).toHaveCount(0);
    await expect(page.getByText("●", { exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Dừng trả lời" }).click();
    await expect(page.getByRole("button", { name: "Đang yêu cầu dừng" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Dừng trả lời" })).toHaveCount(0);
    await expect(indicator).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Sao chép câu trả lời", exact: true }),
    ).toHaveCount(0);
  });
}

test("centers the empty composer and selects a catalog model with the keyboard for each turn", async ({
  page,
}) => {
  await page.goto("/");
  const input = page.getByRole("textbox", { name: "Câu hỏi", exact: true });
  const heading = await page
    .getByRole("heading", { name: "Bạn muốn tìm hiểu điều gì?" })
    .boundingBox();
  const composer = await input.boundingBox();
  expect(composer!.y - heading!.y - heading!.height).toBeLessThan(90);
  const picker = page.getByRole("combobox", { name: "Chọn mô hình" });
  await picker.focus();
  await picker.press("ArrowDown");
  const search = page.getByRole("combobox", { name: "Tìm mô hình" });
  await search.fill("Qwen");
  await search.press("ArrowDown");
  await search.press("Enter");
  await expect(picker).toContainText("Qwen3.5 9B");
  await input.fill("Explain this model");
  await input.press("Enter");
  await expect(page.getByText("Hello 👋", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Dừng trả lời" })).toHaveCount(0);
  await page.reload();
  await expect(picker).toContainText("Qwen3.5 9B");
  await input.fill("And a follow-up");
  await input.press("Enter");
  await expect(page.getByText("Hello 👋", { exact: true })).toHaveCount(2);
  const sessionId = page.url().split("/").at(-1);
  const stats = await (await page.request.get(`/api/chat/sessions/${sessionId}/stats`)).json();
  const qwen = fixtureModels.find((model) => model.displayName === "Qwen3.5 9B")!;
  expect(stats.selectedModels).toEqual([qwen.id, qwen.id]);
});

test("grounds prose citations in message sources, opens the cited document unmarked, and preserves history after source denial", async ({
  page,
}) => {
  const session = await (
    await page.request.post("/api/chat/test-fixture", {
      data: { mode: "grounded", title: "Annual leave" },
    })
  ).json();
  const documentReads: URL[] = [];
  await page.route(`**/api/chat/documents/${fixtureSource.documentId}?*`, (route) => {
    const url = new URL(route.request().url());
    documentReads.push(url);
    const from = Number(url.searchParams.get("from"));
    const passages = Array.from({ length: 5 - from }, (_, index) => from + index).map(
      (ordinal) => ({
        ordinal,
        content:
          ordinal === 3
            ? "Annual leave is 17 days."
            : ordinal === 4
              ? "Applies to full-time employees."
              : `Handbook context ${ordinal}. `.repeat(120),
        provenanceJson: "{}",
      }),
    );
    return route.fulfill({
      json: {
        ...fixtureSource,
        firstOrdinal: from,
        totalChunks: 5,
        hasMore: false,
        passages,
        citation: citationOf(url, passages),
      },
    });
  });
  // #1006: the answer's citation check found the cited sentence, which is all a citation may draw.
  await page.route("**/messages/*/citation-evidence", (route) =>
    route.fulfill({
      json: {
        status: "CHECKED",
        occurrences: [
          {
            index: 0,
            citationId: 1,
            outcome: "SUPPORTED",
            sourceCitationId: 1,
            segments: [
              {
                ordinal: 3,
                fingerprint: fixtureFingerprints[3],
                start: 0,
                end: "Annual leave is 17 days.".length,
                kind: "SENTENCE",
              },
            ],
          },
          // "[99]" names no source; the server numbers it too and leaves it unchecked.
          { index: 1, citationId: 99, outcome: "UNCHECKED", sourceCitationId: null, segments: [] },
        ],
      },
    }),
  );
  await page.goto(`/chat/${session.id}`);
  await page.getByRole("textbox", { name: "Câu hỏi", exact: true }).fill("How much annual leave?");
  await page.getByRole("button", { name: "Gửi câu hỏi" }).click();
  // The activity group names the running step; the same title also appears on the step row.
  await expect(page.getByRole("button", { name: /Đang tìm trong tài liệu…/ })).toBeVisible();
  const citation = page.getByRole("button", { name: "Mở nguồn 1: Employee handbook" });
  await expect(citation).toHaveCount(1);
  await expect(page.locator("code").filter({ hasText: "[1]" })).toHaveCount(2);
  await citation.focus();
  // The card quotes the occurrence's verified evidence (#1006), read once with its passage named.
  const card = page.locator("[data-radix-popper-content-wrapper]");
  await expect(card.getByText("Employee handbook")).toBeVisible();
  await expect(card.getByText("Annual leave is 17 days.", { exact: true })).toBeVisible();
  await citation.press("Escape");
  await expect(card).toBeHidden();
  await page.getByRole("textbox", { name: "Câu hỏi", exact: true }).focus();
  await citation.focus();
  await expect(card.getByText("Annual leave is 17 days.", { exact: true })).toBeVisible();
  expect(documentReads).toHaveLength(1);
  expect(documentReads[0]?.searchParams.get("ordinal")).toBe("3");
  const originalPdf = rangedHandbookPdf();
  const originalReads: { url: URL; range?: string }[] = [];
  await page.route(`**/api/chat/documents/${fixtureSource.documentId}/original?*`, (route) => {
    originalReads.push({
      url: new URL(route.request().url()),
      range: route.request().headers()["range"],
    });
    return fulfillPdfRange(route, originalPdf);
  });
  await citation.press("Enter");
  const panel = page.getByRole("complementary", { name: "Nguồn" });
  await expect(panel).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Câu hỏi", exact: true })).toBeEnabled();
  // A PDF citation opens on the stored original; its passages stay one tab away.
  await expect(panel.getByRole("tab", { name: "Tệp gốc" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(citation).toHaveAttribute("aria-current", "true");
  await expect(panel).toContainText("Nguồn 1 · PDF · Google Drive");
  await expect(panel).not.toContainText("Trang 1");
  await expect(
    panel.getByRole("link", { name: "Mở Employee handbook trong Google Drive" }),
  ).toHaveAttribute("href", fixtureSource.providerUrl!);
  await expect(panel.locator('[data-slot="pdf-page"][data-page="1"]')).toHaveAttribute(
    "data-rendered",
    "true",
  );
  // The verified sentence is looked for in the page's own text and is not there: it is quoted beside the original,
  // and no recorded region is drawn in its place (#1006).
  await expect(panel.locator('[data-slot="evidence-quote"]')).toContainText(
    "Annual leave is 17 days.",
  );
  await expect(panel.locator('[data-slot="pdf-citation-box"]')).toHaveCount(0);
  expect(new Set(originalReads.map(({ url }) => url.searchParams.get("generation")))).toEqual(
    new Set([fixtureSource.generation]),
  );
  // The reader opens the file by range itself; the cited page then needs only a few ranges of the original.
  expect(originalReads.filter(({ range }) => !range)).toHaveLength(0);
  expect(originalReads.some(({ range }) => range)).toBe(true);
  expect(
    rangedBytes(
      originalReads.map(({ range }) => range),
      originalPdf.length,
    ),
  ).toBeLessThan(originalPdf.length / 2);
  await expect(panel.getByRole("spinbutton", { name: "Số trang" })).toHaveValue("1");
  await expect(panel.getByText("/ 12")).toBeVisible();
  const lastPage = panel.locator('[data-slot="pdf-page"][data-page="12"]');
  await lastPage.scrollIntoViewIfNeeded();
  await expect(lastPage).toHaveAttribute("data-rendered", "true");
  await expect(lastPage.locator("canvas")).toBeVisible();
  await expect(panel.getByRole("spinbutton", { name: "Số trang" })).toHaveValue("12");
  await panel.getByRole("button", { name: "Về đoạn trích dẫn" }).click();
  await expect(panel.getByRole("spinbutton", { name: "Số trang" })).toHaveValue("1");
  await panel.getByRole("tab", { name: "Đoạn trích" }).click();
  await expect(page.getByRole("article", { name: "Đoạn được chọn" })).toHaveCount(1);
  await panel.getByRole("button", { name: "Phần trước" }).click();
  await expect(panel.getByRole("article").first()).toBeInViewport();
  await expect
    .poll(() => panel.locator("[aria-busy]").evaluate((element) => element.scrollTop))
    .toBe(0);
  await panel.getByRole("button", { name: "Về đoạn trích dẫn" }).click();
  await expect(panel.getByRole("button", { name: "Về đoạn trích dẫn" })).toBeHidden();
  await expect(page.getByRole("article", { name: "Đoạn được chọn" })).toHaveCount(1);
  await page.getByRole("textbox", { name: "Câu hỏi", exact: true }).focus();
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(citation).toBeFocused();
  await expect(page.getByRole("button", { name: "Dừng trả lời" })).toHaveCount(0);
  const readsBeforeReload = documentReads.length;
  await page.reload();
  await expect(citation).toHaveCount(1);
  await page.getByRole("button", { name: "Nguồn 1", exact: true }).click();
  await page.getByRole("button", { name: "Đọc nguồn 1: Employee handbook" }).click();
  await panel.getByRole("tab", { name: "Đoạn trích" }).click();
  await expect(panel).toContainText("Annual leave is 17 days.");
  await page.getByRole("button", { name: "Về danh sách nguồn" }).click();
  await expect(page.getByRole("button", { name: "Đọc nguồn 1: Employee handbook" })).toBeVisible();
  await page.getByRole("button", { name: "Nguồn 1", exact: true }).click();
  await expect(panel).toBeHidden();
  await page.route(`**/api/chat/documents/${fixtureSource.documentId}?*`, (route) =>
    route.fulfill({ status: 404, json: {} }),
  );
  await citation.click();
  // The denial is reported on the passages view; the original tab keeps the stored file.
  await panel.getByRole("tab", { name: "Đoạn trích" }).click();
  await expect(page.getByRole("alert")).toContainText("không còn khả dụng hoặc đã thay đổi");
  await page.getByRole("button", { name: "Đóng nguồn" }).click();
  await expect(page.getByText("17 days", { exact: true })).toBeVisible();
  // Each opening checks its citation once (#1005): one read naming the cited passage (3), from its window (1), whose
  // answer is not drawn. Every other read is the document's first window, of the saved generation.
  const checks = (reads: URL[]) =>
    reads
      .filter((url) => url.searchParams.has("ordinal"))
      .map((url) => [url.searchParams.get("ordinal"), url.searchParams.get("from")]);
  // This occurrence has verified evidence (#1006), drawn only from a window the server answers `CITED`: the hover
  // card, the opening and the return to the evidence after paging away each read that window once.
  expect(checks(documentReads.slice(0, readsBeforeReload))).toEqual([
    ["3", "1"],
    ["3", "1"],
    ["3", "1"],
  ]);
  expect(checks(documentReads.slice(readsBeforeReload))).toEqual([["3", "1"]]);
  for (const url of documentReads) {
    expect(url.searchParams.get("generation")).toBe(fixtureSource.generation);
    if (!url.searchParams.has("ordinal")) expect(url.searchParams.get("from")).toBe("0");
  }
});

for (const mobile of [false, true]) {
  test(`a saved citation opens unmarked when its passage moved, and on the current version when the file changed, on ${mobile ? "phone" : "desktop"}`, async ({
    page,
  }) => {
    const size = mobile ? "phone" : "desktop";
    await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 });
    const session = await (
      await page.request.post("/api/chat/test-fixture", { data: { mode: "grounded" } })
    ).json();
    // A rebuild under another chunk convention moved another passage to the cited ordinal 3.
    let served = {
      generation: fixtureSource.generation!,
      prints: { ...fixtureFingerprints, 3: "5".repeat(64) },
    };
    await page.route(`**/api/chat/documents/${fixtureSource.documentId}?*`, (route) => {
      const url = new URL(route.request().url());
      const from = Number(url.searchParams.get("from"));
      const passages = Array.from({ length: 6 - from }, (_, index) => from + index).map(
        (ordinal) => ({
          ordinal,
          content:
            ordinal === 3 ? "Overtime is paid at 150 percent." : `Handbook section ${ordinal}.`,
          provenanceJson: "{}",
        }),
      );
      return route.fulfill({
        json: {
          ...fixtureSource,
          generation: served.generation,
          firstOrdinal: from,
          totalChunks: 6,
          hasMore: false,
          passages,
          citation: citationOf(url, passages, served),
        },
      });
    });
    const originalPdf = rangedHandbookPdf();
    const originalReads: URL[] = [];
    await page.route(`**/api/chat/documents/${fixtureSource.documentId}/original?*`, (route) => {
      originalReads.push(new URL(route.request().url()));
      return fulfillPdfRange(route, originalPdf);
    });
    await page.goto(`/chat/${session.id}`);
    await page
      .getByRole("textbox", { name: "Câu hỏi", exact: true })
      .fill("How much annual leave?");
    await page.getByRole("button", { name: "Gửi câu hỏi" }).click();
    const citation = page.getByRole("button", { name: "Mở nguồn 1: Employee handbook" });
    await expect(citation).toHaveCount(1);
    await expect(page.getByRole("button", { name: "Dừng trả lời" })).toHaveCount(0);

    await citation.click();
    const panel = mobile
      ? page.getByRole("dialog")
      : page.getByRole("complementary", { name: "Nguồn" });
    await expect(panel.getByRole("tab", { name: "Tệp gốc" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(panel.locator('[data-slot="pdf-page"][data-page="1"]')).toHaveAttribute(
      "data-rendered",
      "true",
    );
    await expect(panel.locator('[data-slot="pdf-citation-box"]')).toHaveCount(0);
    await expect(panel.getByText("Tài liệu đã thay đổi sau câu trả lời này.")).toHaveCount(0);
    await page.screenshot({ path: `../output/playwright/citation-moved-original-${size}.png` });
    await panel.getByRole("tab", { name: "Đoạn trích" }).click();
    await expect(panel.getByText("Handbook section 0.")).toBeVisible();
    await expect(panel.getByRole("article", { name: "Đoạn được chọn" })).toHaveCount(0);
    await expect(panel.getByRole("button", { name: "Về đoạn trích dẫn" })).toHaveCount(0);
    await page.screenshot({ path: `../output/playwright/citation-moved-passages-${size}.png` });
    await panel.getByRole("button", { name: "Đóng nguồn" }).click();
    await expect(panel).toBeHidden();

    // The file was replaced since the answer; the person can still read it.
    const current = "40000000-0000-4000-8000-000000000002";
    served = { generation: current, prints: fixtureFingerprints };
    await citation.click();
    await expect(panel.getByText("Tài liệu đã thay đổi sau câu trả lời này.")).toBeVisible();
    await expect(panel.locator('[data-slot="pdf-page"][data-page="1"]')).toHaveAttribute(
      "data-rendered",
      "true",
    );
    await expect(panel.locator('[data-slot="pdf-citation-box"]')).toHaveCount(0);
    expect(originalReads.at(-1)?.searchParams.get("generation")).toBe(current);
    await page.screenshot({ path: `../output/playwright/citation-changed-original-${size}.png` });
    await panel.getByRole("tab", { name: "Đoạn trích" }).click();
    await expect(panel.getByText("Handbook section 0.")).toBeVisible();
    await expect(panel.getByRole("article", { name: "Đoạn được chọn" })).toHaveCount(0);
    await page.screenshot({ path: `../output/playwright/citation-changed-passages-${size}.png` });
    if (!mobile) {
      await panel.getByRole("button", { name: "Mở rộng" }).click();
      const dialog = page.getByRole("dialog");
      await expect(dialog.getByText("Tài liệu đã thay đổi sau câu trả lời này.")).toBeVisible();
      await expect(dialog.getByText("Handbook section 0.")).toBeVisible();
      await expect(dialog.getByRole("article", { name: "Đoạn được chọn" })).toHaveCount(0);
      await expect(dialog.getByRole("complementary")).toHaveCount(0);
      await dialog.getByRole("button", { name: "Tệp gốc" }).click();
      await expect(dialog.locator('[data-slot="pdf-page"][data-page="1"]')).toHaveAttribute(
        "data-rendered",
        "true",
      );
      await expect(dialog.locator('[data-slot="pdf-citation-box"]')).toHaveCount(0);
      await page.screenshot({ path: "../output/playwright/citation-changed-dialog-desktop.png" });
    }
  });
}

for (const mode of [
  "grounded-gap",
  "grounded-disconnect",
  "grounded-slow",
  "grounded-failed",
  "grounded-split",
]) {
  test(`keeps sources through ${mode} and reload`, async ({ page }) => {
    const session = await (
      await page.request.post("/api/chat/test-fixture", { data: { mode } })
    ).json();
    await page.goto(`/chat/${session.id}`);
    await page.getByRole("textbox", { name: "Câu hỏi", exact: true }).fill("Annual leave?");
    await page.getByRole("button", { name: "Gửi câu hỏi" }).click();
    const citation = page.getByRole("button", { name: "Mở nguồn 1: Employee handbook" });
    await expect(citation).toBeVisible();
    if (mode === "grounded-slow") {
      await expect(page.getByRole("combobox", { name: "Chọn mô hình" })).toBeDisabled();
      await page.getByRole("button", { name: "Dừng trả lời" }).click();
      await expect(page.getByText("Đã dừng", { exact: true })).toBeVisible();
    }
    await expect(page.getByRole("button", { name: "Dừng trả lời" })).toHaveCount(0);
    await page.reload();
    await expect(citation).toBeVisible();
    // The committed activity timeline is restored collapsed from history.
    await expect(page.getByRole("button", { name: /1 bước/ })).toBeVisible();
    expect(
      (await (await page.request.get(`/api/chat/sessions/${session.id}/stats`)).json()).sends,
    ).toBe(1);
  });
}

test("shows catalog errors, emptiness and the actual authorized fallback selection", async ({
  page,
}) => {
  await page.route("**/api/chat/models*", (route) => route.fulfill({ status: 503, json: {} }));
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Tải lại mô hình" })).toBeVisible();
  await page.route("**/api/chat/models*", (route) => route.fulfill({ json: [] }));
  await page.getByRole("button", { name: "Tải lại mô hình" }).click();
  await expect(page.getByRole("combobox", { name: "Chọn mô hình" })).toBeDisabled();
  await expect(page.getByText("Chưa có mô hình khả dụng")).toBeVisible();
  await page.unroute("**/api/chat/models*");
  await page.evaluate(
    (actor) =>
      sessionStorage.setItem(
        `memoryos.chat.model:${actor}`,
        JSON.stringify({ id: "90000000-0000-4000-8000-000000000009" }),
      ),
    identity.actorId,
  );
  await page.reload();
  await expect(page.getByText("Mô hình đã chọn không khả dụng")).toBeVisible();
  await page
    .getByRole("textbox", { name: "Câu hỏi", exact: true })
    .fill("Use the available default");
  await page.getByRole("button", { name: "Gửi câu hỏi" }).click();
  await expect(page.getByText(/Mô hình đã chọn không khả dụng\. Câu trả lời/)).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Chọn mô hình" })).toContainText("GPT-5 mini");
  await expect(page.getByRole("button", { name: "Dừng trả lời" })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("combobox", { name: "Chọn mô hình" })).toContainText("GPT-5 mini");
  await expect(page.getByText(/Mô hình đã chọn không khả dụng\. Câu trả lời/)).toHaveCount(0);
});

test("new chat, native keyboard/IME, server IDs, multiple turns, markdown and reload", async ({
  page,
  context,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Bạn muốn tìm hiểu điều gì?" })).toBeVisible();
  const input = page.getByRole("textbox", { name: "Câu hỏi", exact: true });
  await input.fill("First line");
  await input.press("Shift+Enter");
  await input.press("a");
  await expect(input).toHaveValue("First line\na");
  await input.dispatchEvent("compositionstart");
  await input.dispatchEvent("keydown", { key: "Enter", code: "Enter", isComposing: true });
  await expect(page).toHaveURL(/\/$/);
  await input.dispatchEvent("compositionend");
  await input.press("Enter");
  await expect(page).toHaveURL(/\/chat\/[0-9a-f-]+$/);
  await expect(page.getByText("Hello 👋", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Dừng trả lời" })).toHaveCount(0);
  await expect(page.locator("pre")).toContainText('System.out.println("Hello");');
  await expectNoSeriousA11yViolations(page);
  await page.getByRole("button", { name: "Sao chép mã" }).click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toContain('System.out.println("Hello");');
  await page.evaluate(() => navigator.clipboard.writeText("Replaced clipboard"));
  await expect(page.getByRole("button", { name: "Sao chép mã" })).toHaveAttribute(
    "title",
    "Sao chép mã",
  );
  await page.getByRole("button", { name: "Sao chép mã" }).click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toContain('System.out.println("Hello");');
  await input.fill("Next question");
  await input.press("Enter");
  await expect(page.getByText("Hello 👋", { exact: true })).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Dừng trả lời" })).toHaveCount(0);
  const sessionId = page.url().split("/").at(-1)!;
  const stats = await page.request.get(`/api/chat/sessions/${sessionId}/stats`);
  expect((await stats.json()).sends).toBe(2);
  await page.reload();
  await expect(page.getByText("Hello 👋", { exact: true })).toHaveCount(2);
  expect(errors).toEqual([]);
});

for (const mode of ["slow", "disconnect", "gap", "failed"]) {
  test(`recovers ${mode} with one inference and server-authoritative status`, async ({ page }) => {
    const response = await page.request.post("/api/chat/test-fixture", {
      data: { title: `${mode} conversation`, mode },
    });
    const session = await response.json();
    await page.goto(`/chat/${session.id}`);
    await page.getByRole("textbox", { name: "Câu hỏi", exact: true }).fill("Explain streaming");
    await page.getByRole("button", { name: "Gửi câu hỏi" }).click();
    if (mode === "slow") {
      await expect(page.getByText("Hello 👋", { exact: true })).toBeVisible();
      await page.reload();
      await expect(page.getByText("Hello 👋", { exact: true })).toBeVisible();
      await page.getByRole("button", { name: "Dừng trả lời" }).click();
      await expect(page.getByRole("button", { name: "Đang yêu cầu dừng" })).toBeDisabled();
      await expect(page.getByText("Đã dừng", { exact: true })).toBeVisible();
      await page.reload();
      await expect(page.getByText("Đã dừng", { exact: true })).toBeVisible();
    } else {
      await expect(page.getByText("Hello 👋", { exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "Dừng trả lời" })).toHaveCount(0);
      if (mode === "failed")
        await expect(page.getByRole("alert")).toContainText("Câu trả lời bị gián đoạn");
    }
    const stats = await page.request.get(`/api/chat/sessions/${session.id}/stats`);
    expect((await stats.json()).sends).toBe(1);
  });
}

for (const manager of [false, true]) {
  test(`names a refused provider credential without the unconfirmed notice ${manager ? "for a model manager" : "for a member"}`, async ({
    page,
  }) => {
    await page.route("**/api/identity/me", (route) =>
      route.fulfill({
        json: {
          ...identity,
          capabilities: manager
            ? [...identity.capabilities, "MODELS_MANAGE"]
            : identity.capabilities,
        },
      }),
    );
    const session = await (
      await page.request.post("/api/chat/test-fixture", {
        data: { title: "Rejected key", mode: "rejected" },
      })
    ).json();
    await page.goto(`/chat/${session.id}`);
    await page.getByRole("textbox", { name: "Câu hỏi", exact: true }).fill("Công ty có những ai");
    await page.getByRole("button", { name: "Gửi câu hỏi" }).click();
    if (manager) {
      await expect(page.getByRole("alert")).toContainText("Provider từ chối API key");
      await expect(page.getByRole("link", { name: "Cập nhật API key" })).toHaveAttribute(
        "href",
        "/admin/ai-providers",
      );
    } else {
      await expect(page.getByRole("alert")).toContainText("Model không dùng được");
      await expect(page.getByRole("alert")).toContainText(
        "Hãy chọn model khác hoặc báo quản trị viên.",
      );
      await expect(page.getByRole("link", { name: "Cập nhật API key" })).toHaveCount(0);
    }
    await expect(page.getByText("Câu trả lời bị gián đoạn")).toHaveCount(0);
    await expect(page.getByText("Chưa xác nhận được trạng thái câu trả lời")).toHaveCount(0);
    await expect(page.getByRole("textbox", { name: "Câu hỏi", exact: true })).toBeEnabled();
    // Reloaded from history, the answer still names the cause: the server status drives the notice.
    await page.reload();
    await expect(page.getByRole("alert")).toContainText(
      manager ? "Provider từ chối API key" : "Model không dùng được",
    );
    if (process.env.MEMORYOS_PREVIEW_SHOTS)
      await page.screenshot({
        path: `${process.env.MEMORYOS_PREVIEW_SHOTS}/rejected-${manager ? "manager" : "member"}.png`,
      });
  });
}

test("mobile drawer, Search navigation, and leaving a running chat only closes the reader", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const response = await page.request.post("/api/chat/test-fixture", {
    data: { title: "Mobile running", mode: "slow" },
  });
  const session = await response.json();
  await page.goto(`/chat/${session.id}`);
  await page.getByRole("textbox", { name: "Câu hỏi", exact: true }).fill("Keep running");
  await page.getByRole("button", { name: "Gửi câu hỏi" }).click();
  await expect(page.getByText("Hello 👋", { exact: true })).toBeVisible();
  const box = await page.getByRole("textbox", { name: "Câu hỏi", exact: true }).boundingBox();
  expect(box!.y + box!.height).toBeLessThan(844);
  await expect(page.getByRole("banner")).toContainText("Mobile running");
  await page.getByRole("button", { name: "Mở điều hướng" }).click();
  const navigation = page.getByRole("dialog", { name: "Điều hướng" });
  await expect(page.getByRole("banner").getByRole("button", { name: /chuyển chế độ/ })).toHaveCount(
    0,
  );
  // An open topic shows its assistant's sidebar, with the app's pages on the home behind Back, unless the
  // assistants are hidden and the home stays.
  if (ASSISTANTS_SHOWN)
    await navigation.getByRole("button", { name: "Về danh sách trợ lý" }).click();
  await navigation.getByRole("link", { name: "Tìm tài liệu", exact: true }).click();
  await expect(page).toHaveURL(/\/search$/);
  await expect(navigation).toBeHidden();
  await expect
    .poll(
      async () =>
        (await (await page.request.get(`/api/chat/sessions/${session.id}/stats`)).json()).readers,
    )
    .toBe(0);
  const history = await (
    await page.request.get(`/api/chat/sessions/${session.id}/messages`)
  ).json();
  expect(history.at(-1).status).toBe("RUNNING");
  await page.getByRole("button", { name: "Mở điều hướng" }).click();
  await navigation
    .locator("section[aria-labelledby=sidebar-recent]")
    .locator(`a[href="/chat/${session.id}"]`)
    .click();
  await expect(page.getByRole("button", { name: "Dừng trả lời" })).toBeVisible();
  await page.getByRole("button", { name: "Dừng trả lời" }).click();
  await expect(page.getByText("Đã dừng", { exact: true })).toBeVisible();
});

test("a denied stream hides private messages and sends no further model request", async ({
  page,
}) => {
  const response = await page.request.post("/api/chat/test-fixture", {
    data: { title: "Denied stream" },
  });
  const session = await response.json();
  await page.route("**/events", (route) => route.fulfill({ status: 403 }));
  await page.goto(`/chat/${session.id}`);
  await page.getByRole("textbox", { name: "Câu hỏi", exact: true }).fill("Private question");
  await page.getByRole("button", { name: "Gửi câu hỏi" }).click();
  await expect(page.getByText("Hội thoại không còn khả dụng.")).toBeVisible();
  await expect(page.getByText("Private question", { exact: true })).toHaveCount(0);
  const stats = await page.request.get(`/api/chat/sessions/${session.id}/stats`);
  expect((await stats.json()).sends).toBe(1);
});

test("streaming preserves the reader's scroll position and offers return to the latest message", async ({
  page,
}) => {
  const response = await page.request.post("/api/chat/test-fixture", {
    data: { title: "Reading position", mode: "long" },
  });
  const session = await response.json();
  await page.goto(`/chat/${session.id}`);
  await page.getByRole("textbox", { name: "Câu hỏi", exact: true }).fill("Long answer");
  await page.getByRole("button", { name: "Gửi câu hỏi" }).click();
  await expect(page.getByText(/^Paragraph 50:/)).toBeVisible();
  const viewport = page.getByTestId("chat-viewport");
  await viewport.hover();
  await page.mouse.wheel(0, -10000);
  await expect.poll(() => viewport.evaluate((element) => element.scrollTop)).toBeLessThan(10);
  await expect(page.getByText("The final paragraph arrived.")).toBeAttached();
  await expect.poll(() => viewport.evaluate((element) => element.scrollTop)).toBeLessThan(10);
  await page.getByRole("button", { name: "Đến tin nhắn mới nhất" }).click();
  await expect
    .poll(() =>
      viewport.evaluate(
        (element) => element.scrollHeight - element.clientHeight - element.scrollTop,
      ),
    )
    .toBeLessThan(10);
  await expect(page.getByRole("button", { name: "Đến tin nhắn mới nhất" })).toBeHidden();
});

test("mobile model picker stays within the screen and restores focus", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const picker = page.getByRole("combobox", { name: "Chọn mô hình" });
  await expect(picker).toBeEnabled();
  await picker.click();
  await expect(page.getByRole("combobox", { name: "Tìm mô hình" })).toBeFocused();
  const bounds = await page.locator('[data-slot="model-selector-content"]').boundingBox();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(390);
  expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(844);
  await page.screenshot({ path: testInfo.outputPath("mobile-model-picker.png") });
  await page.getByRole("option", { name: /Qwen3.5 9B/ }).click();
  await expect(picker).toBeFocused();
  await expect(picker).toContainText("Qwen3.5 9B");
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await picker.click();
  await page.screenshot({ path: testInfo.outputPath("mobile-model-picker-dark.png") });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

for (const mobile of [false, true]) {
  test(`source panel switches documents and restores focus on ${mobile ? "mobile" : "desktop"}`, async ({
    page,
  }) => {
    await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 });
    const session = await (
      await page.request.post("/api/chat/test-fixture", { data: { mode: "grounded" } })
    ).json();
    await page.goto(`/chat/${session.id}`);
    await page
      .getByRole("textbox", { name: "Câu hỏi", exact: true })
      .fill("Compare these policies");
    await page.getByRole("button", { name: "Gửi câu hỏi" }).click();
    await expect(page.getByRole("button", { name: "Mở nguồn 1: Employee handbook" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Dừng trả lời" })).toHaveCount(0);
    const second = {
      ...fixtureSource,
      citationId: 2,
      documentId: "30000000-0000-4000-8000-000000000002",
      title: "Employee handbook",
      // A table row: its page view opens first.
      provenance: [
        {
          ordinal: 3,
          provenanceJson:
            '{"source":[{"page_no":1,"bbox":{"l":72,"t":694,"r":341,"b":675,"coord_origin":"BOTTOMLEFT"}}],"tableRow":2}',
        },
      ],
    };
    await page.route(`**/api/chat/sessions/${session.id}/messages?*`, async (route) => {
      const response = await route.fetch();
      const messages = (await response.json()) as Array<{ role: string }>;
      await route.fulfill({
        json: messages.map((message) =>
          message.role === "ASSISTANT"
            ? {
                ...message,
                content:
                  "Leave is covered by the handbook [1]. Requests have their own procedure [2].",
                sources: [fixtureSource, second],
              }
            : message,
        ),
      });
    });
    await page.route("**/api/chat/documents/*?*", (route) => {
      const source = route.request().url().includes(second.documentId!) ? second : fixtureSource;
      return route.fulfill({
        json: {
          ...source,
          firstOrdinal: 1,
          totalChunks: 5,
          hasMore: false,
          passages: [
            {
              ordinal: 3,
              content:
                source.citationId === 1
                  ? "Employees receive 17 days."
                  : "Submit requests to your manager.",
            },
          ],
          // The server found each cited passage's text where it was cited.
          citation: "CITED",
        },
      });
    });
    const originalPdf = rangedHandbookPdf();
    await page.route("**/api/chat/documents/*/original?*", (route) =>
      fulfillPdfRange(route, originalPdf),
    );
    await page.reload();
    await expect(page.getByRole("button", { name: "Mở nguồn 1: Employee handbook" })).toHaveText(
      "1 · Employee handbook",
    );
    await expect(page.getByRole("button", { name: "Mở nguồn 2: Employee handbook" })).toHaveText(
      "2 · Employee handbook",
    );
    const trigger = page.getByRole("button", { name: "Nguồn 2", exact: true });
    await trigger.click();
    const panel = mobile
      ? page.getByRole("dialog")
      : page.getByRole("complementary", { name: "Nguồn" });
    await expect(panel).toBeVisible();
    await expect(panel.getByRole("button", { name: /^Đọc nguồn/ })).toHaveCount(2);
    // Without an occurrence's verified evidence a Document citation's row shows its title and details, no excerpt.
    await expect(
      panel.getByRole("button", { name: "Đọc nguồn 2: Employee handbook" }),
    ).toContainText("PDF · Google Drive");
    await expect(panel).not.toContainText("Submit requests to your manager.");
    await panel.getByRole("button", { name: "Đọc nguồn 2: Employee handbook" }).click();
    await expect(
      panel.getByRole("heading", { name: "Employee handbook", exact: true }),
    ).toBeVisible();
    // A PDF opens on its original.
    await expect(panel.getByRole("tab", { name: "Tệp gốc" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await panel.getByRole("button", { name: "Về danh sách nguồn" }).click();
    await panel.getByRole("button", { name: "Đọc nguồn 1: Employee handbook" }).click();
    // A PDF citation opens on the stored original too; the passages are one tab away.
    await expect(panel.getByRole("tab", { name: "Tệp gốc" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await panel.getByRole("tab", { name: "Đoạn trích" }).click();
    // Opened from the list, not from an occurrence with verified evidence: nothing is marked (#1006, #1011).
    await expect(panel.getByText("Employees receive 17 days.")).toBeVisible();
    await expect(panel.getByRole("article", { name: "Đoạn được chọn" })).toHaveCount(0);
    // Sources step in place, each on its own tab.
    await expect(panel.getByText("Nguồn 1 / 2")).toBeVisible();
    await expect(panel.getByRole("button", { name: "Nguồn trước" })).toBeDisabled();
    await panel.getByRole("button", { name: "Nguồn tiếp" }).click();
    await expect(panel.getByText("Nguồn 2 / 2")).toBeVisible();
    await expect(panel.getByRole("button", { name: "Nguồn tiếp" })).toBeDisabled();
    // The mobile sheet is modal, so the answer behind it leaves the accessibility tree.
    if (!mobile) {
      await expect(
        page.getByRole("button", { name: "Mở nguồn 2: Employee handbook" }),
      ).toHaveAttribute("aria-current", "true");
    }
    await expect(panel.getByRole("tab", { name: "Tệp gốc" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(panel.locator('[data-slot="pdf-page"][data-page="1"]')).toHaveAttribute(
      "data-rendered",
      "true",
    );
    if (mobile) {
      await expect(panel.getByRole("button", { name: "Mở rộng" })).toHaveCount(0);
    } else {
      await panel.getByRole("button", { name: "Mở rộng" }).click();
      const expanded = page.getByRole("dialog");
      // The expanded reader opens on the same evidence the panel was showing.
      await expect(expanded.locator('[data-slot="pdf-page"][data-page="1"]')).toHaveAttribute(
        "data-rendered",
        "true",
      );
      await expect(panel.locator("canvas")).toHaveCount(0);
      await expect(expanded.locator('[data-slot="pdf-citation-box"]')).toHaveCount(0);
      await expect(expanded.locator('[data-slot="citation-rail"]')).toHaveCount(0);
      await expanded.getByRole("button", { name: "Toàn bộ đoạn trích" }).click();
      await expect(expanded.getByRole("article")).toContainText("Submit requests to your manager.");
      await expect(expanded.getByRole("article", { name: "Đoạn được chọn" })).toHaveCount(0);
      await page.keyboard.press("Escape");
      await expect(expanded).toBeHidden();
      await expect(panel).toBeVisible();
      await expect(panel.getByRole("button", { name: "Mở rộng" })).toBeFocused();
      // The dialog's own toggle does not change which evidence the panel shows.
      await expect(panel.getByRole("tab", { name: "Tệp gốc" })).toHaveAttribute(
        "aria-selected",
        "true",
      );
    }
    await panel.getByRole("button", { name: "Nguồn trước" }).click();
    await expect(panel.getByRole("tab", { name: "Đoạn trích" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(panel.getByRole("article")).toContainText("Employees receive 17 days.");
    await expect(panel.getByRole("article", { name: "Đoạn được chọn" })).toHaveCount(0);
    const bounds = await panel.boundingBox();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(mobile ? 390 : 1440);
    if (mobile) {
      await page.keyboard.press("Tab");
      expect(await panel.evaluate((element) => element.contains(document.activeElement))).toBe(
        true,
      );
    }
    if (!mobile) {
      await page.getByRole("combobox", { name: "Chọn mô hình" }).click();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("combobox", { name: "Tìm mô hình" })).toBeHidden();
      await expect(panel).toBeVisible();
      await page.getByRole("textbox", { name: "Câu hỏi", exact: true }).focus();
      await expect(page.getByRole("textbox", { name: "Câu hỏi", exact: true })).toBeFocused();
    }
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(trigger).toBeFocused();
    await expect(page.getByRole("textbox", { name: "Câu hỏi", exact: true })).toBeVisible();
  });
}
