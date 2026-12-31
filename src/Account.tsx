import { report } from "./telemetry";
import { useState, useEffect } from "react";
import { ArrowRight, ArrowUpRight, Wallet, Plus } from "lucide-react";
import {
  topupQuote,
  quote,
  estimate,
  money,
  precise,
  type Account,
  type Identity,
} from "../shared/thread";
import { modelById, defaultModel } from "../shared/models";
import { request, XLogo, errorText } from "./components";

const deposit = new URLSearchParams(location.search).get("deposit");
const date = (time: number) =>
  new Date(time * 1000).toLocaleDateString(undefined, { dateStyle: "medium" });
export function Dashboard({ me }: { me?: Identity }) {
  const [data, setData] = useState<Account>();
  const [amount, choose] = useState(1000);
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState("");
  const [confirmed, confirm] = useState(false);
  const [waiting, wait] = useState(!!deposit);
  useEffect(() => {
    if (!me?.user && !me?.browserHistory) return;
    let stopped = false,
      timer: number,
      attempts = 0;
    async function load() {
      try {
        const result = await request<Account>("/api/account");
        if (stopped) return;
        setData(result);
        if (!deposit) return;
        if (result.deposits.some((d) => d.id === deposit)) {
          confirm(true);
          wait(false);
          history.replaceState(null, "", "/account");
        } else if (++attempts < 30) timer = window.setTimeout(load, 2000);
        else {
          wait(false);
          report("payment_pending");
          fail(
            "Payment is still unconfirmed. Check back here before paying again.",
          );
        }
      } catch (e) {
        if (!stopped) fail(errorText(e));
      }
    }
    void load();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [me]);
  async function buy() {
    setBusy(true);
    fail("");
    try {
      const res = await request<{ url: string }>("/api/topup", {
        total: amount,
        expectedUser: me?.user,
      });
      location.assign(res.url);
    } catch (e) {
      fail(errorText(e));
      setBusy(false);
    }
  }
  const { total, credits, processing } = topupQuote(amount);
  const example = estimate(quote(100, true).budget, defaultModel);
  return (
    <main className="dashboard">
      <div className="row">
        <h1>My sponsorships</h1>
        <a className="primary" href="/sponsor">
          <Plus /> New thread
        </a>
      </div>
      {error && <p role="alert">{error}</p>}
      {me?.demo && (
        <p className="notice">
          Demo only · All payments and credit are simulated.
        </p>
      )}
      {me && !me.user && !me.preview && (
        <div className="card login-box">
          <h2>Keep your threads together</h2>
          <p>
            Sign in with X to buy credit and find your sponsored prompts on any
            device. Signed-out purchases appear only in the browser that paid
            for them.
          </p>
          <a className="black" href="/api/login?next=/account">
            <XLogo /> Sign in with X
          </a>
        </div>
      )}
      {me?.user && (
        <div className="card balance-box">
          <div>
            <div className="kicker">
              <Wallet /> Available credit
            </div>
            <h2>{money(data?.balance ?? me.balance)}</h2>
            <p>
              Private to @{me.user}. Each thread gets its own spending cap. Your
              remaining balance is yours to use later.
            </p>
            {confirmed && (
              <p role="status" className="success">
                Credit added.{" "}
                <a href="/sponsor">
                  Sponsor a thread <ArrowRight />
                </a>
              </p>
            )}
            {waiting && <p role="status">Confirming payment…</p>}
          </div>
          <div>
            <b>Top-up total · fees included</b>
            <div className="choices">
              {[500, 1000, 2500, 5000].map((n) => (
                <button
                  key={n}
                  aria-pressed={amount === n}
                  disabled={busy || waiting}
                  onClick={() => choose(n)}
                >
                  ${n / 100}
                </button>
              ))}
            </div>
            <div className="topup-info" aria-live="polite">
              <div className="row">
                Credit added <strong>{money(credits)}</strong>
              </div>
              <div className="row">
                Card processing <b>{money(processing)}</b>
              </div>
            </div>
            <button
              className="primary"
              onClick={buy}
              disabled={busy || waiting}
            >
              {busy
                ? "Opening checkout…"
                : me.demo
                  ? "Simulate " + money(total) + " top-up"
                  : "Pay " + money(total) + " with Stripe"}
              <ArrowRight />
            </button>
            <small>
              Enough for {Math.floor(credits / 100)} threads at $1 each. Each $1
              thread buys about {example.exchanges} exchanges (
              {example.output.toLocaleString("en-US")} output tokens) with{" "}
              {defaultModel.name}. Actual usage varies. No automatic reloads.
            </small>
          </div>
        </div>
      )}
      {data && (
        <>
          {data.deposits.length > 0 && (
            <details className="deposits">
              <summary>Credit purchases ({data.deposits.length})</summary>
              {data.deposits.map((d) => (
                <div key={d.id} className="row">
                  <span>{date(d.paid)}</span> <b>+{money(d.credits)}</b>{" "}
                  {money(d.total)} paid
                </div>
              ))}
            </details>
          )}
          <h2>
            Sponsored prompts <span>({data.threads.length})</span>
          </h2>
          {me?.browserHistory && (
            <small>
              Includes signed-out purchases saved in this browser for 90 days.
            </small>
          )}
          {data.threads.length === 0 && (
            <p>
              No sponsored conversations yet.{" "}
              <a className="link" href="/sponsor">
                Start one <ArrowRight />
              </a>
            </p>
          )}
          {data.threads.map((t) => (
            <a className="record" key={t.id} href={"/t/" + t.id}>
              <div>
                <small>
                  {date(t.paid)} · @{t.handle} ·{" "}
                  {modelById(t.model)?.name ?? t.model}
                </small>
                <h3>{t.prompt}</h3>
                <small>
                  {money(t.total!)}{" "}
                  {t.funding === "credit" ? "from credit" : "paid"} ·{" "}
                  {precise(t.spent)} of {money(t.budget)} AI cap used
                </small>
              </div>
              <ArrowUpRight />
            </a>
          ))}
        </>
      )}
    </main>
  );
}
