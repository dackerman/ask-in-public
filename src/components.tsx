import { report } from "./telemetry";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronDown,
  CodeXml,
  Copy,
  Download,
  Globe2,
  LogOut,
  MessagesSquare,
  ReceiptText,
  Send,
  ShieldCheck,
  X,
} from "lucide-react";
import type { Identity } from "../shared/thread";

export function XLogo() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-label="X"
    >
      <path d="M18.9 2H22l-7.5 8.6L23.3 22h-6.8L11 14.8 4.7 22H1.5l8-9.2L1 2h6.9l5 6.6L18.9 2Zm-1.2 18h1.9L6.9 3.9H4.8L17.7 20Z" />
    </svg>
  );
}
export function ModelIcon({ company }: { company: string }) {
  if (company === "Google") return <Star />;
  return (
    <span className="model-icon" data-company={company} aria-hidden="true">
      {company === "OpenAI" ? "O" : company.charAt(0)}
    </span>
  );
}
function Star() {
  return (
    <svg width="21" height="21" viewBox="0 0 24 24" aria-hidden="true">
      <defs>
        <linearGradient id="gem" x1=".95" y1=".15" x2="0" y2=".85">
          <stop stopColor="#ff796d" />
          <stop offset=".33" stopColor="#a569ed" />
          <stop offset=".62" stopColor="#487afb" />
          <stop offset="1" stopColor="#49cbff" />
        </linearGradient>
      </defs>
      <path
        d="M12 0Q13 10.5 24 12Q13.1 13 12 24Q10.7 13.3 0 12Q10.9 10.6 12 0"
        fill="url(#gem)"
      />
    </svg>
  );
}
export async function request<T>(path: string, data?: unknown): Promise<T> {
  const r = await fetch(
    path,
    data === undefined
      ? {}
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        },
  ).catch((error) => {
    report("network");
    throw error;
  });
  const result = (await r.json().catch((error) => {
    report("network");
    throw error;
  })) as T & { error?: string };
  if (!r.ok) throw new Error(result.error ?? "Request failed.");
  return result;
}
export const errorText = (e: unknown) =>
  e instanceof Error ? e.message : "Please try again.";
export function Dialog({
  title,
  children,
  close,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      aria-labelledby="dialog-title"
      ref={ref}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div className="dialog-inner">
        <div className="row">
          <h2 id="dialog-title">{title}</h2>
          <button className="icon" aria-label="Close" onClick={close}>
            <X size={21} />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
export function CopyButton({
  value,
  label = "Copy link",
}: {
  value: string;
  label?: string;
}) {
  const [state, set] = useState("");
  return (
    <button
      className="outline"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          set("Copied");
          setTimeout(() => set(""), 2000);
        } catch {
          window.prompt("Copy this text", value);
        }
      }}
    >
      {state ? <Check /> : <Copy />}
      {state || label}
    </button>
  );
}
export type Panel =
  "how" | "source" | "fees" | "public" | "account" | "demo" | "trust";
export function Info({
  panel,
  close,
  me,
}: {
  panel: Panel;
  close: () => void;
  me?: Identity;
}) {
  const titles = {
    how: "How it works",
    source: "Open source",
    fees: "How pricing works",
    public: "Public by design",
    account: "Your account",
    demo: "Local demo",
    trust: "No hidden prompts",
  };
  return (
    <Dialog title={titles[panel]} close={close}>
      {panel === "how" && (
        <>
          {me?.preview && (
            <p className="notice">
              The live service works as described below. In this preview, you
              play both roles and no money changes hands.
            </p>
          )}
          <section>
            <Send />
            <div>
              <b>Start with a question</b>
              <p>
                Choose an X account and prepay for a conversation. Sponsors
                don’t need to sign in.
              </p>
            </div>
          </section>
          <section>
            <MessagesSquare />
            <div>
              <b>Share the public link</b>
              <p>
                The model answers the opening prompt after payment. Send the
                link yourself. We don’t post or DM on X.
              </p>
            </div>
          </section>
          <section>
            <Globe2 />
            <div>
              <b>Follow along</b>
              <p>
                Anyone can read. Only the invited X account can ask follow-ups,
                on any topic, while the budget lasts.
              </p>
            </div>
          </section>
        </>
      )}
      {panel === "account" && (
        <>
          <p>Signed in as @{me?.user}</p>
          <a href="/account" className="primary">
            My sponsorships and credit
          </a>
          <b>Your invitations</b>
          {me?.invitations.length ? (
            me.invitations.map((t) => (
              <a className="invite" key={t.id} href={"/t/" + t.id}>
                {t.prompt}
              </a>
            ))
          ) : (
            <p>No invitations yet.</p>
          )}
          <button
            className="outline"
            onClick={async () => {
              await request("/api/logout", {});
              location.reload();
            }}
          >
            <LogOut />
            Sign out
          </button>
        </>
      )}
      {panel === "demo" && (
        <>
          <p>
            This local preview simulates X accounts, payment, replies and usage.
            Nothing is charged or posted to X.
          </p>
          <p>
            Use the guest button on a thread to try replying as its recipient.
          </p>
          <a className="primary" href={"/api/login?next=" + location.pathname}>
            Try as @demo_guest
          </a>
        </>
      )}
      {panel === "fees" && (
        <>
          <section>
            <ReceiptText />
            <div>
              <b>Prepaid in US dollars</b>
              <p>
                Your total includes every fee. For cards we reserve 2.9% plus
                30¢, rounded up, for estimated processing. When you buy credit,
                you pay that fee once. Each thread reserves 5¢ for hosting and X
                access, then uses the largest whole-cent AI budget that fits
                with a 5% Cloudflare fee. Rounding can leave one extra cent in
                fees.
              </p>
            </div>
          </section>
          <p>
            The model picker shows the input and output rates. Output includes
            billed reasoning. Cached input uses the model’s lower read rate.
            Each reply resends the full public thread.
          </p>
          <p>
            Unused funds stay with this thread. No automatic refunds or extra
            charges. A reply needs room for the conversation and at least 256
            output tokens.
          </p>
          <a
            className="link"
            target="_blank"
            rel="noreferrer"
            href="https://developers.cloudflare.com/ai-gateway/features/unified-billing/"
          >
            Cloudflare billing <ArrowUpRight />
          </a>
        </>
      )}
      {panel === "public" && (
        <>
          {me?.preview ? (
            <p>
              Preview threads are public for 24 hours. Account names are
              unverified examples. Only the browser that created the thread can
              reply.
            </p>
          ) : (
            <p>
              Anyone with the link can read and share the opening prompt,
              invited username, conversation and costs indefinitely. Threads
              have no edit or delete button.
            </p>
          )}
          <p>
            Leave out private information. Your payment details and X login
            credentials stay out of the thread.
          </p>
          <p>
            We count page loads and errors to track reliability. These counters
            use page categories, without tracking cookies, message contents or
            account names.
          </p>
        </>
      )}
      {(panel === "source" || panel === "trust") && (
        <>
          <section>
            <ShieldCheck />
            <div>
              <b>Only the visible conversation</b>
              <p>
                We pass the public messages to the chosen model in order. No app
                system prompt, private instructions, search or tools. Each
                answer includes the request details and metered usage.
              </p>
            </div>
          </section>
          <p>
            Provider behavior and safety rules still apply. The source lets you
            review or self-host the service. It cannot prove what code a remote
            server ran.
          </p>
          <p>
            MIT license · Start with <code>worker/model.ts</code>
          </p>
          <a
            className="outline"
            target="_blank"
            rel="noreferrer"
            href="https://github.com/dackerman/ask-in-public"
          >
            <CodeXml />
            View on GitHub <ArrowUpRight />
          </a>
          <a href="/source.zip" download="askinpublic.zip" className="primary">
            <Download />
            Download source code
          </a>
        </>
      )}
    </Dialog>
  );
}
export function Header({
  show,
  me,
}: {
  show: (p: Panel) => void;
  me?: Identity;
}) {
  return (
    <header>
      <nav>
        <a className="brand" href="/">
          <img src="/icon.svg" width="36" height="36" alt="" />
          Ask in Public
        </a>
        {location.pathname === "/" ? (
          <a className="how" href="#pricing">
            Pricing
          </a>
        ) : (
          <button className="how" onClick={() => show("how")}>
            <BookOpen />
            How it works
          </button>
        )}
        {!me?.preview && (me?.user || me?.browserHistory) && (
          <a className="library" href="/account" aria-label="My threads">
            <BookOpen />
            My threads
          </a>
        )}
        <button className="source" onClick={() => show("source")}>
          <CodeXml />
          Source code
        </button>
        {me?.preview ? (
          <a
            className="black"
            href="https://github.com/dackerman/ask-in-public"
            rel="noreferrer"
            target="_blank"
          >
            GitHub <ArrowUpRight />
          </a>
        ) : me?.user ? (
          <button className="black" onClick={() => show("account")}>
            @{me.user}
            <ChevronDown />
          </button>
        ) : (
          <a
            className="black"
            href={"/api/login?next=" + location.pathname}
            onClick={(e) => {
              if (me?.demo) {
                e.preventDefault();
                show("demo");
              }
            }}
          >
            <XLogo />
            Sign in
          </a>
        )}
      </nav>
    </header>
  );
}
