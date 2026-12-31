import { count } from "./metrics.ts";
import Stripe from "stripe";
import { z } from "zod";
import {
  topupQuote,
  estimate,
  minTotal,
  maxTotal,
  handlePattern,
  LIMIT,
  money,
  quote,
} from "../shared/thread.ts";
import { defaultModel, modelById } from "../shared/models.ts";
import { lookup, previewSession, receipt } from "./auth.ts";
import { available, balance, balanceParams } from "./account.ts";
import { allowance } from "./model.ts";
import { append, find } from "./threads.ts";
import { body, now, read, requireThat, Problem } from "./lib.ts";

const draft = z.object({
  expectedUser: z.string().nullable().optional(),
  model: z.string().default(defaultModel.id),
  handle: z.string().trim().regex(handlePattern),
  prompt: z.string().trim().min(1).max(LIMIT),
  funding: z.enum(["card", "credit"]).default("card"),
  allocation: z.string().uuid().optional(),
  total: z.number().int().min(minTotal(true)).max(maxTotal),
});
const stripe = (env: Env) =>
  new Stripe(env.STRIPE_SECRET_KEY, {
    httpClient: Stripe.createFetchHttpClient(),
    maxNetworkRetries: 1,
  });

function liveMode(env: Env) {
  const key = env.STRIPE_SECRET_KEY;
  requireThat(
    /^(sk|rk)_(live|test)_/.test(key),
    503,
    "Stripe is not configured for checkout.",
  );
  return /^(sk|rk)_live_/.test(key);
}

async function paymentLink(
  env: Env,
  ctx: ExecutionContext,
  id: string,
  total: number,
  name: string,
  description: string,
  deposit = false,
) {
  const live = liveMode(env);
  const session = await stripe(env).checkout.sessions.create(
    {
      mode: "payment",
      allowed_payment_method_types: ["card"],
      metadata: deposit ? { deposit: id } : { thread: id },
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: "usd",
            unit_amount: total,
            product_data: { name, description },
          },
        },
      ],
      success_url:
        env.ORIGIN +
        (deposit ? "/account?deposit=" + id : "/t/" + id + "?funded=1"),
      cancel_url:
        env.ORIGIN + (deposit ? "/account" : "/sponsor") + "?cancelled=1",
    },
    { idempotencyKey: id },
  );
  requireThat(
    session.url && session.livemode === live,
    502,
    "Could not open Stripe Checkout.",
  );
  const update = await env.DB.prepare(
    deposit
      ? "UPDATE deposits SET checkout=? WHERE id=?"
      : "UPDATE threads SET checkout=? WHERE id=?",
  )
    .bind(session.id, id)
    .run();
  requireThat(update.meta.changes === 1, 503, "Unable to save checkout.");
  count(ctx, env, "stripe_session", deposit ? "topup" : "thread");
  return session.url;
}

export async function topup(
  req: Request,
  env: Env,
  ctx: ExecutionContext,
  demo: boolean,
  uid?: string,
  currentUser?: string,
) {
  requireThat(uid, 401, "Sign in with X to add credit.");
  const input = z
    .object({
      expectedUser: z.string().optional(),
      total: z.number().int().min(500).max(5000),
    })
    .safeParse(await body(req));
  requireThat(input.success, 400, "Choose a total from $5 to $50.");
  requireThat(
    input.data.expectedUser === undefined ||
      input.data.expectedUser === (currentUser ?? null),
    409,
    "Your signed-in account changed. Refresh before continuing.",
  );
  const { total, credits, processing } = topupQuote(input.data.total);
  const id = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO deposits(id,sponsor,credits,total,demo,created,paid) VALUES(?,?,?,?,?,?,?)",
  )
    .bind(id, uid, credits, total, Number(demo), now(), demo ? now() : null)
    .run();
  const url = demo
    ? "/account?deposit=" + id
    : await paymentLink(
        env,
        ctx,
        id,
        total,
        money(credits) + " in Ask in Public credit",
        money(total) +
          " total includes " +
          money(processing) +
          " processing. For sponsoring public AI conversations. No automatic reloads.",
        true,
      );
  return Response.json({ url });
}

export async function checkout(
  req: Request,
  env: Env,
  demo: boolean,
  preview: boolean,
  ctx: ExecutionContext,
  uid?: string,
  currentUser?: string,
) {
  const input = draft.safeParse(await body(req));
  requireThat(
    input.success,
    400,
    "Check your prompt, X username and total including fees.",
  );
  requireThat(
    input.data.expectedUser === undefined ||
      input.data.expectedUser === (currentUser ?? null),
    409,
    "Your signed-in account changed. Refresh before continuing.",
  );
  const { prompt, handle, total } = input.data;
  const credit = input.data.funding === "credit";
  requireThat(
    total >= minTotal(credit),
    400,
    "The minimum card total is $0.50.",
  );
  const { budget } = quote(total, credit);
  const model = modelById(input.data.model);
  requireThat(model, 400, "Choose a supported model.");
  requireThat(
    allowance([], prompt, budget * 10000, model) >= 256,
    400,
    "Increase the cap or shorten your prompt to leave room for an answer.",
  );
  const allocation = credit ? input.data.allocation : null;
  const prior = async () =>
    env.DB.prepare(
      "SELECT id FROM threads WHERE sponsor=? AND demo=? AND allocation=?",
    )
      .bind(uid ?? null, Number(demo), allocation ?? null)
      .first<{ id: string }>();
  const funded = (id: string, cookie?: string) =>
    Response.json(
      { url: "/t/" + id + "?funded=1" },
      cookie ? { headers: { "Set-Cookie": cookie } } : undefined,
    );
  if (credit) {
    requireThat(uid, 401, "Sign in to use credit.");
    requireThat(allocation, 400, "Missing allocation ID.");
    const existing = await prior();
    if (existing) return funded(existing.id);
    requireThat(
      (await balance(env, uid, demo)) >= total,
      402,
      "Insufficient credit. Add funds or lower your cap.",
    );
  }
  const user = await lookup(env, handle.replace(/^@/, ""), demo);
  const sessionPreview = preview ? await previewSession(req) : null;
  const browser = uid || preview ? undefined : await receipt(req, demo, true);
  const id = crypto.randomUUID();
  const results = await env.DB.batch([
    env.DB.prepare("DELETE FROM threads WHERE demo=1 AND created<?").bind(
      now() - 86400,
    ),
    env.DB.prepare("DELETE FROM threads WHERE paid IS NULL AND created<?").bind(
      now() - 7 * 86400,
    ),
    env.DB.prepare(
      `INSERT INTO threads(id,prompt,handle,guest,budget,total,model,demo,created,paid,sponsor,funding,allocation)
      SELECT ?,?,?,?,?,?,?,?,?,?,?,?,? ` +
        (credit ? "WHERE " + available + " >= ? ON CONFLICT DO NOTHING" : ""),
    ).bind(
      id,
      prompt,
      user.handle,
      sessionPreview?.uid ?? user.uid,
      budget,
      total,
      model.id,
      Number(demo),
      now(),
      demo || credit ? now() : null,
      uid ?? browser?.id ?? null,
      input.data.funding,
      allocation ?? null,
      ...(credit ? [...balanceParams(uid!, demo), total] : []),
    ),
  ]);
  if (!results[2].meta.changes) {
    const existing = await prior();
    requireThat(
      existing,
      402,
      "Insufficient credit. Refresh to see your balance.",
    );
    return funded(existing.id);
  }
  if (demo || credit) {
    // Once committed, always return the paid archive, even if scheduling
    // fails. A retry uses this thread's allowance, never a second debit.
    try {
      await append(ctx, env, await find(env, id, demo), undefined, 0);
    } catch {
      count(ctx, env, "failure.enqueue", model.id);
    }
    return funded(id, sessionPreview?.cookie ?? browser?.cookie);
  }
  const forecast = estimate(budget, model, prompt);
  const url = await paymentLink(
    env,
    ctx,
    id,
    total,
    "Public " + model.name + " thread for @" + user.handle,
    money(budget) +
      " AI budget + " +
      money(total - budget) +
      " fees. Estimated " +
      forecast.exchanges +
      " replies (" +
      forecast.output.toLocaleString("en-US") +
      " output tokens including reasoning). Length varies. Prompts and answers are public.",
  );
  return Response.json(
    { url },
    browser ? { headers: { "Set-Cookie": browser.cookie } } : undefined,
  );
}

export async function webhook(req: Request, env: Env, ctx: ExecutionContext) {
  const payload = await read(req, 256 * 1024);
  let event: Stripe.Event;
  try {
    event = await stripe(env).webhooks.constructEventAsync(
      payload,
      req.headers.get("stripe-signature") ?? "",
      env.STRIPE_WEBHOOK_SECRET,
      undefined,
      Stripe.createSubtleCryptoProvider(),
    );
  } catch {
    throw new Problem(400, "Invalid Stripe signature.");
  }
  if (
    event.type === "checkout.session.completed" ||
    event.type === "checkout.session.async_payment_succeeded"
  ) {
    const s = event.data.object;
    if (
      s.payment_status === "paid" &&
      (s.metadata?.thread || s.metadata?.deposit)
    ) {
      requireThat(
        event.livemode === liveMode(env) && s.livemode === event.livemode,
        400,
        "Payment mode does not match checkout.",
      );
      if (s.metadata.deposit) {
        const deposit = await env.DB.prepare(
          "SELECT checkout,total FROM deposits WHERE id=? AND demo=0",
        )
          .bind(s.metadata.deposit)
          .first<{ checkout: string; total: number }>();
        requireThat(
          deposit &&
            s.mode === "payment" &&
            s.currency === "usd" &&
            deposit.checkout === s.id &&
            deposit.total === s.amount_total &&
            !s.metadata.thread,
          400,
          "Payment does not match top-up.",
        );
        await env.DB.prepare(
          "UPDATE deposits SET paid=? WHERE id=? AND paid IS NULL",
        )
          .bind(now(), s.metadata.deposit)
          .run();
        return Response.json({ received: true });
      }
      const id = s.metadata.thread!;
      const row = await find(env, id, false);
      requireThat(
        s.mode === "payment" &&
          s.id === row.checkout &&
          s.currency === "usd" &&
          s.amount_total === row.total,
        400,
        "Payment does not match checkout.",
      );
      const funded = await env.DB.prepare(
        "UPDATE threads SET paid=? WHERE id=? AND paid IS NULL",
      )
        .bind(now(), id)
        .run();
      // A redelivered receipt can recover a crash between funding and
      // scheduling. Never restart a completed or in-flight opening.
      if (
        funded.meta.changes === 1 ||
        (row.version === 0 && row.deadline <= now())
      ) {
        const latest = await find(env, id, false);
        if (latest.version === 0 && latest.deadline <= now()) {
          try {
            await append(ctx, env, latest, undefined, 0);
          } catch (error) {
            if (!(error instanceof Problem && error.status === 409))
              throw error;
          }
        }
      }
    }
  }
  return Response.json({ received: true });
}
