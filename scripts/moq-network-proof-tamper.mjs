#!/usr/bin/env node
// Proof: a relay that changes what it carries is caught by the viewer's own check, and the viewer can still play from the other
// path (docs/next-version/MOQ-NETWORK-SPIKE.md, 4b). Runs in Node, with the REAL `LiveSession` (packages/creaton-core live-session.ts:
// the head's signature and chain, and every piece's length and hash against the head) over a stock relay network.
//
//   node scripts/moq-network-proof-tamper.mjs            both legs; prints PASS only if the checks hold AND the broken guard fails
//   node scripts/moq-network-proof-tamper.mjs --leg honest|attack|attack-fallback|replay-head     one leg, exit 1 if it fails
//   SPIKE_BREAK=hash|chain node --import ./scripts/moq-network-break.mjs scripts/moq-network-proof-tamper.mjs --leg attack
//
// What is real: the creator's signing and piece naming (`MadeUpLive`: made-up bytes, the real heads), the viewer's checks
// (`LiveSession`), the relays (stock moq-relay 0.22.2 as three operators, A and C and a fourth, M, the tamperer's). What is a
// stand-in: the tamperer. A stock relay does not alter bytes, so "a relay that tampers" is a small agent that reads the live
// from A, changes it, and publishes it into M, a stock relay that C trusts as its only upstream; to C and to the viewer it is
// exactly an upstream relay that serves other bytes. The viewer and the publisher connect over the WebSocket door (Node has no
// WebTransport); the relay-to-relay links are QUIC.
import { fileURLToPath } from "node:url";
import { onTeardown } from "./moq-spike-cleanup.mjs";
import {
  createLive,
  openReader,
  run,
  watchOverMoq,
} from "./moq-network-live.mjs";
import {
  runChild,
  startOperator,
  waitForPeers,
  whyItStopped,
} from "./moq-network-lib.mjs";

const SELF = fileURLToPath(import.meta.url);
const root = new URL("../packages/creaton-core/src/storage/", import.meta.url);
const { MadeUpLive } = await import(new URL("live-testing.mjs", root));
const { LiveSession } = await import(new URL("live-session.ts", root));
const { hashOf } = await import(new URL("video-list.ts", root));

const dec = new TextDecoder();
const PIECES = 8;

/** The tamperer: reads `name` from `from`, changes some groups, and publishes the result into `into` under the same name. */
async function startTamperer({
  from,
  into,
  name,
  live,
  flipPiece,
  dropPiece,
  replayPiece,
  replayHeadAfter,
}) {
  const { nodeMoq } = await import("./moq-network-lib.mjs");
  const Moq = await nodeMoq();
  const origin = new Moq.Origin.Producer();
  const link = await Moq.Connection.connect({
    url: new URL(into),
    webtransport: { enabled: false },
    publish: origin.consume(),
  });
  const out = origin.route(Moq.Path.from(name)).broadcast;
  const tracks = {
    head: out.createTrack("head", { timescale: Moq.Time.Timescale.MILLI }),
    file: out.createTrack("file", { timescale: Moq.Time.Timescale.MILLI }),
    init: out.createTrack("init", { timescale: Moq.Time.Timescale.MILLI }),
  };
  // A track's timestamps may not go backwards, and two groups sent in the same millisecond must not tie: each is at least 1 ms later.
  const last = { head: 0, file: 0, init: 0 };
  const send = (track, frames) => {
    last[track] = Math.max(Math.round(performance.now()), last[track] + 1);
    const now = Moq.Time.Timestamp.fromMillis(last[track]);
    const g = tracks[track].appendGroup({ payload: frames[0], timestamp: now });
    for (const f of frames.slice(1))
      g.writeFrame({ payload: f, timestamp: now });
    g.finish();
  };
  const hashOfPiece = (n) => live.pieces[n - 1]?.parts[0].hash;
  const done = {
    flipped: 0,
    dropped: 0,
    replayed: 0,
    oldHeads: 0,
    replayedHeadId: null,
    errors: [],
  };
  const heads = [];
  const reader = await openReader(from, name, (track, frames) => {
    try {
      relay(track, frames);
    } catch (error) {
      done.errors.push(String(error?.message ?? error));
    }
  });
  function relay(track, frames) {
    if (track === "head") {
      heads.push(frames[0].slice()); // a copy: a group handed to `send` may not be read again
      send("head", [frames[0]]);
      if (replayHeadAfter && heads.length === replayHeadAfter) {
        send("head", [heads[1].slice()]); // an old head, sent again after the live has moved on
        done.oldHeads += 1;
        done.replayedHeadId = JSON.parse(dec.decode(heads[1])).id;
      }
      return;
    }
    if (track === "init") {
      send("init", frames);
      return;
    }
    const claimed = dec.decode(frames[0]);
    let bytes = frames[1];
    if (claimed === hashOfPiece(flipPiece)) {
      bytes = bytes.slice();
      bytes[Math.floor(bytes.length / 2)] ^= 0xff; // one byte flipped, the name left alone
      done.flipped += 1;
    } else if (claimed === hashOfPiece(dropPiece)) {
      done.dropped += 1;
      return; // not forwarded at all
    } else if (claimed === hashOfPiece(replayPiece)) {
      bytes = live.files.get(hashOfPiece(2)).slice(); // an old piece sent in place of this one, under this one's name
      done.replayed += 1;
    }
    send("file", [frames[0], bytes]);
  }
  return {
    done,
    close() {
      reader.close();
      link.close();
      origin.close();
    },
  };
}

/** One leg. Returns `{ ok, facts }`; `ok` is whether every claim of the leg held. */
async function leg(which) {
  const live = new MadeUpLive({
    session: `net-proof-${which}-0001`.slice(0, 40),
  });
  const name = `live/${live.session}`;
  const nodes = [];
  const off = onTeardown(() => Promise.all(nodes.map((n) => n.stop(true))));
  try {
    const attack = which !== "honest";
    let viewUrl;
    let publishUrl;
    let tamperer = null;
    if (!attack) {
      // A <- B <- C, all honest; the viewer is on C, two relay hops from the creator.
      const A = await startOperator({ name: "A" });
      const B = await startOperator({ name: "B", peers: [{ to: "A" }] });
      const C = await startOperator({ name: "C", peers: [{ to: "B" }] });
      nodes.push(A, B, C);
      await waitForPeers(B, 1);
      await waitForPeers(C, 1);
      publishUrl = A.wsUrl;
      viewUrl = C.wsUrl;
    } else {
      // The creator publishes into A. M is a relay a stranger runs; C's only upstream is M. The tamperer feeds M from A.
      const A = await startOperator({ name: "A" });
      const M = await startOperator({ name: "D" }); // "D" is the tamperer's address
      const C = await startOperator({ name: "C", peers: [{ to: "D" }] });
      nodes.push(A, M, C);
      await waitForPeers(C, 1);
      publishUrl = A.wsUrl;
      viewUrl = C.wsUrl;
      tamperer = { from: A.wsUrl, into: M.wsUrl };
    }
    const created = await createLive({
      url: publishUrl,
      name,
      live,
      pieces: PIECES,
    });
    let tamp = null;
    if (tamperer) {
      // The tamperer knows the creator's piece names (made-up bytes depend only on the number), so it can pick which to touch.
      const preview = new MadeUpLive({ session: live.session });
      for (let n = 1; n <= PIECES; n++) preview.closePiece();
      const has = (what) =>
        which === "attack" || which === "attack-fallback" || which === what;
      tamp = await startTamperer({
        ...tamperer,
        name,
        live: preview,
        flipPiece: has("flip") ? 3 : 0,
        dropPiece: has("drop") ? 4 : 0,
        replayPiece: has("replay-piece") ? 6 : 0,
        replayHeadAfter: which === "replay-head" ? 6 : 0,
      });
    }
    const fallback =
      which === "attack-fallback" ||
      ((which === "flip" || which === "drop" || which === "replay-piece") &&
        !process.env.SPIKE_NO_FALLBACK);
    const viewer = await watchOverMoq({
      url: viewUrl,
      name,
      live,
      hosts: fallback ? ["moq", "http"] : ["moq"],
      httpFiles: fallback ? live.files : null,
      LiveSession,
    });
    await created.play();
    await run(viewer, 4000);
    const counts = { ...viewer.session.counts };
    const taken = viewer.taken;
    const wrong = taken.filter(
      (p) => hashOf(p.parts[0]) !== live.pieces[p.number - 1]?.parts[0].hash,
    );
    const facts = {
      leg: which,
      piecesSent: PIECES,
      taken: taken.map((p) => p.number),
      tamperedPiecesTaken: wrong.map((p) => p.number),
      counts,
      status: viewer.session.status(),
      readerFailures: viewer.reader.failed.length,
      lastHeadRefusal: viewer.session.lastHeadRefusal,
      headsSeenByViewer: viewer.heads.length,
      resyncs: viewer.resyncs,
      tamperer: tamp?.done ?? null,
    };
    // What the session answered to the head that was sent again (the old head, `tamperer.replayedHeadId`), in the order it came.
    const replayedId = facts.tamperer?.replayedHeadId ?? null;
    facts.replayedHeadOutcomes = replayedId
      ? viewer.outcomes
          .filter((o) => o.id === replayedId)
          .map(({ seq, accepted, reason, headAfter }) => ({
            seq,
            accepted,
            reason: reason ?? null,
            heldAfter: headAfter === replayedId ? "the replayed head" : "other",
          }))
      : null;
    viewer.close();
    created.pub.close();
    tamp?.close();
    const allEight = [1, 2, 3, 4, 5, 6, 7, 8].every((n) =>
      taken.some((p) => p.number === n),
    );
    let ok;
    let why;
    if (which === "honest") {
      ok =
        taken.length >= PIECES - 1 &&
        wrong.length === 0 &&
        counts.refused === 0 &&
        counts.headsRefused === 0;
      why = "every piece through two relays matched its head, nothing refused";
    } else if (which === "attack") {
      // Every attack at once, with the relay as the only source: nothing wrong is shown, and the viewer says it refused.
      ok =
        wrong.length === 0 &&
        counts.refused >= 1 &&
        !taken.some((p) => p.number === 3);
      why =
        "no piece that differs from the creator's was handed to the player, and the viewer counted its refusal";
    } else if (which === "attack-fallback") {
      ok = wrong.length === 0 && counts.refused >= 1 && allEight;
      why =
        "with the HTTP path as a second source every piece came through right, and the tampered one was refused";
    } else if (which === "flip") {
      ok =
        wrong.length === 0 &&
        counts.refused >= 1 &&
        allEight &&
        facts.tamperer.flipped === 1;
      why =
        "a piece with one byte flipped was refused by its hash; the viewer fetched it from the HTTP path instead";
    } else if (which === "drop") {
      ok =
        wrong.length === 0 &&
        counts.refused === 0 &&
        allEight &&
        facts.tamperer.dropped === 1;
      why =
        "a piece the relay never forwarded was fetched from the HTTP path after a short wait; nothing wrong was shown";
    } else if (which === "replay-piece") {
      ok =
        wrong.length === 0 &&
        counts.refused >= 1 &&
        allEight &&
        facts.tamperer.replayed === 1;
      why =
        "an old piece sent under a new piece's name was refused by its hash";
    } else {
      // The head that was sent again must be the one that was refused ("old": its number is not newer than the held head's; or
      // "changed"), and the viewer must not hold it afterwards. A refusal of some other head (a head lost on the way makes the
      // next one "skipped") does not count.
      const answers = viewer.outcomes.filter((o) => o.id === replayedId);
      const last = answers.at(-1);
      const refusedReplay =
        replayedId !== null &&
        last !== undefined &&
        !last.accepted &&
        (last.reason === "old" || last.reason === "changed") &&
        last.headAfter !== replayedId;
      facts.replayedHeadRefusedByChain = refusedReplay;
      ok =
        refusedReplay &&
        facts.tamperer.oldHeads === 1 &&
        wrong.length === 0 &&
        taken.length >= 6;
      why =
        "the old head that was sent again was refused by the chain check (reason old), it never became the viewer's head, no wrong piece was shown, and the viewer carried on";
    }
    return { ok, why, facts };
  } finally {
    off();
    for (const n of nodes) await n.stop(true);
  }
}

const arg = process.argv.indexOf("--leg");
if (arg > 0) {
  const which = process.argv[arg + 1];
  const r = await leg(which);
  console.log(JSON.stringify(r.facts));
  const broken = process.env.SPIKE_BREAK
    ? ` [guard broken: ${process.env.SPIKE_BREAK}, took effect: ${globalThis.__guardBroken}]`
    : "";
  console.log(`${r.ok ? "leg ok" : "LEG FAILED"}: ${which}: ${r.why}${broken}`);
  process.exit(r.ok ? 0 : 1);
}

// The whole proof: each leg in a process of its own; then the same attack legs with the guard taken out.
/**
 * Runs one leg in a child process and reads what it printed. `ran` is true only when the leg got as far as its verdict: it
 * printed its facts line and a `leg ok` / `LEG FAILED` line that agrees with its exit code. A relay that would not start, a
 * hook that did not find the guard, a crash or a timeout leave `ran` false; that is never counted as a leg that failed on purpose.
 */
async function child(which, breakWhat) {
  const r = await runChild(
    [
      ...(breakWhat
        ? [
            "--import",
            fileURLToPath(new URL("moq-network-break.mjs", import.meta.url)),
          ]
        : []),
      SELF,
      "--leg",
      which,
    ],
    {
      env: { ...process.env, ...(breakWhat ? { SPIKE_BREAK: breakWhat } : {}) },
      timeoutMs: 120_000,
    },
  );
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
      `leg ${which}${breakWhat ? ` (guard broken: ${breakWhat})` : ""} did not run to a verdict (${r.timedOut ? "timed out" : `exit ${r.status ?? r.signal}`}):\n${whyItStopped(r.stderr)}\n`,
    );
  }
  return {
    ran,
    ok: ran && r.status === 0,
    facts,
    tookEffect: /took effect: true/.test(verdict ?? ""),
  };
}

// What a leg with one guard removed must show, besides failing: the symptom of exactly that guard going missing.
const SYMPTOM = {
  hash: (f) => f.tamperedPiecesTaken.length > 0,
  chain: (f) =>
    f.counts.headsRefused === 0 &&
    f.tamperer.oldHeads === 1 &&
    (f.replayedHeadOutcomes?.length ?? 0) >= 2 &&
    f.replayedHeadOutcomes.every((o) => o.accepted),
};

let allOk = true;
for (const which of [
  "honest",
  "flip",
  "drop",
  "replay-piece",
  "replay-head",
  "attack",
  "attack-fallback",
]) {
  const r = await child(which, null);
  if (!r.ran) process.exit(2);
  allOk &&= r.ok;
}
console.log(
  "\n-- broken-guard legs: the same attacks with one guard removed from the real code; each must FAIL, and show that guard's own symptom --",
);
const brokenFailed = [];
for (const [which, what] of [
  ["attack", "hash"],
  ["replay-head", "chain"],
]) {
  const r = await child(which, what);
  if (!r.ran || !r.tookEffect) {
    console.log(
      `leg ${which} with the ${what} guard removed did not run, or the guard was not found: the proof cannot say anything`,
    );
    process.exit(2);
  }
  const symptom = !r.ok && SYMPTOM[what](r.facts);
  brokenFailed.push(symptom);
  console.log(
    r.ok
      ? `BROKEN GUARD NOT DETECTED: ${what}`
      : symptom
        ? `ok: with the ${what} guard removed the ${which} leg fails for that reason (${what === "hash" ? "a tampered piece was taken" : "the old head was taken and nothing was refused"}), so the proof can fail`
        : `BROKEN GUARD FAILED FOR ANOTHER REASON: ${what}`,
  );
}
const pass = allOk && brokenFailed.every(Boolean);
console.log(
  `\n${pass ? "PASS" : "FAIL"}: tampering relay (flip, drop, replay old piece, replay old head)`,
);
process.exit(pass ? 0 : 1);
