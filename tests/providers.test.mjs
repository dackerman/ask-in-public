// Exercise the production handlers without sending credentials or money.
import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import Stripe from "stripe";
import { observe, count } from "../worker/metrics.ts";
import { queries } from "../scripts/report.mjs";
import worker from "../worker/index.ts";

import { finish } from "../worker/threads.ts";
function context(env) {
  return {
    exports: {
      Conversation: {
        getByName: () => ({ enqueue: (job) => finish(env, job) }),
      },
    },
  };
}
function database() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync("migrations/0001.sql", "utf8"));
  sqlite.exec(readFileSync("migrations/0002.sql", "utf8"));
  sqlite.exec(readFileSync("migrations/0003.sql", "utf8"));
  sqlite.exec(readFileSync("migrations/0004.sql", "utf8"));
  sqlite.exec(readFileSync("migrations/0005.sql", "utf8"));
  return {
    prepare(sql) {
      const statement = sqlite.prepare(sql);
      return {
        bind(...params) {
          return {
            first: async () => statement.get(...params) ?? null,
            all: async () => ({ results: statement.all(...params) }),
            run: async () => ({ meta: statement.run(...params) }),
          };
        },
      };
    },
    batch: async (statements) => Promise.all(statements.map((s) => s.run())),
    close: () => sqlite.close(),
  };
}

test("fee-inclusive migration preserves prior deposits, outstanding sessions and unique IDs", () => {
  const db = new DatabaseSync(":memory:");
  for (const file of ["0001", "0002", "0003"])
    db.exec(readFileSync("migrations/" + file + ".sql", "utf8"));
  db.exec(
    "INSERT INTO deposits VALUES ('a','owner',1000,1061,0,100,'cs_a',101), ('b','owner',500,546,0,111,'cs_b',NULL)",
  );
  const rows = () => db.prepare("SELECT * FROM deposits ORDER BY id").all();
  const previous = rows();
  db.exec(readFileSync("migrations/0004.sql", "utf8"));
  assert.deepEqual(rows(), previous);
  assert.throws(() =>
    db.exec(
      "INSERT INTO deposits VALUES ('c','owner',455,500,0,112,'cs_a',NULL)",
    ),
  );
  db.exec(
    "INSERT INTO deposits VALUES ('c','owner',455,500,0,112,'cs_c',NULL)",
  );
  db.close();
});

test("signed payment, replay protection, X callback identity and guest spending", async (t) => {
  const origin = "https://thread.example";
  const env = {
    DB: database(),
    LIMIT: { limit: async () => ({ success: true }) },
    ORIGIN: origin,
    X_CLIENT_ID: "client",
    X_CLIENT_SECRET: "secret",
    X_BEARER_TOKEN: "bearer",
    AI: {
      async run(id) {
        assert.equal(id, "anthropic/claude-opus-5.6");
        generations++;
        return Response.json({
          choices: [
            {
              message: { role: "assistant", content: "Sample answer" },
              finish_reason: "stop",
            },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 },
        });
      },
    },
    STRIPE_SECRET_KEY: "sk_test_dummy",
    STRIPE_WEBHOOK_SECRET: "whsec_dummy",
  };
  t.after(() => env.DB.close());
  const ctx = context(env);
  const handle = (path, options) =>
    worker.fetch(new Request(origin + path, options), env, ctx);
  const post = (path, data, cookie = "") =>
    handle(path, {
      method: "POST",
      headers: { "Content-Type": "application/json", origin, cookie },
      body: JSON.stringify(data),
    });
  let id,
    deposit,
    generations = 0;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    if (String(url) === "https://api.x.com/2/users/by/username/alice")
      return Response.json({ data: { id: "123", username: "Alice" } });
    if (String(url) === "https://api.x.com/2/oauth2/token")
      return Response.json({ access_token: "access" });
    if (String(url) === "https://api.x.com/2/users/me")
      return Response.json({ data: { id: "123", username: "renamed" } });
    if (String(url).includes("api.stripe.com/v1/checkout/sessions")) {
      const data = new URLSearchParams(init.body);
      if (data.has("metadata[deposit]")) {
        deposit = data.get("metadata[deposit]");
        assert.equal(
          data.get("line_items[0][price_data][unit_amount]"),
          "1000",
        );
        assert.equal(
          data.get("success_url"),
          origin + "/account?deposit=" + deposit,
        );
        return Response.json({
          id: "cs_deposit",
          livemode: false,
          url: "https://checkout.stripe.com/credit",
        });
      }
      assert.match(
        data.get("line_items[0][price_data][product_data][description]"),
        /0.59 AI budget .*0.41 fees.*output tokens/,
      );
      id = data.get("metadata[thread]");
      assert.equal(data.get("line_items[0][price_data][unit_amount]"), "100");
      return Response.json({
        id: "cs_123",
        livemode: false,
        url: "https://checkout.stripe.com/test",
      });
    }
    throw Error("Unexpected network request");
  });
  assert.equal(
    (
      await post("/api/checkout", {
        prompt: "Public?",
        total: 100,
        handle: "alice",
        model: "dynamic/anything",
      })
    ).status,
    400,
  );
  for (const invalid of [
    { total: 49 },
    { total: 2501 },
    { total: 111.5 },
    { budget: 100 },
    { total: 15, funding: "credit" },
  ]) {
    assert.equal(
      (
        await post("/api/checkout", {
          handle: "alice",
          prompt: "Test",
          ...invalid,
        })
      ).status,
      400,
    );
  }
  const checkout = await post("/api/checkout", {
    model: "anthropic/claude-opus-5.6",
    prompt: "Public?",
    total: 100,
    handle: "@alice",
  });
  assert.equal(checkout.status, 200);
  assert.ok(id);
  const path = "/api/threads/" + id;
  assert.equal((await handle(path)).status, 404);
  const stripe = new Stripe(env.STRIPE_SECRET_KEY);
  const event = async (overrides = {}, secret = env.STRIPE_WEBHOOK_SECRET) => {
    const payload = JSON.stringify({
      id: "evt_123",
      livemode: false,
      type: "checkout.session.completed",
      data: {
        object: {
          mode: "payment",
          payment_status: "paid",
          id: "cs_123",
          livemode: false,
          currency: "usd",
          amount_total: 100,
          metadata: { thread: id },
          ...overrides,
        },
      },
    });
    const signature = stripe.webhooks.generateTestHeaderString({
      payload,
      secret,
    });
    return handle("/api/webhook", {
      method: "POST",
      body: payload,
      headers: { "Stripe-Signature": signature },
    });
  };
  assert.equal((await event({}, "whsec_wrong")).status, 400);
  assert.equal((await event({ livemode: true })).status, 400);
  env.STRIPE_SECRET_KEY = "rk_live_dummy";
  assert.equal((await event()).status, 400);
  assert.equal((await handle(path)).status, 404);
  env.STRIPE_SECRET_KEY = "rk_test_dummy";
  assert.equal((await event({ amount_total: 10 })).status, 400);
  assert.equal((await event({ currency: "eur" })).status, 400);
  assert.equal((await event({ id: "cs_other" })).status, 400);
  await event({ payment_status: "unpaid" });
  assert.equal((await handle(path)).status, 404);
  assert.equal((await event()).status, 200);
  assert.equal((await event()).status, 200);

  assert.equal(generations, 1);
  const thread = await (await handle(path)).json();
  assert.equal(thread.spent, 440);
  assert.equal(thread.total, undefined);
  assert.equal(thread.budget, 59);
  const receipt = checkout.headers.get("set-cookie").split(";")[0];
  const get = (url, session) =>
    handle(url, { headers: { cookie: session } }).then((r) => r.json());
  assert.equal((await get(path, receipt)).total, 100);
  assert.equal(
    (await get("/api/account", receipt)).threads[0].prompt,
    "Public?",
  );
  assert.equal((await handle("/api/account")).status, 401);
  assert.equal(thread.canReply, false);
  assert.ok(!("guest" in thread) && !("checkout" in thread));
  const login = await handle("/api/login?next=/t/" + id);
  const params = new URL(login.headers.get("location")).searchParams;
  assert.equal(params.get("code_challenge_method"), "S256");
  const callback = "/api/callback?code=123&state=" + params.get("state");
  assert.equal((await handle(callback)).status, 400);
  const headers = { cookie: login.headers.get("set-cookie").split(";")[0] };
  const session = await handle(callback, { headers });
  assert.equal(session.status, 303);
  assert.equal((await handle(callback, { headers })).status, 400);
  const cookie = session.headers.get("set-cookie").split(";")[0];
  const reply = await post(
    path,
    { version: 1, question: "Really?", model: "openai/gpt-6.3-astra" },
    cookie,
  );
  assert.equal(reply.status, 200);
  assert.equal((await reply.json()).spent, 880);
  assert.equal(generations, 2);
  await t.test(
    "top-ups require signed matching payment and allocate credit at most once",
    async () => {
      assert.equal(
        (await post("/api/topup", { total: 1000 }, receipt)).status,
        401,
      );
      assert.equal(
        (await post("/api/topup", { total: 1 }, cookie)).status,
        400,
      );
      assert.equal(
        (await post("/api/topup", { total: 1000 }, cookie)).status,
        200,
      );
      assert.ok(deposit);
      const charge = {
        metadata: { deposit },
        amount_total: 1000,
        id: "cs_deposit",
      };
      assert.equal((await event({ ...charge, amount_total: 1 })).status, 400);
      assert.equal((await event({ ...charge, id: "cs_other" })).status, 400);
      assert.equal(
        (await event({ ...charge, payment_status: "unpaid" })).status,
        200,
      );
      const account = () => get("/api/account", cookie);
      assert.equal((await account()).balance, 0);
      assert.equal((await event(charge)).status, 200);
      assert.equal((await event(charge)).status, 200);
      assert.equal((await account()).balance, 941);
      const purchase = {
        funding: "credit",
        model: "anthropic/claude-opus-5.6",
        total: 500,
        handle: "alice",
        prompt: "Paid from credit",
      };
      const buy = (allocation, session = cookie) =>
        post("/api/checkout", { ...purchase, allocation }, session);
      const key = crypto.randomUUID();
      assert.equal((await buy(key, receipt)).status, 401);
      const results = await Promise.all([buy(key), buy(crypto.randomUUID())]);
      assert.deepEqual(results.map((r) => r.status).sort(), [200, 402]);
      const funded = await account();
      assert.equal(funded.balance, 441);
      assert.equal(funded.threads.length, 1);
      assert.equal(funded.threads[0].total, 500);
      assert.equal(funded.threads[0].budget, 471);
      assert.equal(funded.deposits.length, 1);
      const retry = await buy(key);
      assert.equal(retry.status, 200);
      assert.equal(
        (await retry.json()).url,
        "/t/" + funded.threads[0].id + "?funded=1",
      );
      assert.equal((await account()).balance, 441);
      assert.equal((await get("/api/account", receipt)).balance, 0);
      const publicRow = await get(
        "/api/threads/" + funded.threads[0].id,
        receipt,
      );
      assert.equal(publicRow.total, undefined);
      assert.equal(publicRow.funding, undefined);
      assert.equal(generations, 3);
    },
  );
  await post("/api/logout", {}, cookie);
  assert.equal(
    (await post(path, { version: 2, question: "Again?" }, cookie)).status,
    403,
  );
});

test("hosted preview is browser-bound, expires and never calls paid services", async (t) => {
  const env = {
    DB: database(),
    PUBLIC_PREVIEW: "1",
    LIMIT: { limit: async () => ({ success: true }) },
  };
  t.after(() => env.DB.close());
  const network = t.mock.method(globalThis, "fetch", async () => {
    throw Error("unexpected network request");
  });
  const origin = "https://preview.example";
  const call = (path, cookie = "", data) =>
    worker.fetch(
      new Request(origin + path, {
        method: data ? "POST" : "GET",
        headers: { cookie, origin, "Content-Type": "application/json" },
        body: JSON.stringify(data),
      }),
      env,
      context(env),
    );
  const checkout = await call("/api/checkout", "", {
    handle: "example",
    total: 100,
    prompt: "Question",
  });
  const cookie = checkout.headers.get("set-cookie").split(";")[0];
  const path = (await checkout.json()).url
    .split("?")[0]
    .replace("/t/", "/api/threads/");
  assert.equal((await (await call(path)).json()).canReply, false);
  assert.equal((await call("/api/login?as=example")).status, 404);
  const reply = { version: 1, question: "Follow up" };
  assert.equal((await call(path, "", reply)).status, 403);
  assert.equal((await call(path, cookie, reply)).status, 200);
  assert.equal((await (await call(path)).json()).turns.length, 2);
  await env.DB.prepare("UPDATE threads SET created=0").bind().run();
  assert.equal((await call(path, cookie)).status, 404);
  assert.equal(network.mock.callCount(), 0);
});

test("private counters reject free text and keep errors separate from expected retries", async (t) => {
  const DB = database(),
    tasks = [];
  t.after(() => DB.close());
  const ctx = { waitUntil: (p) => tasks.push(p) };
  const env = {
    DB,
    ORIGIN: "https://unit.example",
    STRIPE_SECRET_KEY: "rk_live_dummy",
    PUBLIC_PREVIEW: "0",
    STRIPE_WEBHOOK_SECRET: "test",
    AI: {},
    X_BEARER_TOKEN: "test",
    X_CLIENT_ID: "test",
    X_CLIENT_SECRET: "test",
    LIMIT: { limit: async () => ({ success: true }) },
  };
  const log = t.mock.method(console, "error", () => {});
  const collect = (path, status, location = "", method = "GET") =>
    observe(
      new Request(env.ORIGIN + path, { method }),
      new Response(null, { status, headers: { location } }),
      env,
      ctx,
    );
  const send = (data, origin = env.ORIGIN) =>
    worker.fetch(
      new Request(env.ORIGIN + "/api/client-issue", {
        method: "POST",
        headers: { origin, "content-type": "application/json" },
        body: JSON.stringify(data),
      }),
      env,
      ctx,
    );
  for (const page of ["home", "home", "thread", "not-a-page"])
    collect("/api/me?view=" + page, 200);
  collect("/api/threads/secret-id", 404);
  collect("/api/threads/secret-id", 503);
  collect("/api/callback?code=private-token", 303, "/sponsor?login=failed");
  collect("/api/callback", 303, "/sponsor?login=cancelled");
  collect("/api/checkout", 400);
  collect("/api/webhook", 400);
  collect("/api/checkout", 429);
  collect("/api/login", 303);
  count(ctx, env, "failure.opening", "model");
  count(ctx, { ...env, PUBLIC_PREVIEW: "1" }, "view", "preview");
  count(ctx, { ...env, STRIPE_SECRET_KEY: "sk_test_dummy" }, "view", "sandbox");
  const issue = { page: "sponsor", issue: "runtime" };
  assert.equal((await send(issue)).status, 204);
  assert.equal((await send(issue, "https://wrong.example")).status, 403);
  await send({ ...issue, message: "private-message" });
  await send({ ...issue, issue: "private-message" });
  await send({ ...issue, page: "private-page" });
  await Promise.all(tasks);
  const activity = (await DB.prepare(queries(0).activity).bind().all()).results;
  const metrics = Object.fromEntries(
    activity.map((r) => [r.event + "." + r.detail, r.hits]),
  );
  assert.deepEqual(metrics, {
    "view.home": 2,
    "view.thread": 1,
    "failure.thread.503": 1,
    "failure.login.": 1,
    "failure.opening.model": 1,
    "login_cancelled.": 1,
    "login_started.": 1,
    "rejected.checkout.400": 1,
    "rejected.webhook.400": 1,
    "limited.checkout": 1,
    "client.runtime.sponsor": 1,
  });
  assert.doesNotMatch(
    JSON.stringify([activity, log.mock.calls.map((x) => x.arguments)]),
    /secret-id|private-/,
  );
  await DB.prepare("INSERT INTO activity VALUES(0,'old','',42,1)").bind().run();
  count(ctx, env, "view", "account");
  await Promise.all(tasks);
  assert.equal(
    await DB.prepare("SELECT 1 FROM activity WHERE hour=0").bind().first(),
    null,
  );
});

test("weekly report counts recent followups on older threads, excludes demos and flags stuck payments", async (t) => {
  const db = database();
  t.after(() => db.close());
  const hour = Math.floor(Date.now() / 3600000) * 3600;
  const insert = (id, paid, turns, demo = 0) =>
    db
      .prepare(
        "INSERT INTO threads(id,prompt,guest,handle,budget,total,model,demo,created,paid,turns,version,sponsor) VALUES(?,'private','123','user',59,100,'m',?,?,?,?,?,'456')",
      )
      .bind(id, demo, paid, paid, JSON.stringify(turns), turns.length)
      .run();
  const old = { time: hour - 7200, cost: 2000 },
    current = { time: hour - 2500, cost: 1234 };
  await insert("old", old.time, [old, current]);
  await insert("new", current.time, [current]);
  await insert("stuck", current.time, []);
  await insert("demo", current.time, [current, current], 1);
  const q = queries(hour - 3600);
  const report = async (key) => db.prepare(q[key]).bind().first();
  const threads = await report("funded");
  assert.equal(threads.threads, 2);
  assert.equal(threads.signed_in_sponsors, 1);
  assert.equal(threads.answered, 1);
  assert.equal(threads.continued, 0);
  const answers = await report("answers");
  assert.equal(answers.followups, 1);
  assert.equal(answers.replying_accounts, 1);
  assert.equal(answers.ai_microdollars, 2468);
  assert.equal((await report("unresolved_now")).unanswered_over_10m, 1);
  assert.equal((await report("topups")).purchases, 0);
  assert.throws(() => queries("0;SELECT 1"));
});
