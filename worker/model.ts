import { createAI } from "agents/models/ai-sdk";
import { type Model, defaultModel, gateway } from "../shared/models.ts";
import { streamText } from "ai";
import { mediaBinding } from "./media.ts";
import type { Attachment } from "../shared/thread.ts";
export type Sink = {
  delta: (text: string) => void;
  file: (type: string, bytes: Uint8Array, offset: number) => Attachment;
};
import { history, type Turn } from "../shared/thread.ts";
import { now, requireThat } from "./lib.ts";

// Standard USD per million tokens. Keep fractional cached rates in hundredths.
export function charge(
  input: number,
  cached: number,
  output: number,
  model: Model = defaultModel,
) {
  requireThat(
    [input, cached, output].every((n) => Number.isSafeInteger(n) && n >= 0) &&
      input >= cached,
    502,
    "Missing token usage.",
  );
  const hundredths =
    (input - cached) * Math.round(model.input * 100) +
    cached * Math.round(model.cached * 100) +
    output * Math.round(model.output * 100);
  return Math.ceil(hundredths / 100);
}
export function allowance(
  turns: Turn[],
  question: string,
  remaining: number,
  model: Model = defaultModel,
) {
  // Reuse the preceding input meter. Reserve the full previous output,
  // one token per new UTF-8 byte, and a margin for message framing.
  const previous = turns.at(-1);
  const estimated =
    (previous ? previous.input + previous.output : 0) +
    new TextEncoder().encode(question).length +
    64;
  return Math.min(
    8192,
    Math.floor((remaining - estimated * model.input) / model.output),
  );
}

export async function answer(
  binding: Ai,
  turns: Turn[],
  question: string,
  remaining: number,
  demo: boolean,
  model: Model = defaultModel,
  sink?: Sink,
): Promise<Turn> {
  const messages = history(turns, question);
  const settings = {
    route: model.route,
    input: model.input,
    output: model.output,
    cached: model.cached,
  };
  const limit = allowance(turns, question, remaining, model);
  requireThat(
    limit >= 256,
    409,
    "Insufficient budget for this message and the full history. Try a shorter question.",
  );
  if (demo) {
    const answer =
      turns.length === 0
        ? "**This is a demo reply.** In a funded thread " +
          model.name +
          " would answer the prompt above. You can try a follow-up as the invited guest, share this link, or inspect the exact message list below."
        : "**Follow-up received.** This preview now includes " +
          messages.length +
          " public input messages. Open the request details to see exactly how the conversation carries forward.";
    if (sink) {
      for (const text of answer.match(/.{1,10}/gs) ?? []) {
        await new Promise((resolve) => setTimeout(resolve, 65));
        sink.delta(text);
      }
    }
    const input = Math.ceil(JSON.stringify(messages).length / 4),
      output = Math.ceil(answer.length / 4);
    return {
      settings,
      question,
      answer,
      input,
      cached: 0,
      output,
      reasoning: 0,
      limit,
      time: now(),
      truncated: false,
      cost: Math.min(remaining, charge(input, 0, output, model)),
    };
  }
  let text = "";
  const files: Attachment[] = [];
  const save = (type: string, bytes: Uint8Array, offset = text.length) => {
    requireThat(sink, 502, "Media storage is unavailable.");
    files.push(sink.file(type, bytes, offset));
  };
  const ai = createAI({ binding: mediaBinding(binding, save), ...gateway });
  const result = streamText({
    onError: () => {},
    model: ai(model.id, {
      headers: { "cf-aig-allowed-providers": model.route },
    }),
    messages,
    maxOutputTokens: limit,
    maxRetries: 0,
    abortSignal: AbortSignal.timeout(240000),
  });
  for await (const part of result.fullStream) {
    if (part.type === "text-delta") {
      text += part.text;
      sink?.delta(part.text);
    } else if (part.type === "file") {
      save(part.file.mediaType, part.file.uint8Array);
    } else if (part.type === "error" || part.type === "abort") {
      throw new Error("Provider stream interrupted");
    }
  }
  const usage = await result.usage,
    finishReason = await result.finishReason;
  requireThat(
    (text.trim() || files.length) && ["stop", "length"].includes(finishReason),
    502,
    model.name + " could not return a public answer.",
  );
  const input = usage.inputTokens ?? -1,
    output = usage.outputTokens ?? -1,
    cached = usage.inputTokenDetails.cacheReadTokens ?? 0;
  return {
    settings,
    question,
    answer: text,
    ...(files.length ? { files } : {}),
    input,
    output,
    cached,
    reasoning: usage.outputTokenDetails.reasoningTokens ?? 0,
    limit,
    time: now(),
    truncated: finishReason === "length",
    cost: Math.min(remaining, charge(input, cached, output, model)),
  };
}
