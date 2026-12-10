import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { parseNumbers } from "@creaton/core/pot/record/numbers.ts";

import {
  backingOpen,
  backOffered,
  holderActionsOffered,
  potCardShown,
  potSwitches,
} from "./pot-offered.ts";

// The switches are made by the function the page itself calls (`use-project-pot.ts` spreads `potSwitches()` into the
// card's rule): the old switch from the build's settings and the server's word, the pot network from the build's settings.
const POT_BUILD = {
  VITE_CREATON_CHAIN_ID: "11155111",
  VITE_CREATON_LAUNCHER: `0x${"c1".repeat(20)}`,
};
const inputs = (env, server, record = {}) => ({
  namesPot: true,
  signerKnown: true,
  ...record,
  ...potSwitches(env, server),
});

test("the switches are read from the build's settings and the server's word", () => {
  assert.deepEqual(potSwitches(POT_BUILD, null), {
    investingSwitch: false,
    potNetworkNamed: true,
    serverInvesting: null,
  });
  assert.deepEqual(potSwitches({ VITE_INVESTING: "1" }, false), {
    investingSwitch: false,
    potNetworkNamed: false,
    serverInvesting: false,
  });
  assert.deepEqual(potSwitches({ VITE_INVESTING: "1" }, null), {
    investingSwitch: true,
    potNetworkNamed: false,
    serverInvesting: null,
  });
  // A network the play dollar cannot live on is no pot network: nothing of the pot is switched on by it.
  const main = potSwitches(
    { ...POT_BUILD, VITE_CREATON_CHAIN_ID: "8453" },
    null,
  );
  assert.equal(main.potNetworkNamed, false);
  assert.equal(
    potCardShown({ namesPot: true, signerKnown: true, ...main }),
    false,
  );
  assert.equal(backOffered(main), false);
  assert.equal(holderActionsOffered(main), false);
});

test("a pot network and no investing switch: the card is shown", () => {
  assert.equal(potCardShown(inputs(POT_BUILD, null)), true);
});

test("the old switch still shows the card on a build that names no pot network", () => {
  assert.equal(potCardShown(inputs({ VITE_INVESTING: "1" }, null)), true);
  assert.equal(potCardShown(inputs({}, true)), true);
});

test("no pot network and no switch: nothing is offered", () => {
  for (const server of [null, false]) {
    const none = inputs({}, server);
    assert.equal(potCardShown(none), false);
    assert.equal(backOffered(none), false);
    assert.equal(holderActionsOffered(none), false);
  }
  // The old switch alone shows the card it always showed, and no pot step: there is no network to send one on.
  const oldOnly = inputs({ VITE_INVESTING: "1" }, true);
  assert.equal(backOffered(oldOnly), false);
  assert.equal(holderActionsOffered(oldOnly), false);
});

test("the card needs a record that names a pot and a known signing key, whatever is switched on", () => {
  for (const env of [POT_BUILD, { ...POT_BUILD, VITE_INVESTING: "1" }]) {
    assert.equal(potCardShown(inputs(env, true, { namesPot: false })), false);
    assert.equal(
      potCardShown(inputs(env, true, { signerKnown: false })),
      false,
    );
  }
});

test("Back is off when the server says investing is off, and on when it says yes or nothing", () => {
  assert.equal(backOffered(inputs(POT_BUILD, false)), false);
  assert.equal(backOffered(inputs(POT_BUILD, true)), true);
  assert.equal(backOffered(inputs(POT_BUILD, null)), true);
  // The build's own old switch is not the pot's: off or on, Back follows the pot network and the server.
  assert.equal(
    backOffered(inputs({ ...POT_BUILD, VITE_INVESTING: "" }, null)),
    true,
  );
});

test("a holder's actions are on whatever the switch says, and so is the card they read", () => {
  for (const server of [true, false, null]) {
    for (const build of ["1", "", undefined]) {
      const now = inputs({ ...POT_BUILD, VITE_INVESTING: build }, server);
      assert.equal(holderActionsOffered(now), true, `${server} ${build}`);
      assert.equal(potCardShown(now), true, `${server} ${build}`);
    }
  }
});

// The one example record the server and the phone app test against, read by the production parser.
const EXAMPLE = JSON.parse(
  readFileSync(
    new URL(
      "../../../../../docs/next-version/record-v2-example.json",
      import.meta.url,
    ),
    "utf8",
  ),
);
const numbersOf = (patch = () => {}) => {
  const content = structuredClone(EXAMPLE);
  patch(content);
  return parseNumbers(
    {
      id: "1".padStart(64, "0"),
      pubkey: "e2".repeat(32),
      kind: 39009,
      created_at: 1_000,
      tags: [["d", content.key]],
      content: JSON.stringify(content),
    },
    "e2".repeat(32),
  );
};

test("backing is open on a record less than a day old, an open project and an open door; shut on anything else", () => {
  const now = EXAMPLE.builtAt + 60;
  assert.equal(backingOpen(numbersOf(), now), true);
  // Older than a day: nothing it says is offered.
  assert.equal(backingOpen(numbersOf(), EXAMPLE.builtAt + 2 * 86_400), false);
  assert.equal(
    backingOpen(
      numbersOf((c) => {
        c.door.openNow = false;
      }),
      now,
    ),
    false,
  );
  assert.equal(
    backingOpen(
      numbersOf((c) => {
        c.door.switchOn = false;
      }),
      now,
    ),
    false,
  );
  // The team has not checked in: the project is quiet, and backing waits.
  assert.equal(
    backingOpen(
      numbersOf((c) => {
        c.quiet.quietFrom = now - 10;
      }),
      now,
    ),
    false,
  );
});
