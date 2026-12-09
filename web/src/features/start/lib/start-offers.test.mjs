import assert from "node:assert/strict";
import { test } from "node:test";

import { startOffers } from "./start-offers.ts";

const LAUNCHER = `0x${"9f".repeat(20)}`;
const KIT = `{"31337":"0x${"b2".repeat(20)}"}`;
/** A build that names the pot's network: a test network and the Launcher every pot there was opened through. */
const POT = { VITE_CREATON_CHAIN_ID: "31337", VITE_CREATON_LAUNCHER: LAUNCHER };

test("a build that names a pot network offers nothing of the old kit on Start", () => {
  assert.deepEqual(startOffers(POT), {
    contributorStart: false,
    contributorShares: false,
    oldSale: false,
    saleStart: false,
  });
  // Naming a contributor kit as well changes nothing: the pot is how a new project takes money.
  assert.deepEqual(startOffers({ ...POT, VITE_CONTRIBUTOR_KITS: KIT }), {
    contributorStart: false,
    contributorShares: false,
    oldSale: false,
    saleStart: false,
  });
  // The hosted contributor-only image with a pot network: no contributor door either.
  assert.equal(
    startOffers({ ...POT, VITE_CONTRIBUTOR_ONLY: "1" }).contributorStart,
    false,
  );
});

test("a build with no pot network offers Start as it always has", () => {
  // An old kit named: the contributor project, its Shares from an idea, and the sale steps.
  assert.deepEqual(startOffers({ VITE_CONTRIBUTOR_KITS: KIT }), {
    contributorStart: true,
    contributorShares: true,
    oldSale: true,
    saleStart: true,
  });
  // No kit named: the contributor row is still listed (its page says no kit can start one here), with no Shares offer.
  assert.deepEqual(startOffers({}), {
    contributorStart: true,
    contributorShares: false,
    oldSale: true,
    saleStart: true,
  });
  assert.equal(startOffers(undefined).contributorStart, true);
});

test("a pot network the play dollar cannot live on is no pot network: Start stays as it was", () => {
  // A main network is never offered as a pot (every pot screen says the money is play money).
  assert.equal(
    startOffers({ ...POT, VITE_CREATON_CHAIN_ID: "1" }).contributorStart,
    true,
  );
  // A chain with no Launcher names no pot.
  assert.equal(
    startOffers({ VITE_CREATON_CHAIN_ID: "31337" }).contributorStart,
    true,
  );
});

test("an old sale is started outside Start only where raises are offered and no pot is named", () => {
  // The launchpad's "Set up a sale" and an idea's "Prepare the sale": not on a pot build, whatever else it names.
  assert.equal(startOffers(POT).saleStart, false);
  assert.equal(
    startOffers({ ...POT, VITE_CONTRIBUTOR_ONLY: "0" }).saleStart,
    false,
  );
  // The contributor-only image offers no raise at all.
  assert.equal(startOffers({ VITE_CONTRIBUTOR_ONLY: "1" }).saleStart, false);
  assert.equal(startOffers({}).saleStart, true);
});
