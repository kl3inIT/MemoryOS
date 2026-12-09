import type { BrowserContext, Page } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "./axe";
import { expect, test } from "./deployment-policy";

/**
 * UC-14 and BR-26 as one business flow, with the owner and a reader in separate browsers: the link is a live,
 * read-only view of the branch the owner has selected, refreshed on the reader's next load; a temporary
 * conversation cannot be shared; revoking it reaches an open page within the 30-second access check; and a reader
 * outside the organization or without Chat permission cannot open it. The fixture backend keeps the transcript and
 * branches; who may read a shared link is decided by the API, whose answers the outsider pages reproduce
 * (`ChatSessionApiIntegrationTest` holds the server side).
 */

const member = {
  displayName: null,
  authorizationVersion: 1,
  uiLanguage: "vi",
  tenant: { displayName: "Công ty Mẫu", role: "MEMBER" },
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
const owner = { ...member, actorId: "3f0c2a51-7d4e-4b8a-9c61-0a5e2d7b9f10" };
const reader = { ...member, actorId: "8a6d1e93-2b5f-4c07-8e4a-6f1b3c9d0e22" };
const outsider = {
  ...member,
  actorId: "c47b0f12-9e3a-4d68-b5f1-2a8c6e0d4b33",
  tenant: { displayName: "Công ty Khác", role: "MEMBER" },
};
const withoutChat = {
  ...member,
  actorId: "5e2a9c74-1f0b-4e86-a3d9-7c4b2e6f1a44",
  capabilities: ["SEARCH_READ"],
};

async function signIn(context: BrowserContext, identity: object) {
  await context.route("**/api/identity/me", (route) => route.fulfill({ json: identity }));
}

/** A named screenshot of a step, kept in the test's output folder as evidence of the flow. */
async function shot(page: Page, name: string) {
  await page.screenshot({ path: test.info().outputPath(`${name}.png`) });
}

async function ask(page: Page, question: string) {
  await page.getByRole("textbox", { name: "Câu hỏi", exact: true }).fill(question);
  await page.getByRole("button", { name: "Gửi câu hỏi" }).click();
  await expect(page.getByRole("main").getByText(question, { exact: true })).toBeVisible();
  // The composer offers Send again once the answer is saved.
  await expect(page.getByRole("button", { name: "Gửi câu hỏi" })).toBeVisible();
}

test("UC-14: a shared link shows the owner's selected branch read-only until it is revoked", async ({
  page,
  newPersonContext,
}) => {
  /** A browser of its own for another person, signed in as `identity`. */
  const personBrowser = async (identity: object) => {
    const context = await newPersonContext();
    await signIn(context, identity);
    return context;
  };
  // Two browsers, two branches and four people in one scenario.
  test.slow();
  await signIn(page.context(), owner);
  const session = await (
    await page.request.post("/api/chat/test-fixture", { data: { title: "Quy trình nghỉ phép" } })
  ).json();
  const ownUrl = `/chat/${session.id}`;
  const sharedUrl = `/shared/${session.id}`;
  const readerBrowser = await personBrowser(reader);
  const readerPage = await readerBrowser.newPage();

  await test.step("the owner turns sharing on for the organization", async () => {
    await page.goto(ownUrl);
    await ask(page, "Nghỉ phép năm được bao nhiêu ngày?");
    await page.getByRole("button", { name: "Chia sẻ", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Chia sẻ hội thoại" });
    await expect(dialog.getByRole("radio", { name: "Riêng tư", exact: true })).toBeChecked();
    await dialog.getByRole("radio", { name: "Chia sẻ trong tổ chức", exact: true }).check();
    await dialog.getByRole("button", { name: "Tạo liên kết" }).click();
    await expect(dialog.getByRole("textbox", { name: "Liên kết chỉ đọc" })).toHaveValue(
      new URL(sharedUrl, page.url()).href,
    );
    await expect(dialog).toContainText(/Đã sao chép liên kết\.|Chưa sao chép được/);
    await shot(page, "uc14-01-owner-shares");
    await expectNoSeriousA11yViolations(page, '[role="dialog"]');
    await dialog.getByRole("button", { name: "Đóng", exact: true }).click();
  });

  await test.step("a member of the organization with Chat permission reads it, read-only", async () => {
    // The reader's clock drives the 30-second access check later in the flow.
    await readerPage.clock.install();
    await readerPage.goto(sharedUrl);
    await expect(readerPage.getByRole("heading", { name: "Quy trình nghỉ phép" })).toBeVisible();
    await expect(
      readerPage.getByText("Chỉ đọc · Nhánh hiện đang được chủ hội thoại chia sẻ"),
    ).toBeVisible();
    const transcript = readerPage.getByRole("main");
    await expect(
      transcript.getByText("Nghỉ phép năm được bao nhiêu ngày?", { exact: true }),
    ).toBeVisible();
    await expect(transcript.getByText("Here is an example:")).toBeVisible();
    await expect(readerPage.getByRole("textbox", { name: "Câu hỏi", exact: true })).toHaveCount(0);
    await expect(readerPage.getByRole("button", { name: "Chỉnh sửa câu hỏi" })).toHaveCount(0);
    await expect(readerPage.getByRole("button", { name: "Tạo lại câu trả lời" })).toHaveCount(0);
    await shot(readerPage, "uc14-02-reader-read-only");
    await expectNoSeriousA11yViolations(readerPage);
  });

  const followUp = "Có được chuyển ngày phép sang năm sau không?";
  const edited = "Ngày phép chưa dùng có được trả tiền không?";
  await test.step("a new question reaches the reader on the next load, not before", async () => {
    await ask(page, followUp);
    await expect(readerPage.getByRole("main").getByText(followUp, { exact: true })).toHaveCount(0);
    await readerPage.getByRole("button", { name: "Tải lại hội thoại" }).click();
    await expect(readerPage.getByRole("main").getByText(followUp, { exact: true })).toBeVisible();
    await shot(readerPage, "uc14-03-reader-reloads-new-question");
  });

  await test.step("the reader follows the branch the owner selects", async () => {
    await page.getByRole("button", { name: "Chỉnh sửa câu hỏi" }).last().click();
    await page.getByRole("textbox", { name: "Nội dung câu hỏi" }).fill(edited);
    await page.getByRole("button", { name: "Lưu và gửi" }).click();
    await expect(page.getByRole("main").getByText(edited, { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Gửi câu hỏi" })).toBeVisible();
    const questions = page.getByRole("group", { name: "Phiên bản câu hỏi" });
    await expect(questions.getByText("2 / 2")).toBeVisible();

    await readerPage.getByRole("button", { name: "Tải lại hội thoại" }).click();
    await expect(readerPage.getByRole("main").getByText(edited, { exact: true })).toBeVisible();
    await expect(readerPage.getByRole("main").getByText(followUp, { exact: true })).toHaveCount(0);
    await shot(readerPage, "uc14-04-reader-sees-branch-2");

    await questions.getByRole("button", { name: "Phiên bản trước" }).click();
    await expect(questions.getByText("1 / 2")).toBeVisible();
    await expect(page.getByRole("main").getByText(followUp, { exact: true })).toBeVisible();
    await shot(page, "uc14-05-owner-back-to-branch-1");

    await readerPage.getByRole("button", { name: "Tải lại hội thoại" }).click();
    await expect(readerPage.getByRole("main").getByText(followUp, { exact: true })).toBeVisible();
    await expect(readerPage.getByRole("main").getByText(edited, { exact: true })).toHaveCount(0);
    await expect(readerPage.getByRole("button", { name: "Phiên bản trước" })).toHaveCount(0);
    await shot(readerPage, "uc14-06-reader-sees-branch-1");
  });

  await test.step("a temporary conversation cannot be shared", async () => {
    await page.goto("/");
    await page.getByRole("button", { name: "Chat tạm thời" }).click();
    await page
      .getByRole("dialog", { name: "Chat tạm thời" })
      .getByRole("button", { name: "Bắt đầu" })
      .click();
    await ask(page, "Câu hỏi nháp không lưu lại");
    await page.getByRole("button", { name: "Chia sẻ", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Chia sẻ hội thoại" });
    await dialog.getByRole("radio", { name: "Chia sẻ trong tổ chức", exact: true }).check();
    await dialog.getByRole("button", { name: "Tạo liên kết" }).click();
    await expect(dialog.getByText("Không thể hoàn tất thao tác").first()).toBeVisible();
    await expect(dialog.getByRole("textbox", { name: "Liên kết chỉ đọc" })).toHaveCount(0);
    await shot(page, "uc14-07-temporary-refused");
    await dialog.getByRole("button", { name: "Đóng", exact: true }).click();
  });

  await test.step("nobody outside the organization or without Chat permission opens the link", async () => {
    // The unavailable state is not axe-checked until the app defect below is fixed (no app change here).
    test.info().annotations.push({
      type: "issue",
      description:
        "Hội thoại không khả dụng: the alert text fails axe color-contrast (serious) on /shared/{id}.",
    });
    // As the API answers: another organization does not find the conversation, and a member without
    // CHAT_READ is refused.
    const others = [
      { identity: outsider, status: 404, code: "CHAT_UNAVAILABLE", name: "uc14-08-outsider" },
      { identity: withoutChat, status: 403, code: "IAM_ACCESS_DENIED", name: "uc14-09-no-chat" },
    ];
    for (const other of others) {
      const context = await personBrowser(other.identity);
      await context.route(`**/api/chat/shared/${session.id}**`, (route) =>
        route.fulfill({
          status: other.status,
          json: { status: other.status, code: other.code },
        }),
      );
      const otherPage = await context.newPage();
      await otherPage.goto(sharedUrl);
      await expect(otherPage.getByRole("alert")).toContainText("Hội thoại không khả dụng");
      await expect(otherPage.getByRole("heading", { name: "Quy trình nghỉ phép" })).toHaveCount(0);
      await expect(otherPage.getByText(followUp, { exact: true })).toHaveCount(0);
      await shot(otherPage, other.name);
    }
  });

  await test.step("revoking reaches the open reader page within the 30-second check", async () => {
    // Held still from here, the reader's access check runs only when the test moves the clock. A check due within
    // the one-second jump still runs before the revocation, while the link is shared.
    await readerPage.clock.pauseAt(await readerPage.evaluate(() => Date.now() + 1000));
    await page.goto(ownUrl);
    await page.getByRole("button", { name: "Chia sẻ", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Chia sẻ hội thoại" });
    await expect(
      dialog.getByRole("radio", { name: "Chia sẻ trong tổ chức", exact: true }),
    ).toBeChecked();
    await dialog.getByRole("radio", { name: "Riêng tư", exact: true }).check();
    await dialog.getByRole("button", { name: "Thu hồi liên kết" }).click();
    await expect(dialog).toContainText("Hội thoại đang riêng tư.");
    await shot(page, "uc14-10-owner-revokes");

    // The reader still shows what was loaded until the next access check.
    await expect(readerPage.getByRole("main").getByText(followUp, { exact: true })).toBeVisible();
    const denied = readerPage.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === `/api/chat/shared/${session.id}` &&
        response.status() === 404,
    );
    await readerPage.clock.fastForward(31_000);
    await (await denied).finished();
    // The page renders the refusal on its own timers.
    await readerPage.clock.resume();
    await expect(readerPage.getByRole("alert")).toContainText(
      "Hội thoại không khả dụng. Liên kết có thể đã bị thu hồi hoặc bạn không thuộc tổ chức được chia sẻ.",
    );
    await expect(readerPage.getByRole("button", { name: "Tải lại", exact: true })).toBeVisible();
    await expect(readerPage.getByText(followUp, { exact: true })).toHaveCount(0);
    await shot(readerPage, "uc14-11-reader-blocked");
  });
});
