import { modelById, defaultModel } from "../shared/models.ts";
import {
  LIMIT,
  transcriptLimit,
  type Thread,
  type Turn,
} from "../shared/thread.ts";
import { allowance, answer, type Sink } from "./model.ts";
import { Problem, requireThat, now } from "./lib.ts";
type Row = Omit<Thread, "turns" | "busy" | "canReply" | "closed" | "demo"> & {
  sponsor: string | null;
  total: number;
  created: number;
  guest: string;
  demo: number;
  turns: string;
  version: number;
  deadline: number;
  checkout: string | null;
  lease: string | null;
};
export async function find(env: Env, id: string, demo: boolean) {
  const row = await env.DB.prepare(
    "SELECT * FROM threads WHERE id=? AND demo=?",
  )
    .bind(id, Number(demo))
    .first<Row>();
  requireThat(
    row && (!row.demo || row.created + 86400 > now()),
    404,
    "Thread not found or expired.",
  );
  return row;
}
function threadModel(row: Row) {
  // Early preview threads used the short Neon ID.
  return row.demo && row.model === "gemini-4-neon"
    ? defaultModel
    : modelById(row.model);
}
function closed(row: Row, turns: Turn[]) {
  const model = threadModel(row);
  if (!model) return "This model is no longer available.";
  if (new TextEncoder().encode(row.turns).length > transcriptLimit)
    return "This thread has reached its context limit.";
  if (allowance(turns, "", row.budget * 10000 - row.spent, model) < 256)
    return "The remaining budget cannot cover another turn with the full transcript.";
  return null;
}
export function present(row: Row, uid?: string, browser?: string): Thread {
  const { id, handle, prompt, model, budget, total, paid, spent, deadline } =
    row;
  requireThat(paid, 404, "Awaiting payment confirmation.");
  const turns: Turn[] = JSON.parse(row.turns);
  return {
    id,
    handle,
    prompt,
    model,
    budget,
    ...(row.sponsor && (row.sponsor === uid || row.sponsor === browser)
      ? { total, funding: row.funding }
      : {}),
    paid,
    spent,
    turns,
    busy: deadline > now(),
    canReply: uid === row.guest,
    closed: closed(row, turns),
    demo: Boolean(row.demo),
  };
}

export type Job = {
  id: string;
  demo: boolean;
  lease: string;
  version: number;
  question: string;
  model?: string;
};
export async function append(
  ctx: ExecutionContext,
  env: Env,
  row: Row,
  uid: string | undefined,
  version: number,
  question?: string,
) {
  const t = present(row, uid);
  const opening = version === 0;
  requireThat(
    opening || t.canReply,
    403,
    "Only the invited account can reply.",
  );
  requireThat(
    version === row.version && !t.busy,
    409,
    "A reply is already in progress or the thread has changed. Refresh to see it.",
  );
  requireThat(!t.closed, 409, t.closed ?? "Thread closed.");
  const text = opening ? row.prompt : question?.trim();
  requireThat(
    text && text.length <= LIMIT,
    400,
    "Enter a question of up to 2,000 characters.",
  );
  const model = threadModel(row);
  requireThat(model, 409, "Unknown model.");
  requireThat(
    allowance(t.turns, text, t.budget * 10000 - t.spent, model) >= 256,
    409,
    "The remaining budget cannot cover this question.",
  );
  const lease = "stream-" + crypto.randomUUID();
  const lock = await env.DB.prepare(
    "UPDATE threads SET lease=?,deadline=? WHERE id=? AND version=? AND paid IS NOT NULL AND deadline<=?",
  )
    .bind(lease, now() + 330, row.id, version, now())
    .run();
  requireThat(lock.meta.changes === 1, 409, "A reply is already in progress.");
  const job: Job = {
    id: row.id,
    model: model.id,
    lease,
    version,
    demo: t.demo,
    question: text,
  };
  try {
    await ctx.exports.Conversation.getByName(row.id).enqueue(job);
  } catch {
    await release(env, job);
    throw new Problem(503, "Could not start the answer. Please retry.");
  }
}
export async function release(env: Env, job: Job) {
  await env.DB.prepare(
    "UPDATE threads SET lease=NULL,deadline=0 WHERE id=? AND lease=?",
  )
    .bind(job.id, job.lease)
    .run();
}
export async function finish(env: Env, job: Job, sink?: Sink) {
  const { lease, version } = job;
  const row = await find(env, job.id, job.demo);
  requireThat(
    row.lease === lease && row.version === version && row.deadline > now(),
    409,
    "Request expired.",
  );
  const t = present(row);
  const model = threadModel(row);
  requireThat(model, 409, "Unknown model.");
  const turn = await answer(
    env.AI,
    t.turns,
    job.question,
    t.budget * 10000 - t.spent,
    t.demo,
    model,
    sink,
  );
  const result = await env.DB.prepare(
    "UPDATE threads SET lease=NULL,deadline=0,version=version+1,turns=?,spent=spent+? WHERE id=? AND lease=? AND version=?",
  )
    .bind(JSON.stringify([...t.turns, turn]), turn.cost, row.id, lease, version)
    .run();
  requireThat(
    result.meta.changes === 1,
    409,
    "This request expired. Refresh to see the latest reply.",
  );
}
