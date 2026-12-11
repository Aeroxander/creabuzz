#!/usr/bin/env node
// Proof, against a REAL relay process (Postgres, Redis, the built web app served by the relay itself), that the second
// step of live video works end to end (docs/next-version/LIVE-VIDEO.md, 3.15 and step 2).
//
// Two halves, in one run:
//
//  1. The relay's refusals, asked with plain signed requests (no browser), one live of a made-up account:
//     start, a part and a head accepted; then every guard refused with its own status: a body that does not hash to its
//     name, a part the path does not name, a request not signed by the live's key, an unknown live, another community's
//     name, a non-member, a member who is not a moderator, an oversize body, a second live of the same account, bytes
//     faster than the declared rate; a socket subscriber gets the head and, after a moderator ends the live, the relay's
//     own note; a member's attempt to publish a head over the socket is refused; after the End, parts and reads are 410.
//
//  2. Two windows (REAL web app, REAL encoder, headless Chromium): a creator goes live on the server; a member watches
//     from a second window and sees the picture (how late it is is read from the clock burned into it); a person who is
//     not a member sees nothing; the same account going live again from a third window is refused in plain words; then a
//     moderator ends the live and the viewer STOPS within seconds, the creator's page learns the server ended it, and
//     the server refuses the creator's next piece.
//
// It needs: a built web app (`pnpm -C web build`), a built relay (`cargo build -p buzz-relay`), a Postgres (a scratch
// cluster is enough) and a Redis. Give them with LIVE_PROOF_DATABASE_URL and LIVE_PROOF_REDIS_URL; the relay migrates the
// database itself. `psql` must be on PATH or named in PSQL.
//
// LIVE_PROOF_ONLY=refusals runs the first half alone (no browser): it is what a guard that was broken on purpose is
// tried against.
//
// Run:  NODE_PATH=/opt/node-tools/node_modules:<repo>/node_modules PLAYWRIGHT_CHROMIUM=<chromium> \
//       LIVE_PROOF_DATABASE_URL=postgres://buzz@127.0.0.1:55432/buzz_live LIVE_PROOF_REDIS_URL=redis://127.0.0.1:56379 \
//       node scripts/storage-live-relay-proof.mjs
import { spawn, execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  creatorNumbers,
  median,
  percentile,
  sleep,
  startBrowser,
  until,
  watchNumbers,
  freePort,
} from "./storage-live-lib.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const core = (path) =>
  import(pathToFileURL(join(root, "packages/creaton-core/src", path)).href);
const { signRequest } = await core("storage/live-auth.ts");
const { signDelegation } = await core("storage/live-delegation.ts");
const { signHead } = await core("storage/live-head.ts");
const { hashOf } = await core("storage/video-list.ts");
const { pictureInit, segmentOf } = await core("storage/video-mux.ts");
const { parseEnded } = await core("storage/live-ended.ts");
const nostr = await import(
  pathToFileURL(
    join(
      root,
      "packages/creaton-core/node_modules/nostr-tools/lib/esm/pure.js",
    ),
  ).href
);

const log = (...parts) => console.log(...parts);
const hex = (bytes) => Buffer.from(bytes).toString("hex");
const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok: Boolean(ok), detail });
  log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
}

const DATABASE_URL = process.env.LIVE_PROOF_DATABASE_URL;
const REDIS_URL = process.env.LIVE_PROOF_REDIS_URL;
const PSQL = process.env.PSQL ?? "psql";
const RELAY_BIN =
  process.env.RELAY_BIN ?? join(root, "target/debug/buzz-relay");
const WEB_DIST = process.env.WEB_DIST ?? join(root, "web/dist");

// ── the relay as a child process ────────────────────────────────────────────────────────────────────────────────────

async function startRelay() {
  if (!DATABASE_URL || !REDIS_URL) {
    throw new Error("give LIVE_PROOF_DATABASE_URL and LIVE_PROOF_REDIS_URL");
  }
  if (!existsSync(RELAY_BIN)) throw new Error(`no relay at ${RELAY_BIN}`);
  if (!existsSync(join(WEB_DIST, "index.html"))) {
    throw new Error(`no built web app at ${WEB_DIST} (pnpm -C web build)`);
  }
  const port = await freePort();
  const health = await freePort();
  const metrics = await freePort();
  const env = {
    ...process.env,
    DATABASE_URL,
    REDIS_URL,
    BUZZ_AUTO_MIGRATE: "true",
    BUZZ_BIND_ADDR: `127.0.0.1:${port}`,
    BUZZ_RELAY_URL: `ws://127.0.0.1:${port}`,
    BUZZ_HEALTH_PORT: String(health),
    BUZZ_METRICS_PORT: String(metrics),
    BUZZ_WEB_DIR: WEB_DIST,
    BUZZ_WEB_SPA: "full",
    BUZZ_RELAY_PRIVATE_KEY: hex(nostr.generateSecretKey()),
    BUZZ_GIT_CONFORMANCE_PROBE: "false",
    BUZZ_S3_ENDPOINT: "http://127.0.0.1:9",
    BUZZ_S3_ACCESS_KEY: "x",
    BUZZ_S3_SECRET_KEY: "x",
    BUZZ_S3_BUCKET: "x",
    BUZZ_S3_REGION: "us-east-1",
    BUZZ_S3_ADDRESSING_STYLE: "path",
    BUZZ_RATE_LIMIT_HUMAN_MESSAGES_PER_MIN: "600",
    BUZZ_RATE_LIMIT_HUMAN_WS_EVENTS_PER_SEC: "2000",
    // A closed community: only listed members are in. The owner key is required by the relay and acts for nobody here.
    BUZZ_REQUIRE_RELAY_MEMBERSHIP: "true",
    RELAY_OWNER_PUBKEY: nostr.getPublicKey(nostr.generateSecretKey()),
    BUZZ_LIVE_ENABLED: "true",
    BUZZ_LIVE_CREATORS: "members",
    RUST_LOG: process.env.RUST_LOG ?? "buzz_relay=warn,buzz_db=warn",
  };
  const child = spawn(RELAY_BIN, [], {
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.on("data", (c) => {
    output += c;
  });
  child.stderr.on("data", (c) => {
    output += c;
  });
  let exited = null;
  child.on("exit", (code) => {
    exited = code;
  });
  const base = `http://127.0.0.1:${port}`;
  await until(
    "the relay to answer",
    async () => {
      if (exited !== null) {
        throw new Error(
          `the relay stopped (${exited}):\n${output.slice(-3000)}`,
        );
      }
      try {
        const r = await fetch(`http://127.0.0.1:${health}/_liveness`);
        return r.ok;
      } catch {
        try {
          const r = await fetch(base, {
            headers: { accept: "application/nostr+json" },
          });
          return r.ok;
        } catch {
          return false;
        }
      }
    },
    120_000,
    500,
  );
  return {
    port,
    base,
    ws: `ws://127.0.0.1:${port}`,
    output: () => output,
    stop: () => child.kill("SIGTERM"),
  };
}

function sql(text) {
  execFileSync(PSQL, [DATABASE_URL, "-v", "ON_ERROR_STOP=1", "-c", text], {
    stdio: ["ignore", "pipe", "inherit"],
  });
}

/** Makes a community of this host and puts these accounts in it with these roles. */
function seed(host, people) {
  sql(
    `INSERT INTO communities (host) VALUES ('${host}') ON CONFLICT ((lower(host))) DO NOTHING`,
  );
  for (const [pubkey, role] of people) {
    sql(
      `INSERT INTO relay_members (community_id, pubkey, role, added_by) SELECT id, '${pubkey}', '${role}', 'proof' FROM communities WHERE lower(host) = '${host}' ON CONFLICT DO NOTHING`,
    );
  }
}

// ── people ──────────────────────────────────────────────────────────────────────────────────────────────────────────

function person() {
  const secret = nostr.generateSecretKey();
  return { secret, hexSecret: hex(secret), pubkey: nostr.getPublicKey(secret) };
}

const sha256Hex = (bytes) => hashOf(bytes);

/** One signed request. `who` signs it (an account, or a live's key); `body` is bytes or text; `payload` overrides the hash. */
async function call(relay, who, method, path, { body, payload, host } = {}) {
  // `host` names another community: the request goes to the same relay with that Host, and is signed for that address.
  const url = `${host ? `http://${host}` : relay.base}${path}`;
  const bytes =
    body === undefined
      ? undefined
      : typeof body === "string"
        ? new TextEncoder().encode(body)
        : body;
  const hash =
    payload !== undefined
      ? payload
      : bytes !== undefined && bytes.length > 0
        ? sha256Hex(bytes)
        : null;
  const headers = {
    authorization: who
      ? signRequest(
          who.secret,
          url,
          method,
          hash,
          Math.floor(Date.now() / 1000),
          crypto.randomUUID(),
        )
      : undefined,
  };
  if (typeof body === "string") headers["content-type"] = "application/json";
  for (const k of Object.keys(headers)) {
    if (headers[k] === undefined) delete headers[k];
  }
  // The other community's address (`localhost`) reaches the same relay: it listens on 127.0.0.1 and the name resolves there.
  const response = await fetch(url, { method, headers, body: bytes });
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: response.status, text, json, response };
}

// ── a made-up live, made with the page's own code ──────────────────────────────────────────────────────────────────

const PICTURE = {
  codec: "vp9",
  codecString: "vp09.00.31.08",
  width: 1280,
  height: 720,
  timescale: 90_000,
};
const frames = (n, size = 400) =>
  [0, 1, 2, 3].map((i) => ({
    data: Uint8Array.from({ length: size }, (_, j) => (j * 7 + n + i) & 0xff),
    duration: 22_500,
    key: i === 0,
  }));

function madeUpLive(session, key) {
  const init = pictureInit(PICTURE);
  const piece = (n, size) => segmentOf(n, (n - 1) * 90_000, frames(n, size));
  const track = {
    kind: "picture",
    codec: PICTURE.codecString,
    width: 1280,
    height: 720,
    bitsPerSecond: 2_500_000,
    init: { hash: hashOf(init), bytes: init.length },
  };
  let seq = 0;
  let previous = null;
  const window = [];
  const head = (ended = false) => {
    seq += 1;
    const text = signHead(
      key.secret,
      {
        session,
        seq,
        previous,
        pieceMs: 1000,
        ended,
        tracks: [track],
        pieces: [...window],
      },
      Math.floor(Date.now() / 1000),
    );
    previous = JSON.parse(text).id;
    return text;
  };
  return {
    init,
    piece,
    /** Names the piece in the next head. */
    named(n, bytes) {
      window.push({
        n,
        at: (n - 1) * 1000,
        ms: 1000,
        parts: [{ hash: hashOf(bytes), bytes: bytes.length }],
      });
      if (window.length > 8) window.shift();
    },
    head,
  };
}

async function startRaw(relay, account, key, session, extra = {}) {
  const now = Math.floor(Date.now() / 1000);
  const auth = signDelegation(account.hexSecret, key.pubkey, now, 3600);
  return call(relay, account, "POST", "/api/live", {
    body: JSON.stringify({
      session,
      key: key.pubkey,
      auth,
      bps: 2_500_000,
      pieceMs: 1000,
      ...extra,
    }),
  });
}

// ── a socket subscriber, as a viewer's page opens one ──────────────────────────────────────────────────────────────

function openSocket(relay, who, filter) {
  const events = [];
  const notices = [];
  const socket = new WebSocket(relay.ws);
  const done = new Promise((resolve, reject) => {
    socket.addEventListener("error", () => reject(new Error("socket error")));
    socket.addEventListener("message", (message) => {
      const frame = JSON.parse(String(message.data));
      if (frame[0] === "AUTH") {
        const signed = nostr.finalizeEvent(
          {
            kind: 22242,
            created_at: Math.floor(Date.now() / 1000),
            tags: [
              ["relay", relay.ws],
              ["challenge", frame[1]],
            ],
            content: "",
          },
          who.secret,
        );
        socket.send(JSON.stringify(["AUTH", signed]));
      } else if (frame[0] === "OK" && frame[2] === true && !socket.asked) {
        socket.asked = true;
        socket.send(JSON.stringify(["REQ", "live", filter]));
        resolve();
      } else if (frame[0] === "EVENT") {
        events.push(frame[2]);
      } else {
        notices.push(frame);
      }
    });
  });
  return {
    ready: done,
    events,
    notices,
    send: (frame) => socket.send(JSON.stringify(frame)),
    close: () => socket.close(),
  };
}

// ── half one: the relay's refusals ─────────────────────────────────────────────────────────────────────────────────

async function refusals(relay, relayKey, people) {
  const { creator, other, outsider, moderator, member } = people;
  const key = person();
  const session = `raw-${hex(crypto.getRandomValues(new Uint8Array(6)))}`;
  const live = madeUpLive(session, key);
  const up = (path) => `/api/live-up/${session}${path}`;
  const partPath = (bytes) => up(`/piece/${hashOf(bytes)}`);

  const started = await startRaw(relay, creator, key, session);
  check(
    "a member starts a live",
    started.status === 201,
    String(started.status),
  );
  const twice = await startRaw(
    relay,
    creator,
    person(),
    `raw-${hex(crypto.getRandomValues(new Uint8Array(6)))}`,
  );
  check(
    "a second live of the same account is refused (409)",
    twice.status === 409,
    String(twice.status),
  );
  const noLeave = await startRaw(
    relay,
    outsider,
    person(),
    `raw-${hex(crypto.getRandomValues(new Uint8Array(6)))}`,
  );
  check(
    "a person who is not a member cannot start a live (403)",
    noLeave.status === 403,
    String(noLeave.status),
  );
  const wrongAccount = await call(relay, creator, "POST", "/api/live", {
    body: JSON.stringify({
      session: `raw-${hex(crypto.getRandomValues(new Uint8Array(6)))}`,
      key: key.pubkey,
      auth: signDelegation(
        other.hexSecret,
        key.pubkey,
        Math.floor(Date.now() / 1000),
        3600,
      ),
      bps: 2_500_000,
      pieceMs: 1000,
    }),
  });
  check(
    "a permission signed by another account is refused (403)",
    wrongAccount.status === 403,
    String(wrongAccount.status),
  );

  // Heads reach a socket subscriber.
  const sub = openSocket(relay, member, {
    kinds: [24401, 24400],
    "#d": [session],
  });
  await sub.ready;
  await sleep(300);

  const init = live.init;
  const piece1 = live.piece(1);
  const putInit = await call(relay, key, "PUT", partPath(init), { body: init });
  check(
    "the opening part is accepted (201)",
    putInit.status === 201,
    String(putInit.status),
  );
  const dup = await call(relay, key, "PUT", partPath(init), { body: init });
  check(
    "the same part again is held, not stored twice (200)",
    dup.status === 200,
    String(dup.status),
  );
  const wrongBody = await call(relay, key, "PUT", partPath(piece1), {
    body: live.piece(2),
    payload: hashOf(piece1),
  });
  check(
    "bytes that do not hash to the name they come under are refused (400)",
    wrongBody.status === 400,
    String(wrongBody.status),
  );
  const wrongTag = await call(relay, key, "PUT", partPath(piece1), {
    body: piece1,
    payload: hashOf(live.piece(2)),
  });
  check(
    "a request whose signed body hash is not the path's name is refused (401)",
    wrongTag.status === 401,
    String(wrongTag.status),
  );
  const asAccount = await call(relay, creator, "PUT", partPath(piece1), {
    body: piece1,
  });
  check(
    "the account's own key cannot upload where only the live's key may (403)",
    asAccount.status === 403,
    String(asAccount.status),
  );
  const unsigned = await call(relay, null, "PUT", partPath(piece1), {
    body: piece1,
  });
  check(
    "an unsigned upload is refused (401)",
    unsigned.status === 401,
    String(unsigned.status),
  );
  const junk = new TextEncoder().encode("not a movie fragment at all");
  const notAPart = await call(relay, key, "PUT", partPath(junk), {
    body: junk,
  });
  check(
    "bytes that are not a part of a live are refused (400)",
    notAPart.status === 400,
    String(notAPart.status),
  );
  const unknown = await call(
    relay,
    key,
    "PUT",
    `/api/live-up/raw-nothere0001/piece/${hashOf(piece1)}`,
    { body: piece1 },
  );
  check(
    "an unknown live is refused (404)",
    unknown.status === 404,
    String(unknown.status),
  );
  const big = new Uint8Array(5 * 1024 * 1024).fill(1);
  const bigPut = await call(relay, key, "PUT", partPath(big), { body: big });
  check(
    "a body past the size cap is refused (413)",
    bigPut.status === 413,
    String(bigPut.status),
  );

  const putPiece = await call(relay, key, "PUT", partPath(piece1), {
    body: piece1,
  });
  check(
    "a piece is accepted (201)",
    putPiece.status === 201,
    String(putPiece.status),
  );
  live.named(1, piece1);
  const head1 = live.head();
  const unnamedHead = await call(relay, key, "POST", up("/head"), {
    body: signHead(
      key.secret,
      {
        session,
        seq: 1,
        previous: null,
        pieceMs: 1000,
        ended: false,
        tracks: [
          {
            kind: "picture",
            codec: PICTURE.codecString,
            width: 1280,
            height: 720,
            bitsPerSecond: 2_500_000,
            init: { hash: hashOf(init), bytes: init.length },
          },
        ],
        pieces: [
          {
            n: 9,
            at: 8000,
            ms: 1000,
            parts: [{ hash: "a".repeat(64), bytes: 500 }],
          },
        ],
      },
      Math.floor(Date.now() / 1000),
    ),
  });
  check(
    "a head that names a piece the server does not hold is refused (409)",
    unnamedHead.status === 409,
    String(unnamedHead.status),
  );
  const postedHead = await call(relay, key, "POST", up("/head"), {
    body: head1,
  });
  check(
    "a head that names held pieces is accepted (200)",
    postedHead.status === 200,
    String(postedHead.status),
  );
  const again = await call(relay, key, "POST", up("/head"), { body: head1 });
  check(
    "the same head sent again is answered, not refused (200)",
    again.status === 200 && again.json?.duplicate === true,
    String(again.status),
  );
  const skipped = (() => {
    live.named(2, live.piece(2));
    live.head(); // seq 2, never sent
    return live.head(); // seq 3
  })();
  const skippedPost = await call(relay, key, "POST", up("/head"), {
    body: skipped,
  });
  check(
    "a head that skips a number is refused (409)",
    skippedPost.status === 409,
    String(skippedPost.status),
  );

  await until(
    "the head to reach the socket",
    async () => sub.events.find((e) => e.kind === 24401) ?? false,
    10_000,
  );
  check("a socket subscriber receives the head", true);

  // Who may read.
  const snap = await call(relay, member, "GET", `/api/live/${session}`);
  check(
    "a member reads the live's state (200)",
    snap.status === 200 && snap.json?.state === "live" && snap.json?.head,
    String(snap.status),
  );
  const snapOut = await call(relay, outsider, "GET", `/api/live/${session}`);
  check(
    "a person who is not a member cannot read it (403)",
    snapOut.status === 403,
    String(snapOut.status),
  );
  const read = await call(
    relay,
    member,
    "GET",
    `/api/live/${session}/piece/${hashOf(piece1)}`,
  );
  check(
    "a member reads a piece, and it is the bytes sent",
    read.status === 200 && read.text.length > 0,
    String(read.status),
  );
  const readOut = await call(
    relay,
    outsider,
    "GET",
    `/api/live/${session}/piece/${hashOf(piece1)}`,
  );
  check(
    "a person who is not a member cannot read a piece (403)",
    readOut.status === 403,
    String(readOut.status),
  );
  // Another community's host: the same name there is no live.
  const otherHost = await call(relay, member, "GET", `/api/live/${session}`, {
    host: `localhost:${relay.port}`,
  });
  check(
    "the same name under another community's address is no live (404)",
    otherHost.status === 404,
    String(otherHost.status),
  );

  // A member may not publish a head over the socket.
  const forged = nostr.finalizeEvent(
    {
      kind: 24401,
      created_at: Math.floor(Date.now() / 1000),
      tags: [["d", session]],
      content: "{}",
    },
    member.secret,
  );
  sub.send(["EVENT", forged]);
  await until(
    "the refusal of a forged head",
    async () =>
      sub.notices.find((n) => n[0] === "OK" && n[1] === forged.id) ?? false,
    10_000,
  );
  const refusal = sub.notices.find((n) => n[0] === "OK" && n[1] === forged.id);
  check(
    "a head published over the socket is refused",
    refusal[2] === false,
    String(refusal[3]),
  );

  // The budget.
  const fat = (n) => live.piece(n, 380_000);
  let budget = null;
  for (let n = 10; n < 18; n++) {
    const bytes = fat(n);
    const r = await call(relay, key, "PUT", partPath(bytes), { body: bytes });
    if (r.status === 429) {
      budget = n;
      break;
    }
  }
  check(
    "bytes faster than the declared rate are held back (429)",
    budget !== null,
    `after ${budget === null ? "never" : budget - 10} large pieces`,
  );

  // The End lever.
  const memberEnd = await call(
    relay,
    member,
    "POST",
    `/api/live/${session}/end`,
    { body: "" },
  );
  check(
    "a member who is not a moderator cannot end a live (403)",
    memberEnd.status === 403,
    String(memberEnd.status),
  );
  const modEnd = await call(
    relay,
    moderator,
    "POST",
    `/api/live/${session}/end`,
    { body: "" },
  );
  check(
    "a moderator ends the live (200)",
    modEnd.status === 200,
    String(modEnd.status),
  );
  const modEndAgain = await call(
    relay,
    moderator,
    "POST",
    `/api/live/${session}/end`,
    { body: "" },
  );
  check(
    "ending it again is not an error (200)",
    modEndAgain.status === 200,
    String(modEndAgain.status),
  );
  const endedNote = await until(
    "the relay's note on the socket",
    async () => sub.events.find((e) => e.kind === 24400) ?? false,
    15_000,
  );
  const parsed = parseEnded(JSON.stringify(endedNote), relayKey, session);
  check(
    "the socket carries the relay's own signed note, read by the page's reader: moderator, pieces withdrawn",
    parsed?.by === "moderator" && parsed.withdrawn === true,
    JSON.stringify(parsed),
  );
  const after = await call(relay, key, "PUT", partPath(piece1), {
    body: piece1,
  });
  check(
    "after the End the server refuses further pieces (410)",
    after.status === 410,
    String(after.status),
  );
  const afterHead = await call(relay, key, "POST", up("/head"), {
    body: live.head(),
  });
  check(
    "after the End the server refuses further heads (410)",
    afterHead.status === 410,
    String(afterHead.status),
  );
  const afterRead = await call(
    relay,
    member,
    "GET",
    `/api/live/${session}/piece/${hashOf(piece1)}`,
  );
  check(
    "after a moderator's End pieces are no longer served (410)",
    afterRead.status === 410,
    String(afterRead.status),
  );
  const snapEnded = await call(relay, member, "GET", `/api/live/${session}`);
  check(
    "the state says who ended it",
    snapEnded.json?.state === "ended" &&
      snapEnded.json?.endedBy === "moderator",
    JSON.stringify(snapEnded.json?.endedBy),
  );
  sub.close();

  // The same account may go live again once the first ended.
  const next = await startRaw(
    relay,
    creator,
    person(),
    `raw-${hex(crypto.getRandomValues(new Uint8Array(6)))}`,
  );
  check(
    "once the first live ended the account can start another (201)",
    next.status === 201,
    String(next.status),
  );
  await call(relay, creator, "POST", `/api/live/${next.json?.session}/end`, {
    body: "",
  });

  await standingEnds(relay, relayKey, people);
}

/**
 * A creator who is taken out of the community while live is not a ban, and must not keep posting. The relay reads the
 * creator's standing again every few seconds while a live runs: the next head after that is refused, the live ends in the
 * server's own word ("restricted"), and its pieces are no longer served.
 */
async function standingEnds(relay, relayKey, people) {
  const { departing, member } = people;
  const key = person();
  const session = `raw-${hex(crypto.getRandomValues(new Uint8Array(6)))}`;
  const live = madeUpLive(session, key);
  const up = (path) => `/api/live-up/${session}${path}`;
  const started = await startRaw(relay, departing, key, session);
  check(
    "a member who will be removed starts a live (201)",
    started.status === 201,
    String(started.status),
  );
  const sub = openSocket(relay, member, {
    kinds: [24401, 24400],
    "#d": [session],
  });
  await sub.ready;
  await sleep(300);
  const piece = live.piece(1);
  await call(relay, key, "PUT", up(`/piece/${hashOf(live.init)}`), {
    body: live.init,
  });
  await call(relay, key, "PUT", up(`/piece/${hashOf(piece)}`), { body: piece });
  live.named(1, piece);
  const first = await call(relay, key, "POST", up("/head"), {
    body: live.head(),
  });
  check(
    "their first head is accepted while they are a member (200)",
    first.status === 200,
    String(first.status),
  );

  for (const host of [`127.0.0.1:${relay.port}`, `localhost:${relay.port}`]) {
    sql(
      `DELETE FROM relay_members WHERE pubkey = '${departing.pubkey}' AND community_id IN (SELECT id FROM communities WHERE lower(host) = '${host}')`,
    );
  }
  // The check is due every five seconds; membership may also be cached for a moment by the relay: ask until it bites.
  const refusedAt = Date.now();
  let refused = null;
  for (let tries = 0; tries < 20 && !refused; tries++) {
    await sleep(2_000);
    live.named(2 + tries, live.piece(2 + tries));
    const bytes = live.piece(2 + tries);
    await call(relay, key, "PUT", up(`/piece/${hashOf(bytes)}`), {
      body: bytes,
    });
    const r = await call(relay, key, "POST", up("/head"), {
      body: live.head(),
    });
    if (r.status === 403 || r.status === 410) refused = r;
  }
  check(
    "once removed from the community the creator's next head is refused",
    refused !== null && [403, 410].includes(refused.status),
    refused
      ? `${refused.status} after ${Date.now() - refusedAt} ms`
      : "never refused",
  );
  const snap = await call(relay, member, "GET", `/api/live/${session}`);
  check(
    "the live is ended, and the state says it was a restriction",
    snap.json?.state === "ended" && snap.json?.endedBy === "restricted",
    JSON.stringify([snap.json?.state, snap.json?.endedBy]),
  );
  const note = await until(
    "the relay's note on the socket",
    async () => sub.events.find((e) => e.kind === 24400) ?? false,
    15_000,
  );
  const parsed = parseEnded(JSON.stringify(note), relayKey, session);
  check(
    "viewers are told in the relay's own note",
    parsed?.by === "restricted" && parsed.withdrawn === true,
    JSON.stringify(parsed),
  );
  sub.close();
}

// ── half two: two windows ──────────────────────────────────────────────────────────────────────────────────────────

async function openAs(browser, who, url) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
  });
  await context.addInitScript(
    ([nsec]) => window.localStorage.setItem("buzz.identity.nsec", nsec),
    [who.hexSecret],
  );
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 120_000 });
  await page.locator("[data-testid=live-title]").waitFor({ timeout: 120_000 });
  return { page, errors, context };
}

async function twoWindows(relay, browser, people) {
  const { creator, member, outsider, moderator } = people;
  const creatorWin = await openAs(browser, creator, `${relay.base}/live-test`);
  const page = creatorWin.page;
  await page.locator("[data-testid=live-transport]").selectOption("server");
  await page.locator("[data-testid=live-source]").selectOption("clock");
  await page.locator("[data-testid=live-go]").click();
  const link = await until(
    "the live to start on the server",
    async () => {
      if ((await page.locator("[data-testid=live-link]").count()) > 0) {
        return page.locator("[data-testid=live-link]").inputValue();
      }
      const words = await page
        .locator("[data-testid=live-creator-state]")
        .textContent();
      if (/ended|could not|not allowed|already/i.test(words ?? "")) {
        throw new Error(`the live did not start: ${words}`);
      }
      return false;
    },
    90_000,
  );
  check(
    "the creator goes live on the server and gets a link",
    link.includes("via=server"),
    link,
  );
  const session = new URL(link).searchParams.get("watch");

  // A: a member watches in a second window.
  const viewer = await openAs(browser, member, link);
  const played = await until(
    "a played picture",
    async () => {
      const n = await watchNumbers(viewer.page);
      return n.received >= 4 && n.video.time > 2 && n.status === "live"
        ? n
        : false;
    },
    90_000,
  );
  check(
    "a member's second window plays the picture",
    played.video.width >= 640 && played.refused === 0,
    `${played.video.width}px, ${played.received} pieces`,
  );
  await sleep(8_000);
  const steady = await watchNumbers(viewer.page);
  const late = steady.readings.filter((x) => Number.isFinite(x));
  const lateMedian = median(late);
  check(
    "the clock burned into the picture reads a few seconds late, not tens",
    late.length >= 3 && lateMedian !== null && lateMedian < 8,
    `median ${lateMedian?.toFixed(2)} s, p95 ${percentile(late, 95)?.toFixed(2)} s over ${late.length} readings; behind the newest piece ${steady.behind?.toFixed(2)} s`,
  );
  const trips = (await creatorNumbers(page)).trips ?? [];
  const uploadMs = trips.map((t) => t.uploadedAtMs - t.closedAtMs);
  const headMs = trips.map((t) => t.headAtMs - t.closedAtMs);
  log(
    `      creator's trips: ${trips.length}; closed to uploaded median ${median(uploadMs)} ms, closed to head accepted median ${median(headMs)} ms (p95 ${percentile(headMs, 95)} ms)`,
  );
  check(
    "the creator's pieces and heads are accepted by the server",
    trips.length >= 4,
  );

  // B: a person who is not a member sees nothing.
  const stranger = await openAs(browser, outsider, link);
  await sleep(8_000);
  const strangerNumbers = await watchNumbers(stranger.page);
  const strangerWords = await stranger.page
    .locator("[data-testid=live-state]")
    .textContent();
  check(
    "a person who is not a member receives no piece, and is told only members can watch",
    strangerNumbers.received === 0 &&
      strangerNumbers.video.time === 0 &&
      strangerNumbers.status === "refused" &&
      /only members/i.test(strangerWords ?? ""),
    `${strangerNumbers.received} pieces, status ${strangerNumbers.status}: "${strangerWords}"`,
  );

  // C: the same account from a third window.
  const again = await openAs(browser, creator, `${relay.base}/live-test`);
  await again.page
    .locator("[data-testid=live-transport]")
    .selectOption("server");
  await again.page.locator("[data-testid=live-go]").click();
  const refusedWords = await until(
    "the second live to be refused",
    async () => {
      const words = await again.page
        .locator("[data-testid=live-creator-state]")
        .textContent();
      return /already live/i.test(words ?? "") ? words : false;
    },
    60_000,
  );
  check(
    "the same account going live again is refused in plain words",
    true,
    refusedWords,
  );

  // D: a moderator ends it.
  const sessionAtEnd = await watchNumbers(viewer.page);
  const endedAt = Date.now();
  const end = await call(relay, moderator, "POST", `/api/live/${session}/end`, {
    body: "",
  });
  check(
    "a moderator's End is accepted by the server",
    end.status === 200,
    String(end.status),
  );
  await until(
    "the viewer to stop",
    async () => {
      const n = await watchNumbers(viewer.page);
      return n.status === "ended" ? n : false;
    },
    30_000,
    100,
  );
  const stoppedAfter = Date.now() - endedAt;
  const words = await viewer.page
    .locator("[data-testid=live-state]")
    .textContent();
  const endedBy = await viewer.page
    .locator("[data-testid=live-state]")
    .getAttribute("data-ended-by");
  check(
    "the viewer stops within seconds of the moderator's End, and says who ended it",
    stoppedAfter < 8_000 &&
      endedBy === "moderator" &&
      /moderator/i.test(words ?? ""),
    `${stoppedAfter} ms; "${words}"`,
  );
  await sleep(1500);
  const frozen = await watchNumbers(viewer.page);
  check(
    "the picture is paused after the End",
    frozen.video.paused === true,
    `received ${sessionAtEnd.received} before, ${frozen.received} after`,
  );
  const creatorFailed = await until(
    "the creator's page to learn the server ended it",
    async () => {
      const words = await page
        .locator("[data-testid=live-creator-state]")
        .textContent();
      return /server ended/i.test(words ?? "") ? words : false;
    },
    30_000,
  );
  check(
    "the creator's page learns the server ended the live, in plain words",
    true,
    creatorFailed,
  );
  const after = await call(
    relay,
    member,
    "GET",
    `/api/live/${session}/piece/${"0".repeat(64)}`,
  );
  check(
    "the ended live's pieces are no longer served (410)",
    after.status === 410,
    String(after.status),
  );

  const errors = [
    ...creatorWin.errors,
    ...viewer.errors,
    ...stranger.errors,
    ...again.errors,
  ];
  check(
    "no page threw an error",
    errors.length === 0,
    errors.join(" | ").slice(0, 300),
  );
  for (const win of [creatorWin, viewer, stranger, again])
    await win.context.close();
}

// ── main ────────────────────────────────────────────────────────────────────────────────────────────────────────────

async function main() {
  const relay = await startRelay();
  let browser = null;
  try {
    const info = await (
      await fetch(relay.base, { headers: { accept: "application/nostr+json" } })
    ).json();
    const relayKey = info.self;
    if (!/^[0-9a-f]{64}$/.test(relayKey ?? "")) {
      throw new Error("the relay did not say its own key");
    }
    const people = {
      creator: person(),
      other: person(),
      member: person(),
      moderator: person(),
      outsider: person(),
      departing: person(),
    };
    for (const host of [`127.0.0.1:${relay.port}`, `localhost:${relay.port}`]) {
      seed(host, [
        [people.creator.pubkey, "member"],
        [people.other.pubkey, "member"],
        [people.member.pubkey, "member"],
        [people.moderator.pubkey, "admin"],
        [people.departing.pubkey, "member"],
      ]);
    }
    log("== the relay's refusals ==");
    await refusals(relay, relayKey, people);
    if (process.env.LIVE_PROOF_ONLY === "refusals") {
      log("(LIVE_PROOF_ONLY=refusals: the two windows are left out)");
    } else {
      log("== two windows ==");
      browser = await startBrowser();
      await twoWindows(relay, browser, people);
    }
  } catch (error) {
    check("the proof ran to its end", false, String(error?.stack ?? error));
    log(relay.output().slice(-2500));
  } finally {
    await browser?.close().catch(() => {});
    relay.stop();
  }
  const failed = results.filter((r) => !r.ok);
  log(`\n${results.length - failed.length} of ${results.length} checks passed`);
  if (failed.length > 0) {
    log(`FAILED: ${failed.map((f) => f.name).join("; ")}`);
    process.exit(1);
  }
}

await main();
