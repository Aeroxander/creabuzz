import assert from "node:assert/strict";
import test from "node:test";

import { MAX_BOX_BYTES } from "@creaton/core/storage/key-box.ts";
import { finalizeEvent, getPublicKey } from "nostr-tools/pure";
import {
  boxPartFrom,
  boxRecordName,
  boxRecordTemplate,
  isAccountPlan,
  MAX_READ_BOX_BYTES,
} from "./box-record.ts";

const NSEC = new Uint8Array(32).fill(5);
const CREATOR = getPublicKey(NSEC);
const HASH = "ab".repeat(32);

function sign(secret, template) {
  return finalizeEvent(
    {
      ...template,
      created_at: template.created_at ?? 1_000,
    },
    secret,
  );
}
const recordOf = (period, part, at = 1_000) =>
  sign(NSEC, boxRecordTemplate({ period, part, at }));

test("the record names the box for one period by hash and length, under a name that holds the period", () => {
  const template = boxRecordTemplate({
    period: 3,
    part: { hash: HASH, bytes: 200 },
    at: 55,
  });
  assert.equal(template.kind, 30078);
  assert.deepEqual(template.tags, [
    ["d", "creaton-key-box:3"],
    ["x", HASH],
    ["size", "200"],
  ]);
  assert.equal(template.created_at, 55);
  assert.equal(boxRecordName(3), "creaton-key-box:3");
});

test("a record is refused before it is signed when it names a hash or a length no page reads", () => {
  for (const part of [
    { hash: "nope", bytes: 10 },
    { hash: HASH.toUpperCase(), bytes: 10 },
    { hash: HASH, bytes: 0 },
    { hash: HASH, bytes: 1.5 },
    { hash: HASH, bytes: MAX_READ_BOX_BYTES + 1 },
  ]) {
    assert.throws(() => boxRecordTemplate({ period: 1, part, at: 1 }), Error);
  }
  assert.ok(MAX_READ_BOX_BYTES <= MAX_BOX_BYTES);
  assert.throws(() => boxRecordName(-1), /whole number/);
});

test("the creator's own record gives the box for its period", () => {
  const found = boxPartFrom(CREATOR, 2, [
    recordOf(2, { hash: HASH, bytes: 120 }),
  ]);
  assert.deepEqual(found?.part, { hash: HASH, bytes: 120 });
  assert.equal(isAccountPlan(CREATOR), true);
  assert.equal(isAccountPlan("some-plan"), false);
});

test("a record for another period, or from anyone but the plan, is not followed", () => {
  const mine = recordOf(1, { hash: HASH, bytes: 120 });
  assert.equal(boxPartFrom(CREATOR, 2, [mine]), null);
  const stranger = sign(
    new Uint8Array(32).fill(6),
    boxRecordTemplate({ period: 2, part: { hash: HASH, bytes: 120 }, at: 1 }),
  );
  assert.equal(boxPartFrom(CREATOR, 2, [stranger]), null);
  assert.equal(boxPartFrom("not-a-key", 2, [mine]), null);
});

test("a record with a bad signature, a repeated name or a length no page reads is not followed", () => {
  const good = recordOf(2, { hash: HASH, bytes: 120 });
  // As read from the server: plain data, with nothing remembered about having been checked.
  const changed = JSON.parse(JSON.stringify(good));
  changed.tags = changed.tags.map((t) =>
    t[0] === "x" ? ["x", "cd".repeat(32)] : t,
  );
  assert.equal(boxPartFrom(CREATOR, 2, [changed]), null);
  const twice = sign(NSEC, {
    kind: 30078,
    tags: [...good.tags, ["x", "cd".repeat(32)]],
    content: "",
  });
  assert.equal(boxPartFrom(CREATOR, 2, [twice]), null);
  const huge = sign(NSEC, {
    kind: 30078,
    tags: [
      ["d", "creaton-key-box:2"],
      ["x", HASH],
      ["size", String(MAX_READ_BOX_BYTES + 1)],
    ],
    content: "",
  });
  assert.equal(boxPartFrom(CREATOR, 2, [huge]), null);
  const odd = sign(NSEC, {
    kind: 30078,
    tags: [
      ["d", "creaton-key-box:2"],
      ["x", HASH],
      ["size", "0120"],
    ],
    content: "",
  });
  assert.equal(boxPartFrom(CREATOR, 2, [odd]), null);
});

test("the newest good record wins", () => {
  const older = recordOf(2, { hash: HASH, bytes: 100 }, 1_000);
  const newer = recordOf(2, { hash: "cd".repeat(32), bytes: 200 }, 2_000);
  assert.equal(boxPartFrom(CREATOR, 2, [older, newer])?.part.bytes, 200);
  assert.equal(boxPartFrom(CREATOR, 2, [newer, older])?.part.bytes, 200);
});
