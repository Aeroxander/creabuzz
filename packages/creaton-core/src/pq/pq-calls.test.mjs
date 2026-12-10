// Every agent-wallet call builder, read back with the ABI: the right contract, the right function, the right arguments.
// A few are also pinned against `cast calldata` (run when cast is at hand; skipped loudly otherwise), and the contracts'
// refusals are read back into their names. Run with: node --experimental-strip-types --test src/pq/pq-calls.test.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { selectorOf } from "../launchpad/evmAbi.ts";
import { decodeCall, errorSignatures } from "../pot/abi-codec.ts";
import {
  PQ_ACCOUNT_ABI,
  PQ_FACTORY_ABI,
  PQ_REGISTRY_ABI,
} from "./abis.generated.ts";
import { authorize } from "./authorization.ts";
import { expandKey } from "./mldsa.ts";
import { fromHex, hex } from "./hex.ts";
import * as calls from "./pq-calls.ts";
import {
  ACCOUNT,
  AGENT,
  AGENT2,
  DEADLINE,
  DOLLAR,
  FACTORY,
  FOUNDER,
  GRANT_ID,
  GRANT_VALUES,
  keyHash,
  OWNER,
  PAYEE,
  publicKeyHex,
  RECOVERY,
  REGISTRY,
  STRANGER,
  signedOfEveryKind,
  WHERE,
} from "./pq-testing.mjs";
import { publicKeyOf } from "./mldsa.ts";

function read(abi, call, to) {
  assert.equal(call.value, "0x0");
  assert.equal(call.to, to.toLowerCase());
  const found = decodeCall(abi, call.data);
  assert.ok(found, `calldata to ${call.to} is not in its ABI`);
  return found;
}

const signed = signedOfEveryKind();

test("register sends the 1,952-byte public key to the registry, as bytes or hex", () => {
  const pk = publicKeyOf(OWNER);
  for (const input of [pk, hex(pk)]) {
    const found = read(
      PQ_REGISTRY_ABI,
      calls.registerCall(REGISTRY, input),
      REGISTRY,
    );
    assert.equal(found.name, "register");
    assert.equal(found.args[0], hex(pk));
  }
  assert.throws(() => calls.registerCall(REGISTRY, pk.slice(1)), /1,952 bytes/);
  assert.throws(() => calls.registerCall("0x12", pk), /contract address/);
});

test("create names both key hashes, the delay and the salt", () => {
  const input = {
    ownerKeyHash: keyHash(OWNER),
    recoveryKeyHash: keyHash(RECOVERY),
    recoveryDelay: 3600,
    salt: `0x${"ab".repeat(32)}`,
  };
  const found = read(PQ_FACTORY_ABI, calls.createCall(FACTORY, input), FACTORY);
  assert.equal(found.name, "create");
  assert.deepEqual(found.args, [
    input.ownerKeyHash,
    input.recoveryKeyHash,
    3600n,
    input.salt,
  ]);
  for (const bad of [
    { ...input, ownerKeyHash: "0x12" },
    { ...input, salt: "nope" },
    { ...input, recoveryDelay: -1 },
    { ...input, recoveryDelay: 2n ** 64n },
  ])
    assert.throws(() => calls.createCall(FACTORY, bad));
});

const BUILDERS = {
  grant: calls.grantCall,
  revoke: calls.revokeCall,
  revokeAll: calls.revokeAllCall,
  rekeyGrant: calls.rekeyGrantCall,
  rotateOwner: calls.rotateOwnerCall,
  withdraw: calls.withdrawCall,
  cancelRecovery: calls.cancelRecoveryCall,
  scheduleRecoveryKey: calls.scheduleRecoveryKeyCall,
  pay: calls.payCall,
  initiateRecovery: calls.initiateRecoveryCall,
};

test("each signed call carries the expanded key of the signer and the signature, after its own fields", () => {
  for (const [kind, build] of Object.entries(BUILDERS)) {
    const auth = signed[kind];
    const found = read(PQ_ACCOUNT_ABI, build(ACCOUNT, auth), ACCOUNT);
    assert.equal(found.name, kind, kind);
    const [key, signature] = found.args.slice(-2);
    assert.equal(key, hex(expandKey(fromHex(auth.publicKey))), kind);
    assert.equal(fromHex(key).length, 38112);
    assert.equal(signature, auth.signature, kind);
    assert.equal(fromHex(signature).length, 3309);
  }
});

test("the fields of each signed call are the ones that were signed", () => {
  const at = (kind) =>
    read(PQ_ACCOUNT_ABI, BUILDERS[kind](ACCOUNT, signed[kind]), ACCOUNT).args;
  const d = BigInt(DEADLINE);
  const [g, gd] = at("grant");
  assert.deepEqual(g, [
    GRANT_ID,
    keyHash(AGENT),
    DOLLAR,
    GRANT_VALUES.recipients,
    5_000_000n,
    20_000_000n,
    BigInt(GRANT_VALUES.validAfter),
    BigInt(GRANT_VALUES.validUntil),
  ]);
  assert.equal(gd, d);
  assert.deepEqual(at("revoke").slice(0, 2), [GRANT_ID, d]);
  assert.deepEqual(at("revokeAll").slice(0, 1), [d]);
  assert.deepEqual(at("rekeyGrant").slice(0, 3), [
    GRANT_ID,
    keyHash(AGENT2),
    d,
  ]);
  assert.deepEqual(at("rotateOwner").slice(0, 2), [keyHash(STRANGER), d]);
  assert.deepEqual(at("withdraw").slice(0, 4), [
    DOLLAR,
    FOUNDER,
    3_000_000n,
    d,
  ]);
  assert.deepEqual(at("cancelRecovery").slice(0, 1), [d]);
  assert.deepEqual(at("scheduleRecoveryKey").slice(0, 2), [
    keyHash(STRANGER),
    d,
  ]);
  assert.deepEqual(at("pay").slice(0, 4), [GRANT_ID, PAYEE, 1_500_000n, d]);
  assert.deepEqual(at("initiateRecovery").slice(0, 3), [
    keyHash(STRANGER),
    keyHash(AGENT2),
    d,
  ]);
});

test("an authorization of another kind, for another account, or with a changed field is refused", () => {
  assert.throws(
    () => calls.revokeCall(ACCOUNT, signed.pay),
    /pay authorization, not a revoke/,
  );
  assert.throws(
    () =>
      calls.payCall("0x2222222222222222222222222222222222222222", signed.pay),
    /another account/,
  );
  const tampered = {
    ...signed.pay,
    values: { ...signed.pay.values, amount: "9000000" },
  };
  assert.throws(
    () => calls.payCall(ACCOUNT, tampered),
    /not the encoding of its fields/,
  );
});

test("finalize calls carry nothing but the selector", () => {
  for (const [build, name] of [
    [calls.finalizeRecoveryCall, "finalizeRecovery"],
    [calls.finalizeRecoveryKeyCall, "finalizeRecoveryKey"],
  ]) {
    const call = build(ACCOUNT);
    assert.equal(call.data, selectorOf(`${name}()`));
    assert.equal(read(PQ_ACCOUNT_ABI, call, ACCOUNT).name, name);
  }
});

// --- cast ---------------------------------------------------------------------------------------------------------

function castBinary() {
  if (process.env.CAST_BIN) return process.env.CAST_BIN;
  const onPath = spawnSync("cast", ["--version"], { encoding: "utf8" });
  if (!onPath.error && onPath.status === 0) return "cast";
  const home = join(process.env.HOME ?? "", ".foundry/bin/cast");
  return existsSync(home) ? home : "cast";
}
const CAST = castBinary();
const haveCast =
  spawnSync(CAST, ["--version"], { encoding: "utf8" }).status === 0;
const castCalldata = (sig, ...args) => {
  const out = spawnSync(CAST, ["calldata", sig, ...args], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  assert.equal(out.status, 0, out.stderr);
  return out.stdout.trim();
};
const skipCast = haveCast
  ? false
  : "SKIPPED: cast is not installed (set CAST_BIN or install Foundry). Nothing was compared.";

test("create matches cast byte for byte", { skip: skipCast }, () => {
  const input = {
    ownerKeyHash: keyHash(OWNER),
    recoveryKeyHash: keyHash(RECOVERY),
    recoveryDelay: 3600,
    salt: `0x${"ab".repeat(32)}`,
  };
  assert.equal(
    calls.createCall(FACTORY, input).data,
    castCalldata(
      "create(bytes32,bytes32,uint64,bytes32)",
      input.ownerKeyHash,
      input.recoveryKeyHash,
      "3600",
      input.salt,
    ),
  );
});

test("register, revoke, pay and grant match cast byte for byte", {
  skip: skipCast,
}, () => {
  assert.equal(
    calls.registerCall(REGISTRY, publicKeyOf(OWNER)).data,
    castCalldata("register(bytes)", publicKeyHex(OWNER)),
  );
  const keyOf = (a) => hex(expandKey(fromHex(a.publicKey)));
  const r = signed.revoke;
  assert.equal(
    calls.revokeCall(ACCOUNT, r).data,
    castCalldata(
      "revoke(bytes32,uint48,bytes,bytes)",
      GRANT_ID,
      String(DEADLINE),
      keyOf(r),
      r.signature,
    ),
  );
  const p = signed.pay;
  assert.equal(
    calls.payCall(ACCOUNT, p).data,
    castCalldata(
      "pay(bytes32,address,uint128,uint48,bytes,bytes)",
      GRANT_ID,
      PAYEE,
      "1500000",
      String(DEADLINE),
      keyOf(p),
      p.signature,
    ),
  );
  const g = signed.grant;
  const v = GRANT_VALUES;
  const tuple = `(${v.grantId},${v.operatorKeyHash},${v.token},[${v.recipients.join(",")}],${v.maxPerPayment},${v.totalAllowance},${v.validAfter},${v.validUntil})`;
  assert.equal(
    calls.grantCall(ACCOUNT, g).data,
    castCalldata(
      "grant((bytes32,bytes32,address,address[],uint128,uint128,uint48,uint48),uint48,bytes,bytes)",
      tuple,
      String(DEADLINE),
      keyOf(g),
      g.signature,
    ),
  );
});

// --- refusals -----------------------------------------------------------------------------------------------------

test("the contracts' own errors are read back into their names", () => {
  const names = errorSignatures(PQ_ACCOUNT_ABI).map((s) => s.split("(")[0]);
  for (const name of [
    "BadSignature",
    "Expired",
    "WrongKey",
    "GrantExists",
    "BadGrant",
    "GrantNotLive",
    "NotRecipient",
    "OverPaymentLimit",
    "OverAllowance",
    "TransferFailed",
    "RecoveryPending",
    "NothingPending",
    "TooEarly",
    "KeyNotRegistered",
    "BadConfig",
  ])
    assert.ok(names.includes(name), name);
  const sig = errorSignatures(PQ_ACCOUNT_ABI).find((s) =>
    s.startsWith("OverAllowance"),
  );
  assert.equal(calls.pqRefusal(selectorOf(sig))?.name, "OverAllowance");
  const registry = errorSignatures(PQ_REGISTRY_ABI).find((s) =>
    s.startsWith("DegenerateKey"),
  );
  assert.equal(calls.pqRefusal(selectorOf(registry))?.name, "DegenerateKey");
  assert.equal(calls.pqRefusal("0x12345678"), null);
  assert.equal(calls.pqRefusal(undefined), null);
});

test("a call made by hand for the wrong role would not be built", () => {
  // an agent's authorization is a pay; the owner-only builders refuse it, and the other way round
  const wrong = authorize(AGENT, WHERE, "pay", 3, {
    grantId: GRANT_ID,
    token: DOLLAR,
    to: PAYEE,
    amount: 1n,
    deadline: DEADLINE,
  });
  assert.throws(() => calls.withdrawCall(ACCOUNT, wrong));
  assert.throws(() => calls.grantCall(ACCOUNT, wrong));
});
