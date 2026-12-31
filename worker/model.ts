import { createAI } from "agents/models/ai-sdk";
import { type Model, defaultModel, gateway } from "../shared/models.ts";
import { generateText } from "ai";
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
  const ai = createAI({ binding, ...gateway });
  const result = await generateText({
    model: ai(model.id, {
      headers: { "cf-aig-allowed-providers": model.route },
    }),
    messages,
    maxOutputTokens: limit,
    maxRetries: 0,
    abortSignal: AbortSignal.timeout(90000),
  });
  const { usage, text, finishReason } = result;
  requireThat(
    text.trim() && ["stop", "length"].includes(finishReason),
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
