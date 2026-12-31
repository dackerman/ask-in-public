import type { Model } from "./models.ts";
export const LIMIT = 2000;
export const handlePattern = /^@?[a-zA-Z0-9_]{1,15}$/;

// All submitted amounts are final USD cents. Usage is in microdollars.
export const minTotal = (credit: boolean) => (credit ? 16 : 50);
export const maxTotal = 2500;
export const transcriptLimit = 160000;
const cardFee = (total: number) => 30 + Math.ceil((total * 29) / 1000);
export function topupQuote(total: number) {
  if (!Number.isSafeInteger(total) || total < 500 || total > 5000)
    throw new RangeError("Invalid top-up");
  const processing = cardFee(total);
  return { total, processing, credits: total - processing };
}
export function quote(total: number, credit = false) {
  if (
    !Number.isSafeInteger(total) ||
    total < minTotal(credit) ||
    total > maxTotal
  )
    throw new RangeError("Invalid thread total");
  const processing = credit ? 0 : cardFee(total);
  const service = 5;
  const net = total - processing - service;
  // Largest whole-cent AI allowance whose 5% gateway cost fits the cap.
  const budget = Math.floor((net * 20) / 21);
  const gatewayFee = Math.ceil(budget / 20);
  const rounding = net - budget - gatewayFee;
  return { total, budget, service, processing, gatewayFee, rounding };
}

// A planning example, not a token entitlement. Count the uncached history
// again each turn. Stop at the same approximate transcript size as the Worker.
export function estimate(budget: number, model: Model, prompt = "") {
  const openingBytes = new TextEncoder().encode(prompt.trim()).length;
  let input = (openingBytes ? Math.ceil(openingBytes / 4) : 100) + 64;
  let remaining = budget * 10000;
  let bytes = 0,
    exchanges = 0,
    output = 0;
  const reply = 1000,
    followUp = 100;
  while (bytes <= transcriptLimit) {
    const tokens = Math.min(
      reply,
      Math.floor((remaining - input * model.input) / model.output),
    );
    if (tokens < 256) break;
    remaining -= Math.ceil(input * model.input + tokens * model.output);
    bytes +=
      (exchanges === 0 && openingBytes ? openingBytes : followUp * 4) +
      tokens * 4 +
      300;
    exchanges++;
    output += tokens;
    input += tokens + followUp + 8;
  }
  return { exchanges, output, contextLimited: bytes > transcriptLimit };
}
export const money = (cents: number) => "$" + (cents / 100).toFixed(2);
export const precise = (micro: number) =>
  "$" + (micro / 1e6).toFixed(6).replace(/(\.\d\d)0+$|(?<=\.\d{2,5})0+$/, "$1");
export type Attachment = {
  url: string;
  mediaType: string;
  size: number;
  offset: number;
};
export type PartialAnswer = {
  version: number;
  question: string;
  answer: string;
  files: Attachment[];
};
export type Update =
  | { type: "snapshot"; partial: PartialAnswer | null }
  | { type: "delta"; version: number; text: string }
  | { type: "file"; version: number; file: Attachment }
  | { type: "saved" | "failed"; version: number };
export type Turn = {
  files?: Attachment[];
  settings: { route: string; input: number; cached: number; output: number };
  question: string;
  answer: string;
  input: number;
  cached: number;
  output: number;
  reasoning: number;
  cost: number;
  limit: number;
  time: number;
  truncated: boolean;
};
export type Thread = {
  id: string;
  handle: string;
  prompt: string;
  model: string;
  budget: number;
  total?: number;
  funding?: "credit" | "card";
  paid: number;
  spent: number;
  turns: Turn[];
  busy: boolean;
  canReply: boolean;
  closed: string | null;
  demo: boolean;
};
export type Identity = {
  preview: boolean;
  demo: boolean;
  user: string | null;
  balance: number;
  browserHistory: boolean;
  invitations: Pick<Thread, "id" | "prompt" | "handle">[];
};
export function history(turns: Turn[], question: string) {
  return [
    ...turns.flatMap((t) => [
      { role: "user" as const, content: t.question },
      { role: "assistant" as const, content: t.answer },
    ]),
    { role: "user" as const, content: question },
  ];
}

export type Account = {
  balance: number;
  deposits: { id: string; paid: number; credits: number; total: number }[];
  threads: Pick<
    Thread,
    | "id"
    | "prompt"
    | "handle"
    | "paid"
    | "model"
    | "budget"
    | "spent"
    | "total"
    | "funding"
  >[];
};
