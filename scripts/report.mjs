// Private, read-only. Aggregate inside D1 so no transcript, handle, account,
// IP, checkout ID or payment details are downloaded by this report.
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const hour = 3600;
export function queries(since) {
  if (!Number.isSafeInteger(since) || since < 0 || since % hour)
    throw Error("Expected a UTC hour.");
  return {
    activity: `SELECT event, detail, sum(hits) AS hits, datetime(max(last_seen),'unixepoch') AS last_utc
      FROM activity WHERE hour>=${since} GROUP BY event,detail ORDER BY event,detail`,
    funded: `SELECT count(*) AS threads,
      count(DISTINCT CASE WHEN sponsor NOT LIKE 'browser-%' THEN sponsor END) AS signed_in_sponsors,
      count(DISTINCT CASE WHEN sponsor LIKE 'browser-%' THEN sponsor END) AS signed_out_browsers,
      count(DISTINCT guest) AS invited_accounts,
      count(CASE WHEN funding='credit' THEN 1 END) AS from_credit,
      count(CASE WHEN version>0 THEN 1 END) AS answered,
      count(CASE WHEN version>1 THEN 1 END) AS continued,
      coalesce(sum(CASE WHEN funding='card' THEN total ELSE 0 END),0) AS card_cents,
      coalesce(sum(CASE WHEN funding='credit' THEN total ELSE 0 END),0) AS credit_spent_cents
      FROM threads WHERE demo=0 AND paid>=${since}`,
    topups: `SELECT count(*) AS purchases, count(DISTINCT sponsor) AS accounts,
      coalesce(sum(total),0) AS card_cents, coalesce(sum(credits),0) AS credit_added_cents
      FROM deposits WHERE demo=0 AND paid>=${since}`,
    // Include replies on older archives. key=0 is the sponsor's opening.
    answers: `SELECT count(*) AS completed,
      count(CASE WHEN turn.key>0 THEN 1 END) AS followups,
      count(DISTINCT CASE WHEN turn.key>0 THEN guest END) AS replying_accounts,
      count(DISTINCT CASE WHEN turn.key>0 THEN t.id END) AS threads_with_followups,
      coalesce(sum(json_extract(turn.value,'$.cost')),0) AS ai_microdollars
      FROM threads AS t, json_each(t.turns) AS turn
      WHERE demo=0 AND paid IS NOT NULL AND json_extract(turn.value,'$.time')>=${since}`,
    unresolved_now: `SELECT
      count(CASE WHEN version=0 AND paid<=unixepoch()-600 AND deadline<=unixepoch() THEN 1 END) AS unanswered_over_10m,
      count(CASE WHEN lease IS NOT NULL AND deadline<=unixepoch() THEN 1 END) AS expired_leases,
      count(CASE WHEN deadline>unixepoch() THEN 1 END) AS in_progress
      FROM threads WHERE demo=0 AND paid IS NOT NULL`,
  };
}

function cf(args) {
  const out = execFileSync(
    fileURLToPath(new URL("../node_modules/.bin/cf", import.meta.url)),
    args,
    {
      timeout: 45000,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  return JSON.parse(out);
}

function runtime(since) {
  const query = {
    queryId: "ask-in-public-health",
    view: "calculations",
    ignoreSeries: true,
    parameters: {
      datasets: ["cloudflare-workers"],
      filters: [
        {
          key: "$workers.scriptName",
          operation: "eq",
          type: "string",
          value: process.env.WORKER_NAME || "ask-in-public",
        },
      ],
      calculations: [{ operator: "count" }],
      groupBys: [{ type: "string", value: "$workers.outcome" }],
    },
    timeframe: { from: since * 1000, to: Date.now() },
    limit: 25,
  };
  const result = cf([
    "o11y",
    "telemetry",
    "query",
    "--body",
    JSON.stringify(query),
  ]);
  return Object.fromEntries(
    result.calculations[0].aggregates.map((row) => [row.groupKey, row.value]),
  );
}

function main() {
  let db = process.env.D1_DATABASE_ID;
  if (!db) {
    try {
      const config = JSON.parse(
        readFileSync(
          new URL(
            "../.cloudflare/output/v1/workers/default/worker.config.json",
            import.meta.url,
          ),
          "utf8",
        ),
      );
      if (
        config.name === (process.env.WORKER_NAME || "ask-in-public") &&
        config.env.PUBLIC_PREVIEW.value === "0"
      )
        db = config.env.DB.id;
    } catch {
      /* A fresh checkout needs an explicit database ID. */
    }
  }
  if (!db || !/^[a-f0-9-]{36}$/i.test(db))
    throw Error("Set D1_DATABASE_ID to the production D1 UUID.");
  const until = Math.floor(Date.now() / 1000);
  const arg = process.argv[2] ?? "168";
  const since = /^\d{4}-\d\d-\d\dT\d\d:00:00Z$/.test(arg)
    ? Date.parse(arg) / 1000
    : Math.floor(until / hour) * hour - Number(arg) * hour;
  if (
    !Number.isSafeInteger(since) ||
    since >= until ||
    since < until - 841 * hour ||
    since % hour
  )
    throw Error("Choose up to 840 hours or an ISO start hour in UTC.");
  const sql = queries(since);
  let rows;
  try {
    rows = cf([
      "d1",
      "query",
      db,
      "--batch",
      JSON.stringify(Object.values(sql).map((sql) => ({ sql }))),
    ]);
  } catch {
    throw Error(
      "Could not read production usage. Check Cloudflare access, database ID and migrations.",
    );
  }
  if (
    rows.length !== Object.keys(sql).length ||
    rows.some((r) => !r.success || !Array.isArray(r.results))
  )
    throw Error("Incomplete report. Do not treat missing data as zero.");
  const result = {
    since_utc: new Date(since * 1000).toISOString(),
    through_utc: new Date(until * 1000).toISOString(),
    ...Object.fromEntries(
      Object.keys(sql).map((key, i) => [
        key,
        key === "activity" ? rows[i].results : rows[i].results[0],
      ]),
    ),
  };
  const runtimeStart = Math.max(since, until - 24 * hour);
  try {
    result.worker_outcomes = {
      since_utc: new Date(runtimeStart * 1000).toISOString(),
      counts: runtime(runtimeStart),
    };
    if (!Object.keys(result.worker_outcomes.counts).length) throw Error();
  } catch {
    result.worker_outcomes = "Unavailable or no data. Check Workers Logs.";
  }
  console.log(JSON.stringify(result, null, 2));
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  main();
