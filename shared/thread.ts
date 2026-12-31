export const LIMIT = 2000;
export const handlePattern = /^@?[a-zA-Z0-9_]{1,15}$/;

// Checkout uses integer cents. AI usage uses integer microdollars.
export const cardPrice = (subtotal: number) =>
  Math.max(50, Math.ceil(((subtotal + 30) * 1000) / 971));
export function quote(budget: number, credit = false) {
  const service = 5;
  const gatewayFee = Math.ceil(budget / 20);
  const subtotal = budget + service + gatewayFee;
  const total = credit ? subtotal : cardPrice(subtotal);
  return {
    service,
    gatewayFee,
    processing: total - budget - service - gatewayFee,
    total,
  };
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
