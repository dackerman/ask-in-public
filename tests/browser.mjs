import assert from "node:assert/strict";
import { chromium } from "playwright";
const baseURL = process.env.TEST_URL ?? "http://127.0.0.1:5173";
const preview = process.env.TEST_PREVIEW === "1";
assert.ok(
  preview
    ? new URL(baseURL).protocol === "https:"
    : ["127.0.0.1", "localhost"].includes(new URL(baseURL).hostname),
);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
try {
  const page = await browser.newPage({ baseURL });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const button = (name) => page.getByRole("button", { name, exact: true });
  await page.goto("/");
  const identity = await (await page.request.get("/api/me")).json();
  assert.equal(identity.demo, true, "Refusing to test live payment mode");
  assert.equal(identity.preview, preview);
  page.setDefaultTimeout(10000);
  for (const width of [320, 390, 430, 768, 820, 1220, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.locator("form").waitFor();
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      "overflow at " + width,
    );
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: /Choose model/ }).click();
  assert.equal(await page.locator("button.model-line").count(), 12);
  assert.ok(
    await page
      .locator("dialog")
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  );
  await page.getByRole("button", { name: /Claude Opus 5.6/ }).click();
  await page
    .getByRole("button", { name: /Choose model, Claude Opus 5.6/ })
    .waitFor();
  await button("Try an example").click();
  const prompt = await page.locator("#prompt").inputValue();
  await page.locator("#handle").fill(preview ? "@demo_guest" : "@reader_42");
  await button("Custom").click();
  await page.getByLabel("Custom budget in dollars").fill("0.10");
  assert.equal(await page.locator(".total b").last().innerText(), "$0.50");
  await button(preview ? "Preview sponsorship" : "Continue to payment").click();
  await button(
    preview ? "Create preview thread" : "Create demo thread",
  ).click();
  await page.waitForURL("**/t/**");
  const link = page.url().split("?")[0];
  const path = "/api/threads/" + link.split("/").pop();
  await page.locator(".receipt").waitFor();
  assert.equal(await page.locator(".question").innerText(), prompt);
  const other = await browser.newPage({
    baseURL,
    viewport: { width: 390, height: 844 },
  });
  await other.goto(link);
  await other.locator("article").waitFor();
  const reply = { version: 1, question: "Follow up" };
  const post = (p, origin = baseURL) =>
    p.request.post(path, { headers: { origin }, data: reply });
  assert.equal((await post(other)).status(), 403);
  if (!preview) {
    await other.goto("/api/login?as=other&next=" + new URL(link).pathname);
    assert.equal((await post(other)).status(), 403);
    await page.getByText("Try as @reader_42").click();
  }
  await other.locator(".online").waitFor();
  await page.locator(".online").waitFor();
  await page.locator("#reply").fill("Why is this uncertain?");
  await button("Send").click();
  await Promise.all(
    [page, other].map(async (tab) => {
      await tab.locator(".streaming").waitFor();
      assert.equal(
        await tab.locator(".question").last().innerText(),
        "Why is this uncertain?",
      );
      await tab.locator(".receipt").nth(1).waitFor();
    }),
  );
  await page
    .getByText(/View request/)
    .last()
    .click();
  const data = JSON.parse(await page.locator("pre").innerText());
  assert.equal(data.model, "anthropic/claude-opus-5.6");
  assert.equal(data.headers["cf-aig-allowed-providers"], "anthropic");
  assert.deepEqual(
    data.messages.map((m) => m.role),
    ["user", "assistant", "user"],
  );
  assert.equal(data.messages[0].content, prompt);
  assert.equal(data.messages[2].content, "Why is this uncertain?");
  await page.keyboard.press("Escape");
  assert.equal(
    await other.locator("article").last().innerText(),
    await page.locator("article").last().innerText(),
  );
  assert.equal(await other.locator("#reply").count(), 0);
  assert.equal((await post(page)).status(), 409);
  reply.version = 2;
  assert.equal((await post(page, "https://example.org")).status(), 403);
  const concurrent = await Promise.all([post(page), post(page)]);
  assert.deepEqual(concurrent.map((r) => r.status()).sort(), [200, 409]);
  await page.close();
  await other.locator(".receipt").nth(2).waitFor();
  assert.equal((await (await other.request.get(path)).json()).turns.length, 3);
  assert.deepEqual(errors, []);
  console.log(
    "PASS: responsive form, budget, public reads, identity, message audit, CSRF and concurrent writes.",
  );
} finally {
  await browser.close();
}
