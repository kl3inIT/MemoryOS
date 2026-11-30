import { expect, test } from "@playwright/test";
import { fixtureSource } from "../fixtures/chat-data";

test("an answer's sources scrolled behind the composer stay behind it", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route("**/api/identity/me", (route) =>
    route.fulfill({
      json: {
        actorId: "e62a621f-41d2-4853-aa76-b600dafd8e34",
        authorizationVersion: 1,
        uiLanguage: "vi",
        tenant: { displayName: "Test tenant", role: "MEMBER" },
        capabilities: [],
        scopedCapabilities: [],
      },
    }),
  );
  const session = await (
    await page.request.post("/api/chat/test-fixture", { data: { title: "Nguồn sau khung nhập" } })
  ).json();
  await page.goto(`/chat/${session.id}`);
  await page.getByRole("textbox", { name: "Câu hỏi", exact: true }).fill("Một câu trả lời dài");
  await page.getByRole("button", { name: "Gửi câu hỏi" }).click();
  await expect(page.getByRole("button", { name: "Chỉnh sửa câu hỏi" })).toBeEnabled();
  const content = Array.from(
    { length: 30 },
    (_, index) => `Đoạn ${index + 1} dẫn lại sổ tay nhân viên [1].`,
  ).join("\n\n");
  await page.route(`**/api/chat/sessions/${session.id}/messages?*`, async (route) => {
    const messages = await (await route.fetch()).json();
    await route.fulfill({
      json: messages.map((message: { role: string }) =>
        message.role === "ASSISTANT"
          ? { ...message, content, sources: [fixtureSource, { ...fixtureSource, citationId: 2 }] }
          : message,
      ),
    });
  });
  await page.reload();
  const stack = page.locator('[data-slot="source-icon-stack"]');
  await expect(stack).toBeVisible();

  // Scroll the thread so the Sources button's icons sit exactly under the composer's input.
  const placed = await page.evaluate(() => {
    const input = document.querySelector('[aria-label="Câu hỏi"]')!;
    const icons = document.querySelector('[data-slot="source-icon-stack"]')!;
    let scroller = icons.parentElement;
    while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY))
      scroller = scroller.parentElement;
    scroller!.style.scrollBehavior = "auto";
    const mid = (element: Element) => {
      const box = element.getBoundingClientRect();
      return box.top + box.height / 2;
    };
    scroller!.scrollTop += mid(icons) - mid(input);
    return Math.abs(mid(icons) - mid(input)) < 4;
  });
  expect(placed).toBe(true);
  const painted = await page.evaluate(() => {
    const footer = document.querySelector('[aria-label="Câu hỏi"]')!.closest(".sticky")!;
    return Array.from(document.querySelectorAll('[data-slot="source-icon-stack"] > span')).map(
      (icon) => {
        const box = icon.getBoundingClientRect();
        const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        return hit != null && footer.contains(hit);
      },
    );
  });
  expect(painted.length).toBeGreaterThan(0);
  expect(painted).not.toContain(false);
});
