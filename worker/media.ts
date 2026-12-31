// Cloudflare's chat adapter normalizes delta.content to a string. Preserve
// inline provider files before the adapter discards non-text content.
export type SaveFile = (
  type: string,
  bytes: Uint8Array,
  offset: number,
) => void;
export const maxBytes = 12 * 1024 * 1024;
export function normalizeFrame(value: unknown, save: SaveFile, offset = 0) {
  if (!value || typeof value !== "object") return offset;
  const frame = value as { choices?: { delta?: Payload; message?: Payload }[] };
  type Payload = { content?: unknown; images?: unknown[] };
  const choice = frame.choices?.[0];
  const delta = choice?.delta ?? choice?.message;
  if (!delta) return offset;
  function file(part: unknown) {
    if (!part || typeof part !== "object") return "";
    const item = part as {
      type?: string;
      text?: string;
      image_url?: string | { url?: string };
      url?: string;
      inlineData?: { mimeType: string; data: string };
      b64_json?: string;
    };
    if (
      (item.type === "text" || item.type === "output_text") &&
      typeof item.text === "string"
    )
      return item.text;
    const url =
      typeof item.image_url === "string"
        ? item.image_url
        : (item.image_url?.url ?? item.url);
    const m =
      typeof url === "string" && /^data:([\w.+-]+\/[\w.+-]+);base64,/.exec(url);
    const bytes =
      m && url
        ? url.slice(m[0].length)
        : (item.inlineData?.data ?? item.b64_json);
    if (bytes) {
      if (bytes.length > (maxBytes * 4) / 3 + 4)
        throw new Error("Media size exceeded");
      const raw = atob(bytes);
      const data = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i++) data[i] = raw.charCodeAt(i);
      save(m ? m[1] : (item.inlineData?.mimeType ?? "image/png"), data, offset);
    } else if (typeof url === "string" && /^https:\/\//.test(url)) {
      return (
        "\n\n![Model image](<" +
        url.replace(/[<>\r\n]/g, encodeURIComponent) +
        ">)\n\n"
      );
    }
    return "";
  }
  // Count text on the wire. The SDK can still be reading a previous
  // event when one chunk contains both text and an image.
  function partText(part: unknown) {
    const visible = typeof part === "string" ? part : file(part);
    offset += visible.length;
    return visible;
  }
  if (Array.isArray(delta.content))
    delta.content = delta.content.map(partText).join("");
  else if (typeof delta.content === "string") offset += delta.content.length;
  if (Array.isArray(delta.images)) {
    const extra = delta.images.map(partText).join("");
    if (extra)
      delta.content =
        (typeof delta.content === "string" ? delta.content : "") + extra;
    delete delta.images;
  }
  return offset;
}

export function mediaBinding(binding: Ai, save: SaveFile) {
  return new Proxy(binding, {
    get(target, property) {
      if (property !== "run") {
        const v = Reflect.get(target, property, target);
        return typeof v === "function" ? v.bind(target) : v;
      }
      return async (...args: Parameters<Ai["run"]>) => {
        const r = await target.run(...args);
        if (!(r instanceof Response) || !r.ok || !r.body) return r;
        const contentType = r.headers.get("content-type") ?? "";
        if (contentType.includes("application/json")) {
          const json = await r.json<{ result?: unknown }>();
          normalizeFrame(json.result ?? json, save);
          return Response.json(json, { headers: r.headers });
        }
        if (!contentType.includes("event-stream")) return r;
        const decoder = new TextDecoder(),
          encoder = new TextEncoder();
        let pending = "";
        let offset = 0;
        function parse(line: string) {
          if (!line.startsWith("data:") || !line.includes('"choices"'))
            return line;
          let data;
          try {
            data = JSON.parse(line.slice(5));
          } catch {
            return line;
          }
          offset = normalizeFrame(data, save, offset);
          if (!/"(images|content)"\s*:\s*\[/.test(line)) return line;
          return "data: " + JSON.stringify(data);
        }
        const stream = r.body.pipeThrough(
          new TransformStream<Uint8Array, Uint8Array>({
            transform(chunk, out) {
              const lines = (
                pending + decoder.decode(chunk, { stream: true })
              ).split("\n");
              pending = lines.pop()!;
              if (pending.length > maxBytes * 1.5)
                throw new Error("Oversized stream event");
              if (lines.length)
                out.enqueue(encoder.encode(lines.map(parse).join("\n") + "\n"));
            },
            flush(out) {
              out.enqueue(encoder.encode(parse(pending + decoder.decode())));
            },
          }),
        );
        return new Response(stream, { headers: r.headers });
      };
    },
  });
}
