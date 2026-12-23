// The weekly CCA launch campaign for a game token. Run with:
// node --experimental-strip-types --test src/game-token/launch-campaign.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import {
  cancelLaunch,
  canOpenRound,
  createGameTokenLaunch,
  GAME_TOKEN_LAUNCH_VERSION,
  LaunchCampaignError,
  markPoolLive,
  MAX_CAMPAIGN_ROUNDS,
  openRound,
  planNextRound,
  settleRound,
} from "./launch-campaign.ts";

const TOKEN = `0x${"1".repeat(40)}`;
const GAME = `37001:${"f".repeat(64)}:beacon`;
const POOL = `0x${"c".repeat(40)}`;
const AUCTIONS = [
  `0x${"a".repeat(40)}`,
  `0x${"b".repeat(40)}`,
  `0x${"d".repeat(40)}`,
  `0x${"e".repeat(40)}`,
];
const ONE = 10n ** 18n;
const TRANCHE = 2_000_000n * ONE;
const CAP = 5_000n * ONE;
const POLICY = {
  trancheTokens: TRANCHE,
  requiredCurrencyRaised: CAP,
  maxRounds: 3,
  roundBlocks: 1000,
  claimDelayBlocks: 100,
};
const START = 100;

function campaign(policy = POLICY) {
  return createGameTokenLaunch({ game: GAME, token: TOKEN, policy });
}

function open(
  c,
  round = 1,
  auction = AUCTIONS[round - 1],
  startBlock = START + (round - 1) * 2000,
) {
  return openRound(c, { startBlock, auction });
}

function settled(c, round, currencyRaised, graduated) {
  return settleRound(c, {
    roundNumber: round,
    finalized: true,
    currencyRaised,
    graduated,
  });
}

function refuses(fn, code) {
  assert.throws(
    fn,
    (error) => error instanceof LaunchCampaignError && error.code === code,
  );
}

test("a campaign starts in draft and plans its first round with the policy's fixed terms", () => {
  const c = campaign();
  assert.equal(c.version, GAME_TOKEN_LAUNCH_VERSION);
  assert.equal(c.phase, "draft");
  assert.equal(c.rounds.length, 0);
  assert.equal(c.pool, null);
  assert.equal(canOpenRound(c), true);

  assert.deepEqual(planNextRound(c, START), {
    number: 1,
    startBlock: START,
    endBlock: START + 1000,
    claimBlock: START + 1100,
    tokenAmount: TRANCHE,
    requiredCurrencyRaised: CAP,
  });

  // Planning is only a preview: the campaign itself has not changed.
  assert.equal(c.phase, "draft");
  assert.equal(c.rounds.length, 0);
});

test("opening a round records its auction and refuses a second open round", () => {
  const draft = campaign();
  const c = open(draft);
  assert.equal(c.phase, "round_open");
  assert.equal(c.rounds.length, 1);
  assert.deepEqual(c.rounds[0], {
    number: 1,
    startBlock: START,
    endBlock: 1100,
    claimBlock: 1200,
    tokenAmount: TRANCHE,
    requiredCurrencyRaised: CAP,
    auction: AUCTIONS[0],
    result: "open",
    currencyRaised: null,
  });
  assert.equal(canOpenRound(c), false);
  refuses(
    () => openRound(c, { startBlock: START + 3000, auction: AUCTIONS[1] }),
    "invalid-state",
  );

  // The old state is untouched by the action.
  assert.equal(draft.phase, "draft");
  assert.equal(draft.rounds.length, 0);
});

test("a read before the round has finalized never settles it", () => {
  const c = open(campaign());
  const notFinished = settleRound(c, {
    roundNumber: 1,
    finalized: false,
    currencyRaised: CAP,
    graduated: true,
  });
  assert.equal(notFinished, c);
  assert.equal(notFinished.phase, "round_open");
  assert.equal(notFinished.rounds[0].result, "open");
});

test("a finalized round below its soft cap fails, and the same tranche can be tried again", () => {
  let c = open(campaign());
  c = settled(c, 1, CAP - 1n, false);

  assert.equal(c.phase, "round_failed");
  assert.equal(c.rounds[0].result, "failed");
  assert.equal(c.rounds[0].currencyRaised, CAP - 1n);
  assert.equal(canOpenRound(c), true);

  assert.throws(
    () => planNextRound(c, c.rounds[0].endBlock),
    (error) =>
      error instanceof LaunchCampaignError && error.code === "invalid-round",
  );
  const plan = planNextRound(c, c.rounds[0].endBlock + 1);
  assert.deepEqual(plan, {
    number: 2,
    startBlock: 1101,
    endBlock: 2101,
    claimBlock: 2201,
    tokenAmount: TRANCHE,
    requiredCurrencyRaised: CAP,
  });

  const second = openRound(c, { startBlock: 1101, auction: AUCTIONS[1] });
  assert.equal(second.phase, "round_open");
  assert.equal(second.rounds.length, 2);
  assert.equal(second.rounds[1].number, 2);
  assert.equal(second.rounds[1].tokenAmount, TRANCHE);
  assert.equal(second.rounds[1].requiredCurrencyRaised, CAP);
  // A settlement for the old round cannot settle the new one.
  assert.throws(
    () => settled(second, 1, CAP, true),
    (error) =>
      error instanceof LaunchCampaignError &&
      error.code === "invalid-settlement",
  );
});

test("a round that ends exactly at its soft cap graduates and ends the rounds", () => {
  let c = open(campaign());
  c = settled(c, 1, CAP, true);

  assert.equal(c.phase, "graduated");
  assert.equal(c.rounds[0].result, "graduated");
  assert.equal(c.rounds[0].currencyRaised, CAP);
  assert.equal(canOpenRound(c), false);
  refuses(() => planNextRound(c, 5000), "invalid-state");
  refuses(
    () => openRound(c, { startBlock: 5000, auction: AUCTIONS[1] }),
    "invalid-state",
  );
  refuses(() => settled(c, 1, CAP, true), "invalid-state");
});

test("the graduation flag must agree with what the round raised against its soft cap", () => {
  const c = open(campaign());
  for (const [raised, graduated] of [
    [CAP - 1n, true],
    [CAP, false],
  ]) {
    refuses(() => settled(c, 1, raised, graduated), "inconsistent-settlement");
  }
  assert.equal(c.phase, "round_open");
});

test("the pool goes live only after graduation and only once", () => {
  const failed = settled(open(campaign()), 1, CAP - 1n, false);
  refuses(() => markPoolLive(failed, POOL), "invalid-state");

  const graduated = settled(open(campaign()), 1, CAP, true);
  const live = markPoolLive(graduated, POOL);
  assert.equal(live.phase, "pool_live");
  assert.equal(live.pool, POOL);
  refuses(() => markPoolLive(live, POOL), "invalid-state");
  refuses(
    () => openRound(live, { startBlock: 5000, auction: AUCTIONS[1] }),
    "invalid-state",
  );
  refuses(() => planNextRound(live, 5000), "invalid-state");
});

test("the last unsuccessful round exhausts the campaign", () => {
  let c = open(campaign({ ...POLICY, maxRounds: 2 }));
  c = settled(c, 1, 0n, false);
  assert.equal(c.phase, "round_failed");
  c = openRound(c, {
    startBlock: c.rounds[0].endBlock + 1,
    auction: AUCTIONS[1],
  });
  c = settled(c, 2, CAP - 1n, false);
  assert.equal(c.phase, "exhausted");
  assert.equal(c.rounds.length, 2);
  assert.equal(canOpenRound(c), false);
  refuses(() => planNextRound(c, 5000), "invalid-state");
  refuses(
    () => openRound(c, { startBlock: 5000, auction: AUCTIONS[2] }),
    "invalid-state",
  );
});

test("a campaign can be cancelled before an auction starts or after a failed round, but not while a round is open", () => {
  const draft = cancelLaunch(campaign(), "  no demand yet  ");
  assert.equal(draft.phase, "cancelled");
  assert.equal(draft.cancelReason, "no demand yet");
  assert.equal(canOpenRound(draft), false);
  refuses(
    () => openRound(draft, { startBlock: START, auction: AUCTIONS[0] }),
    "invalid-state",
  );

  let failed = open(campaign());
  failed = settled(failed, 1, 0n, false);
  const cancelled = cancelLaunch(failed);
  assert.equal(cancelled.phase, "cancelled");
  assert.equal(cancelled.cancelReason, null);
  assert.equal(cancelled.rounds.length, 1);

  const running = open(campaign());
  refuses(() => cancelLaunch(running), "invalid-state");
  assert.equal(running.phase, "round_open");
});

test("bad policy, addresses and round timing are refused before any state changes", () => {
  assert.throws(
    () => createGameTokenLaunch({ game: " ", token: TOKEN, policy: POLICY }),
    (error) =>
      error instanceof LaunchCampaignError && error.code === "invalid-input",
  );
  assert.throws(
    () =>
      createGameTokenLaunch({
        game: GAME,
        token: "not-an-address",
        policy: POLICY,
      }),
    (error) =>
      error instanceof LaunchCampaignError && error.code === "invalid-input",
  );
  for (const bad of [
    { ...POLICY, trancheTokens: 0n },
    { ...POLICY, trancheTokens: 1n << 128n },
    { ...POLICY, requiredCurrencyRaised: 0n },
    { ...POLICY, requiredCurrencyRaised: 1n << 128n },
    { ...POLICY, maxRounds: 0 },
    { ...POLICY, maxRounds: MAX_CAMPAIGN_ROUNDS + 1 },
    { ...POLICY, roundBlocks: 0 },
    { ...POLICY, claimDelayBlocks: 0 },
  ]) {
    assert.throws(
      () => campaign(bad),
      (error) =>
        error instanceof LaunchCampaignError && error.code === "invalid-input",
    );
  }
  const c = campaign();
  refuses(
    () => openRound(c, { startBlock: 0, auction: AUCTIONS[0] }),
    "invalid-input",
  );
  refuses(
    () => openRound(c, { startBlock: START, auction: "0x1234" }),
    "invalid-input",
  );
  refuses(() => settled(open(c), 1, -1n, false), "invalid-settlement");
  const graduated = settled(open(c), 1, CAP, true);
  refuses(() => markPoolLive(graduated, "not-an-address"), "invalid-input");
});

test("a presale campaign waits in presale_open and carries the CCA floor into its first round", () => {
  const policy = {
    ...POLICY,
    presale: { address: `0x${"7".repeat(40)}`, spreadBps: 1000 },
  };
  const c = campaign(policy);
  assert.equal(c.phase, "presale_open");
  assert.equal(canOpenRound(c), false);
  refuses(() => planNextRound(c, START), "invalid-state");
  // Even though the phase blocks it, an explicitly opened round with a presale must include a floor.
  const draft = { ...c, phase: "draft" };
  refuses(() => planNextRound(draft, START), "invalid-input");
  const floor = (11n * (1n << 96n)) / 1000n;
  const plan = planNextRound(draft, START, floor);
  assert.equal(plan.floorPriceQ96, floor);
  const opened = openRound(draft, {
    startBlock: START,
    auction: AUCTIONS[0],
    floorPriceQ96: floor,
  });
  assert.equal(opened.phase, "round_open");
  assert.equal(opened.rounds[0].floorPriceQ96, floor);
  // A campaign without a presale still accepts the old shape and has no floor field.
  assert.equal("floorPriceQ96" in planNextRound(campaign(), START), false);
  const cancelled = cancelLaunch(c);
  assert.equal(cancelled.phase, "cancelled");
});

test("a presale policy must be an address with a bounded spread", () => {
  for (const presale of [
    { address: "not-an-address", spreadBps: 1000 },
    { address: `0x${"7".repeat(40)}`, spreadBps: -1 },
    { address: `0x${"7".repeat(40)}`, spreadBps: 5001 },
  ]) {
    assert.throws(
      () => campaign({ ...POLICY, presale }),
      (error) =>
        error instanceof LaunchCampaignError && error.code === "invalid-input",
    );
  }
});
