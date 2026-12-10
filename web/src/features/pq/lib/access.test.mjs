// Who is offered the agent wallet on a project's page. Run with:
// node --experimental-strip-types --test src/features/pq/lib/access.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { PAIR_NOT_OFFERED_WORDS } from "@creaton/core/pq/pq-words.ts";

import { agentWalletAccess } from "./access.ts";
import { PAIR_WORDS } from "./pq-card-words.ts";

const FOUNDER = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";
const OTHER = "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc";
const STRANGER = "0x9965507d1a55bcc2695c58ba16fb37d819b0a4dc";
const PAIR = `0x${"9".repeat(40)}`;
const PQ = { chainId: 31337, factory: `0x${"cf".repeat(20)}`, fromBlock: 1 };

const alone = (over = {}) => ({
  chainId: 31337,
  windDown: null,
  runner: { address: FOUNDER, isPair: false, signers: null },
  ...over,
});
const pair = (over = {}) =>
  alone({
    runner: { address: PAIR, isPair: true, signers: [FOUNDER, OTHER] },
    ...over,
  });

test("the runner acting alone gets the card, in any letter case", () => {
  assert.deepEqual(
    agentWalletAccess({ pq: PQ, numbers: alone(), account: FOUNDER }),
    { kind: "card" },
  );
  assert.deepEqual(
    agentWalletAccess({
      pq: PQ,
      numbers: alone(),
      account: FOUNDER.toUpperCase().replace("0X", "0x"),
    }),
    { kind: "card" },
  );
});

test("a build with no agent wallet network draws nothing, whoever looks", () => {
  for (const account of [FOUNDER, OTHER, null])
    assert.deepEqual(
      agentWalletAccess({ pq: null, numbers: alone(), account }),
      { kind: "hidden" },
    );
  assert.deepEqual(
    agentWalletAccess({ pq: null, numbers: pair(), account: FOUNDER }),
    { kind: "hidden" },
  );
});

test("a signer of a Pair is told the wallet is not offered yet, and nobody else on a Pair is offered anything", () => {
  const seen = agentWalletAccess({ pq: PQ, numbers: pair(), account: OTHER });
  assert.deepEqual(seen, { kind: "pair", words: PAIR_WORDS });
  assert.equal(PAIR_WORDS, PAIR_NOT_OFFERED_WORDS);
  assert.deepEqual(
    agentWalletAccess({ pq: PQ, numbers: pair(), account: FOUNDER }),
    { kind: "pair", words: PAIR_WORDS },
  );
  for (const account of [STRANGER, PAIR, null])
    assert.deepEqual(
      agentWalletAccess({ pq: PQ, numbers: pair(), account }),
      { kind: "hidden" },
      String(account),
    );
});

test("anyone who does not run the project sees nothing", () => {
  for (const account of [OTHER, STRANGER, null])
    assert.deepEqual(
      agentWalletAccess({ pq: PQ, numbers: alone(), account }),
      { kind: "hidden" },
      String(account),
    );
});

test("a project on another chain than the wallet's network is never offered the card", () => {
  assert.deepEqual(
    agentWalletAccess({
      pq: PQ,
      numbers: alone({ chainId: 1 }),
      account: FOUNDER,
    }),
    { kind: "hidden" },
  );
});

test("a project that wound down still gives its runner the card, and tells a Pair nothing", () => {
  const wound = { kind: "runner", at: 1 };
  assert.deepEqual(
    agentWalletAccess({
      pq: PQ,
      numbers: alone({ windDown: wound }),
      account: FOUNDER,
    }),
    { kind: "card" },
  );
  assert.deepEqual(
    agentWalletAccess({
      pq: PQ,
      numbers: pair({ windDown: wound }),
      account: OTHER,
    }),
    { kind: "hidden" },
  );
});
