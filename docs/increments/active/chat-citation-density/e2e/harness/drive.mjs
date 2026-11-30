// #1007 isolated-stack driver: signs in through the local Keycloak, then runs one step per invocation.
// Usage: node drive.mjs <step> [args]; the browser profile state lives in state.json beside this file.
import { createRequire } from "node:module";
import { existsSync, writeFileSync, readFileSync } from "node:fs";
const require = createRequire(process.env.WEB_DIR + "/package.json");
const { chromium } = require("@playwright/test");

const APP = "http://127.0.0.1:58080";
const DIR = new URL(".", import.meta.url).pathname;
const STATE = DIR + "state.json";
const SHOTS = DIR + "shots/";
const step = process.argv[2];

const browser = await chromium.launch({
  executablePath: process.env.CHROME,
  args: ["--no-sandbox"],
});
const phone = process.argv.includes("--phone");
const context = await browser.newContext({
  storageState: existsSync(STATE) ? STATE : undefined,
  viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 },
  deviceScaleFactor: 1,
  isMobile: phone,
  hasTouch: phone,
  locale: "vi-VN",
});
const page = await context.newPage();
const api = async (method, path, body) => {
  const response = await page.request.fetch(APP + path, {
    method,
    headers: { "X-MemoryOS-CSRF": "1", "content-type": "application/json" },
    data: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status(), body: text ? safeJson(text) : null };
};
function safeJson(text) {
  try { return JSON.parse(text); } catch { return text.slice(0, 2000); }
}

try {
  if (step === "login") {
    await page.goto(APP + "/");
    await page.waitForURL(/58491/, { timeout: 30000 });
    await page.fill("#username", "bench-owner");
    await page.fill("#password", process.env.BENCH_PASSWORD);
    await page.click("#kc-login");
    await page.waitForURL((url) => url.toString().startsWith(APP), { timeout: 30000 });
    await page.waitForTimeout(3000);
    await context.storageState({ path: STATE });
    console.log("signed in at", page.url());
  } else if (step === "api") {
    const [method, path, body] = process.argv.slice(3);
    const result = await api(method, path, body ? JSON.parse(body) : undefined);
    console.log(result.status, JSON.stringify(result.body, null, 1).slice(0, 6000));
  } else if (step === "upload") {
    // FILE Source upload: initiate, PUT to the presigned URL, finalize.
    const [sourceId, file, mediaType] = process.argv.slice(3);
    const bytes = readFileSync(file);
    const { createHash } = await import("node:crypto");
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const init = await api("POST", `/api/sources/${sourceId}/uploads`, {
      filename: file.split("/").pop(), mediaType, sizeBytes: bytes.length, sha256,
    });
    console.log("initiate", init.status, JSON.stringify(init.body).slice(0, 800));
    const auth = init.body;
    const put = await page.request.fetch(auth.url ?? auth.uploadUrl, {
      method: auth.method ?? "PUT", headers: auth.requiredHeaders ?? {}, data: bytes,
    });
    console.log("put", put.status(), (await put.text()).slice(0, 300));
    const fin = await api("POST", `/api/sources/${sourceId}/uploads/${auth.uploadId ?? auth.id}/finalize`, {});
    console.log("finalize", fin.status, JSON.stringify(fin.body).slice(0, 800));
  } else if (step === "chat") {
    // Ask one question in a new conversation and keep screenshots of the streaming and finished answer.
    const [name, question] = process.argv.slice(3);
    await page.goto(APP + "/");
    const composer = page.getByRole("textbox").first();
    await composer.waitFor({ timeout: 30000 });
    await composer.fill(question);
    await page.keyboard.press("Enter");
    const partial = process.argv.includes("--expect-uncited") ? null : page.getByText("Theo quy chế nhân sự", { exact: false });
    if (partial) {
      await partial.first().waitFor({ timeout: 30000 });
      await page.screenshot({ path: `${SHOTS}${name}-streaming${phone ? "-phone" : ""}.png` });
      console.log("streaming text", (await page.locator("main").innerText()).slice(0, 600));
    }
    await page.getByText(/Xong trong/).first().waitFor({ timeout: 60000 });
    await page.waitForTimeout(800);
    await page.screenshot({ path: `${SHOTS}${name}-answer${phone ? "-phone" : ""}.png` });
    console.log("url", page.url());
    console.log("text", (await page.locator("main").innerText()).slice(0, 3000));
    if (process.argv.includes("--open-mark")) {
      const chips = page.locator("main").getByText(/^1 · /);
      console.log("mark chips", await chips.count());
      await chips.first().click();
      await page.waitForTimeout(3000);
      await page.screenshot({ path: `${SHOTS}${name}-mark-open${phone ? "-phone" : ""}.png` });
      console.log("after mark", (await page.locator("body").innerText()).slice(0, 1800));
    }
  } else if (step === "shot") {
    await page.goto(APP + process.argv[3]);
    await page.waitForTimeout(4000);
    await page.screenshot({ path: `${SHOTS}${process.argv[4]}.png` });
    console.log((await page.locator("body").innerText()).slice(0, 2000));
  }
} finally {
  await browser.close();
}
