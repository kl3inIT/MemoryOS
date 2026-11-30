import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import {
  citedGeneration,
  citedOriginal,
  citedPassages,
  citedSheets,
  documentCitationSources,
} from "../fixtures/document-citations";
import { fulfillPdfRange, rangedHandbookPdf, scannedReportPdf } from "../fixtures/ranged-pdf";

/*
 * #1011: until #1006 can show which text supports a cited statement, a Chat citation of an indexed document opens
 * its document and draws nothing. Every kind the reader opens is cited by one synthetic answer
 * (`fixtures/document-citations.ts`), and each is opened by real clicks on desktop and phone.
 */

type Kind = "pdf" | "scan" | "docx" | "xlsx" | "markdown" | "text";
const kinds: Kind[] = ["pdf", "scan", "docx", "xlsx", "markdown", "text"];
const sourceOf = (kind: Kind) => documentCitationSources[kinds.indexOf(kind)]!;
const typeLabel: Record<Kind, string> = {
  pdf: "PDF",
  scan: "PDF",
  docx: "Tài liệu Word",
  xlsx: "Bảng tính Excel",
  markdown: "Markdown",
  text: "Tài liệu văn bản",
};
/** Laid-out originals open first; Markdown and text open on their passages. */
const opensOnOriginal = (kind: Kind) => ["pdf", "scan", "docx", "xlsx"].includes(kind);
/** Text the first passage of each document holds, which shows the reader is at the document's start. */
const firstPassage = (kind: Kind) =>
  kind === "xlsx" ? "Khoản chi" : "Quy chế này áp dụng cho toàn bộ nhân viên chính thức";

const viewports = [
  { name: "desktop", size: { width: 1440, height: 900 } },
  { name: "phone", size: { width: 390, height: 844 } },
] as const;

type Reads = { passages: URL[] };

/** Serves the cited documents' passages and originals through the Chat reader's routes, recording each read. */
async function serveDocuments(page: Page): Promise<Reads> {
  const reads: Reads = { passages: [] };
  const textPdf = rangedHandbookPdf(4);
  const scan = scannedReportPdf(3, { text: false });
  await page.route("**/api/chat/documents/**", async (route) => {
    const url = new URL(route.request().url());
    const [, , , , documentId, tail] = url.pathname.split("/");
    if (url.searchParams.get("generation") !== citedGeneration)
      return route.fulfill({ status: 404, json: { code: "CHAT_DOCUMENT_UNAVAILABLE" } });
    if (tail === "original") {
      if (documentId === sourceOf("pdf").documentId) return fulfillPdfRange(route, textPdf);
      if (documentId === sourceOf("scan").documentId) return fulfillPdfRange(route, scan);
      const body = citedOriginal(documentId!);
      return body
        ? route.fulfill({ body, headers: { "Content-Type": "application/octet-stream" } })
        : route.fulfill({ status: 404, json: {} });
    }
    if (tail === "spreadsheet") return route.fulfill({ json: citedSheets() });
    reads.passages.push(url);
    const window = citedPassages(documentId!, Number(url.searchParams.get("from") ?? 0));
    return window ? route.fulfill({ json: window }) : route.fulfill({ status: 404, json: {} });
  });
  return reads;
}

async function seeded(page: Page) {
  return (await (
    await page.request.post("/api/chat/test-fixture", {
      data: { mode: "document-citations", title: "Công tác phí" },
    })
  ).json()) as { id: string; rootMessageId: string };
}

const chip = (page: Page, kind: Kind) =>
  page.getByRole("button", {
    name: `Mở nguồn ${sourceOf(kind).citationId}: ${sourceOf(kind).title}`,
  });

const panelOf = (page: Page, phone: boolean) =>
  phone ? page.getByRole("dialog") : page.getByRole("complementary", { name: "Nguồn" });

/** Waits until the opened original has drawn what it shows first. */
async function originalShown(scope: Locator, kind: Kind) {
  if (kind === "pdf" || kind === "scan")
    await expect(scope.locator('[data-slot="pdf-page"][data-page="1"]')).toHaveAttribute(
      "data-rendered",
      "true",
    );
  else if (kind === "xlsx") await expect(scope.getByRole("table")).toContainText("Tiền phòng nghỉ");
  else if (kind === "docx")
    await expect(scope.locator('[data-slot="docx-preview"]')).toContainText(firstPassage(kind));
  else await expect(scope.getByText(firstPassage(kind)).first()).toBeVisible();
}

/**
 * No mark of any kind: no PDF or picture region, outline or line mark, no marked table row, no selected passage,
 * no CSS highlight painted, no cited-passage list or match status, no legend and nothing to return to.
 */
async function expectNothingMarked(page: Page, scope: Locator) {
  // A mark is drawn after its view renders; give a late one time to appear before asserting there is none.
  await page.waitForTimeout(400);
  await expect(
    scope.locator(
      [
        '[data-slot^="pdf-citation"]',
        '[data-slot^="image-citation"]',
        "[data-cited]",
        "[data-marked]",
        "article[aria-current]",
        '[data-slot="citation-rail"]',
        ".bg-evidence-highlight-surface",
      ].join(", "),
    ),
  ).toHaveCount(0);
  await expect(scope.getByRole("button", { name: "Chú thích" })).toHaveCount(0);
  await expect(scope.getByRole("button", { name: "Về đoạn trích dẫn" })).toHaveCount(0);
  await expect(scope.getByRole("article", { name: "Đoạn được chọn" })).toHaveCount(0);
  await expect(
    scope.getByText(
      /Các đoạn được trích dẫn|Đã đánh dấu|Gần đúng|Không tìm thấy|Đang tìm…|Chưa xem|Chỉ khoanh đoạn/,
    ),
  ).toHaveCount(0);
  expect(
    await page.evaluate(() =>
      [...CSS.highlights.values()].reduce((count, highlight) => count + highlight.size, 0),
    ),
  ).toBe(0);
}

/** The reader is at the document's start: nothing inside it has scrolled, and a PDF is on its first page. */
async function expectAtStart(scope: Locator, kind: Kind) {
  // Nothing has scrolled, except that a PDF reader aligns its first page's top with the top of its view.
  expect(
    await scope.evaluate((element) =>
      [...element.querySelectorAll("*")]
        .filter((inner) => {
          if (inner.scrollTop === 0) return false;
          const first = inner.querySelector('[data-slot="pdf-page"][data-page="1"]');
          return !(
            first &&
            Math.abs(first.getBoundingClientRect().top - inner.getBoundingClientRect().top) <=
              inner.scrollTop + 1 &&
            first.getBoundingClientRect().top >= inner.getBoundingClientRect().top - 1
          );
        })
        .map((inner) => `${inner.tagName}.${inner.className} scrolled ${inner.scrollTop}px`),
    ),
  ).toEqual([]);
  const counter = scope.getByRole("spinbutton", { name: "Số trang" });
  if ((kind === "pdf" || kind === "scan") && (await counter.count()))
    await expect(counter).toHaveValue("1");
}

/** Details only: number, type and provider, never a page or sheet from the cited window. */
async function expectDetails(scope: Locator, kind: Kind) {
  const source = sourceOf(kind);
  await expect(scope).toContainText(
    `Nguồn ${source.citationId} · ${typeLabel[kind]} · Google Drive`,
  );
  await expect(scope).not.toContainText(/Trang \d|Trang tính/);
}

/** Closes the panel; focus returns to the chip, whose hover card is then dismissed so it covers no other chip. */
async function closePanel(page: Page, panel: Locator) {
  await page.getByRole("button", { name: "Đóng nguồn" }).click();
  await expect(panel).toBeHidden();
  const card = page.locator("[data-radix-popper-content-wrapper]");
  await card.waitFor({ timeout: 2000 }).catch(() => undefined);
  await page.keyboard.press("Escape");
  await expect(card).toHaveCount(0);
}

async function shot(page: Page, testInfo: TestInfo, name: string) {
  await page.screenshot({ path: testInfo.outputPath(`${name}.png`) });
}

for (const viewport of viewports) {
  const phone = viewport.name === "phone";

  test.describe(`a document citation in Chat on ${viewport.name}`, () => {
    test.use({ viewport: viewport.size });

    test("opens every kind of document unmarked at its start, in both tabs", async ({
      page,
    }, testInfo) => {
      test.slow();
      const reads = await serveDocuments(page);
      const session = await seeded(page);
      await page.goto(`/chat/${session.id}`);
      for (const kind of kinds) {
        await chip(page, kind).click();
        const panel = panelOf(page, phone);
        await expect(
          panel.getByRole("heading", { name: sourceOf(kind).title, exact: true }),
        ).toBeVisible();
        await expectDetails(panel, kind);
        await expect(
          panel.getByRole("link", { name: `Mở ${sourceOf(kind).title} trong Google Drive` }),
        ).toHaveAttribute("href", sourceOf(kind).providerUrl!);
        const original = panel.getByRole("tab", { name: "Tệp gốc" });
        const passages = panel.getByRole("tab", { name: "Đoạn trích" });
        await expect(opensOnOriginal(kind) ? original : passages).toHaveAttribute(
          "aria-selected",
          "true",
        );
        if (!opensOnOriginal(kind)) await original.click();
        await originalShown(panel, kind);
        await expectNothingMarked(page, panel);
        await expectAtStart(panel, kind);
        await shot(page, testInfo, `${viewport.name}-${kind}-original`);
        await passages.click();
        await expect(panel.getByRole("article").first()).toContainText(firstPassage(kind));
        await expect(panel.getByRole("article").first()).toBeInViewport();
        await expectNothingMarked(page, panel);
        await expectAtStart(panel, kind);
        await shot(page, testInfo, `${viewport.name}-${kind}-passages`);
        await closePanel(page, panel);
      }
      // Each citation, opened once, is checked once (#1005): one read naming its cited passage, from that passage's
      // window, whose answer is not drawn. Every other read is the document's first window; all are of the saved
      // generation.
      expect(reads.passages.length).toBeGreaterThan(0);
      for (const kind of kinds) {
        const source = sourceOf(kind);
        const ordinal = source.matchingOrdinal ?? source.startOrdinal;
        const checks = reads.passages.filter(
          (url) =>
            url.pathname.endsWith(`/${source.documentId}`) && url.searchParams.has("ordinal"),
        );
        expect(
          checks.map((url) => [url.searchParams.get("ordinal"), url.searchParams.get("from")]),
          `${kind}: one check of its cited passage`,
        ).toEqual([[String(ordinal), String(Math.max(0, ordinal - 2))]]);
      }
      for (const url of reads.passages) {
        if (!url.searchParams.has("ordinal")) expect(url.searchParams.get("from")).toBe("0");
        expect(url.searchParams.get("generation")).toBe(citedGeneration);
      }
    });

    test("shows titles and details without an excerpt, reading no passages for them", async ({
      page,
    }, testInfo) => {
      const reads = await serveDocuments(page);
      const session = await seeded(page);
      await page.goto(`/chat/${session.id}`);
      // The answer has rendered: its Sources action and all six citation chips are there.
      await expect(page.getByRole("button", { name: "Nguồn 6", exact: true })).toBeVisible();
      await expect(page.locator('[data-slot="inline-citation"]')).toHaveCount(6);
      if (!phone) {
        for (const kind of kinds) {
          await chip(page, kind).hover();
          const card = page.locator("[data-radix-popper-content-wrapper]");
          await expect(card).toContainText(sourceOf(kind).title);
          await expectDetails(card, kind);
          await expect(card).not.toContainText(/Quy chế này áp dụng|Khoản chi|Đang tải trích đoạn/);
          if (kind === "pdf") await shot(page, testInfo, `${viewport.name}-hover-card`);
          await page.mouse.move(0, 0);
          await expect(card).toBeHidden();
        }
      }
      await page.getByRole("button", { name: "Nguồn 6", exact: true }).click();
      const panel = panelOf(page, phone);
      for (const kind of kinds) {
        const row = panel.getByRole("button", {
          name: `Đọc nguồn ${sourceOf(kind).citationId}: ${sourceOf(kind).title}`,
        });
        await expect(row).toContainText(`${typeLabel[kind]} · Google Drive`);
        await expect(row).not.toContainText(/Trang \d|Trang tính|Quy chế này áp dụng|Khoản chi/);
      }
      await page.waitForTimeout(400);
      await shot(page, testInfo, `${viewport.name}-source-list`);
      expect(reads.passages).toEqual([]);
    });

    test("leaves no mark behind through quick switching, tabs, reopening and reload", async ({
      page,
    }, testInfo) => {
      test.slow();
      await serveDocuments(page);
      const session = await seeded(page);
      await page.goto(`/chat/${session.id}`);
      const panel = panelOf(page, phone);
      // Opened one after another without waiting for any to draw, from the answer and from the panel.
      await chip(page, "pdf").click();
      await panel.getByRole("button", { name: "Nguồn tiếp" }).click();
      await panel.getByRole("button", { name: "Nguồn tiếp" }).click();
      await panel.getByRole("button", { name: "Nguồn tiếp" }).click();
      await panel.getByRole("button", { name: "Nguồn trước" }).click();
      await expect(panel.getByText("Nguồn 3 / 6")).toBeVisible();
      await originalShown(panel, "docx");
      await expectNothingMarked(page, panel);
      await expectAtStart(panel, "docx");
      // Tabs switched quickly, then back.
      for (let round = 0; round < 3; round++) {
        await panel.getByRole("tab", { name: "Đoạn trích" }).click();
        await panel.getByRole("tab", { name: "Tệp gốc" }).click();
      }
      await originalShown(panel, "docx");
      await expectNothingMarked(page, panel);
      await panel.getByRole("button", { name: "Nguồn trước" }).click();
      await panel.getByRole("button", { name: "Nguồn trước" }).click();
      await originalShown(panel, "pdf");
      await expectNothingMarked(page, panel);
      await expectAtStart(panel, "pdf");
      await shot(page, testInfo, `${viewport.name}-switched`);
      // Closed and opened again.
      await closePanel(page, panel);
      await chip(page, "scan").click();
      await originalShown(panel, "scan");
      await expectNothingMarked(page, panel);
      await expectAtStart(panel, "scan");
      // Reloaded, then opened again.
      await page.reload();
      await chip(page, "xlsx").click();
      await originalShown(panel, "xlsx");
      await expectNothingMarked(page, panel);
      await expectAtStart(panel, "xlsx");
      await shot(page, testInfo, `${viewport.name}-reloaded`);
    });

    test("opens a shared conversation's citations unmarked", async ({ page }, testInfo) => {
      await serveDocuments(page);
      const session = await seeded(page);
      await page.request.put(`/api/chat/sessions/${session.id}/sharing`, {
        data: { enabled: true, revision: 0 },
      });
      await page.goto(`/shared/${session.id}`);
      await expect(page.getByRole("heading", { name: "Công tác phí" })).toBeVisible();
      const panel = panelOf(page, phone);
      for (const kind of ["scan", "markdown"] as const) {
        await chip(page, kind).click();
        await panel.getByRole("tab", { name: "Tệp gốc" }).click();
        await originalShown(panel, kind);
        await expectNothingMarked(page, panel);
        await expectAtStart(panel, kind);
        await panel.getByRole("tab", { name: "Đoạn trích" }).click();
        await expect(panel.getByRole("article").first()).toContainText(firstPassage(kind));
        await expectNothingMarked(page, panel);
        await shot(page, testInfo, `${viewport.name}-shared-${kind}`);
        await closePanel(page, panel);
      }
    });

    test("opens a branched conversation's citations unmarked", async ({ page }, testInfo) => {
      await serveDocuments(page);
      const session = await seeded(page);
      await page.goto(`/chat/${session.id}`);
      await page.getByRole("button", { name: "Thao tác khác" }).click();
      await page.getByRole("menuitem", { name: "Tách sang hội thoại mới" }).click();
      await expect(page).not.toHaveURL(new RegExp(session.id));
      await expect(page.getByRole("link", { name: "Tách từ hội thoại gốc" })).toBeVisible();
      const panel = panelOf(page, phone);
      for (const kind of ["pdf", "text"] as const) {
        await chip(page, kind).click();
        await panel.getByRole("tab", { name: "Tệp gốc" }).click();
        await originalShown(panel, kind);
        await expectNothingMarked(page, panel);
        await expectAtStart(panel, kind);
        await shot(page, testInfo, `${viewport.name}-branched-${kind}`);
        await closePanel(page, panel);
      }
    });
  });
}

test("keeps both views in the enlarged dialog with nothing marked", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await serveDocuments(page);
  const session = await seeded(page);
  await page.goto(`/chat/${session.id}`);
  const panel = panelOf(page, false);
  for (const kind of ["pdf", "docx", "xlsx"] as const) {
    await chip(page, kind).click();
    await originalShown(panel, kind);
    await panel.getByRole("button", { name: "Mở rộng" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("heading", { name: sourceOf(kind).title })).toBeVisible();
    await originalShown(dialog, kind);
    await expectNothingMarked(page, dialog);
    await expectAtStart(dialog, kind);
    await shot(page, testInfo, `desktop-dialog-${kind}-original`);
    await dialog.getByRole("button", { name: "Toàn bộ đoạn trích" }).click();
    await expect(dialog.getByRole("article").first()).toContainText(firstPassage(kind));
    await expectNothingMarked(page, dialog);
    await expectAtStart(dialog, kind);
    await shot(page, testInfo, `desktop-dialog-${kind}-passages`);
    await dialog.getByRole("button", { name: "Tệp gốc" }).click();
    await originalShown(dialog, kind);
    await expectNothingMarked(page, dialog);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(panel.getByRole("button", { name: "Mở rộng" })).toBeVisible();
  }
});
