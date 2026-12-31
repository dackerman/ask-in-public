import type { Page, Issue } from "../shared/events";

export const page: Page = location.pathname.startsWith("/t/")
  ? "thread"
  : location.pathname === "/sponsor"
    ? "sponsor"
    : location.pathname === "/account"
      ? "account"
      : "home";
const reported = new Set<Issue>();
export function report(issue: Issue) {
  if (reported.has(issue)) return;
  reported.add(issue);
  // Avoid the normal request helper to prevent recursive error reporting.
  void fetch("/api/client-issue", {
    method: "POST",
    credentials: "omit",
    referrerPolicy: "no-referrer",
    keepalive: true,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ page, issue }),
  }).catch(() => {});
}
window.addEventListener("error", () => report("runtime"));
window.addEventListener("unhandledrejection", () => report("runtime"));
