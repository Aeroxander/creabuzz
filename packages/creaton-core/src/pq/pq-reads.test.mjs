// The agent wallet's reads: strict decoding (an answer that is short, not hex or does not fit throws; a failed read is
// never an empty or zero answer), a grant read by field name, and the check that every contract a network names is the
// pinned code. Run with: node --experimental-strip-types --test src/pq/pq-reads.test.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { PLAY_DOLLAR_ABI } from "../pot/abis.generated.ts";
import {
  PQ_ACCOUNT_ABI,
  PQ_FACTORY_ABI,
  PQ_REGISTRY_ABI,
  PQ_VERIFIER_ABI,
} from "./abis.generated.ts";
import { fromHex, hex, keccak } from "./hex.ts";
import { PQ_PINS } from "./pins.generated.ts";
import {
  accountExists,
  checkAccountCode,
  checkPinnedCode,
  cloneCodeOf,
  isRegistered,
  predictAddress,
  readAccount,
  readBalance,
  readGrant,
  UnreadableAnswer,
} from "./pq-reads.ts";
import { PINS_REFUSED_WORDS } from "./pq-words.ts";
import {
  ACCOUNT,
  DOLLAR,
  FACTORY,
  fakeRead,
  GRANT_ID,
  keyHash,
  OWNER,
  PAYEE,
  PAYEE2,
  RECOVERY,
  REGISTRY,
} from "./pq-testing.mjs";

const ABIS = [
  PQ_ACCOUNT_ABI,
  PQ_FACTORY_ABI,
  PQ_REGISTRY_ABI,
  PQ_VERIFIER_ABI,
  PLAY_DOLLAR_ABI,
];
const H = (n) => `0x${n.toString(16).padStart(64, "0")}`;
const owner = keyHash(OWNER);
const recovery = keyHash(RECOVERY);
const VERIFIER = "0x5fbdb2315678afecb367f032d93f642f64180aa3";

const accountHandlers = (over = {}) =>
  Object.fromEntries(
    Object.entries({
      VERIFIER: [VERIFIER],
      KEYS: [REGISTRY],
      FACTORY: [FACTORY],
      epoch: [2n],
      recoveryDelay: [3600n],
      ownerKeyHash: [owner],
      recoveryKeyHash: [recovery],
      ownerNonce: [7n],
      recoveryNonce: [1n],
      pendingOwnerKeyHash: [H(0)],
      pendingRecoveryKeyHash: [H(0)],
      recoveryReadyAt: [0n],
      scheduledRecoveryKeyHash: [H(0)],
      recoveryKeyChangeReadyAt: [0n],
      ...over,
    }).map(([name, value]) => [`${ACCOUNT}:${name}`, value]),
  );

test("an account's keys, nonces, epoch and waits are read by name", async () => {
  const read = fakeRead(ABIS, accountHandlers());
  assert.deepEqual(await readAccount(read, ACCOUNT), {
    account: ACCOUNT,
    verifier: VERIFIER,
    registry: REGISTRY,
    factory: FACTORY,
    epoch: 2,
    recoveryDelay: 3600,
    ownerKeyHash: owner,
    recoveryKeyHash: recovery,
    ownerNonce: 7n,
    recoveryNonce: 1n,
    pendingRecovery: null,
    pendingRecoveryKey: null,
  });
  const waiting = await readAccount(
    fakeRead(
      ABIS,
      accountHandlers({
        pendingOwnerKeyHash: [H(5)],
        pendingRecoveryKeyHash: [H(6)],
        recoveryReadyAt: [1_800_000_100n],
        scheduledRecoveryKeyHash: [H(7)],
        recoveryKeyChangeReadyAt: [1_800_000_200n],
      }),
    ),
    ACCOUNT,
  );
  assert.deepEqual(waiting.pendingRecovery, {
    newOwnerKeyHash: H(5),
    newRecoveryKeyHash: H(6),
    readyAt: 1_800_000_100,
  });
  assert.deepEqual(waiting.pendingRecoveryKey, {
    newRecoveryKeyHash: H(7),
    readyAt: 1_800_000_200,
  });
});

test("an account that does not read is an error, never a quiet one", async () => {
  // a number past the safe range
  await assert.rejects(
    readAccount(
      fakeRead(ABIS, accountHandlers({ recoveryReadyAt: [2n ** 60n] })),
      ACCOUNT,
    ),
    UnreadableAnswer,
  );
  // an answer that is too short
  await assert.rejects(
    readAccount(fakeRead(ABIS, accountHandlers({ epoch: "0x1234" })), ACCOUNT),
    UnreadableAnswer,
  );
  // an answer that is not hex
  await assert.rejects(
    readAccount(
      fakeRead(ABIS, accountHandlers({ ownerNonce: "not hex at all" })),
      ACCOUNT,
    ),
    UnreadableAnswer,
  );
  // an empty answer
  await assert.rejects(
    readAccount(
      fakeRead(ABIS, accountHandlers({ recoveryDelay: "0x" })),
      ACCOUNT,
    ),
    UnreadableAnswer,
  );
  // a read that fails is the sender's own error, not zero
  const boom = new Error("node unreachable");
  await assert.rejects(
    readAccount(async () => {
      throw boom;
    }, ACCOUNT),
    (error) => error === boom,
  );
});

const GRANT = {
  operatorKeyHash: H(9),
  token: DOLLAR,
  validAfter: 1_800_000_000n,
  validUntil: 1_800_086_400n,
  maxPerPayment: 5_000_000n,
  totalAllowance: 20_000_000n,
  spent: 6_500_000n,
  nonce: 3n,
  epoch: 2n,
  revoked: false,
};
const grantAnswer = (over = {}, recipients = [PAYEE, PAYEE2], live = true) => {
  const g = { ...GRANT, ...over };
  // the struct in the contract's order
  return [
    [
      g.operatorKeyHash,
      g.token,
      g.validAfter,
      g.validUntil,
      g.maxPerPayment,
      g.totalAllowance,
      g.spent,
      g.nonce,
      g.epoch,
      g.revoked,
    ],
    recipients,
    live,
  ];
};

test("a grant is read by field name, with what is left of it", async () => {
  const read = fakeRead(ABIS, { [`${ACCOUNT}:getGrant`]: grantAnswer() });
  const grant = await readGrant(read, ACCOUNT, GRANT_ID);
  assert.deepEqual(grant, {
    grantId: GRANT_ID,
    operatorKeyHash: H(9),
    token: DOLLAR,
    recipients: [PAYEE, PAYEE2],
    maxPerPayment: 5_000_000n,
    totalAllowance: 20_000_000n,
    spent: 6_500_000n,
    remaining: 13_500_000n,
    nonce: 3n,
    epoch: 2,
    revoked: false,
    validAfter: 1_800_000_000,
    validUntil: 1_800_086_400,
    live: true,
  });
});

test("the account's own 'no such grant' is null, and nothing else is", async () => {
  const none = fakeRead(ABIS, {
    [`${ACCOUNT}:getGrant`]: grantAnswer({ operatorKeyHash: H(0) }, [], false),
  });
  assert.equal(await readGrant(none, ACCOUNT, GRANT_ID), null);
  // a grant that spent more than it allows cannot be believed
  const odd = fakeRead(ABIS, {
    [`${ACCOUNT}:getGrant`]: grantAnswer({ spent: 21_000_000n }),
  });
  await assert.rejects(readGrant(odd, ACCOUNT, GRANT_ID), UnreadableAnswer);
  // a short answer is never "no such grant"
  const short = fakeRead(ABIS, { [`${ACCOUNT}:getGrant`]: "0x" });
  await assert.rejects(readGrant(short, ACCOUNT, GRANT_ID), UnreadableAnswer);
  const dead = async () => {
    throw new Error("node unreachable");
  };
  await assert.rejects(readGrant(dead, ACCOUNT, GRANT_ID), /unreachable/);
});

test("a balance, a key in the registry, a predicted address and whether an account exists", async () => {
  const read = fakeRead(ABIS, {
    [`${DOLLAR}:balanceOf`]: [12_000_000n],
    [`${REGISTRY}:isRegistered`]: [true],
    [`${FACTORY}:addressOf`]: [ACCOUNT],
  });
  assert.equal(await readBalance(read, DOLLAR, ACCOUNT), 12_000_000n);
  assert.equal(await isRegistered(read, REGISTRY, owner), true);
  assert.equal(
    await predictAddress(read, FACTORY, {
      ownerKeyHash: owner,
      recoveryKeyHash: recovery,
      recoveryDelay: 3600,
      salt: H(1),
    }),
    ACCOUNT,
  );
  assert.equal(await accountExists(async () => "0x", ACCOUNT), false);
  assert.equal(
    await accountExists(async () => cloneCodeOf(FACTORY), ACCOUNT),
    true,
  );
  await assert.rejects(
    accountExists(async () => "nope", ACCOUNT),
    UnreadableAnswer,
  );
  await assert.rejects(
    accountExists(async () => undefined, ACCOUNT),
    UnreadableAnswer,
  );
  await assert.rejects(
    accountExists(async () => {
      throw new Error("node unreachable");
    }, ACCOUNT),
    /unreachable/,
  );
  for (const bad of [
    "0x",
    "0x01",
    "0x0000000000000000000000000000000000000000000000000000000000000002",
  ])
    await assert.rejects(
      isRegistered(
        fakeRead(ABIS, { [`${REGISTRY}:isRegistered`]: bad }),
        REGISTRY,
        owner,
      ),
      UnreadableAnswer,
      bad,
    );
  await assert.rejects(
    readBalance(
      fakeRead(ABIS, { [`${DOLLAR}:balanceOf`]: "0x" }),
      DOLLAR,
      ACCOUNT,
    ),
    UnreadableAnswer,
  );
});

// --- the pinned code ----------------------------------------------------------------------------------------------

// A network of code that really is the pinned code: the pin profile of contracts/pq, built here. It needs forge.
const PQ_ROOT = new URL("../../../../contracts/pq/", import.meta.url).pathname;

async function realCode() {
  const { buildPin, forgeBinary, ARTIFACTS } = await import(
    "../../../../scripts/pq-pins-check.mjs"
  );
  const probe = spawnSync(forgeBinary(), ["--version"], { encoding: "utf8" });
  if (probe.error || probe.status !== 0) return null;
  const out = join(tmpdir(), "creaton-pq-reads-pin", "out");
  const built = buildPin(out, join(tmpdir(), "creaton-pq-reads-pin", "cache"));
  assert.equal(built.status, 0, `${built.stdout}\n${built.stderr}`);
  const code = {};
  for (const [name, file] of Object.entries(ARTIFACTS))
    code[name] = JSON.parse(
      readFileSync(join(out, file), "utf8"),
    ).deployedBytecode.object;
  code.helper = `0x${readFileSync(join(PQ_ROOT, "vendor/ethdilithium/test/f1600_170.hex"), "utf8").trim().replace(/^0x/, "")}`;
  return code;
}

const IMPL = "0xd8058efe0198ae9dd7d563e1b4938dcbc86a1f81";
const VERI = "0xe7f1725e7734ce288f8367e1bb143e90bb3f0512";
const HELP = "0x5fbdb2315678afecb367f032d93f642f64180aa3";
const REG = REGISTRY;
const FAC = FACTORY;

/** A network of the given code, answering as the real contracts do. */
function network(code, over = {}) {
  const codes = {
    [FAC]: code.factory,
    [IMPL]: code.implementation,
    [VERI]: code.verifier,
    [REG]: code.registry,
    [HELP]: code.helper,
    ...over.codes,
  };
  const read = fakeRead(ABIS, {
    [`${FAC}:IMPLEMENTATION`]: [IMPL],
    [`${FAC}:VERIFIER`]: [VERI],
    [`${FAC}:KEYS`]: [REG],
    [`${IMPL}:VERIFIER`]: [VERI],
    [`${IMPL}:KEYS`]: [REG],
    [`${IMPL}:FACTORY`]: [FAC],
    [`${REG}:F1600`]: [HELP],
    [`${VERI}:f1600Helper`]: [HELP],
    ...over.answers,
  });
  const readCode = async (address) => {
    const c = codes[address.toLowerCase()];
    if (c === undefined) throw new Error(`fake chain: no code at ${address}`);
    if (typeof c === "function") return c();
    return c;
  };
  return { read, readCode };
}

const flip = (code, at) => {
  const bytes = fromHex(code);
  bytes[at] ^= 1;
  return hex(bytes);
};

test("the code this repository builds is the pinned code, whatever the immutable slots hold", async (t) => {
  const code = await realCode();
  if (!code)
    return t.skip("SKIPPED: forge is not installed. No code was compared.");
  for (const part of ["factory", "implementation", "verifier", "registry"])
    assert.equal(fromHex(code[part]).length, PQ_PINS[part].bytes, part);
  assert.equal(keccak(fromHex(code.helper)), PQ_PINS.f1600CodeHash);
  const ok = await checkPinnedCode(network(code), FAC);
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.deepEqual(ok.parts, {
    factory: FAC,
    implementation: IMPL,
    verifier: VERI,
    registry: REG,
    helper: HELP,
  });
  // an address in an immutable slot is not part of the hash: real deployments differ there
  const filled = fromHex(code.factory);
  for (const [start] of PQ_PINS.factory.immutables)
    filled.fill(0xab, start, start + 32);
  assert.equal(
    (
      await checkPinnedCode(
        network(code, { codes: { [FAC]: hex(filled) } }),
        FAC,
      )
    ).ok,
    true,
  );

  // a different byte in any part is refused
  for (const [part, at] of [
    ["factory", FAC],
    ["implementation", IMPL],
    ["verifier", VERI],
    ["registry", REG],
  ]) {
    // a byte outside every immutable slot (a byte inside one is, by design, not part of the hash)
    const inSlot = (i) =>
      PQ_PINS[part].immutables.some(
        ([start, length]) => i >= start && i < start + length,
      );
    let byte = 5000 % PQ_PINS[part].bytes;
    while (inSlot(byte)) byte += 1;
    const bad = await checkPinnedCode(
      network(code, { codes: { [at]: flip(code[part], byte) } }),
      FAC,
    );
    assert.equal(bad.ok, false, part);
    assert.equal(bad.reason, "different", part);
    assert.equal(bad.words, PINS_REFUSED_WORDS.different, part);
  }
  // the helper must be the pinned helper
  const helperBad = await checkPinnedCode(
    network(code, { codes: { [HELP]: flip(code.helper, 100) } }),
    FAC,
  );
  assert.equal(helperBad.ok, false);
  // code of another length is refused, not read past
  const longer = await checkPinnedCode(
    network(code, { codes: { [VERI]: `${code.verifier}00` } }),
    FAC,
  );
  assert.equal(longer.ok, false);
  const shorter = await checkPinnedCode(
    network(code, { codes: { [REG]: code.registry.slice(0, -2) } }),
    FAC,
  );
  assert.equal(shorter.ok, false);
  // no code at all
  assert.equal(
    (await checkPinnedCode(network(code, { codes: { [IMPL]: "0x" } }), FAC)).ok,
    false,
  );

  // the pinned code but wired to other contracts: the slots are not in the hash, so the wiring is asked
  const other = "0x1111111111111111111111111111111111111112";
  for (const [name, answers] of [
    [
      "the implementation names another verifier",
      { [`${IMPL}:VERIFIER`]: [other] },
    ],
    [
      "the implementation names another registry",
      { [`${IMPL}:KEYS`]: [other] },
    ],
    [
      "the implementation names another factory",
      { [`${IMPL}:FACTORY`]: [other] },
    ],
    [
      "the registry and the verifier use different helpers",
      { [`${REG}:F1600`]: [other] },
    ],
  ]) {
    const wired = await checkPinnedCode(network(code, { answers }), FAC);
    assert.equal(wired.ok, false, name);
    assert.equal(wired.reason, "different", name);
  }

  // a read that fails, or does not read, is never ok
  const failing = network(code, {
    codes: {
      [VERI]: () => {
        throw new Error("node unreachable");
      },
    },
  });
  const failed = await checkPinnedCode(failing, FAC);
  assert.equal(failed.ok, false);
  assert.equal(failed.reason, "unreadable");
  assert.equal(failed.words, PINS_REFUSED_WORDS.unreadable);
  const garbled = await checkPinnedCode(
    network(code, { codes: { [IMPL]: "zzzz" } }),
    FAC,
  );
  assert.equal(garbled.ok, false);
  assert.equal(garbled.reason, "unreadable");
  const noAnswer = await checkPinnedCode(
    network(code, { answers: { [`${FAC}:KEYS`]: "0x" } }),
    FAC,
  );
  assert.equal(noAnswer.reason, "unreadable");
  assert.equal((await checkPinnedCode(network(code), "0x12")).ok, false);

  // an account is a clone of that implementation, exactly
  const parts = ok.parts;
  assert.deepEqual(
    await checkAccountCode(async () => cloneCodeOf(IMPL), ACCOUNT, parts),
    { ok: true },
  );
  const upper = `0x${cloneCodeOf(IMPL).slice(2).toUpperCase()}`;
  assert.equal(
    (await checkAccountCode(async () => upper, ACCOUNT, parts)).ok,
    true,
  );
  assert.equal(
    (await checkAccountCode(async () => cloneCodeOf(other), ACCOUNT, parts)).ok,
    false,
  );
  assert.equal(
    (
      await checkAccountCode(
        async () => `${cloneCodeOf(IMPL)}00`,
        ACCOUNT,
        parts,
      )
    ).ok,
    false,
  );
  assert.equal(
    (await checkAccountCode(async () => "0x", ACCOUNT, parts)).ok,
    false,
  );
  const gone = await checkAccountCode(
    async () => {
      throw new Error("node unreachable");
    },
    ACCOUNT,
    parts,
  );
  assert.deepEqual(gone, { ok: false, words: PINS_REFUSED_WORDS.unreadable });
});

test("the clone code of an implementation is the 45 bytes the factory deploys", () => {
  const code = cloneCodeOf(IMPL);
  assert.equal(fromHex(code).length, 45);
  assert.ok(code.startsWith("0x363d3d373d3d3d363d73"));
  assert.ok(code.includes(IMPL.slice(2)));
});

test("a factory with no code is refused with a sentence", async () => {
  const none = {
    read: fakeRead(ABIS, {
      [`${FAC}:IMPLEMENTATION`]: [IMPL],
      [`${FAC}:VERIFIER`]: [VERI],
      [`${FAC}:KEYS`]: [REG],
      [`${IMPL}:VERIFIER`]: [VERI],
      [`${IMPL}:KEYS`]: [REG],
      [`${IMPL}:FACTORY`]: [FAC],
      [`${REG}:F1600`]: [HELP],
      [`${VERI}:f1600Helper`]: [HELP],
    }),
    readCode: async () => "0x",
  };
  const refused = await checkPinnedCode(none, FAC);
  assert.equal(refused.ok, false);
  assert.equal(refused.reason, "different");
  assert.ok(existsSync(PQ_ROOT));
});
