import { pages } from "../shared/events.ts";
import { now } from "./lib.ts";

type Background = Pick<ExecutionContext, "waitUntil">;
export function production(env: Env) {
  return (
    env.PUBLIC_PREVIEW === "0" && /^(sk|rk)_live_/.test(env.STRIPE_SECRET_KEY)
  );
}

// Never delay a payment or a stream to record a counter. Keep raw errors
// (which may contain provider inputs) out of logs.
export function count(ctx: Background, env: Env, event: string, detail = "") {
  if (!production(env)) return;
  const time = now();
  if (event.startsWith("failure.")) console.error({ event, detail });
  ctx.waitUntil(
    (async () => {
      await env.DB.prepare(
        `INSERT INTO activity(hour,event,detail,hits,last_seen)
      VALUES (?,?,?,1,?) ON CONFLICT(hour,event,detail) DO UPDATE SET
      hits=hits+1,last_seen=max(last_seen,excluded.last_seen)`,
      )
        .bind(time - (time % 3600), event, detail, time)
        .run();
    })().catch(() => console.error({ event: "metrics_unavailable" })),
  );
}

function area(path: string) {
  if (
    /^\/api\/(login|callback|logout|me|account|checkout|webhook|topup)$/.test(
      path,
    )
  )
    return path.slice(5);
  if (path.startsWith("/api/threads/"))
    return path.endsWith("/live")
      ? "socket"
      : path.includes("/media/")
        ? "media"
        : "thread";
  return path.startsWith("/api/") ? "api" : "page";
}

export function observe(
  req: Request,
  res: Response,
  env: Env,
  ctx: Background,
) {
  if (!production(env)) return;
  const url = new URL(req.url),
    path = url.pathname,
    code = res.status;
  if (path === "/api/client-issue" || url.origin !== env.ORIGIN) return;
  const route = area(path);
  if (code >= 500) {
    count(ctx, env, "failure." + route, String(code));
  } else if (code === 429) {
    count(ctx, env, "limited", route);
  } else if (code >= 400) {
    // Normal post-Checkout polling can return 404 before a signed webhook.
    if (
      ["checkout", "topup", "callback", "webhook"].includes(route) ||
      (route === "thread" && req.method === "POST")
    )
      count(ctx, env, "rejected." + route, String(code));
  } else if (route === "me" && code === 200) {
    const page = pages.find((p) => p === url.searchParams.get("view"));
    if (page) count(ctx, env, "view", page);
  } else if (route === "callback" && code === 303) {
    const target = res.headers.get("location") ?? "";
    count(
      ctx,
      env,
      target.endsWith("?login=failed")
        ? "failure.login"
        : target.endsWith("?login=cancelled")
          ? "login_cancelled"
          : "login_success",
    );
  } else if (route === "login" && code === 303) {
    count(ctx, env, "login_started");
  } else if (route === "thread" && req.method === "POST" && code === 200) {
    count(ctx, env, "reply_accepted");
  }
}
