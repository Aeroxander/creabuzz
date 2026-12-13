// The lock file of an item for sale: it builds in one canonical form, reads back, and is accepted for an item only when its
// header, plan, item number and list are the ones the chain and the page expect. Each refusal is its own case.
// Run with: node --experimental-strip-types --test src/storage/lock-file.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { itemTail } from "./access-ids.ts";
import {
  buildLockFile,
  checkLock,
  isSealedKey,
  lockFileHash,
  LOCK_FILE_VERSION,
  MAX_LOCK_FILE_BYTES,
  parseLockFile,
} from "./lock-file.ts";
import { sealItemKey, sealPeriodKey } from "./seal-ibe.ts";
import { bytesFromHex, toBase64 } from "./seal-math.ts";
import { vectors } from "./seal-testing.mjs";

const bytes = (hex) => bytesFromHex(hex);
const serverKeys = vectors.servers.map((s) => ({
  id: bytes(s.id),
  publicKey: bytes(s.public_key),
}));
const serverIds = vectors.servers.map((s) => s.id);
const PLAN = "cd".repeat(32);
const LIST = "ab".repeat(32);
const itemKey = new Uint8Array(32).fill(7);

async function sealed(overrides = {}) {
  const made = await sealItemKey({
    chainId: vectors.chain_id,
    access: vectors.access,
    plan: bytes(PLAN),
    item: 3,
    servers: serverKeys,
    threshold: 2,
    periodKey: itemKey,
    ...overrides,
  });
  return { header: made.headerBase64, box: toBase64(made.box) };
}

const expectFor = (more = {}) => ({
  chainId: vectors.chain_id,
  sales: vectors.access,
  plan: PLAN,
  number: 3,
  list: LIST,
  serverIds,
  ...more,
});

test("a lock file builds in one canonical form and reads back", async () => {
  const key = await sealed();
  const { bytes: file, hash } = buildLockFile({ sealed: key, list: LIST });
  assert.ok(file.length < 2048, "a real one is well under the cap");
  assert.equal(hash, lockFileHash(file));
  assert.match(hash, /^[0-9a-f]{64}$/);
  const text = new TextDecoder().decode(file);
  assert.ok(text.startsWith(`{"v":${LOCK_FILE_VERSION},"header":"`));
  assert.ok(!text.includes(" ") && !text.includes("\n"));
  assert.deepEqual(parseLockFile(file), { ...key, list: LIST });
  // The same input always gives the same bytes.
  assert.deepEqual(buildLockFile({ sealed: key, list: LIST }).bytes, file);
});

test("a file that is not exactly the canonical shape is not a lock file, each in its own way", async () => {
  const key = await sealed();
  const { bytes: file } = buildLockFile({ sealed: key, list: LIST });
  const text = new TextDecoder().decode(file);
  const enc = (s) => new TextEncoder().encode(s);
  assert.equal(
    parseLockFile(enc(text.replace('"v":1', '"v":2'))),
    null,
    "unknown version",
  );
  assert.equal(
    parseLockFile(enc(text.replace(/\}$/, ',"x":1}'))),
    null,
    "an extra key",
  );
  assert.equal(
    parseLockFile(enc(text.replace('"box"', '"bax"'))),
    null,
    "a renamed key",
  );
  assert.equal(
    parseLockFile(enc(text.replace('"list":"', '"list":"A'))),
    null,
    "a bad list",
  );
  assert.equal(
    parseLockFile(
      enc(text.replace(`"list":"${LIST}"`, `"list":"${"AB".repeat(32)}"`)),
    ),
    null,
    "an upper-case list",
  );
  assert.equal(
    parseLockFile(enc(text.replace(/"box":"[^"]*"/, '"box":"!!!"'))),
    null,
    "bad base64",
  );
  assert.equal(
    parseLockFile(enc(text.replace(/"box":"[^"]*"/, '"box":""'))),
    null,
    "an empty box",
  );
  assert.equal(
    parseLockFile(enc(text.replace(":", ": "))),
    null,
    "spaces: not the canonical bytes",
  );
  assert.equal(parseLockFile(enc(`[${text}]`)), null, "an array");
  assert.equal(parseLockFile(enc("not json")), null);
  assert.equal(parseLockFile(Uint8Array.of(0xff, 0xfe)), null, "not UTF-8");
  assert.equal(
    parseLockFile(new Uint8Array(MAX_LOCK_FILE_BYTES + 1).fill(32)),
    null,
    "over the size cap",
  );
  assert.notEqual(parseLockFile(file), null, "the real one still reads");
});

test("building refuses what cannot be a lock", async () => {
  const key = await sealed();
  assert.throws(
    () => buildLockFile({ sealed: { header: "", box: key.box }, list: LIST }),
    RangeError,
  );
  assert.throws(
    () => buildLockFile({ sealed: key, list: "AB".repeat(32) }),
    RangeError,
  );
  assert.throws(() => buildLockFile({ sealed: key, list: "ab" }), RangeError);
});

test("isSealedKey is the one rule the library and the lock file share", () => {
  assert.equal(isSealedKey({ header: "AAAA", box: "BBBB" }), true);
  assert.equal(isSealedKey({ header: "", box: "BBBB" }), false);
  assert.equal(isSealedKey({ header: "A".repeat(4097), box: "BB" }), false);
  assert.equal(isSealedKey({ header: "AA!A", box: "BBBB" }), false);
  assert.equal(isSealedKey(null), false);
  assert.equal(isSealedKey({ header: 1, box: 2 }), false);
});

test("a lock for this item, plan, list and servers is accepted", async () => {
  const key = await sealed();
  const file = parseLockFile(buildLockFile({ sealed: key, list: LIST }).bytes);
  const verdict = checkLock(file, expectFor());
  assert.equal(verdict.ok, true);
  assert.deepEqual(verdict.sealed, key);
  // The plan may carry 0x and either case.
  assert.equal(
    checkLock(file, expectFor({ plan: `0x${PLAN.toUpperCase()}` })).ok,
    true,
  );
});

test("a header that does not read is bad-file", () => {
  const file = { header: "AAAA", box: "AAAA", list: LIST };
  assert.deepEqual(checkLock(file, expectFor()), {
    ok: false,
    why: "bad-file",
  });
});

test("a lock sealed for another contract is wrong-namespace", async () => {
  const key = await sealed({ access: `0x${"11".repeat(20)}` });
  const file = { ...key, list: LIST };
  assert.deepEqual(checkLock(file, expectFor()), {
    ok: false,
    why: "wrong-namespace",
  });
  const other = await sealed();
  assert.deepEqual(
    checkLock(
      { ...other, list: LIST },
      expectFor({ chainId: vectors.chain_id + 1 }),
    ),
    {
      ok: false,
      why: "wrong-namespace",
    },
  );
});

test("a lock sealed for another plan is wrong-plan", async () => {
  const key = await sealed({ plan: bytes("ee".repeat(32)) });
  assert.deepEqual(checkLock({ ...key, list: LIST }, expectFor()), {
    ok: false,
    why: "wrong-plan",
  });
});

test("a lock sealed for another item number is wrong-item, and a period lock is not an item", async () => {
  const key = await sealed({ item: 4 });
  assert.deepEqual(checkLock({ ...key, list: LIST }, expectFor()), {
    ok: false,
    why: "wrong-item",
  });
  const period = await sealPeriodKey({
    chainId: vectors.chain_id,
    access: vectors.access,
    plan: bytes(PLAN),
    period: 3,
    servers: serverKeys,
    threshold: 2,
    periodKey: itemKey,
  });
  const asFile = {
    header: period.headerBase64,
    box: toBase64(period.box),
    list: LIST,
  };
  assert.deepEqual(
    checkLock(asFile, expectFor()),
    { ok: false, why: "wrong-item" },
    "period 3 is not item 3",
  );
  assert.equal(itemTail(3), 0x80000003);
});

test("a file that names another list than the chain's is wrong-list", async () => {
  const key = await sealed();
  assert.deepEqual(checkLock({ ...key, list: "cc".repeat(32) }, expectFor()), {
    ok: false,
    why: "wrong-list",
  });
  // The expected list is the chain's, never taken from the file: the file agreeing with itself is not enough.
  assert.deepEqual(
    checkLock({ ...key, list: LIST }, expectFor({ list: "dd".repeat(32) })),
    { ok: false, why: "wrong-list" },
  );
});

test("a lock whose servers this build cannot ask is too-few-servers", async () => {
  const key = await sealed();
  const file = { ...key, list: LIST };
  assert.deepEqual(checkLock(file, expectFor({ serverIds: [serverIds[0]] })), {
    ok: false,
    why: "too-few-servers",
  });
  assert.deepEqual(
    checkLock(file, expectFor({ serverIds: ["99".repeat(32)] })),
    { ok: false, why: "too-few-servers" },
  );
  assert.equal(
    checkLock(file, expectFor({ serverIds: [serverIds[0], serverIds[1]] })).ok,
    true,
    "a threshold's worth is enough",
  );
  assert.equal(
    checkLock(
      file,
      expectFor({ serverIds: serverIds.map((id) => `0x${id.toUpperCase()}`) }),
    ).ok,
    true,
  );
});

test("tampered bytes no longer have the chain's hash", async () => {
  const key = await sealed();
  const { bytes: file, hash } = buildLockFile({ sealed: key, list: LIST });
  const tampered = file.slice();
  tampered[tampered.length - 5] ^= 1;
  assert.notEqual(
    lockFileHash(tampered),
    hash,
    "the chain's hash refuses it before anything is parsed",
  );
});

test("a re-sealed lock for the same item key and list opens the same list and is accepted against the unchanged chain", async () => {
  const first = await sealed();
  const again = await sealed(); // new random shares, the same item key
  assert.notDeepEqual(first, again, "the servers' shares differ");
  assert.equal(checkLock({ ...again, list: LIST }, expectFor()).ok, true);
  // A re-seal that names another list is wrong-list against the chain.
  assert.deepEqual(
    checkLock({ ...again, list: "ee".repeat(32) }, expectFor()),
    { ok: false, why: "wrong-list" },
  );
});
