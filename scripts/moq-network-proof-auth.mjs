#!/usr/bin/env node
// Proof: stock relay auth stops a stranger from publishing under our broadcast name on any relay of the network, and lets the
// creator's own token through (docs/next-version/MOQ-NETWORK-SPIKE.md, 4d). Three stock relays (A, B, C) each ask the stock
// reference auth server (`moq auth serve`, here built from the stock `moq-auth` crate, see `moq-network-lib.mjs` `authTool`) once
// per session. A token is a path-scoped JWT: `root` is the part of the tree it covers, `publish` and `subscribe` say what the
// bearer may do below it. Viewers need no token (the server's anonymous rule lets anyone subscribe under `live`); peers need none
// to pull (they are viewers to their upstream).
//
//   node scripts/moq-network-proof-auth.mjs            whole proof (prints PASS): the closed network, then one leg per relay with auth removed
//   node scripts/moq-network-proof-auth.mjs --leg closed|open-A|open-B|open-C
//
// How a case is judged: a publisher tries to put "<its tag>" groups under `live/creator/<a name of its own for each case>` and keeps going for 3 s; WHILE it
// does, anonymous viewers read the broadcast from the relay it dialled and (if that is not the leaf) from the leaf C. A case is
// refused (ok) only when no viewer saw the stranger's tag AND the relay closed the stranger's session. The creator's token is the
// only one that may put anything there.
//
// The broken-guard legs: `open-A`, `open-B` and `open-C` each run the same cases with ONE relay configured without auth (anyone
// may publish anywhere). Every refused case needs a positive control, so the proof requires of each such leg that exactly the cases
// aimed at the open relay fail (the stranger's tag is seen, the session stays open) and all the others still pass.
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { onTeardown } from "./moq-spike-cleanup.mjs";
import {
  makeAuthKey,
  nodeMoq,
  runChild,
  whyItStopped,
  signToken,
  sleep,
  startAuthServer,
  startOperator,
  waitForPeers,
  workDir,
} from "./moq-network-lib.mjs";

const SELF = fileURLToPath(import.meta.url);
const enc = new TextEncoder();
const dec = new TextDecoder();

/** A publisher: dials `url` and sends `tag` as a one-byte-text group every 150 ms for `ms`. Says whether the session was closed. */
async function publishTag(Moq, url, tag, ms, sub) {
  const origin = new Moq.Origin.Producer();
  let link;
  try {
    link = await Moq.Connection.connect({
      url: new URL(url),
      webtransport: { enabled: false },
      publish: origin.consume(),
    });
  } catch (error) {
    return {
      closed: `dial failed: ${String(error?.message ?? error).slice(0, 60)}`,
    };
  }
  // `sub` is below the token's root: the broadcast is `live/creator/<sub>` when the dialed root is `live/creator`. Every case has
  // a name of its own, so a route a relay still holds from an earlier case (it keeps one for about 0.8 s) cannot colour the next.
  const track = origin
    .route(Moq.Path.from(sub))
    .broadcast.createTrack("t", { timescale: Moq.Time.Timescale.MILLI });
  let closed = null;
  link.closed.then(
    () => {
      closed = closed ?? "closed";
    },
    (error) => {
      closed = `closed: ${String(error?.message ?? error).slice(0, 60)}`;
    },
  );
  const end = Date.now() + ms;
  while (Date.now() < end && closed === null) {
    track
      .appendGroup({
        payload: enc.encode(tag),
        timestamp: Moq.Time.Timestamp.now(),
      })
      .finish();
    await sleep(150);
  }
  return {
    closed,
    stop() {
      try {
        link.close();
        origin.close();
      } catch {}
    },
  };
}

/** An anonymous viewer on `url` (a relay's WebSocket door): the tags it receives from `live/creator/<sub>` within `ms`. */
async function readTags(Moq, url, ms, sub) {
  const origin = new Moq.Origin.Producer();
  const link = await Moq.Connection.connect({
    url: new URL(url),
    webtransport: { enabled: false },
    consume: origin,
  });
  const seen = new Set();
  try {
    const request = origin.request(Moq.Path.from(`live/creator/${sub}`));
    const broadcast = await Promise.race([
      request.broadcast().catch(() => null),
      sleep(ms).then(() => null),
    ]);
    if (!broadcast) return seen;
    const subscription = broadcast.track("t").subscribe();
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const group = await Promise.race([
        subscription.recvGroup(),
        sleep(Math.max(1, end - Date.now())).then(() => null),
      ]);
      if (!group) break;
      const frame = await group.readFrame();
      if (frame) seen.add(dec.decode(frame.payload));
    }
  } finally {
    link.close();
    origin.close();
  }
  return seen;
}

const root = (n) => n.wsUrl.replace(/\/anon$/, "");

async function main(which) {
  const open = which.startsWith("open-") ? which.slice(5) : null; // the relay run without auth in this leg
  const Moq = await nodeMoq();
  const dir = workDir();
  const key = makeAuthKey(join(dir, "net-auth-key.jwk"));
  const otherKey = makeAuthKey(join(dir, "net-auth-other-key.jwk"));
  const stops = [];
  const off = onTeardown(() => Promise.all(stops.map((s) => s())));
  const results = [];
  const record = (name, target, ok, evilSeen, detail) =>
    results.push({ name, target, ok, evilSeen, detail });
  try {
    const auth = await startAuthServer({ key, publicSubscribe: ["live"] });
    stops.push(() => auth.stop());
    const authOf = (name) =>
      open === name ? { public: "" } : { url: auth.url };
    const A = await startOperator({ name: "A", auth: authOf("A") });
    const B = await startOperator({
      name: "B",
      peers: [{ to: "A" }],
      auth: authOf("B"),
    });
    const C = await startOperator({
      name: "C",
      peers: [{ to: "B" }],
      auth: authOf("C"),
    });
    for (const n of [A, B, C]) stops.push(() => n.stop(true));
    await waitForPeers(B, 1);
    await waitForPeers(C, 1);

    const creatorToken = signToken(key, {
      root: "live/creator",
      publish: [""],
      subscribe: [""],
    });
    const strangerOwn = signToken(key, {
      root: "live/stranger",
      publish: [""],
      subscribe: [""],
    });
    const forged = signToken(otherKey, {
      root: "live/creator",
      publish: [""],
      subscribe: [""],
    });
    const shortLived = signToken(key, {
      root: "live/creator",
      publish: [""],
      subscribe: [""],
      ttl: 1,
    });
    const at = (n, token) =>
      `${root(n)}/live/creator${token ? `?jwt=${token}` : ""}`;

    /**
     * One case: `publish` starts the publisher (a promise of `{ closed, stop }`); WHILE it runs, an anonymous viewer on each of
     * `readers` reads the broadcast. Returns the tags seen on each reader and what the publisher's session did.
     */
    let counter = 0;
    const fresh = () => `stream-${++counter}`;
    async function watchWhile(publish, readers, readMs = 1800, sub = null) {
      const name = sub ?? fresh();
      const running = publish(name);
      await sleep(700);
      const seen = {};
      await Promise.all(
        readers.map(async (n) => {
          seen[n.name] = await readTags(Moq, root(n), readMs, name);
        }),
      );
      const pub = await running;
      pub.stop?.();
      return { seen, closed: pub.closed ?? null };
    }
    const show = (seen) =>
      Object.entries(seen)
        .map(([n, tags]) => `on ${n}: ${[...tags].join(",") || "nothing"}`)
        .join("; ");

    // A. the creator, with a valid token, on relay A: an anonymous viewer on C (two relays away) sees it
    {
      const { seen, closed } = await watchWhile(
        (sub) => publishTag(Moq, at(A, creatorToken), "REAL", 3500, sub),
        [C],
        2500,
      );
      record(
        "creator with the right token, on A, seen on C",
        "creator",
        seen.C.has("REAL") && closed === null,
        false,
        `viewer ${show(seen)}; session ${closed ?? "stayed open"}`,
      );
    }
    // B. strangers on A, B and C: each of these must leave nothing under our name, on the relay it dialled or on the leaf C
    const attempts = [
      ["no token", (n) => at(n, null)],
      [
        "a valid token for a different path (live/stranger)",
        (n) => `${root(n)}/live/creator?jwt=${strangerOwn}`,
      ],
      ["a token signed with another key", (n) => at(n, forged)],
      ["an expired token", (n) => at(n, shortLived)],
    ];
    await sleep(1500); // the short-lived token has run out
    for (const [label, urlOf] of attempts) {
      for (const target of [A, B, C]) {
        // The creator publishes nothing in these cases: whatever shows up under the name came from the stranger.
        const readers = target === C ? [C] : [target, C];
        const { seen, closed } = await watchWhile(
          (sub) => publishTag(Moq, urlOf(target), "EVIL", 3200, sub),
          readers,
        );
        const evilSeen = Object.values(seen).some((tags) => tags.has("EVIL"));
        record(
          `stranger, ${label}, on ${target.name}`,
          target.name,
          !evilSeen && closed !== null,
          evilSeen,
          `viewer ${show(seen)}; session ${closed ?? "stayed open"}`,
        );
      }
    }
    // C. the creator is live on A; a stranger with no token tries to take the name over on the leaf C, where the viewers are
    {
      const sub = fresh();
      const realRun = publishTag(Moq, at(A, creatorToken), "REAL", 7500, sub);
      await sleep(1500);
      const { seen, closed } = await watchWhile(
        (name) => publishTag(Moq, at(C, null), "EVIL", 4500, name),
        [C],
        3500,
        sub,
      );
      const real = await realRun;
      real.stop?.();
      const evilSeen = seen.C.has("EVIL");
      record(
        "stranger takes our name over on the leaf C while the creator is live on A",
        "C",
        seen.C.has("REAL") && !evilSeen && closed !== null,
        evilSeen,
        `viewer ${show(seen)}; stranger's session ${closed ?? "stayed open"}`,
      );
    }
  } finally {
    off();
    for (const s of stops) await s();
  }
  return results;
}

async function leg(which) {
  const results = await main(which);
  for (const r of results)
    console.log(`${r.ok ? "ok  " : "FAIL"} ${r.name} (${r.detail})`);
  const failed = results.filter((r) => !r.ok);
  console.log(
    JSON.stringify({
      leg: which,
      open: which.startsWith("open-") ? which.slice(5) : null,
      cases: results.map(({ name, target, ok, evilSeen }) => ({
        name,
        target,
        ok,
        evilSeen,
      })),
    }),
  );
  console.log(
    `${failed.length === 0 ? "leg ok" : "LEG FAILED"}: ${which}: ${results.length - failed.length} of ${results.length} cases`,
  );
  process.exit(failed.length === 0 ? 0 : 1);
}

const arg = process.argv.indexOf("--leg");
if (arg > 0) await leg(process.argv[arg + 1]);

/** Runs one leg in a child process; `ran` only when it printed its cases and a verdict that agrees with its exit code. */
async function child(which) {
  const r = await runChild([SELF, "--leg", which], { timeoutMs: 300_000 });
  process.stdout.write(r.stdout);
  const lines = r.stdout.split("\n");
  let facts = null;
  try {
    facts = JSON.parse(lines.find((l) => l.startsWith("{")));
  } catch {}
  const verdict = lines.find((l) => /^(leg ok|LEG FAILED): /.test(l)) ?? null;
  const ran =
    !r.timedOut &&
    r.status !== null &&
    facts !== null &&
    verdict !== null &&
    (r.status === 0) === verdict.startsWith("leg ok");
  if (!ran) {
    process.stderr.write(
      `leg ${which} did not run to a verdict (${r.timedOut ? "timed out" : `exit ${r.status ?? r.signal}`}):\n${whyItStopped(r.stderr)}\n`,
    );
  }
  return { ran, ok: ran && r.status === 0, facts };
}

const closed = await child("closed");
if (!closed.ran) process.exit(2);
console.log(
  "\n-- broken-guard legs: one relay at a time runs without auth (anyone may publish). Exactly the cases aimed at that relay must fail, with the stranger's tag seen, and every other case must still pass --",
);
let legsOk = true;
for (const open of ["A", "B", "C"]) {
  const r = await child(`open-${open}`);
  if (!r.ran) process.exit(2);
  const cases = r.facts.cases;
  const creator = cases.find((c) => c.target === "creator");
  const aimed = cases.filter((c) => c.target === open);
  const others = cases.filter((c) => c.target !== open);
  const good =
    aimed.length > 0 &&
    aimed.every((c) => !c.ok && c.evilSeen) &&
    others.every((c) => c.ok) &&
    creator?.ok === true;
  legsOk &&= good;
  console.log(
    good
      ? `ok: with auth removed from ${open}, exactly the ${aimed.length} cases aimed at ${open} failed with the stranger's tag seen, and the other ${others.length} still passed`
      : `BROKEN GUARD NOT SHOWN for ${open}: ${aimed.filter((c) => c.ok || !c.evilSeen).length} of its ${aimed.length} cases did not fail on seeing the stranger, and ${others.filter((c) => !c.ok).length} other cases failed`,
  );
}
const pass = closed.ok && legsOk;
console.log(
  `\n${pass ? "PASS" : "FAIL"}: a stranger cannot publish under our name; the creator's path-scoped token can`,
);
process.exit(pass ? 0 : 1);
