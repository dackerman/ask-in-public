import { count } from "./metrics.ts";
import { DurableObject } from "cloudflare:workers";
import { finish, release, type Job } from "./threads.ts";
import { maxBytes } from "./media.ts";
import type { PartialAnswer, Update, Attachment } from "../shared/thread.ts";

const chunkSize = 512 * 1024;

export class Conversation extends DurableObject<Env> {
  private partial: PartialAnswer | null = null;

  private send(event: Update) {
    const message = JSON.stringify(event);
    for (const socket of this.ctx.getWebSockets()) {
      try {
        socket.send(message);
      } catch {
        /* A departing reader never interrupts a turn. */
      }
    }
  }
  private begin(job: Job) {
    this.partial = {
      question: job.question,
      version: job.version,
      answer: "",
      files: [],
    };
    this.send({ type: "snapshot", partial: this.partial });
  }
  async enqueue(job: Job): Promise<void> {
    await this.ctx.storage.transaction(async (tx) => {
      await tx.put("job", job);
      await tx.setAlarm(Date.now());
    });
    if (
      this.ctx.storage.kv.get<Job>("job")?.lease === job.lease &&
      !this.partial
    )
      this.begin(job);
  }
  async alarm(info: AlarmInvocationInfo) {
    const kv = this.ctx.storage.kv;
    const job = kv.get<Job>("job");
    if (!job) return;
    const { version } = job;
    this.begin(job);
    let size = 0;
    const current = () => kv.get<Job>("job")?.lease === job.lease;
    try {
      if (info.retryCount > 0) throw new Error("Interrupted alarm");
      await finish(this.env, job, {
        delta: (text) => {
          if (!this.partial) return;
          this.partial.answer += text;
          this.send({ type: "delta", version, text });
        },
        file: (type, bytes, offset) => {
          size += bytes.length;
          if (
            !this.partial ||
            size > maxBytes ||
            this.partial.files.length >= 12 ||
            !bytes.length
          )
            throw new Error("File limit reached");
          const key = crypto.randomUUID();
          const file: Attachment = {
            url: "/api/threads/" + job.id + "/media/" + key,
            size: bytes.length,
            mediaType: type.toLowerCase().split(";")[0],
            offset,
          };
          this.ctx.storage.transactionSync(() => {
            kv.put(key, file);
            for (let i = 0; i < bytes.length; i += chunkSize)
              kv.put(key + ":" + i, bytes.slice(i, i + chunkSize));
          });
          this.partial.files.push(file);
          this.send({ type: "file", version, file });
          return file;
        },
      });
      this.send({ type: "saved", version });
    } catch {
      if (!job.demo)
        count(
          this.ctx,
          this.env,
          version === 0 ? "failure.opening" : "failure.followup",
          job.model ?? "unknown",
        );
      await release(this.env, job);
      this.send({ type: "failed", version });
    } finally {
      if (current()) {
        kv.delete("job");
        this.partial = null;
      }
    }
  }
  fetch(req: Request): Response {
    const path = new URL(req.url).pathname;
    if (
      path.endsWith("/live") &&
      req.headers.get("Upgrade")?.toLowerCase() === "websocket"
    ) {
      const pair = new WebSocketPair();
      this.ctx.acceptWebSocket(pair[1]);
      pair[1].send(JSON.stringify({ type: "snapshot", partial: this.partial }));
      return new Response(null, { status: 101, webSocket: pair[0] });
    }
    const key = path.split("/").pop()!;
    const kv = this.ctx.storage.kv;
    const file = kv.get<Attachment>(key);
    if (!file || file.url !== path) return new Response(null, { status: 404 });
    const safe =
      /^(image\/(png|jpeg|webp|avif|gif)|video\/(mp4|webm)|audio\/(mpeg|ogg|wav|mp4|webm|flac))$/.test(
        file.mediaType,
      );
    const data = new Uint8Array(file.size);
    for (let i = 0; i < data.length; i += chunkSize)
      data.set(kv.get<Uint8Array>(key + ":" + i)!, i);
    return new Response(data, {
      headers: {
        "Content-Type": safe ? file.mediaType : "application/octet-stream",
        "Content-Disposition": safe
          ? "inline"
          : "attachment; filename=answer.bin",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }
  webSocketMessage(ws: WebSocket) {
    ws.close(1008, "Read-only stream");
  }
  webSocketClose(ws: WebSocket) {
    ws.close();
  }
  webSocketError(ws: WebSocket) {
    ws.close();
  }
}
