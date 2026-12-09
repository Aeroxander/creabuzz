import assert from "node:assert/strict";
import test from "node:test";

import {
  DESCRIPTOR_MISMATCH,
  descriptorMatches,
  sendKnownPart,
} from "./descriptor-check.ts";

const HASH = "ab".repeat(32);
const part = { hash: HASH, bytes: 1234 };

test("the server's answer matches only with the same hash and length", () => {
  assert.equal(descriptorMatches({ sha256: HASH, size: 1234 }, part), true);
  // Upper-case hex is the same name.
  assert.equal(
    descriptorMatches({ sha256: HASH.toUpperCase(), size: 1234 }, part),
    true,
  );
});

test("a different hash, a different length or a missing answer is refused", () => {
  assert.equal(
    descriptorMatches({ sha256: "cd".repeat(32), size: 1234 }, part),
    false,
  );
  assert.equal(descriptorMatches({ sha256: HASH, size: 1233 }, part), false);
  assert.equal(descriptorMatches({ sha256: HASH, size: "1234" }, part), false);
  assert.equal(descriptorMatches({ size: 1234 }, part), false);
  assert.equal(descriptorMatches({ sha256: HASH }, part), false);
  assert.equal(descriptorMatches(null, part), false);
  assert.equal(descriptorMatches(undefined, part), false);
});

test("an upload counts only when the server's answer names the very file sent", async () => {
  const good = { url: "https://s.test/x", sha256: HASH, size: 1234 };
  let sent = 0;
  const send = (answer) => () => {
    sent += 1;
    return Promise.resolve(answer);
  };
  assert.equal(await sendKnownPart(1234, part, send(good)), good);
  // Another hash, or a length off by one, in the answer: the upload failed.
  await assert.rejects(
    sendKnownPart(1234, part, send({ ...good, sha256: "cd".repeat(32) })),
    new Error(DESCRIPTOR_MISMATCH),
  );
  await assert.rejects(
    sendKnownPart(1234, part, send({ ...good, size: 1235 })),
    new Error(DESCRIPTOR_MISMATCH),
  );
  assert.equal(sent, 3);
  // A body of another length than the part is never sent at all.
  await assert.rejects(
    sendKnownPart(1233, part, send(good)),
    new Error(DESCRIPTOR_MISMATCH),
  );
  assert.equal(sent, 3);
});
