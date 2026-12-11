// Pieces shared by the proofs that run against a REAL relay process (storage-live-relay-proof.mjs,
// storage-live-chat-proof.mjs): the relay as a child process, a scratch community with people in it, a socket
// subscriber, a signed publish, and a browser window signed in as one of those people.
import { spawn, execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { freePort, until } from "./storage-live-lib.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
export const nostr = await import(
  pathToFileURL(
    join(
      root,
      "packages/creaton-core/node_modules/nostr-tools/lib/esm/pure.js",
    ),
  ).href
);

export const hex = (bytes) => Buffer.from(bytes).toString("hex");

const DATABASE_URL = process.env.LIVE_PROOF_DATABASE_URL;
const REDIS_URL = process.env.LIVE_PROOF_REDIS_URL;
const PSQL = process.env.PSQL ?? "psql";
const RELAY_BIN =
  process.env.RELAY_BIN ?? join(root, "target/debug/buzz-relay");
const WEB_DIST = process.env.WEB_DIST ?? join(root, "web/dist");

// ── the relay as a child process ────────────────────────────────────────────────────────────────────────────────────

export async function startRelay() {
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

export function sql(text) {
  execFileSync(PSQL, [DATABASE_URL, "-v", "ON_ERROR_STOP=1", "-c", text], {
    stdio: ["ignore", "pipe", "inherit"],
  });
}

/** Makes a community of this host and puts these accounts in it with these roles. */
export function seed(host, people) {
  sql(
    `INSERT INTO communities (host) VALUES ('${host}') ON CONFLICT ((lower(host))) DO NOTHING`,
  );
  for (const [pubkey, role] of people) {
    sql(
      `INSERT INTO relay_members (community_id, pubkey, role, added_by) SELECT id, '${pubkey}', '${role}', 'proof' FROM communities WHERE lower(host) = '${host}' ON CONFLICT DO NOTHING`,
    );
  }
}

export function person() {
  const secret = nostr.generateSecretKey();
  return { secret, hexSecret: hex(secret), pubkey: nostr.getPublicKey(secret) };
}

// ── a socket subscriber, as a viewer's page opens one ──────────────────────────────────────────────────────────────

export function openSocket(relay, who, filter) {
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

export async function openAs(browser, who, url) {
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

/**
 * Signs `template` as `who` and publishes it over a socket of its own: logs in, sends the one record, waits for the
 * server's answer and closes. Resolves with `{ accepted, message, event }`; a login the server refuses resolves as
 * not accepted, with its words. Never waits longer than 15 s.
 */
export function publishAs(relay, who, template) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(relay.ws);
    let event = null;
    const timer = setTimeout(() => {
      socket.close();
      reject(new Error("the server did not answer a publish"));
    }, 15_000);
    const finish = (answer) => {
      clearTimeout(timer);
      socket.close();
      resolve(answer);
    };
    socket.addEventListener("error", () => {
      clearTimeout(timer);
      reject(new Error("socket error"));
    });
    socket.addEventListener("message", (message) => {
      const frame = JSON.parse(String(message.data));
      if (frame[0] === "AUTH") {
        socket.send(
          JSON.stringify([
            "AUTH",
            nostr.finalizeEvent(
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
            ),
          ]),
        );
      } else if (frame[0] === "OK" && event === null) {
        if (frame[2] !== true) {
          finish({ accepted: false, message: String(frame[3] ?? ""), event });
          return;
        }
        event = nostr.finalizeEvent(
          { created_at: Math.floor(Date.now() / 1000), ...template },
          who.secret,
        );
        socket.send(JSON.stringify(["EVENT", event]));
      } else if (frame[0] === "OK" && frame[1] === event?.id) {
        finish({
          accepted: frame[2] === true,
          message: String(frame[3] ?? ""),
          event,
        });
      }
    });
  });
}
