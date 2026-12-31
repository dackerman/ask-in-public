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
  const beacons = [];
  page.on("request", (req) => {
    if (new URL(req.url()).pathname === "/api/client-issue")
      beacons.push(req.postDataJSON());
  });
  await page.goto("/");
  const identity = await (await page.request.get("/api/me")).json();
  assert.equal(identity.demo, true, "Refusing to test live payment mode");
  assert.equal(identity.preview, preview);
  page.setDefaultTimeout(10000);
  await page.locator(".intro").waitFor();
  if (!preview) {
    const sent = page.waitForResponse("**/api/client-issue");
    await page.evaluate(() => {
      for (let i = 0; i < 2; i++)
        window.dispatchEvent(
          new ErrorEvent("error", { message: "private browser input" }),
        );
    });
    assert.equal((await sent).status(), 204);
    assert.deepEqual(beacons, [{ issue: "runtime", page: "home" }]);
  }
  for (const width of [320, 390, 640, 768, 820, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      "home overflow " + width,
    );
  }
  const first = await page.locator(".paper h2").innerText();
  await button("Next").click();
  assert.notEqual(await page.locator(".paper h2").innerText(), first);
  await page.locator(".actions .primary").click();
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
  const custom = page.getByLabel("Custom total in dollars");
  await custom.fill("0.49");
  assert.equal(await button("Enter a total").isDisabled(), true);
  await custom.fill("1.00");
  const estimated = await page.locator(".forecast b").innerText();
  await custom.fill("0.50");
  assert.notEqual(await page.locator(".forecast b").innerText(), estimated);
  assert.match(
    await page.locator(".forecast span").innerText(),
    /output tokens/,
  );
  assert.equal(await page.locator(".total b").last().innerText(), "$0.50");
  await button("Start demo · $0.50").click();
  assert.equal(await page.locator("dialog").count(), 0);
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
  assert.equal(await other.locator("h1.question").innerText(), prompt);
  assert.equal(await other.locator(".funding-note").count(), 0);
  if (!preview) assert.equal(await page.locator(".funding-note").count(), 1);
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
  if (!preview) {
    const payer = "p" + Date.now();
    await other.goto("/api/login?next=/account&as=" + payer);
    assert.equal(
      await other.locator(".topup-info strong").innerText(),
      "$9.41",
    );
    await other.getByRole("button", { name: "Simulate $10.00 top-up" }).click();
    await other.getByText("Credit added.", { exact: false }).waitFor();
    await other.locator(".dashboard .success a").click();
    await other.locator("#prompt").fill("Testing a prepaid thread");
    await other.locator("#handle").fill("@invitee");
    await other.getByText("Start thread · $1.00 credit").waitFor();
    const fromCredit = await other.locator(".forecast b").innerText();
    await other.getByRole("button", { name: "Card", exact: true }).click();
    assert.notEqual(await other.locator(".forecast b").innerText(), fromCredit);
    await other.getByRole("button", { name: "Credit · $9.41" }).click();
    await other
      .getByRole("button", { name: "Start thread · $1.00 credit" })
      .click();
    await other.locator(".receipt").waitFor();
    await other.locator(".funding-note a").click();
    await other.locator(".record").waitFor();
    assert.equal(await other.locator(".balance-box h2").innerText(), "$8.41");
    assert.equal(
      await other.locator(".record h3").innerText(),
      "Testing a prepaid thread",
    );
    for (const width of [320, 390, 640, 820, 1200]) {
      await other.setViewportSize({ width, height: 900 });
      assert.ok(
        await other.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        "account overflow " + width,
      );
    }
  }
  assert.deepEqual(errors, []);
  console.log(
    "PASS: responsive form, budget, public reads, identity, message audit, CSRF and concurrent writes.",
  );
} finally {
  await browser.close();
}
