import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildRuleset,
  domainHash,
  generateServerKeypair,
  jcs,
  rulesetHash,
  rulesetsCompatible,
  sha256Hex,
  signDomain,
  verifyDomain,
  verifyRulesetDescriptor,
} from "../src/index.js";

test("JCS sorts keys by UTF-16 code units, preserves array order and serializes numbers like ECMAScript", () => {
  assert.equal(jcs({ b: 1, a: 2 }), '{"a":2,"b":1}');
  assert.equal(jcs({ z: { y: 1, x: 2 }, a: [3, { d: 4, c: 5 }] }), '{"a":[3,{"c":5,"d":4}],"z":{"x":2,"y":1}}');
  assert.equal(jcs([-0, 1e21, 1.5, -3]), "[0,1e+21,1.5,-3]");
  assert.equal(jcs("\u00e9\u{1f600}"), JSON.stringify("\u00e9\u{1f600}"));
  assert.equal(sha256Hex("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
});

test("JCS rejects non-JSON values, cycles, lone surrogates and non-plain objects", () => {
  assert.throws(() => jcs(Number.NaN), /non-finite/i);
  assert.throws(() => jcs(Infinity), /non-finite/i);
  assert.throws(() => jcs(undefined as never), /unsupported|not a JSON value/i);
  assert.throws(() => jcs({ a: undefined } as never), /not a JSON value/i);
  assert.throws(() => jcs(BigInt(1) as never), /unsupported/i);
  assert.throws(() => jcs({ a: "\ud800" } as never), /surrogate/i);
  assert.throws(() => jcs(new Date() as never), /plain objects/i);
  const cyclic: Record<string, unknown> = {};
  cyclic.self = cyclic;
  assert.throws(() => jcs(cyclic as never), /cyclic/i);
});

test("domain hashing is deterministic and domain-separated", () => {
  const payload = { b: 1, a: 2 };
  assert.equal(domainHash("domain-one", payload), domainHash("domain-one", { a: 2, b: 1 }));
  assert.notEqual(domainHash("domain-one", payload), domainHash("domain-two", payload));
  assert.notEqual(signDomain("d1", payload, generateServerKeypair().secretKey), signDomain("d2", payload, generateServerKeypair().secretKey));
});

test("ruleset hash changes when rules or versions change; compatibility requires the same hash", () => {
  const base = buildRuleset({
    gameId: "plaza",
    engine: "creaton-world-v1",
    engineVersion: "0.1.0",
    stateSchemaVersion: 1,
    assetSchemaVersion: 1,
    economyMode: "none",
    rules: { maxPlayers: 32, tickHz: 10 },
  });
  assert.equal(verifyRulesetDescriptor(base).ok, true);
  assert.equal(base.rulesetHash, rulesetHash(base));
  const reordered = buildRuleset({
    gameId: "plaza",
    engine: "creaton-world-v1",
    engineVersion: "0.1.0",
    stateSchemaVersion: 1,
    assetSchemaVersion: 1,
    economyMode: "none",
    rules: { tickHz: 10, maxPlayers: 32 },
  });
  assert.equal(reordered.rulesetHash, base.rulesetHash);
  assert.equal(rulesetsCompatible(base, reordered), true);

  const changedRules = buildRuleset({
    gameId: "plaza",
    engine: "creaton-world-v1",
    engineVersion: "0.1.0",
    stateSchemaVersion: 1,
    assetSchemaVersion: 1,
    economyMode: "none",
    rules: { maxPlayers: 64, tickHz: 10 },
  });
  assert.notEqual(changedRules.rulesetHash, base.rulesetHash);
  assert.equal(rulesetsCompatible(base, changedRules), false);

  const changedEngine = buildRuleset({
    gameId: "plaza",
    engine: "creaton-world-v1",
    engineVersion: "0.2.0",
    stateSchemaVersion: 1,
    assetSchemaVersion: 1,
    economyMode: "none",
    rules: { maxPlayers: 32, tickHz: 10 },
  });
  assert.notEqual(changedEngine.rulesetHash, base.rulesetHash);
  assert.equal(rulesetsCompatible(base, changedEngine), false);

  const tampered = { ...base, rulesetHash: "0".repeat(64) };
  assert.deepEqual(verifyRulesetDescriptor(tampered), { ok: false, reason: "ruleset_hash_mismatch" });
});

test("verifyDomain rejects malformed signatures and wrong keys", () => {
  const a = generateServerKeypair();
  const b = generateServerKeypair();
  const signature = signDomain("test-domain", { hello: "world" }, a.secretKey);
  assert.equal(verifyDomain("test-domain", { hello: "world" }, signature, a.pubkey), true);
  assert.equal(verifyDomain("test-domain", { hello: "world" }, signature, b.pubkey), false);
  assert.equal(verifyDomain("other-domain", { hello: "world" }, signature, a.pubkey), false);
  assert.equal(verifyDomain("test-domain", { hello: "world" }, "not-a-signature", a.pubkey), false);
});
