import {
  ArrowRight,
  ArrowUpRight,
  CodeXml,
  Globe2,
  MessagesSquare,
  PenLine,
  Send,
  ShieldCheck,
} from "lucide-react";
import { useState } from "react";
import { models } from "../shared/models";
import { topupQuote, money, quote, type Identity } from "../shared/thread";
import { ModelIcon, type Panel } from "./components";

const steps = [
  [
    PenLine,
    "Set the question",
    "Write the opening prompt, choose a model and name the X account you’d like to invite.",
  ],
  [
    Send,
    "Fund it and share",
    "Set a spending cap. The first answer starts after payment. Copy the link and send it to your guest.",
  ],
  [
    MessagesSquare,
    "Follow the exchange",
    "Only your guest can ask follow-ups. Everyone with the link can watch live or read the full archive later.",
  ],
] as const;
const examples = [
  [
    "Why do we always see the same side of the Moon?",
    "The Moon spins once in the time it takes to orbit Earth. That keeps the same face turned toward us.",
    "So does the far side ever get sunlight?",
    "Yes. At new moon, the far side faces the Sun while the side we see is dark.",
  ],
  [
    "Can two people see the same rainbow?",
    "They can see the same arc in the sky, but each sees light from a different set of raindrops.",
    "What if I step closer?",
    "The angle stays the same. A different set of drops sends light to your eyes as you move.",
  ],
  [
    "Why does a metal spoon feel colder than wood?",
    "Metal draws heat from your hand faster than wood does, even at the same room temperature.",
    "What if both are warmer than my hand?",
    "The heat flows the other way. The metal will feel hotter because it transfers heat to you faster.",
  ],
];
export function Landing({
  show,
  me,
}: {
  show: (p: Panel) => void;
  me?: Identity;
}) {
  const [index, change] = useState(0);
  const [question, answer, followup, last] = examples[index];
  const topup = topupQuote(1000);
  return (
    <main className="landing">
      <section className="intro">
        <div className="pitch">
          <h1>
            Sponsor a public <em>AI conversation.</em>
          </h1>
          <p>
            Give someone on X a question and a frontier AI model to explore it
            with. You cover the cost. Anyone can read along.
          </p>
          <div className="actions">
            <a href="/sponsor" className="primary">
              {me?.preview ? "Try a preview" : "Sponsor a thread"}{" "}
              <ArrowRight />
            </a>
            <a href="#how">How it works</a>
          </div>
          <button className="assurance" onClick={() => show("trust")}>
            <ShieldCheck /> No hidden prompts
          </button>
          <button className="assurance" onClick={() => show("source")}>
            <CodeXml /> Open source
          </button>
        </div>
        <div className="illustration">
          <img alt="" src="/plane.svg" />
          <div className="paper">
            <div className="row">
              <span className="kicker">
                <Globe2 /> Example thread
              </span>
              <button
                className="link"
                onClick={() => change((index + 1) % examples.length)}
              >
                Next <ArrowRight />
              </button>
            </div>
            <div key={index} aria-live="polite">
              <h2>{question}</h2>
              <b>
                <ModelIcon company="Google" />
                Sample answer
              </b>
              <p>{answer}</p>
              <div className="sample-question">{followup}</div>
              <p className="sample-end">
                <ModelIcon company="Google" />
                {last}
              </p>
            </div>
          </div>
        </div>
      </section>
      <section className="guide" id="how">
        <div className="kicker">How it works</div>
        <h2>One invitation. An open record.</h2>
        <div className="steps">
          {steps.map(([Icon, title, desc]) => (
            <div key={title}>
              <Icon />
              <h3>{title}</h3>
              <p>{desc}</p>
            </div>
          ))}
        </div>
      </section>
      <section className="pricing" id="pricing">
        <div>
          <h2>Pay for a thread or stock up.</h2>
          <p>
            Choose a total up to $25. Fees are included. See the AI budget and
            estimated number of exchanges before you pay. The minimum is 50¢ by
            card or 16¢ from credit.
          </p>
          <p>
            Split one credit purchase across several threads. You pay card
            processing only when you buy credit.
          </p>
          <button className="link" onClick={() => show("fees")}>
            See how fees work <ArrowUpRight />
          </button>
        </div>
        <div className="card">
          <h3>What does a $1 thread buy?</h3>
          <div className="row">
            AI budget by card <b>{money(quote(100).budget)}</b>
          </div>
          <div className="row">
            AI budget from credit <b>{money(quote(100, true).budget)}</b>
          </div>
          <div className="row">
            Credit from a $10 top-up <b>{money(topup.credits)}</b>
          </div>
          <div className="row">
            Credit left after a $1 thread <b>{money(topup.credits - 100)}</b>
          </div>
          {!me?.preview && (
            <a href="/account" className="link">
              Manage credit <ArrowRight />
            </a>
          )}
        </div>
      </section>
      <section className="faq">
        <h2>Good to know</h2>
        <div>
          <details>
            <summary>What exactly goes to the model?</summary>
            <p>
              The starting prompt and the public conversation so far. We add no
              system message, private notes or tools. Open “View request” on any
              answer to inspect its input and usage. Providers can apply their
              own rules. Open code lets you review the implementation, but can’t
              prove what ran on a remote server.
            </p>
            <button className="link" onClick={() => show("source")}>
              Read the code <CodeXml />
            </button>
          </details>
          <details>
            <summary>Which models can I use?</summary>
            <p>
              Choose from {models.length} models including {models[0].name},{" "}
              {models[3].name} and {models[5].name}. See the full list and rates
              in the model picker. The same model answers every turn.
            </p>
          </details>
          <details>
            <summary>Who can see the conversation?</summary>
            <p>
              Anyone can open or share the link, including the prompt, invited
              handle, replies and model usage. Your account balance and purchase
              history are private. Keep personal information out of the thread.
            </p>
          </details>
          <details>
            <summary>Does my guest need a subscription?</summary>
            <p>
              No. They sign in with the invited X account and use the budget you
              set. You send the link yourself. We never post or send DMs on X.
            </p>
          </details>
          <details>
            <summary>What happens to unused credit?</summary>
            <p>
              Anything you allocate stays reserved for that thread. The guest
              can ask more questions while the remaining cap covers the full
              conversation and another answer. Unallocated credit stays in your
              account. There are no automatic charges.
            </p>
          </details>
        </div>
      </section>
      <footer>
        <a href="/sponsor" className="primary">
          Sponsor a thread <ArrowRight />
        </a>
      </footer>
    </main>
  );
}
