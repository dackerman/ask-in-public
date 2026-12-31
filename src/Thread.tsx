import { useEffect, useRef, useState, type FormEvent } from "react";
import { modelById, gateway, defaultModel } from "../shared/models";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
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
  const [waiting, setWaiting] = useState(true);
  const latest = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const paid = new URLSearchParams(location.search).has("funded");
    if (paid) {
      try {
        sessionStorage.removeItem("sponsor-draft");
      } catch {
        /* Storage can be disabled. */
      }
      window.history.replaceState(null, "", location.pathname);
    }
    let stopped = false,
      timer: number | undefined;
    const start = Date.now();
    async function load() {
      try {
        const next = await request<Thread>(endpoint);
        if (stopped) return;
        setThread((current) =>
          current && current.turns.length > next.turns.length ? current : next,
        );
        setFunded(paid);
        setWaiting(false);
        document.title = "Public thread for @" + next.handle + " · Clearthread";
        if (next.busy || (!next.turns.length && Date.now() - start < 5000))
          timer = window.setTimeout(load, 2200);
      } catch (e) {
        if (stopped) return;
        if (paid && Date.now() - start < 30000) {
          timer = window.setTimeout(load, 1800);
          return;
        }
        setFailure(errorText(e));
        setWaiting(false);
      }
    }
    void load();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [endpoint]);
  async function send(e: FormEvent) {
    e.preventDefault();
    if (sending || !thread) return;
    setSending(true);
    setFailure("");
    try {
      const updated = await request<Thread>(endpoint, {
        version: thread.turns.length,
        question,
      });
      setThread(updated);
      setQuestion("");
      requestAnimationFrame(() =>
        latest.current?.scrollIntoView({ block: "start" }),
      );
    } catch (e) {
      setFailure(errorText(e));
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
        <a href="/">
          <ArrowLeft />
          New sponsorship
        </a>
        <CopyButton value={link} />
      </div>
      <div className="card">
        <div className="row title">
          <h2>Thread for @{t.handle}</h2>
          <span>
            <Globe2 />
            Public
          </span>
        </div>
        <div className="row budget">
          <span>
            {modelName} · {money(t.budget)} funded
          </span>
          <button className="link" onClick={() => show("fees")}>
            {precise(t.budget * 10000 - t.spent)} left
          </button>
        </div>
        <progress
          max={t.budget * 10000}
          value={t.budget * 10000 - t.spent}
          aria-label="Remaining AI budget"
        />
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
            ref={i === t.turns.length - 1 ? latest : null}
          >
            <div className="speaker">
              <UserRound />
              {i
                ? (preview ? "Simulated guest · @" : "@") + t.handle
                : "Sponsor’s opening prompt"}
            </div>
            <p className="question">{item.question}</p>
            <div className="speaker">
              <ModelIcon company={model?.company ?? "AI"} />
              {preview ? "Simulated reply" : modelName}
            </div>
            <article>
              <Markdown
                remarkPlugins={[remarkGfm]}
                skipHtml
                disallowedElements={["img"]}
                components={{
                  a: (props) => (
                    <a
                      href={props.href}
                      target="_blank"
                      rel="noreferrer nofollow"
                    >
                      {props.children}
                    </a>
                  ),
                }}
              >
                {item.answer}
              </Markdown>
            </article>
            {item.truncated && (
              <small>Output limit reached. Ask a follow-up to continue.</small>
            )}
            <button className="receipt" onClick={() => setDetails(i)}>
              <CodeXml />
              View request · {precise(item.cost)}
            </button>
          </div>
        ))}
        {!t.turns.length && (
          <div className="exchange">
            <b>Sponsor’s opening prompt</b>
            <p className="question">{t.prompt}</p>
          </div>
        )}
        <div className="compose">
          {failure && <p role="alert">{failure}</p>}
          {t.closed ? (
            <p>{t.closed}</p>
          ) : t.busy ? (
            <span role="status">
              <LoaderCircle className="spin" /> {modelName} is responding…
            </span>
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
              ) : (
                <p>The opening answer isn’t available yet.</p>
              )}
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
