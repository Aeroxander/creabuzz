// The key servers a video for sale is locked to: each must answer and prove who it is, with the id the build names.
// Run with: node --experimental-strip-types --test src/features/video/lib/sale-servers.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { vectors } from "@creaton/core/storage/seal-testing.mjs";
import { toHex } from "@creaton/core/storage/seal-math.ts";

import { SaleStop } from "./item-publish.ts";
import { thresholdFor, verifiedServers } from "./sale-servers.ts";

const settings = vectors.servers.map((s, i) => ({
  url: `https://key-${i}.test`,
  id: s.id,
}));
const infoOf = (url) => {
  const i = settings.findIndex((s) => url.startsWith(s.url));
  return vectors.servers[i].service_info;
};

test("every server the build names answers with a proof of possession: their verified keys come back in the build's order", async () => {
  const asked = [];
  const keys = await verifiedServers(settings, async (url) => {
    asked.push(url);
    return infoOf(url);
  });
  assert.deepEqual(
    keys.map((k) => toHex(k.id)),
    settings.map((s) => s.id),
  );
  assert.deepEqual(
    asked.sort(),
    settings.map((s) => `${s.url}/v1/service`),
  );
});

async function stops(run) {
  try {
    await run();
  } catch (error) {
    assert.ok(error instanceof SaleStop, String(error));
    return error.why;
  }
  return null;
}

test("GUARD: a server that does not answer, answers with something else, proves nothing or has another id stops the sale", async () => {
  const bad = {
    down: async (url) => {
      if (url.startsWith(settings[1].url)) throw new TypeError("refused");
      return infoOf(url);
    },
    junk: async (url) =>
      url.startsWith(settings[2].url) ? { hello: 1 } : infoOf(url),
    html: async (url) =>
      url.startsWith(settings[0].url) ? "<html>" : infoOf(url),
    // A proof that belongs to another key: the public key is swapped for a different server's.
    noProof: async (url) =>
      url.startsWith(settings[0].url)
        ? {
            ...infoOf(url),
            public_key: vectors.servers[1].service_info.public_key,
          }
        : infoOf(url),
    // A server that proves itself, but is not the one the build names at that address.
    otherId: async (url) =>
      url.startsWith(settings[0].url)
        ? vectors.servers[1].service_info
        : infoOf(url),
  };
  for (const [name, fetchJson] of Object.entries(bad))
    assert.equal(
      await stops(() => verifiedServers(settings, fetchJson)),
      "servers",
      name,
    );
  assert.equal(
    await stops(() => verifiedServers([], async () => ({}))),
    "servers",
  );
});

test("a majority of the servers open a lock", () => {
  assert.deepEqual([1, 2, 3, 4, 5].map(thresholdFor), [1, 2, 2, 3, 3]);
  assert.throws(() => thresholdFor(0), RangeError);
});
