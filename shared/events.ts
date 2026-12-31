// Browser reports accept only these constants. No stack, page URL or user data.
export const pages = ["home", "sponsor", "thread", "account"] as const;
export const issues = [
  "runtime",
  "network",
  "stream_reconnect",
  "payment_pending",
  "thread_unavailable",
] as const;
export type Page = (typeof pages)[number];
export type Issue = (typeof issues)[number];
