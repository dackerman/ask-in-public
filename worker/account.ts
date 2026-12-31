// A ledger, not a mutable balance. Execute this same expression inside the
// allocation INSERT so concurrent requests cannot both use the last credit.
export const available = `(
  COALESCE((SELECT SUM(credits) FROM deposits WHERE sponsor=? AND demo=? AND paid IS NOT NULL),0)
  - COALESCE((SELECT SUM(total) FROM threads WHERE sponsor=? AND demo=? AND funding='credit' AND paid IS NOT NULL),0)
)`;
export function balanceParams(uid: string, demo: boolean) {
  return [uid, Number(demo), uid, Number(demo)];
}
export async function balance(env: Env, uid: string, demo: boolean) {
  const row = await env.DB.prepare("SELECT " + available + " AS cents")
    .bind(...balanceParams(uid, demo))
    .first<{ cents: number }>();
  return row!.cents;
}
export async function account(
  env: Env,
  demo: boolean,
  uid?: string,
  browser?: string,
) {
  const [threads, deposits, credit] = await Promise.all([
    env.DB.prepare(
      `SELECT id,prompt,handle,paid,model,budget,spent,total,funding FROM threads
      WHERE sponsor IN (?,?) AND demo=? AND paid IS NOT NULL ORDER BY paid DESC`,
    )
      .bind(uid ?? null, browser ?? null, Number(demo))
      .all(),
    env.DB.prepare(
      "SELECT id,paid,credits,total FROM deposits WHERE sponsor=? AND demo=? AND paid IS NOT NULL ORDER BY paid DESC",
    )
      .bind(uid ?? null, Number(demo))
      .all(),
    uid ? balance(env, uid, demo) : 0,
  ]);
  return Response.json({
    threads: threads.results,
    deposits: deposits.results,
    balance: credit,
  });
}
