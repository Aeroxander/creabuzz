#!/usr/bin/env node
// Proof: a backers-only (sealed) live goes through a chain of three independent stock relays unchanged, a backer opens it at the
// far end, and someone without a key gets a calm lock (docs/next-version/MOQ-NETWORK-SPIKE.md, 4c). Runs in Node with the REAL
// sealer (`SealedMadeUpLive` / `LiveSealer`, packages/creaton-core live-access.ts, with `LiveKeyring` and a key desk) and the
// real viewer (`LiveSession`). The pieces are made-up video bytes in real MP4 fragment boxes (as in the repository's own sealed
// tests), not camera video: what is proved is that the relays carry a sealed piece untouched and the viewer's own opener works
// on what arrives, not anything about video quality. The publisher and the viewers use the relays' WebSocket door (Node has no
// WebTransport); the relay-to-relay links (A to B to C) are QUIC.
//
//   node scripts/moq-network-proof-sealed.mjs           whole proof (prints PASS), including the broken-guard leg
//   node scripts/moq-network-proof-sealed.mjs --leg main
//   SPIKE_BREAK=seal node --import ./scripts/moq-network-break.mjs scripts/moq-network-proof-sealed.mjs --leg main
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { onTeardown } from "./moq-spike-cleanup.mjs";
import { createLive, run, watchOverMoq } from "./moq-network-live.mjs";
import {
  runChild,
  startOperator,
  waitForPeers,
  whyItStopped,
} from "./moq-network-lib.mjs";

const SELF = fileURLToPath(import.meta.url);
const root = new URL("../packages/creaton-core/src/storage/", import.meta.url);
const { SealedMadeUpLive, MadeUpKeys, neverWait } = await import(
  new URL("live-sealed-testing.mjs", root)
);
const { HandDesk } = await import(new URL("key-desk.ts", root));
const { LiveKeyring } = await import(new URL("live-keyring.ts", root));
const { LiveSession } = await import(new URL("live-session.ts", root));
const { hashOf } = await import(new URL("video-list.ts", root));

const PIECES = 6;
const sha = (b) => createHash("sha256").update(b).digest("hex");

function viewerOf(live, desk, url, name) {
  const ring = new LiveKeyring(desk, { now: Date.now, wait: neverWait });
  return watchOverMoq({ url, name, live, opener: ring, LiveSession });
}

async function main() {
  const live = await SealedMadeUpLive.begin({ keys: new MadeUpKeys([1]) });
  const name = `live/${live.session}`;
  const nodes = [];
  const off = onTeardown(() => Promise.all(nodes.map((n) => n.stop(true))));
  try {
    const A = await startOperator({ name: "A" });
    const B = await startOperator({ name: "B", peers: [{ to: "A" }] });
    const C = await startOperator({ name: "C", peers: [{ to: "B" }] });
    nodes.push(A, B, C);
    await waitForPeers(B, 1);
    await waitForPeers(C, 1);
    const created = await createLive({
      url: A.wsUrl,
      name,
      live,
      pieces: PIECES,
      sealed: true,
    });
    const backer = await viewerOf(live, live.keys.desk([1]), C.wsUrl, name);
    const stranger = await viewerOf(live, new HandDesk(), C.wsUrl, name);
    await created.play();
    await run(backer, 3000);
    await run(stranger, 500);

    const facts = {
      sentPieces: live.pieces.length,
      backerOpened: backer.taken.map((p) => p.number),
      backerCounts: backer.session.counts,
      strangerStatus: stranger.session.status(),
      strangerShown: stranger.taken.length,
      strangerLock: stranger.session.lock?.reason ?? null,
    };
    // 1. every sealed piece arrived at the far end byte for byte (the viewer's own check passed, and here the bytes are compared too)
    const sealedHashes = live.pieces.map((p) => p.parts[0].hash);
    const sameOnWire = sealedHashes.every(
      (h) => backer.arrived.has(h) && sha(backer.arrived.get(h)) === h,
    );
    // 2. what the relays carried is not the clear piece
    const clearHashes = new Set([...live.clear.values()].map((c) => hashOf(c)));
    const clearOnWire = [...backer.arrived.values()].some((b) =>
      clearHashes.has(hashOf(b)),
    );
    // 3. the backer got the creator's clear pieces, the stranger nothing and no error
    const backerRight =
      backer.taken.length === PIECES &&
      backer.taken.every(
        (p) =>
          Buffer.compare(
            Buffer.from(p.parts[0]),
            Buffer.from(live.clear.get(p.number)),
          ) === 0,
      );
    const strangerLocked =
      stranger.session.status() === "locked" &&
      stranger.taken.length === 0 &&
      stranger.session.trouble === null;
    facts.sealedBytesIdenticalAtFarEnd = sameOnWire;
    facts.clearPieceSeenOnWire = clearOnWire;
    facts.backerGotClearPieces = backerRight;
    facts.strangerCalmlyLocked = strangerLocked;
    backer.close();
    stranger.close();
    created.pub.close();
    const ok = sameOnWire && !clearOnWire && backerRight && strangerLocked;
    return { ok, facts };
  } finally {
    off();
    for (const n of nodes) await n.stop(true);
  }
}

const arg = process.argv.indexOf("--leg");
if (arg > 0) {
  const r = await main();
  console.log(JSON.stringify(r.facts));
  const broken = process.env.SPIKE_BREAK
    ? ` [guard broken: ${process.env.SPIKE_BREAK}, took effect: ${globalThis.__guardBroken}]`
    : "";
  console.log(
    `${r.ok ? "leg ok" : "LEG FAILED"}: sealed live through A, B, C${broken}`,
  );
  process.exit(r.ok ? 0 : 1);
}

/**
 * Runs the leg in a child process. `ran` is true only when it printed its facts line and a verdict that agrees with its exit
 * code (a relay that would not start, a hook that did not find the guard, a crash or a timeout leave it false).
 */
async function child(breakWhat) {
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
      "main",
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
      `the sealed leg did not run to a verdict (${r.timedOut ? "timed out" : `exit ${r.status ?? r.signal}`}):\n${whyItStopped(r.stderr)}\n`,
    );
  }
  return {
    ran,
    ok: ran && r.status === 0,
    facts,
    tookEffect: /took effect: true/.test(verdict ?? ""),
  };
}
const first = await child(null);
if (!first.ran) process.exit(2);
console.log(
  "\n-- broken-guard leg: the sealer hands the pieces back unsealed; the proof must FAIL, and a clear piece must be seen on the wire --",
);
const broken = await child("seal");
if (!broken.ran || !broken.tookEffect) {
  console.log(
    "the broken-guard leg did not run, or the guard was not found: the proof cannot say anything",
  );
  process.exit(2);
}
const symptom = !broken.ok && broken.facts.clearPieceSeenOnWire === true;
console.log(
  broken.ok
    ? "BROKEN GUARD NOT DETECTED"
    : symptom
      ? "ok: with sealing removed a clear piece was seen on the wire and the proof fails, so it can fail"
      : "BROKEN GUARD FAILED FOR ANOTHER REASON",
);
const pass = first.ok && symptom;
console.log(`\n${pass ? "PASS" : "FAIL"}: sealed live through three relays`);
process.exit(pass ? 0 : 1);
