import { lazy, Suspense, useEffect, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowRight,
  Check,
  CircleHelp,
  ChevronDown,
  CodeXml,
  Globe2,
  LockKeyhole,
  Shuffle,
  ShieldCheck,
  LoaderCircle,
} from "lucide-react";
import {
  quote,
  money,
  LIMIT,
  handlePattern,
  type Identity,
} from "../shared/thread";
import {
  Header,
  Info,
  ModelIcon,
  XLogo,
  Dialog,
  request,
  errorText,
  type Panel,
} from "./components";
import { models, modelById, defaultModel, type Model } from "../shared/models";
const ThreadView = lazy(() => import("./Thread"));
import "./style.css";

const questions = [
  "What would it take for nuclear power to become the cheapest source of electricity? Compare the strongest evidence for and against.",
  "If Earth stopped spinning for one second, what would happen to the atmosphere, oceans, and people on the surface?",
  "What evidence would distinguish a genuinely conscious AI from a convincing simulation of one?",
  "How much of the decline in global poverty can be attributed to trade? Explain the strongest competing explanations.",
];
const params = new URLSearchParams(location.search);
const draftKey = "sponsor-draft";
function initialDraft() {
  try {
    return JSON.parse(sessionStorage.getItem(draftKey) ?? "{}");
  } catch {
    return {};
  }
}
function Sponsor({ show, me }: { show: (p: Panel) => void; me?: Identity }) {
  const [draft] = useState(initialDraft);
  const [model, choose] = useState<Model>(
    () => modelById(draft.model) ?? defaultModel,
  );
  const [picking, pick] = useState(false);
  const [prompt, setPrompt] = useState<string>(draft.prompt ?? "");
  const [handle, setHandle] = useState<string>(draft.handle ?? "");
  const [selection, select] = useState<number>(draft.selection ?? 100);
  const [custom, setCustom] = useState<string>(draft.custom ?? "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState(false);
  const amount = selection || Math.round(Number(custom) * 100);
  const valid =
    amount >= 10 &&
    amount <= 2500 &&
    (!!selection || /^\d*\.?\d{0,2}$/.test(custom));
  const cost = quote(valid ? amount : 0);
  function submit(e: FormEvent) {
    e.preventDefault();
    if (!prompt.trim()) return setError("Enter a starting prompt.");
    if (!handlePattern.test(handle))
      return setError(
        "Enter a valid X username using up to 15 letters, numbers or underscores.",
      );
    if (!valid) return setError("Choose an amount from $0.10 to $25.00.");
    if (!me)
      return setError("The service is unavailable. Refresh and try again.");
    setError("");
    setReview(true);
  }
  async function pay() {
    setBusy(true);
    try {
      try {
        sessionStorage.setItem(
          draftKey,
          JSON.stringify({
            prompt,
            handle,
            selection,
            custom,
            model: model.id,
          }),
        );
      } catch {
        /* Storage can be disabled. */
      }
      const { url } = await request<{ url: string }>("/api/checkout", {
        prompt,
        handle,
        budget: amount,
        model: model.id,
      });
      location.assign(url);
    } catch (e) {
      setError(errorText(e));
      setReview(false);
      setBusy(false);
    }
  }
  return (
    <main>
      <div className="hero">
        <div>
          <h1>Sponsor a conversation</h1>
          <p>
            {me?.preview
              ? "Try a public thread with simulated X accounts and AI replies."
              : "Fund a public AI conversation for someone on X."}
          </p>
        </div>
        <img src="/plane.svg" alt="" width="360" height="149" />
      </div>
      {params.has("cancelled") && (
        <p className="notice">
          Checkout canceled. Your draft is ready to edit.
        </p>
      )}
      <form className="grid" onSubmit={submit}>
        <div className="card fields">
          <div>
            <div className="row">
              <label htmlFor="prompt">Starting prompt</label>
              <button
                className="link example"
                type="button"
                onClick={() =>
                  setPrompt(
                    questions[
                      (questions.indexOf(prompt) + 1) % questions.length
                    ],
                  )
                }
              >
                <Shuffle />
                Try an example
              </button>
            </div>
            <div className="prompt control">
              <textarea
                id="prompt"
                placeholder="What would you like to explore?"
                maxLength={LIMIT}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                required
              />
              <span className="count">
                {prompt.length.toLocaleString("en-US")} / 2,000
              </span>
            </div>
          </div>
          <div>
            <label htmlFor="handle">Recipient on X</label>
            <div className="control handle">
              <XLogo />
              <span>@</span>
              <input
                id="handle"
                autoCapitalize="none"
                autoComplete="off"
                spellCheck="false"
                placeholder="username"
                value={handle}
                onChange={(e) =>
                  setHandle(e.target.value.trim().replace(/^@/, ""))
                }
                required
              />
            </div>
            <small>
              {me?.preview
                ? "Use a sample handle. You’ll play the recipient in this browser."
                : "Only this account can continue the conversation."}
            </small>
          </div>
          <fieldset>
            <legend>Conversation budget</legend>
            <div className="choices">
              {[50, 100, 300, 500, 0].map((n) => (
                <button
                  key={n}
                  type="button"
                  aria-pressed={selection === n}
                  onClick={() => select(n)}
                >
                  {n === 0 ? "Custom" : n === 50 ? "$0.50" : "$" + n / 100}
                  {n === selection && n !== 0 ? <Check /> : null}
                </button>
              ))}
            </div>
            {selection === 0 && (
              <div className="control custom">
                $
                <input
                  autoFocus
                  aria-label="Custom budget in dollars"
                  inputMode="decimal"
                  value={custom}
                  onChange={(e) => setCustom(e.target.value)}
                  placeholder="0.10 – 25.00"
                  required
                />
              </div>
            )}
            <small>Used for AI tokens at cost. No automatic top-ups.</small>
          </fieldset>
        </div>
        <aside className="card summary">
          <h2>Summary</h2>
          <div className="model-summary">
            <div className="row">
              <span>AI model</span>
              <button
                className="choose-model"
                type="button"
                aria-label={"Choose model, " + model.name}
                aria-haspopup="dialog"
                onClick={() => pick(true)}
              >
                <ModelIcon company={model.company} />
                {model.name}
                <ChevronDown />
              </button>
            </div>
            <small>
              ${model.input} input · ${model.output} output per 1M tokens
            </small>
          </div>
          <div className="row">
            <span>Visibility</span>
            <strong>
              <Globe2 />
              Public
            </strong>
          </div>
          <hr />
          <div className="row">
            <span>AI budget</span>
            <strong>{valid ? money(amount) : "—"}</strong>
          </div>
          <div className="row">
            <button
              className="muted"
              type="button"
              onClick={() => show("fees")}
            >
              Fees incl. AI Gateway <CircleHelp />
            </button>
            <strong>{valid ? money(cost.total - amount) : "—"}</strong>
          </div>
          <hr />
          <div className="row total">
            <b>Total</b>
            <b>{valid ? money(cost.total) : "—"}</b>
          </div>
          {error && <p role="alert">{error}</p>}
          <button className="primary" type="submit" disabled={busy}>
            {me?.preview ? "Preview sponsorship" : "Continue to payment"}{" "}
            <ArrowRight />
          </button>
          <div className="secure">
            <LockKeyhole />
            {me?.preview ? (
              "Preview only · No charge"
            ) : (
              <>
                Secure checkout with <b>stripe</b>
              </>
            )}
          </div>
        </aside>
      </form>
      <footer>
        <button onClick={() => show("public")}>
          <Globe2 />
          Public by design
        </button>
        <i />
        <button onClick={() => show("trust")}>
          <ShieldCheck />
          No hidden prompts
        </button>
        <i />
        <button onClick={() => show("source")}>
          <CodeXml />
          Open source
        </button>
      </footer>
      {picking && (
        <Dialog title="Choose a model" close={() => pick(false)}>
          <p>
            Flagship models available through Cloudflare AI Gateway. Prices are
            in USD per million tokens. The model stays fixed for the entire
            thread.
          </p>
          <div className="model-table">
            <div className="model-line labels">
              <span>Model</span>
              <span>Input</span>
              <span>Output</span>
            </div>
            {models.map((m) => (
              <button
                className="model-line"
                key={m.id}
                type="button"
                aria-pressed={model.id === m.id}
                onClick={() => {
                  choose(m);
                  pick(false);
                }}
              >
                <span className="model-cell">
                  <ModelIcon company={m.company} />
                  <span>
                    {m.name}
                    <small>{m.company}</small>
                  </span>
                </span>
                <span>${m.input}</span>
                <span>${m.output}</span>
                <span>{model.id === m.id && <Check />}</span>
              </button>
            ))}
          </div>
          <small>
            We include current flagship reasoning models across providers and
            omit older versions and lightweight variants. Performance varies by
            task.
          </small>
        </Dialog>
      )}
      {review && (
        <Dialog
          title={me?.demo ? "Preview sponsorship" : "Review sponsorship"}
          close={() => {
            if (!busy) setReview(false);
          }}
        >
          {me?.preview ? (
            <p>
              Try a simulated {money(amount)} {model.name} conversation for{" "}
              <b>@{handle}</b>. This handle is unverified. No message is sent to
              X.
            </p>
          ) : (
            <p>
              After checkout, <b>@{handle}</b> can continue this public{" "}
              {model.name} conversation with {money(amount)} in AI credit.
            </p>
          )}
          <blockquote>{prompt}</blockquote>
          <div className="review-fees">
            <div className="row">
              AI budget <strong>{money(amount)}</strong>
            </div>
            <div className="row">
              Cloudflare credits (5%, rounded up){" "}
              <strong>{money(cost.gatewayFee)}</strong>
            </div>
            <div className="row">
              Hosting and X access <strong>{money(cost.service)}</strong>
            </div>
            <div className="row">
              Processing and minimum charge{" "}
              <strong>{money(cost.processing)}</strong>
            </div>
            <div className="row">
              <b>{me?.demo ? "Simulated total" : "Total"}</b>
              <b>{money(cost.total)}</b>
            </div>
          </div>
          {me?.preview ? (
            <p>
              Anyone with the link can read this thread for 24 hours. Only this
              browser can reply. Keep private information out of your prompt.
            </p>
          ) : (
            <p>
              Anyone can read and share this prompt, the invited username and
              every reply. You’ll get a link to send. Unused credit stays in the
              thread.
            </p>
          )}
          {me?.demo && !me.preview && (
            <p className="notice">
              Local demo · Simulated X account, payment and AI replies. No
              charge.
            </p>
          )}
          <button className="primary" disabled={busy || !me} onClick={pay}>
            {busy ? (
              <LoaderCircle className="spin" />
            ) : me?.demo ? (
              me.preview ? (
                "Create preview thread"
              ) : (
                "Create demo thread"
              )
            ) : (
              "Pay " + money(cost.total) + " with Stripe"
            )}
            <ArrowRight />
          </button>
        </Dialog>
      )}
    </main>
  );
}
function App() {
  const [panel, show] = useState<Panel | null>(null);
  const [me, setMe] = useState<Identity>();
  const [error, setError] = useState("");
  useEffect(() => {
    request<Identity>("/api/me")
      .then(setMe)
      .catch((e) => setError(errorText(e)));
  }, []);
  const id = location.pathname.match(/^\/t\/([a-f0-9-]{36})$/)?.[1];
  return (
    <>
      <Header show={show} me={me} />
      {error && (
        <p role="alert" className="notice">
          {error}
        </p>
      )}
      {params.has("login") && (
        <p className="notice">
          X sign-in was canceled or unsuccessful. You can try again.
        </p>
      )}
      {id ? (
        <Suspense
          fallback={
            <main className="thread">
              <div className="card" role="status">
                Opening public thread…
              </div>
            </main>
          }
        >
          <ThreadView id={id} me={me} show={show} />
        </Suspense>
      ) : (
        <Sponsor show={show} me={me} />
      )}
      {panel && <Info me={me} panel={panel} close={() => show(null)} />}
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
