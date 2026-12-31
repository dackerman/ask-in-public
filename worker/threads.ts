import { modelById, defaultModel } from "../shared/models.ts";
import { LIMIT, type Thread, type Turn } from "../shared/thread.ts";
import { allowance, answer } from "./model.ts";
import { Problem, requireThat, now } from "./lib.ts";
type Row = Omit<Thread, "turns" | "busy" | "canReply" | "closed" | "demo"> & {
  created: number;
  guest: string;
  demo: number;
  turns: string;
  version: number;
  deadline: number;
  checkout: string | null;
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
  if (new TextEncoder().encode(row.turns).length > 160000)
    return "This thread has reached its context limit.";
  if (allowance(turns, "", row.budget * 10000 - row.spent, model) < 256)
    return "The remaining budget cannot cover another turn with the full transcript.";
  return null;
}
export function present(row: Row, uid?: string): Thread {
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
    total,
    paid,
    spent,
    turns,
    busy: deadline > now(),
    canReply: uid === row.guest,
    closed: closed(row, turns),
    demo: Boolean(row.demo),
  };
}

export async function append(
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
  const lease = crypto.randomUUID();
  const lock = await env.DB.prepare(
    "UPDATE threads SET lease=?,deadline=? WHERE id=? AND version=? AND paid IS NOT NULL AND deadline<=?",
  )
    .bind(lease, now() + 120, row.id, version, now())
    .run();
  requireThat(lock.meta.changes === 1, 409, "A reply is already in progress.");
  try {
    const turn = await answer(
      env.AI,
      t.turns,
      text,
      t.budget * 10000 - t.spent,
      t.demo,
      model,
    );
    const result = await env.DB.prepare(
      "UPDATE threads SET lease=NULL,deadline=0,version=version+1,turns=?,spent=spent+? WHERE id=? AND lease=? AND version=?",
    )
      .bind(
        JSON.stringify([...t.turns, turn]),
        turn.cost,
        row.id,
        lease,
        version,
      )
      .run();
    requireThat(
      result.meta.changes === 1,
      409,
      "This request expired. Refresh to see the latest reply.",
    );
  } catch (err) {
    await env.DB.prepare(
      "UPDATE threads SET lease=NULL,deadline=0 WHERE id=? AND lease=?",
    )
      .bind(row.id, lease)
      .run();
    if (err instanceof Problem) throw err;
    console.error({ event: "generation_failed", id: row.id });
    throw new Problem(
      502,
      "The answer could not be saved. Check the thread before retrying.",
    );
  }
}
