import { report } from "./telemetry";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { modelById, gateway, defaultModel } from "../shared/models";
import Answer from "./Answer";
import {
  ArrowLeft,
  ArrowUp,
  CheckCircle2,
  CodeXml,
  Globe2,
  LoaderCircle,
  RefreshCw,
  ShieldCheck,
  UserRound,
} from "lucide-react";
import {
  history,
  money,
  precise,
  LIMIT,
  type Thread,
  type PartialAnswer,
  type Update,
  type Identity,
} from "../shared/thread";
import {
  CopyButton,
  Dialog,
  ModelIcon,
  XLogo,
  errorText,
  request,
  type Panel,
} from "./components";

export default function ThreadView({
  id,
  me,
  show,
}: {
  id: string;
  me?: Identity;
  show: (p: Panel) => void;
}) {
  const endpoint = "/api/threads/" + id;
  const [thread, setThread] = useState<Thread>();
  const [failure, setFailure] = useState("");
  const [question, setQuestion] = useState("");
  const [sending, setSending] = useState(false);
  const [details, setDetails] = useState<number>();
  const [funded, setFunded] = useState(false);
  const [starting, startOpening] = useState(false);
  const [waiting, setWaiting] = useState(true);
  const latest = useRef<HTMLDivElement>(null);
  const [partial, setPartial] = useState<PartialAnswer | null>(null);
  const [connected, connect] = useState(false);
  const [interrupted, interrupt] = useState(false);
  const [clock, tick] = useState(0);
  const [submitted, submit] = useState<{ version: number; question: string }>();
  const refresh = useRef(() => {});
  const active = !!thread?.busy || !!partial;
  useEffect(() => {
    if (!active) {
      tick(0);
      return;
    }
    const start = Date.now();
    const timer = window.setInterval(
      () => tick(Math.floor((Date.now() - start) / 1000)),
      1000,
    );
    return () => clearInterval(timer);
  }, [active]);
  useEffect(() => {
    const paid = new URLSearchParams(location.search).has("funded");
    if (paid) {
      window.history.replaceState(null, "", location.pathname);
    }
    let stopped = false,
      socket: WebSocket | undefined,
      retries = 0,
      seen = -1,
      seq = 0;
    let poll: number | undefined,
      reconnect: number | undefined,
      paint: number | undefined;
    let live: PartialAnswer | null = null;
    const start = Date.now();
    function draw() {
      if (paint) return;
      paint = window.setTimeout(() => {
        paint = undefined;
        if (!stopped)
          setPartial(live ? { ...live, files: live.files.slice() } : null);
      }, 65);
    }
    function subscribe() {
      if (stopped || socket) return;
      const url = new URL(endpoint + "/live", location.href);
      url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
      const ws = new WebSocket(url);
      socket = ws;
      ws.onopen = () => {
        if (!stopped) {
          connect(true);
          retries = 0;
        }
      };
      ws.onmessage = (e) => {
        if (stopped || ws !== socket) return;
        const msg: Update = JSON.parse(e.data);
        if (msg.type === "snapshot") {
          live =
            msg.partial && msg.partial.version >= seen ? msg.partial : null;
          if (live) interrupt(false);
          draw();
          void load();
        } else if (msg.type === "saved" || msg.type === "failed") {
          if (msg.version < seen) return;
          if (msg.type === "failed") {
            live = null;
            interrupt(true);
            draw();
          }
          void load();
        } else if (live && live.version === msg.version) {
          if (msg.type === "delta") live.answer += msg.text;
          if (msg.type === "file") live.files.push(msg.file);
          draw();
        }
      };
      ws.onerror = () => ws.close();
      ws.onclose = () => {
        if (stopped || ws !== socket) return;
        if (retries >= 2 && !document.hidden) report("stream_reconnect");
        connect(false);
        socket = undefined;
        reconnect = window.setTimeout(
          subscribe,
          Math.min(15000, 800 * 2 ** retries++),
        );
        void load();
      };
    }
    async function load() {
      const batch = ++seq;
      clearTimeout(poll);
      try {
        const next = await request<Thread>(endpoint);
        if (stopped || seq !== batch) return;
        seen = next.turns.length;
        const starting =
          seen === 0 &&
          !next.busy &&
          Date.now() - next.paid * 1000 < 7000 &&
          Date.now() - start < 8000;
        startOpening(starting);
        if (!next.busy || seen > (live?.version ?? Infinity)) {
          live = null;
          setPartial(null);
        }
        setThread((current) =>
          current && current.turns.length > seen ? current : next,
        );
        const purchase = paid && (next.total !== undefined || next.demo);
        setFunded(purchase);
        if (purchase) {
          try {
            const draft = JSON.parse(
              sessionStorage.getItem("sponsor-draft") ?? "{}",
            );
            if (
              draft.prompt?.trim() === next.prompt &&
              draft.handle?.toLowerCase() === next.handle.toLowerCase()
            )
              sessionStorage.removeItem("sponsor-draft");
          } catch {
            /* Browser storage is optional. */
          }
        }
        setWaiting(false);
        document.title = next.prompt.slice(0, 90) + " · Ask in Public";
        if (!socket && !reconnect) subscribe();
        // Reconcile a missed end event or a connection interrupted mid-stream.
        if (next.busy || socket?.readyState !== WebSocket.OPEN || starting) {
          poll = window.setTimeout(
            load,
            next.busy ? 3500 : !seen ? 2500 : 8000,
          );
        }
      } catch (e) {
        if (stopped || seq !== batch) return;
        if (seen >= 0 || Date.now() - start < (paid ? 60000 : 8000)) {
          poll = window.setTimeout(load, 1800);
          return;
        }
        report(paid ? "payment_pending" : "thread_unavailable");
        setFailure(errorText(e));
        setWaiting(false);
      }
    }
    refresh.current = () => void load();
    const focus = () => {
      if (!document.hidden) void load();
    };
    document.addEventListener("visibilitychange", focus);
    void load();
    return () => {
      stopped = true;
      socket?.close();
      clearTimeout(poll);
      clearTimeout(reconnect);
      clearTimeout(paint);
      document.removeEventListener("visibilitychange", focus);
    };
  }, [endpoint]);
  useEffect(() => {
    if (submitted && thread && thread.turns.length > submitted.version) {
      submit(undefined);
      setQuestion("");
      interrupt(false);
    }
  }, [submitted, thread]);
  async function send(e: FormEvent) {
    e.preventDefault();
    if (sending || !thread) return;
    setSending(true);
    interrupt(false);
    submit({
      version: thread.turns.length,
      question: question.trim() || thread.prompt,
    });
    setFailure("");
    try {
      const updated = await request<Thread>(endpoint, {
        version: thread.turns.length,
        question,
      });
      setThread((old) =>
        old && old.turns.length > updated.turns.length ? old : updated,
      );
      refresh.current();
      requestAnimationFrame(() =>
        latest.current?.scrollIntoView({ block: "start" }),
      );
    } catch (e) {
      submit(undefined);
      setFailure(errorText(e));
      refresh.current();
    } finally {
      setSending(false);
    }
  }
  if (!thread)
    return (
      <main className="thread">
        <div className="card">
          {waiting ? (
            <strong>Opening public thread…</strong>
          ) : (
            <>
              <h2>{failure}</h2>
              <p>
                If you just paid, keep this link and refresh in a moment. Please
                don’t pay again.
              </p>
              <button className="outline" onClick={() => location.reload()}>
                <RefreshCw />
                Refresh
              </button>
            </>
          )}
        </div>
      </main>
    );
  const t = thread;
  const model = t.model === "gemini-4-neon" ? defaultModel : modelById(t.model);
  const modelName = model?.name ?? t.model;
  const preview = t.demo && me?.preview;
  const current = partial?.version === t.turns.length ? partial : null;
  const pending = !!current || t.busy || sending || starting;
  const incoming =
    current?.question ??
    submitted?.question ??
    (!t.turns.length ? t.prompt : "");
  const lastFailed =
    interrupted && !pending && submitted?.version === t.turns.length;
  const link = location.origin + location.pathname;
  const turn = details === undefined ? null : t.turns[details];
  const payload =
    turn &&
    JSON.stringify(
      {
        model: t.model,
        messages: history(t.turns.slice(0, details), turn.question),
        maxOutputTokens: turn.limit,
        ...(turn.settings.route
          ? {
              gateway,
              headers: { "cf-aig-allowed-providers": turn.settings.route },
            }
          : { providerOptions: { google: turn.settings } }),
      },
      null,
      2,
    );
  const login =
    "/api/login?next=" +
    location.pathname +
    (t.demo ? "&as=" + encodeURIComponent(t.handle) : "");
  return (
    <main className="thread">
      <div className="row toolbar">
        <a href={t.total !== undefined ? "/account" : "/sponsor"}>
          <ArrowLeft />
          {t.total !== undefined ? "My threads" : "Sponsor a thread"}
        </a>
        <div className="watch">
          <span className={connected ? "online" : "offline"} role="status">
            {connected ? "Live" : "Connecting…"}
          </span>
          <CopyButton value={link} />
        </div>
      </div>
      <div className="archive">
        <div className="mast">
          <div className="kicker">
            <Globe2 /> Public conversation <span>·</span>{" "}
            <time dateTime={new Date(t.paid * 1000).toISOString()}>
              {new Date(t.paid * 1000).toLocaleDateString(undefined, {
                dateStyle: "medium",
              })}
            </time>
          </div>
          <h1 className={"question" + (t.prompt.length > 220 ? " long" : "")}>
            {t.prompt}
          </h1>
          <div className="byline">
            For <b>@{t.handle}</b> <span>·</span> {modelName} <span>·</span>{" "}
            {t.turns.length} {t.turns.length === 1 ? "answer" : "answers"}
          </div>
        </div>
        {t.demo && (
          <div className="notice">
            {preview
              ? "Public preview · X identity, payments and AI replies are simulated. This thread expires after 24 hours."
              : "Local demo · Simulated accounts, payments and replies."}
          </div>
        )}
        {funded && (
          <div className="success">
            <CheckCircle2 />
            <div>
              <b>{preview ? "Preview created" : "Thread funded"}</b>
              {preview ? (
                <p>
                  Share the link for read-only access. You can try follow-ups in
                  this browser.
                </p>
              ) : (
                <p>
                  Copy the link above and send it to @{t.handle}. We don’t send
                  a message on X.
                </p>
              )}
            </div>
          </div>
        )}
        {t.turns.map((item, i) => (
          <div
            className="exchange"
            key={i}
            ref={!pending && i === t.turns.length - 1 ? latest : null}
          >
            {i > 0 && (
              <>
                <div className="speaker">
                  <UserRound />
                  {(preview ? "Simulated guest · @" : "@") + t.handle}
                </div>
                <h2 className="question">{item.question}</h2>
              </>
            )}
            <div className="speaker">
              <ModelIcon company={model?.company ?? "AI"} />
              {preview ? "Simulated reply" : modelName}
            </div>
            <article>
              <Answer answer={item.answer} files={item.files} />
            </article>
            {item.truncated && (
              <small>Output limit reached. Ask a follow-up to continue.</small>
            )}
            <button className="receipt" onClick={() => setDetails(i)}>
              <CodeXml />
              View request
            </button>
          </div>
        ))}
        {(pending || !t.turns.length) && (
          <div className="exchange" ref={latest}>
            {t.turns.length > 0 && incoming && (
              <>
                <div className="speaker">
                  <UserRound />
                  {t.turns.length ? "@" + t.handle : "Sponsor’s opening prompt"}
                </div>
                <h2 className="question">{incoming}</h2>
              </>
            )}
            <div className="speaker">
              <ModelIcon company={model?.company ?? "AI"} />
              {preview ? "Simulated reply" : modelName}
              {pending && <span className="elapsed">{clock}s</span>}
            </div>
            {pending ? (
              current && (current.answer || current.files.length) ? (
                <article className="streaming" aria-busy="true">
                  <Answer answer={current.answer} files={current.files} />
                </article>
              ) : (
                <div className="working" role="status">
                  <i />
                  <i />
                  <i />
                  {clock < 12
                    ? "Preparing an answer…"
                    : "Still working · You can leave this tab and come back."}
                </div>
              )
            ) : (
              <p className="retry-note" role="status">
                The opening reply was interrupted. Your budget is intact.{" "}
                {t.canReply
                  ? "Retry below to use the same prompt."
                  : "The invited account can sign in to retry."}
              </p>
            )}
          </div>
        )}
        {(t.total !== undefined || t.canReply) && (
          <div className="funding-note">
            {t.total !== undefined && (
              <a href="/account">
                You sponsored this thread · {money(t.total)}{" "}
                {t.funding === "credit" ? "from credit" : "paid"}
              </a>
            )}
            <button className="link" onClick={() => show("fees")}>
              {precise(t.spent)} of {money(t.budget)} AI cap used
            </button>
            <progress
              max={t.budget * 10000}
              value={t.spent}
              aria-label="AI usage"
            />
          </div>
        )}
        <div className="compose">
          {failure && <p role="alert">{failure}</p>}
          {lastFailed && t.turns.length > 0 && (
            <p role="alert">
              The reply was interrupted. No credit was deducted. Send your
              question again.
            </p>
          )}
          {t.closed ? (
            <p>{t.closed}</p>
          ) : pending ? (
            <div className="writing" role="status">
              {connected
                ? "Everyone with this link can watch the reply."
                : "Reconnecting to the live reply…"}
            </div>
          ) : preview && !t.canReply ? (
            <p>
              This preview is read-only. Only the browser that created it can
              reply.
            </p>
          ) : !t.canReply ? (
            <div>
              <p>Only @{t.handle} can continue this conversation.</p>
              {me?.user && !t.demo ? (
                <small>
                  You’re signed in as @{me.user}.{" "}
                  <button className="link" onClick={() => show("account")}>
                    Manage account
                  </button>
                </small>
              ) : (
                <a className="black" href={login}>
                  <XLogo />
                  {t.demo ? "Try as @" + t.handle : "Sign in with X"}
                </a>
              )}
            </div>
          ) : (
            <form onSubmit={send}>
              {t.turns.length > 0 ? (
                <>
                  <label htmlFor="reply">Ask a follow-up</label>
                  <div className="control">
                    <textarea
                      id="reply"
                      required
                      placeholder="Your question will be public…"
                      value={question}
                      disabled={sending}
                      onChange={(e) => setQuestion(e.target.value)}
                      maxLength={LIMIT}
                      onKeyDown={(e) => {
                        if ((e.ctrlKey || e.metaKey) && e.key === "Enter")
                          e.currentTarget.form?.requestSubmit();
                      }}
                    />
                  </div>
                </>
              ) : null}
              <div className="row">
                <small>
                  Public · {preview ? "Preview guest" : "@" + t.handle}
                </small>
                <button
                  className="primary"
                  disabled={sending || (!question.trim() && !!t.turns.length)}
                >
                  {sending ? (
                    <>
                      <LoaderCircle className="spin" />
                      Waiting…
                    </>
                  ) : t.turns.length ? (
                    <>
                      Send <ArrowUp />
                    </>
                  ) : (
                    "Retry opening prompt"
                  )}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
      <footer>
        <button onClick={() => show("trust")}>
          <ShieldCheck />
          No hidden prompts
        </button>
        <i />
        <a target="_blank" rel="noreferrer" href={endpoint}>
          <CodeXml />
          Public JSON
        </a>
      </footer>
      {turn && payload && (
        <Dialog title="Request details" close={() => setDetails(undefined)}>
          <p>
            {t.demo ? "Simulated AI SDK request." : "AI SDK input."} Includes
            all prior messages. No system prompt or tools.
          </p>
          {turn.settings.route && (
            <small>
              {modelName} via Cloudflare AI Gateway · ${turn.settings.input}{" "}
              input, ${turn.settings.cached} cached input, $
              {turn.settings.output} output per million tokens.
            </small>
          )}
          <pre>{payload}</pre>
          <CopyButton value={payload} label="Copy request" />
          <div>
            <div className="row">
              Input tokens{" "}
              <b>
                {turn.input} ({turn.cached} cached)
              </b>
            </div>
            <div className="row">
              Output tokens{" "}
              <b>
                {turn.output} ({turn.reasoning} reasoning)
              </b>
            </div>
            <div className="row">
              AI cost <b>{precise(turn.cost)}</b>
            </div>
          </div>
        </Dialog>
      )}
    </main>
  );
}
