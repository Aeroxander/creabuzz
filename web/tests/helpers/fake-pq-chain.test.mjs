// The agent wallet's stand-in network: what it holds and what it refuses. Run with:
// node --experimental-strip-types --test tests/helpers/fake-pq-chain.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { encodeParameters } from "@creaton/core/launchpad/evmAbi.ts";
import {
  abiTypeOf,
  decodeCall,
  encodeCall,
  functionOf,
} from "@creaton/core/pot/abi-codec.ts";
import { PQ_ACCOUNT_ABI } from "@creaton/core/pq/abis.generated.ts";
import { authorize } from "@creaton/core/pq/authorization.ts";
import { hex, keccak } from "@creaton/core/pq/hex.ts";
import { keyHashOf, publicKeyOf } from "@creaton/core/pq/mldsa.ts";
import {
  createCall,
  grantCall,
  payCall,
  registerCall,
  revokeAllCall,
  revokeCall,
  withdrawCall,
} from "@creaton/core/pq/pq-calls.ts";
import { checkPinnedCode } from "@creaton/core/pq/pq-reads.ts";

import { newPqTable } from "./pq-table.ts";
import {
  LOOK_ALIKE_CODE,
  MARKER_CODE,
  STAND_IN_PINS,
} from "./pq-stand-in-code.ts";
import { pinChecker } from "./pq-stand-in-checker.ts";

const CHAIN = 31337;
const A = {
  factory: "0x9f0b6c1d00000000000000000000000000000001",
  implementation: "0x9f0b6c1d00000000000000000000000000000002",
  verifier: "0x9f0b6c1d00000000000000000000000000000003",
  registry: "0x9f0b6c1d00000000000000000000000000000004",
  helper: "0x9f0b6c1d00000000000000000000000000000005",
  dollar: "0x5fbdb2315678afecb367f032d93f642f64180aa3",
  treasury: "0x75537828f2ce51be7289709686a69cbfdbb714f1",
};
const PAYEE = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";
const seed = (n) => Uint8Array.from({ length: 32 }, (_, i) => (i + n) & 255);
const OWNER = seed(1);
const RECOVERY = seed(60);
const AGENT = seed(120);
const STRANGER = seed(200);
const keyHash = (s) => keyHashOf(publicKeyOf(s));
const SALT = keccak(new TextEncoder().encode("salt"));
const GRANT_ID = keccak(new TextEncoder().encode("agent-1"));

/** A table at time `clock.t`, with the owner, recovery and agent keys registered and an account made. */
function world() {
  const clock = { t: 1_900_000_000 };
  const logs = [];
  const table = newPqTable({
    chainId: CHAIN,
    addresses: A,
    now: () => clock.t,
    emit: (log) => logs.push(log),
  });
  const land = (call) => {
    const verdict = table.judge(call);
    assert.ok(verdict, "the table knows the call");
    if ("revert" in verdict) return verdict.revert;
    verdict.apply();
    return null;
  };
  for (const s of [OWNER, RECOVERY, AGENT, STRANGER])
    assert.equal(land(registerCall(A.registry, publicKeyOf(s))), null);
  const create = createCall(A.factory, {
    ownerKeyHash: keyHash(OWNER),
    recoveryKeyHash: keyHash(RECOVERY),
    recoveryDelay: 86_400,
    salt: SALT,
  });
  assert.equal(land(create), null);
  const [account] = [...table.accounts.keys()];
  const where = () => ({
    chainId: CHAIN,
    account,
    epoch: table.accounts.get(account).epoch,
  });
  const grantValues = (extra = {}) => ({
    grantId: GRANT_ID,
    operatorKeyHash: keyHash(AGENT),
    token: A.dollar,
    recipients: [PAYEE],
    maxPerPayment: 5_000_000n,
    totalAllowance: 20_000_000n,
    validAfter: clock.t,
    validUntil: clock.t + 86_400,
    deadline: clock.t + 600,
    ...extra,
  });
  return { clock, logs, table, land, account, where, grantValues };
}

/** A grant call for the world, signed by `by` with `nonce` for `values`. */
const signedGrant = (
  w,
  by = OWNER,
  nonce = 0n,
  values = w.grantValues(),
  at = w.where(),
) => ({
  // A signature made for another account is sent to this one: the call builder would refuse it, so it is aimed by hand.
  ...grantCall(at.account, authorize(by, at, "grant", nonce, values)),
  to: w.account,
});

/** The same call with one argument of it changed after it was signed. */
function altered(call, change) {
  const decoded = decodeCall(PQ_ACCOUNT_ABI, call.data);
  const args = change([...decoded.args]);
  return { ...call, data: encodeCall(PQ_ACCOUNT_ABI, decoded.name, args) };
}

test("a register and a create make the table's keys and account, and the account is read back", () => {
  const w = world();
  assert.equal(w.table.registered.size, 4);
  const account = w.table.accounts.get(w.account);
  assert.equal(account.owner, keyHash(OWNER));
  assert.equal(account.recovery, keyHash(RECOVERY));
  assert.equal(w.table.read("ownerKeyHash", [], w.account)[0], keyHash(OWNER));
  assert.equal(
    w.table.read(
      "addressOf",
      [keyHash(OWNER), keyHash(RECOVERY), 86_400n, SALT],
      A.factory,
    )[0],
    w.account,
  );
  // A create before the keys are saved is refused, as the account refuses it.
  const fresh = world();
  const lone = createCall(A.factory, {
    ownerKeyHash: keyHash(seed(7)),
    recoveryKeyHash: keyHash(seed(8)),
    recoveryDelay: 86_400,
    salt: SALT,
  });
  assert.deepEqual(fresh.table.judge(lone), { revert: "KeyNotRegistered" });
});

test("a grant signed for this chain, account, epoch and nonce lands; the table moves and logs it", () => {
  const w = world();
  assert.equal(w.land(signedGrant(w)), null);
  const account = w.table.accounts.get(w.account);
  assert.equal(account.ownerNonce, 1n);
  assert.equal(account.grants.get(GRANT_ID).total, 20_000_000n);
  assert.deepEqual(w.table.verified, ["grant"]);
  assert.equal(w.logs.length, 1);
  const [, , live] = w.table.read("getGrant", [GRANT_ID], w.account);
  assert.equal(live, true);
});

test("a wrong nonce, deadline, field, key, chain, account or epoch is refused, and nothing moves", () => {
  const w = world();
  const at = w.where();
  const refused = (call, why, name) => {
    assert.deepEqual(w.table.judge(call), { revert: name }, why);
  };
  refused(
    signedGrant(w, OWNER, 1n),
    "a nonce that is not the owner's next",
    "BadSignature",
  );
  refused(
    signedGrant(w, OWNER, 0n, w.grantValues({ deadline: w.clock.t - 1 })),
    "a deadline that has passed",
    "Expired",
  );
  refused(
    signedGrant(w, OWNER, 0n, w.grantValues(), { ...at, chainId: 1 }),
    "another chain",
    "BadSignature",
  );
  refused(
    signedGrant(w, OWNER, 0n, w.grantValues(), { ...at, account: A.treasury }),
    "another account",
    "BadSignature",
  );
  refused(
    signedGrant(w, OWNER, 0n, w.grantValues(), { ...at, epoch: 1 }),
    "another epoch",
    "BadSignature",
  );
  refused(
    signedGrant(w, STRANGER),
    "a key that is not the owner's, with its own key",
    "WrongKey",
  );
  const good = signedGrant(w);
  // The key of the owner with a stranger's signature.
  refused(
    altered(good, (args) => {
      args[3] = hex(new Uint8Array(3309).fill(7));
      return args;
    }),
    "a signature that is not the key's",
    "BadSignature",
  );
  // A field changed after signing: the amount per payment, and the recipients.
  refused(
    altered(good, (args) => {
      const grant = [...args[0]];
      grant[4] = 6_000_000n;
      args[0] = grant;
      return args;
    }),
    "a field changed after signing",
    "BadSignature",
  );
  refused(
    altered(good, (args) => {
      const grant = [...args[0]];
      grant[3] = [PAYEE, "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc"];
      args[0] = grant;
      return args;
    }),
    "a recipient added after signing",
    "BadSignature",
  );
  refused(
    altered(good, (args) => {
      args[1] = BigInt(w.clock.t + 99_999);
      return args;
    }),
    "a deadline changed after signing",
    "BadSignature",
  );
  assert.equal(w.table.accounts.get(w.account).ownerNonce, 0n);
  assert.deepEqual(w.table.verified, []);
  // After every refusal the right call still lands, once; a second copy of it is a grant that exists.
  assert.equal(w.land(good), null);
  assert.deepEqual(w.table.judge(good), { revert: "GrantExists" });
});

test("a payment moves the dollar and is checked against the agent's key and the grant's own nonce", () => {
  const w = world();
  w.land(signedGrant(w));
  w.table.credit(w.account, 50_000_000n);
  const call = (by, nonce, amount) => {
    const auth = authorize(by, w.where(), "pay", nonce, {
      grantId: GRANT_ID,
      token: A.dollar,
      to: PAYEE,
      amount,
      deadline: w.clock.t + 600,
    });
    return payCall(w.account, auth);
  };
  assert.deepEqual(w.table.judge(call(STRANGER, 0n, 3_000_000n)), {
    revert: "WrongKey",
  });
  assert.deepEqual(w.table.judge(call(AGENT, 1n, 3_000_000n)), {
    revert: "BadSignature",
  });
  assert.equal(w.land(call(AGENT, 0n, 3_000_000n)), null);
  assert.equal(w.table.balance(PAYEE), 3_000_000n);
  assert.equal(w.table.balance(w.account), 47_000_000n);
  assert.equal(
    w.table.accounts.get(w.account).grants.get(GRANT_ID).spent,
    3_000_000n,
  );
  // The same signature again: the grant's nonce moved on.
  assert.deepEqual(w.table.judge(call(AGENT, 0n, 3_000_000n)), {
    revert: "BadSignature",
  });
  assert.equal(w.land(call(AGENT, 1n, 1_000_000n)), null);
  // A grant taken back pays no more.
  assert.equal(
    w.land(
      revokeCall(
        w.account,
        authorize(OWNER, w.where(), "revoke", 1n, {
          grantId: GRANT_ID,
          deadline: w.clock.t + 600,
        }),
      ),
    ),
    null,
  );
  assert.deepEqual(w.table.judge(call(AGENT, 2n, 1_000_000n)), {
    revert: "GrantNotLive",
  });
});

test("revoke all, withdraw and a recovery are checked by the key that holds the role", () => {
  const w = world();
  const deadline = w.clock.t + 600;
  w.table.credit(w.account, 10_000_000n);
  assert.equal(
    w.land(
      withdrawCall(
        w.account,
        authorize(OWNER, w.where(), "withdraw", 0n, {
          token: A.dollar,
          to: PAYEE,
          amount: 4_000_000n,
          deadline,
        }),
      ),
    ),
    null,
  );
  assert.equal(w.table.balance(w.account), 6_000_000n);
  assert.deepEqual(
    w.table.judge(
      withdrawCall(
        w.account,
        authorize(OWNER, w.where(), "withdraw", 1n, {
          token: A.dollar,
          to: PAYEE,
          amount: 99_000_000n,
          deadline,
        }),
      ),
    ),
    { revert: "TransferFailed" },
  );
  assert.deepEqual(
    w.table.judge(
      revokeAllCall(
        w.account,
        authorize(RECOVERY, w.where(), "revokeAll", 1n, { deadline }),
      ),
    ),
    { revert: "WrongKey" },
    "the recovery key cannot do what the owner's key does",
  );
  assert.equal(
    w.land(
      revokeAllCall(
        w.account,
        authorize(OWNER, w.where(), "revokeAll", 1n, { deadline }),
      ),
    ),
    null,
  );
  assert.equal(w.table.accounts.get(w.account).epoch, 1);
});

test("the contracts' code is the marker: the real check refuses it, the stand-in's check accepts it, a look-alike is refused", async () => {
  const w = world();
  const chainOf = (codes = {}) => ({
    read: async (to, data) => {
      for (const abi of w.table.abis) {
        const call = decodeCall(abi, data);
        if (!call) continue;
        const values = w.table.read(call.name, call.args, to);
        assert.ok(Array.isArray(values), `an answer to ${call.name}`);
        const fn = functionOf(abi, call.name, call.args.length);
        return encodeParameters((fn.outputs ?? []).map(abiTypeOf), values);
      }
      throw new Error("unknown read");
    },
    readCode: async (address) =>
      codes[address.toLowerCase()] ?? w.table.codeOf(address),
  });
  const real = await checkPinnedCode(chainOf(), A.factory);
  assert.equal(real.ok, false, "the real check refuses the stand-in's code");
  assert.equal(real.reason, "different");
  const standIn = await pinChecker(chainOf(), A.factory);
  assert.equal(standIn.ok, true);
  assert.equal(standIn.parts.verifier, A.verifier);
  assert.equal(MARKER_CODE === LOOK_ALIKE_CODE, false);
  const lookAlike = await pinChecker(
    chainOf({ [A.verifier]: LOOK_ALIKE_CODE }),
    A.factory,
  );
  assert.equal(lookAlike.ok, false);
  assert.equal(lookAlike.reason, "different");
  assert.equal(STAND_IN_PINS.verifier.bytes, MARKER_CODE.length / 2 - 1);
});
