export class Problem extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
export function requireThat(
  test: unknown,
  status: number,
  message: string,
): asserts test {
  if (!test) throw new Problem(status, message);
}
export async function read(request: Request, max = 16384) {
  const reader = request.body?.getReader();
  requireThat(reader, 400, "Missing request body.");
  const decoder = new TextDecoder();
  let result = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    max -= value.byteLength;
    requireThat(max >= 0, 413, "Request too large.");
    result += decoder.decode(value, { stream: true });
  }
  return result + decoder.decode();
}
export async function body(req: Request) {
  requireThat(
    req.headers.get("content-type")?.startsWith("application/json"),
    415,
    "Expected JSON.",
  );
  const raw = await read(req);
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new Problem(400, "Invalid JSON.");
  }
}
export function redirect(path: string, cookie?: string) {
  const headers = new Headers({ location: path });
  if (cookie) headers.append("Set-Cookie", cookie);
  return new Response(null, { headers, status: 303 });
}
export const now = () => Math.floor(Date.now() / 1000);
export const opaque = () =>
  crypto.randomUUID().replaceAll("-", "") +
  crypto.randomUUID().replaceAll("-", "");
export async function hash(s: string) {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(s),
  );
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}
