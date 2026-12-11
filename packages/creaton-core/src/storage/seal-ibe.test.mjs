import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import {
  openWithUserKeys,
  publicKeyOf,
  sealPeriodKey,
  shareFromUserKey,
  sharesMatchHeader,
  userSecretKey,
  verifyServiceInfo,
} from "./seal-ibe.ts";
import {
  fromBase64,
  headerFromBase64,
  openSealedKey,
  parseHeader,
  planContentId,
  toBase64,
  toHex,
} from "./seal-math.ts";
import { vectors } from "./seal-testing.mjs";

const bytes = (hex) => Uint8Array.from(Buffer.from(hex, "hex"));
const masters = vectors.servers.map((s) => BigInt(`0x${s.master}`));
const serverKeys = vectors.servers.map((s) => ({
  id: bytes(s.id),
  publicKey: bytes(s.public_key),
}));
const plan = bytes(vectors.plan);

test("a server's master number gives the public key Rust gives", () => {
  for (const [i, s] of vectors.servers.entries()) {
    assert.equal(toHex(publicKeyOf(masters[i])), s.public_key);
  }
});

test("the secret keys Rust's servers extract are the ones this code extracts, and they open Rust's box by the pairing", async () => {
  const header = parseHeader(fromBase64(vectors.sealed.header));
  const keys = new Map();
  vectors.user_secret_keys.forEach((k, i) => {
    assert.equal(toHex(userSecretKey(masters[i], header)), k.usk);
    keys.set(k.service_id, bytes(k.usk));
  });
  const key = await openWithUserKeys(
    header,
    fromBase64(vectors.sealed.box),
    keys,
  );
  assert.equal(toHex(key), vectors.sealed.period_key);
  // Every share, opened with the pairing, equals the one Rust's server answers with.
  vectors.shares.forEach((s, i) => {
    const got = shareFromUserKey(
      header,
      i,
      bytes(vectors.user_secret_keys[i].usk),
    );
    assert.equal(got.index, s.index);
    assert.equal(toHex(got.share), s.share);
  });
  assert.equal(
    sharesMatchHeader(
      header,
      vectors.shares.map((s) => ({ index: s.index, share: bytes(s.share) })),
    ),
    true,
  );
});

test("a header whose shares do not agree is found out; one server's key alone opens nothing", async () => {
  const header = parseHeader(fromBase64(vectors.sealed.header));
  const shares = vectors.shares.map((s) => ({
    index: s.index,
    share: bytes(s.share),
  }));
  const bent = parseHeader(fromBase64(vectors.sealed.header));
  bent.lockedRandomness[0] ^= 1;
  assert.equal(sharesMatchHeader(bent, shares), false);
  const one = new Map([
    [
      vectors.user_secret_keys[0].service_id,
      bytes(vectors.user_secret_keys[0].usk),
    ],
  ]);
  assert.equal(
    await openWithUserKeys(header, fromBase64(vectors.sealed.box), one),
    null,
  );
});

test("the upstream TypeScript library's own test vector checks out (its randomness opens its nonce)", () => {
  // `typescript_test_vector` in crates/buzz-sealed/src/seal/mod.rs: an object sealed by Mysten Labs' TypeScript code.
  const raw = fromBase64(
    "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAECAwQDAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEqAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAALCAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAMeAgCEy0p0JVyGZjTiAwvuhfbZgRbVf6B/7mt4YBW+QVwzyxJvwg7EWKC3fsVYdwiazbEZrmUt+DVDuTiiIvecSoBHN0eOW5WN77xC9ZX5IDVDqyLgP0/CzLPZav3kQES7HlkDUTPTRQGs51AtW3VBP7XW8eVDynrkuNBIAlmK8VpacwqhfgGc9jEeEyI8Radr3vFWawYpBc9NHdRgvD9GRmqhg0aGM4iKmAvnny2XR2i+O59QCk8K77YYsMPCSybazYjQGnUB2DGYvu/mXWg1dle5PPqH004F0vjlyHbNU+IQ+j4AJ2JiOXauUC7qc6NHcDrPkrdwyo4vMO7sxDK54lb719lK5r0M86MwXQEEAQIDBA==",
  );
  const header = {
    namespace: raw.slice(1, 33),
    contentId: raw.slice(34, 38),
    servers: [0, 1, 2].map((i) => ({
      id: raw.slice(39 + i * 33, 71 + i * 33),
      index: raw[71 + i * 33],
    })),
    threshold: raw[138],
    nonce: raw.slice(140, 236),
    lockedShares: [0, 1, 2].map((i) => raw.slice(237 + i * 32, 269 + i * 32)),
    lockedRandomness: raw.slice(333, 365),
  };
  assert.equal(raw[139], 0);
  assert.equal(header.threshold, 2);
  const masterKeys = [
    "GpR7SBGd3si0yeCtH/Zf5SbMT8b7wwTi532/NPGNCZI=",
    "bbcjgCVjr8bl3To5S7cQdYEA/o1Tnr4jTk+uZ1ifs8A=",
    "QHBhV16RiH4JfZBofMLa4yHS4qX6Nv8Je0MlB4W2BV0=",
  ].map((text) => BigInt(`0x${toHex(fromBase64(text))}`));
  const shares = masterKeys.map((master, i) =>
    shareFromUserKey(header, i, userSecretKey(master, header)),
  );
  assert.equal(sharesMatchHeader(header, shares), true);
  const bent = {
    ...header,
    lockedShares: header.lockedShares.map((s, i) =>
      i === 0 ? s.map((b) => b ^ 1) : s,
    ),
  };
  assert.equal(sharesMatchHeader(bent, shares), false);
});

test("a server's proof that it holds its key is checked against Rust's: good ones pass, any changed byte fails", () => {
  for (const s of vectors.servers) {
    const got = verifyServiceInfo(s.service_info);
    assert.ok(got);
    assert.equal(toHex(got.id), s.id);
    assert.equal(toHex(got.publicKey), s.public_key);
  }
  const info = vectors.servers[0].service_info;
  assert.equal(
    verifyServiceInfo({
      ...info,
      service_id: vectors.servers[1].service_info.service_id,
    }),
    null,
  );
  assert.equal(
    verifyServiceInfo({ ...info, public_key: vectors.servers[1].public_key }),
    null,
  );
  assert.equal(
    verifyServiceInfo({
      ...info,
      proof_of_possession: vectors.servers[1].service_info.proof_of_possession,
    }),
    null,
  );
  assert.equal(
    verifyServiceInfo({
      ...info,
      proof_of_possession: `00${info.proof_of_possession.slice(2)}`,
    }),
    null,
  );
  assert.equal(verifyServiceInfo({ ...info, public_key: "00" }), null);
});

const sealOne = (periodKey, extra = {}) =>
  sealPeriodKey({
    chainId: vectors.chain_id,
    access: vectors.access,
    plan,
    period: vectors.period,
    servers: serverKeys,
    threshold: 2,
    periodKey,
    ...extra,
  });

test("a key sealed here opens by the pairing with Rust's secret keys, and by shares, and the shares agree", async () => {
  const periodKey = Uint8Array.from({ length: 32 }, (_, i) => 200 - i);
  const sealed = await sealOne(periodKey);
  assert.equal(sealed.box.length, 48);
  assert.equal(fromBase64(sealed.headerBase64).length, 398);
  assert.equal(toHex(sealed.header.contentId), vectors.content_id);
  assert.equal(toHex(sealed.header.namespace), vectors.namespace);
  const keys = new Map(
    vectors.user_secret_keys.map((k) => [k.service_id, bytes(k.usk)]),
  );
  assert.equal(
    toHex(await openWithUserKeys(sealed.header, sealed.box, keys)),
    toHex(periodKey),
  );
  const shares = sealed.header.servers.map((_, i) =>
    shareFromUserKey(sealed.header, i, bytes(vectors.user_secret_keys[i].usk)),
  );
  assert.equal(sharesMatchHeader(sealed.header, shares), true);
  for (const pick of [
    [0, 1],
    [1, 2],
    [0, 2],
  ]) {
    assert.equal(
      toHex(
        await openSealedKey(
          sealed.header,
          sealed.box,
          pick.map((i) => shares[i]),
        ),
      ),
      toHex(periodKey),
    );
  }
  assert.equal(
    await openSealedKey(sealed.header, sealed.box, [shares[0]]),
    null,
  );
});

test("two seals of one key differ (fresh randomness each time), and another period's keys do not open it", async () => {
  const periodKey = new Uint8Array(32).fill(9);
  const a = await sealOne(periodKey);
  const b = await sealOne(periodKey);
  assert.notEqual(a.headerBase64, b.headerBase64);
  const later = await sealOne(periodKey, { period: vectors.period + 1 });
  assert.equal(
    toHex(later.header.contentId),
    toHex(planContentId(plan, vectors.period + 1)),
  );
  const keys = new Map(
    vectors.user_secret_keys.map((k) => [k.service_id, bytes(k.usk)]),
  );
  assert.equal(await openWithUserKeys(later.header, later.box, keys), null);
});

test("sealing refuses a bad threshold, a bad key, and a server key that is not a point", async () => {
  const key = new Uint8Array(32);
  await assert.rejects(sealOne(key, { threshold: 0 }));
  await assert.rejects(sealOne(key, { threshold: 4 }));
  await assert.rejects(sealOne(new Uint8Array(31)));
  await assert.rejects(sealOne(key, { servers: [] }));
  await assert.rejects(
    sealOne(key, {
      servers: [
        {
          id: bytes(vectors.servers[0].id),
          publicKey: new Uint8Array(96).fill(1),
        },
      ],
    }),
  );
});

test("sealing refuses a server id that is not 32 bytes and a server listed twice, so no unreadable header is published", async () => {
  const key = new Uint8Array(32);
  const [first, second] = serverKeys;
  await assert.rejects(
    sealOne(key, {
      servers: [{ ...first, id: first.id.slice(0, 31) }, second],
    }),
    /32 bytes/,
  );
  await assert.rejects(
    sealOne(key, {
      servers: [{ ...first, id: new Uint8Array(33) }, second],
    }),
    /32 bytes/,
  );
  await assert.rejects(
    sealOne(key, { servers: [first, { ...second, id: first.id }] }),
    /twice/,
  );
  // The good set still seals and its header reads back.
  const sealed = await sealOne(key);
  assert.ok(headerFromBase64(sealed.headerBase64));
});

// The other direction, against the real Rust code: the example opens what this file sealed, both ways. It needs the
// example built (`cargo build -p creabuzz-key-server --example js_vectors`); without it this test says so and passes.
const example =
  process.env.SEAL_RUST_EXAMPLE ??
  new URL("../../../../target/debug/examples/js_vectors", import.meta.url)
    .pathname;

test("Rust opens what this code sealed (shares and pairing, every share checked)", {
  skip:
    !existsSync(example) &&
    "build the Rust example to run this (see the file header)",
}, async () => {
  const cases = [];
  for (const [label, period, threshold] of [
    ["period 3, 2 of 3", 3, 2],
    ["period 0, 1 of 3", 0, 1],
    ["period 4294967295, 3 of 3", 4294967295, 3],
  ]) {
    const periodKey = crypto.getRandomValues(new Uint8Array(32));
    const sealed = await sealOne(periodKey, { period, threshold });
    cases.push({
      label,
      chain_id: vectors.chain_id,
      access: vectors.access,
      plan: vectors.plan,
      period,
      threshold,
      header: sealed.headerBase64,
      box: toBase64(sealed.box),
      period_key: toHex(periodKey),
    });
  }
  const dir = mkdtempSync(join(tmpdir(), "seal-js-"));
  try {
    const file = join(dir, "js-sealed.json");
    writeFileSync(file, JSON.stringify({ cases }));
    const out = execFileSync(example, ["check", file], { encoding: "utf8" });
    for (const c of cases) assert.match(out, new RegExp(`ok  ${c.label}`));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
