import Stripe from "stripe";
import { z } from "zod";
import { handlePattern, LIMIT, quote } from "../shared/thread.ts";
import { defaultModel, modelById } from "../shared/models.ts";
import { lookup, previewSession } from "./auth.ts";
import { append, find } from "./threads.ts";
import { body, now, read, requireThat, Problem } from "./lib.ts";

const draft = z.object({
  model: z.string().default(defaultModel.id),
  handle: z.string().trim().regex(handlePattern),
  prompt: z.string().trim().min(1).max(LIMIT),
  budget: z.number().int().min(10).max(2500),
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

export async function checkout(
  req: Request,
  env: Env,
  demo: boolean,
  preview: boolean,
  ctx: ExecutionContext,
) {
  const input = draft.safeParse(await body(req));
  requireThat(
    input.success,
    400,
    "Check your prompt, X username and budget ($0.10–$25).",
  );
  const { prompt, handle, budget } = input.data;
  const model = modelById(input.data.model);
  requireThat(model, 400, "Choose a supported model.");
  const live = !demo && liveMode(env);
  const user = await lookup(env, handle.replace(/^@/, ""), demo);
  const sessionPreview = preview ? await previewSession(req) : null;
  const id = crypto.randomUUID(),
    { total } = quote(budget);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM threads WHERE demo=1 AND created<?").bind(
      now() - 86400,
    ),
    env.DB.prepare("DELETE FROM threads WHERE paid IS NULL AND created<?").bind(
      now() - 7 * 86400,
    ),
    env.DB.prepare(
      "INSERT INTO threads(id,prompt,handle,guest,budget,total,model,demo,created,paid) VALUES(?,?,?,?,?,?,?,?,?,?)",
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
      demo ? now() : null,
    ),
  ]);
  if (demo) {
    await append(ctx, env, await find(env, id, true), undefined, 0);
    return Response.json(
      { url: "/t/" + id + "?funded=1" },
      sessionPreview
        ? { headers: { "Set-Cookie": sessionPreview.cookie } }
        : undefined,
    );
  }
  const session = await stripe(env).checkout.sessions.create(
    {
      mode: "payment",
      allowed_payment_method_types: ["card"],
      metadata: { thread: id },
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: "usd",
            unit_amount: total,
            product_data: {
              name: "Public " + model.name + " thread for @" + user.handle,
              description:
                "Prepaid AI budget plus service and payment fees. The opening prompt and all replies will be public.",
            },
          },
        },
      ],
      success_url: env.ORIGIN + "/t/" + id + "?funded=1",
      cancel_url: env.ORIGIN + "/?cancelled=1",
    },
    { idempotencyKey: id },
  );
  requireThat(
    session.url && session.livemode === live,
    502,
    "Could not open Stripe Checkout.",
  );
  await env.DB.prepare("UPDATE threads SET checkout=? WHERE id=?")
    .bind(session.id, id)
    .run();
  return Response.json({ url: session.url });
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
    if (s.payment_status === "paid" && s.metadata?.thread) {
      requireThat(
        event.livemode === liveMode(env) && s.livemode === event.livemode,
        400,
        "Payment mode does not match checkout.",
      );
      const id = s.metadata.thread;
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
