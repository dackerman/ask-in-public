import { count, production, observe } from "./metrics.ts";
import { issues, pages } from "../shared/events.ts";
import { z } from "zod";
import { auth, previewSession, receipt, viewer } from "./auth.ts";
import { body, hash, Problem, requireThat } from "./lib.ts";
import { account, balance } from "./account.ts";
import { checkout, topup, webhook } from "./payment.ts";
import { append, find, present } from "./threads.ts";

async function route(req: Request, env: Env, ctx: ExecutionContext) {
  const url = new URL(req.url),
    path = url.pathname,
    post = req.method === "POST";
  const webhookPost = post && path === "/api/webhook";
  if (
    env.ORIGIN &&
    env.ORIGIN !== url.origin &&
    !webhookPost &&
    (req.method === "GET" || req.method === "HEAD") &&
    !path.startsWith("/api/")
  ) {
    return Response.redirect(env.ORIGIN + path + url.search, 302);
  }
  if (!path.startsWith("/api/")) return env.ASSETS.fetch(req);
  let preview = env.PUBLIC_PREVIEW === "1";
  // A test card must never let a visitor spend real X or AI credits.
  // The Stripe webhook uses its own signature instead of the operator token.
  if (
    import.meta.env?.PROD &&
    /^(sk|rk)_test_/.test(env.STRIPE_SECRET_KEY) &&
    !(post && path === "/api/webhook")
  ) {
    const token = req.headers.get("X-Test-Access");
    if (!token || (await hash(token)) !== env.TEST_ACCESS_HASH) {
      preview = true;
    }
  }
  const demo =
    preview ||
    (import.meta.env?.DEV === true &&
      !env.ORIGIN &&
      ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname));
  if (!demo) {
    requireThat(
      env.ORIGIN &&
        env.STRIPE_SECRET_KEY &&
        env.STRIPE_WEBHOOK_SECRET &&
        env.AI &&
        env.X_BEARER_TOKEN &&
        env.X_CLIENT_ID &&
        env.X_CLIENT_SECRET,
      503,
      "This server still needs its provider credentials.",
    );
    requireThat(webhookPost || env.ORIGIN === url.origin, 403, "Wrong origin.");
  }
  if (post && path === "/api/webhook" && !demo) return webhook(req, env, ctx);
  requireThat(
    !post || req.headers.get("Origin") === url.origin,
    403,
    "Cross-origin request denied.",
  );
  if (post && path === "/api/client-issue") {
    if (!demo && production(env)) {
      const key =
        "client-issue:" + (req.headers.get("CF-Connecting-IP") ?? "unknown");
      if ((await env.LIMIT.limit({ key })).success) {
        const input = z
          .object({ issue: z.enum(issues), page: z.enum(pages) })
          .strict()
          .safeParse(await body(req));
        if (input.success)
          count(ctx, env, "client." + input.data.issue, input.data.page);
      }
    }
    return new Response(null, { status: 204 });
  }
  if (post || path === "/api/login") {
    const key = req.headers.get("CF-Connecting-IP") ?? "local";
    requireThat(
      (await env.LIMIT.limit({ key })).success,
      429,
      "Too many requests. Try again in a minute.",
    );
  }
  const res = preview ? undefined : await auth(req, env, demo, url);
  if (res) return res;
  const user = preview ? null : await viewer(req, env, demo);
  if (post && path === "/api/checkout")
    return checkout(req, env, demo, preview, ctx, user?.uid, user?.handle);
  if (post && path === "/api/topup")
    return topup(req, env, ctx, demo, user?.uid, user?.handle);
  const browser = preview ? undefined : (await receipt(req, demo))?.id;
  if (req.method === "GET" && path === "/api/account") {
    requireThat(user || browser, 401, "Sign in to see your sponsorships.");
    return account(env, demo, user?.uid, browser);
  }
  if (req.method === "GET" && path === "/api/me") {
    const invitations = user
      ? (
          await env.DB.prepare(
            "SELECT id,handle,prompt FROM threads WHERE guest=? AND paid IS NOT NULL AND demo=? ORDER BY paid DESC LIMIT 30",
          )
            .bind(user.uid, Number(demo))
            .all()
        ).results
      : [];
    return Response.json({
      demo,
      preview,
      user: user?.handle ?? null,
      invitations,
      balance: user ? await balance(env, user.uid, demo) : 0,
      browserHistory: !!browser,
    });
  }
  const stream = path.match(
    /^\/api\/threads\/([a-f0-9-]{36})\/(live|media\/[0-9a-f-]{36})$/,
  );
  if (req.method === "GET" && stream) {
    const [, id, resource] = stream;
    const row = await find(env, id, demo);
    requireThat(row.paid, 404, "Awaiting payment confirmation.");
    if (resource === "live") {
      requireThat(
        req.headers.get("Upgrade")?.toLowerCase() === "websocket" &&
          req.headers.get("Origin") === url.origin,
        403,
        "Invalid stream.",
      );
    }
    return ctx.exports.Conversation.getByName(id).fetch(req);
  }
  const id = path.match(/^\/api\/threads\/([a-f0-9-]{36})$/)?.[1];
  if (id) {
    const row = await find(env, id, demo);
    const uid = preview ? (await previewSession(req)).uid : user?.uid;
    if (post) {
      requireThat(
        uid === row.guest,
        403,
        "Only the invited account can reply.",
      );
      const input = z
        .object({
          version: z.number().int().nonnegative(),
          question: z.string().optional(),
        })
        .safeParse(await body(req));
      requireThat(input.success, 400, "Invalid reply.");
      await append(ctx, env, row, uid, input.data.version, input.data.question);
      return Response.json(present(await find(env, id, demo), uid, browser));
    }
    if (req.method === "GET") return Response.json(present(row, uid, browser));
  }
  throw new Problem(404, "Page not found.");
}
export default {
  async fetch(req: Request, env, ctx) {
    let response: Response;
    try {
      response = await route(req, env, ctx);
    } catch (err) {
      response = Response.json(
        {
          error:
            err instanceof Problem
              ? err.message
              : "Something went wrong. Please try again.",
        },
        { status: err instanceof Problem ? err.status : 500 },
      );
    }
    observe(req, response, env, ctx);
    if (response.status === 101) return response;
    response = new Response(response.body, response);
    response.headers.set("Cache-Control", "no-store");
    response.headers.set("Referrer-Policy", "no-referrer");
    response.headers.set("X-Content-Type-Options", "nosniff");
    return response;
  },
} satisfies ExportedHandler<Env>;
