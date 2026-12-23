import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { hostConfigFromEnv } from "../src/config.js";
import { HostDemandWatcher } from "../src/opportunities.js";

const A = "a".repeat(64);
const B = "b".repeat(64);
const C = "c".repeat(64);
const D = "d".repeat(64);

function fakeStore() {
  const loaded: string[] = [];
  return {
    loaded,
    allow(packageId: string) {
      return packageId !== C; // pretend C is not a usable package id
    },
    async ensureLoaded(packageId: string) {
      loaded.push(packageId);
    },
    availablePackages() {
      return [...loaded];
    },
  };
}

function opportunities(rows: unknown[]): typeof fetch {
  return (async () => Response.json({ opportunities: rows })) as typeof fetch;
}

test("a demand poll loads the most wanted unmet packages first and never reloads", async () => {
  const store = fakeStore();
  const watcher = new HostDemandWatcher({
    roomsUrl: "http://rooms",
    store,
    limit: 2,
    fetchImpl: opportunities([
      { packageId: B, wanted: 9, onlineHosts: 2 },
      { packageId: A, wanted: 5, onlineHosts: 0 },
      { packageId: C, wanted: 3, onlineHosts: 0 },
      { packageId: D, wanted: 1, onlineHosts: 0 },
    ]),
  });
  assert.deepEqual(await watcher.poll(), [A, D]);
  assert.deepEqual(store.loaded, [A, D]);
  // Once loaded they are no longer candidates, so the next poll can pick up B.
  assert.deepEqual(await watcher.poll(), [B]);
  assert.deepEqual(store.loaded, [A, D, B]);
});

test("a failed load is reported, skipped for the retry window and does not block the next candidate", async () => {
  let now = 1_000;
  const attempts: string[] = [];
  const errors: string[] = [];
  const store = {
    allow: () => true,
    async ensureLoaded(packageId: string) {
      attempts.push(packageId);
      if (packageId === A) throw new Error("bad zip");
    },
    availablePackages: () => [],
  };
  const watcher = new HostDemandWatcher({
    roomsUrl: "http://rooms",
    store,
    limit: 1,
    now: () => now,
    retryAfterMs: 60_000,
    onError: (message) => errors.push(message),
    fetchImpl: opportunities([
      { packageId: A, wanted: 9, onlineHosts: 0 },
      { packageId: B, wanted: 2, onlineHosts: 0 },
    ]),
  });
  assert.deepEqual(await watcher.poll(), []);
  assert.equal(errors.length, 1);
  assert.deepEqual(attempts, [A]);
  assert.deepEqual(await watcher.poll(), [B]);
  now += 61_000;
  assert.deepEqual(await watcher.poll(), []);
  assert.deepEqual(attempts, [A, B, A]);
});

test("a refused or unreadable opportunities list leaves the host unchanged", async () => {
  const store = fakeStore();
  const errors: string[] = [];
  const watcher = new HostDemandWatcher({
    roomsUrl: "http://rooms",
    store,
    onError: (message) => errors.push(message),
    fetchImpl: (async () =>
      new Response("no", { status: 503 })) as typeof fetch,
  });
  assert.deepEqual(await watcher.poll(), []);
  assert.deepEqual(store.loaded, []);
  assert.match(errors[0] ?? "", /refused \(503\)/);
});

test("auto hosting config requires content and rooms URLs and accepts a bounded limit", async () => {
  const dir = await mkdtemp(join(tmpdir(), "auto-host-config-"));
  try {
    const base = {
      BUZZ_GAME_HOST_DATA_DIR: dir,
      BUZZ_GAME_HOST_ID: "auto-host",
      BUZZ_GAME_HOST_AUTO: "1",
      BUZZ_GAME_HOST_AUTO_LIMIT: "4",
    };
    await assert.rejects(
      hostConfigFromEnv(base),
      /BUZZ_GAME_CONTENT_URL and BUZZ_GAME_ROOMS_URL/,
    );
    const config = await hostConfigFromEnv({
      ...base,
      BUZZ_GAME_CONTENT_URL: "http://content",
      BUZZ_GAME_ROOMS_URL: "http://rooms",
    });
    assert.equal(config.autoHost, true);
    assert.equal(config.autoLimit, 4);
    await assert.rejects(
      hostConfigFromEnv({
        ...base,
        BUZZ_GAME_HOST_AUTO_LIMIT: "21",
        BUZZ_GAME_CONTENT_URL: "http://content",
        BUZZ_GAME_ROOMS_URL: "http://rooms",
      }),
      /AUTO_LIMIT/,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
