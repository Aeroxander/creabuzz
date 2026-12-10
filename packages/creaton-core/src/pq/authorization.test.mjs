// What authorize refuses to sign and what checkAuthorization refuses to accept. Run with:
// node --experimental-strip-types --no-warnings --test src/pq/authorization.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { authorize, checkAuthorization } from "./authorization.ts";
import { hex } from "./hex.ts";
import { publicKeyOf } from "./mldsa.ts";
import {
  AGENT,
  DEADLINE,
  GRANT_VALUES,
  keyHash,
  OWNER,
  WHERE,
} from "./pq-testing.mjs";

test("a grant the contract would refuse is not signed, and a kind that does not exist is not either", () => {
  assert.equal(authorize(OWNER, WHERE, "grant", 0, GRANT_VALUES).kind, "grant");
  for (const bad of [
    { maxPerPayment: 0n },
    { totalAllowance: 1n },
    { recipients: [] },
    { validUntil: GRANT_VALUES.validAfter - 1 },
  ])
    assert.throws(
      () => authorize(OWNER, WHERE, "grant", 0, { ...GRANT_VALUES, ...bad }),
      /this grant would be refused/,
      Object.keys(bad).join(),
    );
  assert.throws(
    () => authorize(OWNER, WHERE, "nonsense", 0, { deadline: DEADLINE }),
    /no such kind of message/,
  );
});

test("an authorization whose message, key hash or signature is not its fields' is refused with the reason", () => {
  const auth = authorize(OWNER, WHERE, "revokeAll", 7, { deadline: DEADLINE });
  assert.deepEqual(checkAuthorization(auth), { ok: true });
  // a message that is another message (a nonce flipped inside it)
  const flipped = `0x${auth.message.slice(2, -2)}${auth.message.endsWith("00") ? "01" : "00"}`;
  const wrongMessage = checkAuthorization({ ...auth, message: flipped });
  assert.equal(wrongMessage.ok, false);
  assert.match(wrongMessage.why, /not the encoding of the fields/);
  // a key hash that is another key's
  const wrongHash = checkAuthorization({ ...auth, keyHash: keyHash(AGENT) });
  assert.equal(wrongHash.ok, false);
  assert.match(wrongHash.why, /key hash is not the key's/);
  // another key's public key with this key's hash
  const otherKey = checkAuthorization({
    ...auth,
    publicKey: hex(publicKeyOf(AGENT)),
  });
  assert.equal(otherKey.ok, false);
  // a signature that is another's
  const other = authorize(OWNER, WHERE, "revokeAll", 8, { deadline: DEADLINE });
  const wrongSignature = checkAuthorization({
    ...auth,
    signature: other.signature,
  });
  assert.equal(wrongSignature.ok, false);
  assert.match(wrongSignature.why, /signature does not verify/);
  // a key that is not a key at all
  assert.equal(checkAuthorization({ ...auth, publicKey: "0x12" }).ok, false);
});
