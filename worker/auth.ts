import { hash, now, opaque, redirect, requireThat } from "./lib.ts";
import { handlePattern } from "../shared/thread.ts";

type User = { uid: string; handle: string };
const maxAge = 86400 * 7;
const cookie = (key: string, value: string, ttl: number, demo: boolean) =>
  (demo ? "demo_" : "__Host-") +
  key +
  "=" +
  value +
  "; Path=/; HttpOnly; SameSite=Lax; Max-Age=" +
  ttl +
  (demo ? "" : "; Secure");
function readCookie(req: Request, key: string, demo: boolean) {
  const prefix = (demo ? "demo_" : "__Host-") + key + "=";
  return req.headers
    .get("cookie")
    ?.split(/;\s*/)
    .find((c) => c.startsWith(prefix))
    ?.slice(prefix.length);
}
// A hosted preview has no login route. Its random cookie grants reply
// access only to demo threads created by that browser.
export async function previewSession(req: Request) {
  const existing = readCookie(req, "preview", false);
  const token =
    existing && /^[a-f0-9]{64}$/.test(existing) ? existing : opaque();
  return {
    uid: "preview-" + (await hash(token)),
    cookie: cookie("preview", token, 86400, false),
  };
}
async function xUser(path: string, token: string): Promise<User> {
  const r = await fetch("https://api.x.com/2/users/" + path, {
    headers: { Authorization: "Bearer " + token },
    signal: AbortSignal.timeout(8000),
  });
  requireThat(r.ok, 502, "X could not verify that account. Try again shortly.");
  const { data } = (await r.json()) as {
    data?: { id: string; username: string };
  };
  requireThat(
    data?.id && data.username,
    400,
    "No X account found. Check the username.",
  );
  return { uid: data.id, handle: data.username };
}
export async function lookup(env: Env, handle: string, demo: boolean) {
  if (demo) return { uid: "demo-" + handle.toLowerCase(), handle };
  return xUser("by/username/" + handle, env.X_BEARER_TOKEN);
}
export async function viewer(req: Request, env: Env, demo: boolean) {
  const token = readCookie(req, "session", demo);
  if (!token) return null;
  const user = await env.DB.prepare(
    "SELECT uid,handle FROM sessions WHERE token=? AND expires>?",
  )
    .bind(await hash(token), now())
    .first<User>();
  return user?.uid.startsWith("demo-") === demo ? user : null;
}
async function signIn(
  env: Env,
  user: User,
  destination: string,
  demo: boolean,
) {
  const token = opaque();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM sessions WHERE expires<=?").bind(now()),
    env.DB.prepare("INSERT INTO sessions VALUES(?,?,?,?)").bind(
      await hash(token),
      user.uid,
      user.handle,
      now() + maxAge,
    ),
  ]);
  return redirect(destination, cookie("session", token, maxAge, demo));
}
export async function auth(req: Request, env: Env, demo: boolean, url: URL) {
  const { pathname, searchParams: p } = url;
  if (pathname === "/api/logout" && req.method === "POST") {
    await env.DB.prepare("DELETE FROM sessions WHERE token=?")
      .bind(await hash(readCookie(req, "session", demo) ?? ""))
      .run();
    return Response.json(
      { ok: true },
      { headers: { "Set-Cookie": cookie("session", "", 0, demo) } },
    );
  }
  if (req.method !== "GET") return;
  const destination = p.get("next") ?? "/";
  if (pathname === "/api/login") {
    requireThat(
      /^\/(account|sponsor|t\/[0-9a-f-]{36})?$/.test(destination),
      400,
      "Invalid return path.",
    );
    if (demo) {
      const handle = p.get("as") ?? "demo_guest";
      requireThat(handlePattern.test(handle), 400, "Invalid demo user.");
      return signIn(
        env,
        await lookup(env, handle.replace(/^@/, ""), true),
        destination,
        true,
      );
    }
    const verifier = opaque(),
      state = opaque(),
      nonce = opaque();
    await env.DB.batch([
      env.DB.prepare("DELETE FROM logins WHERE expires<=?").bind(now()),
      env.DB.prepare("INSERT INTO logins VALUES(?,?,?,?)").bind(
        await hash(state + nonce),
        verifier,
        destination,
        now() + 600,
      ),
    ]);
    const params = new URLSearchParams({
      response_type: "code",
      client_id: env.X_CLIENT_ID,
      redirect_uri: env.ORIGIN + "/api/callback",
      scope: "tweet.read users.read",
      state,
      code_challenge: await hash(verifier),
      code_challenge_method: "S256",
    });
    return redirect(
      "https://x.com/i/oauth2/authorize?" + params,
      cookie("oauth", nonce, 600, false),
    );
  }
  if (pathname === "/api/callback" && !demo) {
    const nonce = readCookie(req, "oauth", false),
      state = p.get("state");
    requireThat(
      nonce && state,
      400,
      "Login expired. Return to the thread and sign in again.",
    );
    const row = await env.DB.prepare(
      "DELETE FROM logins WHERE state=? AND expires>? RETURNING verifier,destination",
    )
      .bind(await hash(state + nonce), now())
      .first<{ verifier: string; destination: string }>();
    requireThat(
      row,
      400,
      "Login expired. Return to the thread and sign in again.",
    );
    const code = p.get("code");
    if (!code) return redirect(row.destination + "?login=cancelled");
    try {
      const r = await fetch("https://api.x.com/2/oauth2/token", {
        method: "POST",
        headers: {
          Authorization:
            "Basic " + btoa(env.X_CLIENT_ID + ":" + env.X_CLIENT_SECRET),
        },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          code_verifier: row.verifier,
          redirect_uri: env.ORIGIN + "/api/callback",
        }),
        signal: AbortSignal.timeout(10000),
      });
      const { access_token } = (await r.json()) as { access_token?: string };
      requireThat(r.ok && access_token, 401, "Sign in failed.");
      return await signIn(
        env,
        await xUser("me", access_token),
        row.destination,
        false,
      );
    } catch {
      return redirect(row.destination + "?login=failed");
    }
  }
}

// One-off, signed-out purchases are discoverable only in the original browser.
export async function receipt(req: Request, demo: boolean, create = false) {
  const existing = readCookie(req, "purchases", demo);
  const token =
    existing && /^[0-9a-f]{64}$/.test(existing)
      ? existing
      : create
        ? opaque()
        : null;
  if (!token) return;
  return {
    id: "browser-" + (await hash(token)),
    cookie: cookie("purchases", token, 86400 * 90, demo),
  };
}
