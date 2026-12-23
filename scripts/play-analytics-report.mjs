#!/usr/bin/env node
/**
 * Minimal Play analytics report. Reads the anonymous `play_analytics` table through `psql` (DATABASE_URL from env or
 * .env) and prints only the metrics that decide the next Play step: funnel visitors, D1/D7, clips, item purchase and
 * creator activation. No dashboard, no PII.
 *
 * Usage: node scripts/play-analytics-report.mjs   (or `just analytics-report`)
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

function databaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  try {
    const env = readFileSync(new URL("../.env", import.meta.url), "utf8");
    const line = env
      .split(/\r?\n/)
      .find((row) => row.startsWith("DATABASE_URL="));
    if (line)
      return line
        .slice("DATABASE_URL=".length)
        .trim()
        .replace(/^['"]|['"]$/g, "");
  } catch {
    // fall through to the message below
  }
  return null;
}

const url = databaseUrl();
if (!url) {
  console.error("play-analytics-report: set DATABASE_URL (or add it to .env)");
  process.exit(1);
}
function query(sql) {
  const result = spawnSync("psql", [url, "-X", "-At", "-c", sql], {
    encoding: "utf8",
  });
  if (result.status !== 0) {
    console.error(
      `play-analytics-report: psql failed: ${(result.stderr || result.stdout).trim().slice(0, 400)}`,
    );
    process.exit(1);
  }
  const text = result.stdout.trim();
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}
const num = (value) => Number(value ?? 0);
const pct = (part, whole) =>
  whole > 0 ? `${Math.round((part / whole) * 100)}%` : "—";

const totals = query(`SELECT json_build_object(
  'events', count(*),
  'visitors', count(DISTINCT visitor),
  'sessions', count(DISTINCT session),
  'game_opens', count(*) FILTER (WHERE event = 'game_open'),
  'play_starts', count(*) FILTER (WHERE event = 'play_start'),
  'clip_opens', count(*) FILTER (WHERE event = 'clip_open'),
  'clip_shares', count(*) FILTER (WHERE event = 'clip_share'),
  'share_clicks', count(*) FILTER (WHERE event = 'share_click'),
  'shelf_views', count(*) FILTER (WHERE event = 'item_shelf_view'),
  'buy_starts', count(*) FILTER (WHERE event = 'buy_started'),
  'buy_confirms', count(*) FILTER (WHERE event = 'buy_confirmed'),
  'publishes', count(*) FILTER (WHERE event = 'publish_succeeded')
)::text FROM play_analytics;`);

const funnel = query(`SELECT json_build_object(
  'visited', count(DISTINCT visitor) FILTER (WHERE event = 'visit'),
  'opened_game', count(DISTINCT visitor) FILTER (WHERE event = 'game_open'),
  'played', count(DISTINCT visitor) FILTER (WHERE event = 'play_start'),
  'shared_clip', count(DISTINCT visitor) FILTER (WHERE event = 'clip_share'),
  'bought', count(DISTINCT visitor) FILTER (WHERE event = 'buy_confirmed'),
  'published', count(DISTINCT visitor) FILTER (WHERE event = 'publish_succeeded')
)::text FROM play_analytics;`);

const retention = query(`WITH firsts AS (
  SELECT visitor, min(created_at) AS first_at FROM play_analytics GROUP BY visitor
), days AS (
  SELECT a.visitor, (a.created_at::date - f.first_at::date) AS day
  FROM play_analytics a JOIN firsts f USING (visitor)
)
SELECT json_build_object(
  'visitors', count(DISTINCT visitor),
  'd1', count(DISTINCT visitor) FILTER (WHERE day = 1),
  'd7', count(DISTINCT visitor) FILTER (WHERE day >= 7)
)::text FROM days;`);

const games =
  query(`SELECT coalesce(json_agg(row_to_json(g)), '[]')::text FROM (
  SELECT game_id,
    count(*) FILTER (WHERE event = 'game_open') AS opens,
    count(*) FILTER (WHERE event = 'play_start') AS plays,
    count(*) FILTER (WHERE event = 'clip_open') AS clip_opens,
    count(*) FILTER (WHERE event = 'clip_share') AS clips
  FROM play_analytics WHERE game_id IS NOT NULL
  GROUP BY game_id ORDER BY count(*) DESC LIMIT 15
) g;`);

const v = num(funnel.visited);
console.log("Play analytics — anonymous, first-party\n");
console.log(
  `events ${num(totals.events)} · visitors ${num(totals.visitors)} · sessions ${num(totals.sessions)}\n`,
);
console.log("Funnel (distinct visitors)");
console.log(`  visited        ${num(funnel.visited)}`);
console.log(
  `  opened game    ${num(funnel.opened_game)}  (${pct(num(funnel.opened_game), v)})`,
);
console.log(
  `  played         ${num(funnel.played)}  (${pct(num(funnel.played), v)})`,
);
console.log(
  `  shared clip    ${num(funnel.shared_clip)}  (${pct(num(funnel.shared_clip), v)})`,
);
console.log(
  `  bought         ${num(funnel.bought)}  (${pct(num(funnel.bought), v)})`,
);
console.log(
  `  published game ${num(funnel.published)}  (${pct(num(funnel.published), v)})`,
);
console.log("\nRetention");
console.log(
  `  visitors ${num(retention.visitors)} · D1 ${num(retention.d1)} (${pct(num(retention.d1), num(retention.visitors))}) · D7 ${num(retention.d7)} (${pct(num(retention.d7), num(retention.visitors))})`,
);
console.log("\nEvents");
console.log(
  `  game_open ${num(totals.game_opens)} · play_start ${num(totals.play_starts)} · clip_open ${num(totals.clip_opens)} · clip_share ${num(totals.clip_shares)} · share_click ${num(totals.share_clicks)}`,
);
console.log(
  `  item_shelf_view ${num(totals.shelf_views)} · buy_started ${num(totals.buy_starts)} · buy_confirmed ${num(totals.buy_confirms)} · publish_succeeded ${num(totals.publishes)}`,
);
if (Array.isArray(games) && games.length > 0) {
  console.log("\nBy game");
  for (const game of games) {
    console.log(
      `  ${String(game.game_id).slice(0, 28)}  opens ${num(game.opens)} · plays ${num(game.plays)} · clip opens ${num(game.clip_opens)} · clips ${num(game.clips)}`,
    );
  }
}
