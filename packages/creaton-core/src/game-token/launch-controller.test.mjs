import assert from "node:assert/strict";
import test from "node:test";
import { advanceLaunch } from "./launch-controller.ts";
import { createGameTokenLaunch } from "./launch-campaign.ts";

const TOKEN = "0x1111111111111111111111111111111111111111";
const GAME = "game-1";

function campaign(maxRounds = 2) {
  return createGameTokenLaunch({
    game: GAME,
    token: TOKEN,
    policy: {
      trancheTokens: 100n * 10n ** 18n,
      requiredCurrencyRaised: 10n * 10n ** 18n,
      maxRounds,
      roundBlocks: 100,
      claimDelayBlocks: 10,
    },
  });
}

class FakeChain {
  block = 1_000;
  auctions = [];
  funded = [];
  sweeps = [];
  seeds = [];
  settled = new Map();
  async blockNumber() {
    return this.block;
  }
  async deployAuction({ token, plan }) {
    const auction = `0x${String(this.auctions.length + 1).padStart(40, "0")}`;
    this.auctions.push({ auction, token, plan });
    return { auction };
  }
  async fundAuction(input) {
    this.funded.push(input);
  }
  async readAuction(auction) {
    return (
      this.settled.get(auction) ?? {
        endBlock:
          this.auctions.find((item) => item.auction === auction)?.plan
            .endBlock ?? 0,
        finalized: false,
        currencyRaised: 0n,
        graduated: false,
      }
    );
  }
  async sweepUnsoldTokens(auction) {
    this.sweeps.push(auction);
  }
  async seedPool(auction) {
    this.seeds.push(auction);
    return { pool: `0x${"a".repeat(40)}` };
  }
}

test("a campaign opens a round, waits, then sweeps a failed round and retries", async () => {
  const chain = new FakeChain();
  const current = campaign(2);
  const opened = await advanceLaunch(current, chain);
  assert.equal(opened.phase, "round_open");
  assert.equal(opened.rounds.length, 1);
  const round = opened.rounds[0];
  assert.equal(round.startBlock, 1001);
  assert.equal(round.endBlock, 1101);
  assert.equal(round.claimBlock, 1111);
  assert.equal(chain.auctions.length, 1);
  assert.deepEqual(chain.funded[0], {
    auction: round.auction,
    token: TOKEN,
    amount: 100n * 10n ** 18n,
  });

  // Before finalization the controller leaves the campaign exactly as it was.
  const waiting = await advanceLaunch(opened, chain);
  assert.equal(waiting.phase, "round_open");
  assert.equal(waiting.rounds.length, 1);

  chain.block = 1112;
  chain.settled.set(round.auction, {
    endBlock: 1101,
    finalized: true,
    currencyRaised: 5n * 10n ** 18n,
    graduated: false,
  });
  const failed = await advanceLaunch(opened, chain);
  assert.equal(failed.phase, "round_failed");
  assert.equal(failed.rounds[0].result, "failed");
  assert.equal(failed.rounds[0].currencyRaised, 5n * 10n ** 18n);
  assert.deepEqual(chain.sweeps, [round.auction]);

  const retried = await advanceLaunch(failed, chain);
  assert.equal(retried.phase, "round_open");
  assert.equal(retried.rounds.length, 2);
  assert.equal(retried.rounds[1].number, 2);
  assert.ok(retried.rounds[1].startBlock > round.endBlock);
  assert.equal(chain.auctions.length, 2);
});

test("a round that reaches its soft cap graduates and seeds the pool once", async () => {
  const chain = new FakeChain();
  const opened = await advanceLaunch(campaign(2), chain);
  const round = opened.rounds[0];
  chain.settled.set(round.auction, {
    endBlock: round.endBlock,
    finalized: true,
    currencyRaised: 10n * 10n ** 18n,
    graduated: true,
  });
  const live = await advanceLaunch(opened, chain);
  assert.equal(live.phase, "pool_live");
  assert.equal(live.pool, `0x${"a".repeat(40)}`);
  assert.deepEqual(chain.seeds, [round.auction]);
  assert.equal(chain.sweeps.length, 0);
  assert.equal((await advanceLaunch(live, chain)).phase, "pool_live");
});

test("a pool seeding retry resumes from graduated without settling again", async () => {
  const chain = new FakeChain();
  const opened = await advanceLaunch(campaign(2), chain);
  const round = opened.rounds[0];
  chain.settled.set(round.auction, {
    endBlock: round.endBlock,
    finalized: true,
    currencyRaised: 10n * 10n ** 18n,
    graduated: true,
  });
  chain.seedPool = async () => {
    throw new Error("rpc down");
  };
  await assert.rejects(advanceLaunch(opened, chain), /rpc down/);
  // The caller still holds `opened` (round_open); the adapter's read is available again on retry.
  chain.seedPool = async (auction) => {
    chain.seeds.push(auction);
    return { pool: `0x${"b".repeat(40)}` };
  };
  const live = await advanceLaunch(opened, chain);
  assert.equal(live.phase, "pool_live");
  assert.equal(live.pool, `0x${"b".repeat(40)}`);
  assert.equal(chain.seeds.length, 1);
});

test("the last failed round exhausts the campaign and does not open another", async () => {
  const chain = new FakeChain();
  const opened = await advanceLaunch(campaign(1), chain);
  const round = opened.rounds[0];
  chain.settled.set(round.auction, {
    endBlock: round.endBlock,
    finalized: true,
    currencyRaised: 0n,
    graduated: false,
  });
  const exhausted = await advanceLaunch(opened, chain);
  assert.equal(exhausted.phase, "exhausted");
  assert.deepEqual(chain.sweeps, [round.auction]);
  await advanceLaunch(exhausted, chain);
  assert.equal(chain.auctions.length, 1);
});

test("a settlement for facts from another auction is refused", async () => {
  const chain = new FakeChain();
  const opened = await advanceLaunch(campaign(2), chain);
  const round = opened.rounds[0];
  chain.settled.set(round.auction, {
    endBlock: round.endBlock + 1,
    finalized: true,
    currencyRaised: 10n * 10n ** 18n,
    graduated: true,
  });
  await assert.rejects(advanceLaunch(opened, chain), /end block/);
  assert.equal(chain.seeds.length, 0);
});

function presaleCampaign(maxRounds = 2) {
  return createGameTokenLaunch({
    game: GAME,
    token: TOKEN,
    policy: {
      trancheTokens: 100n * 10n ** 18n,
      requiredCurrencyRaised: 10n * 10n ** 18n,
      maxRounds,
      roundBlocks: 100,
      claimDelayBlocks: 10,
      presale: { address: `0x${"7".repeat(40)}`, spreadBps: 1000 },
    },
  });
}

test("the CCA does not open until the presale sells out; the floor is presale + spread", async () => {
  const chain = new FakeChain();
  const presale = { soldOut: false, price: 10n ** 16n, tokenDecimals: 18 };
  chain.readPresale = async () => presale;
  const waiting = await advanceLaunch(presaleCampaign(), chain);
  assert.equal(waiting.phase, "presale_open");
  assert.equal(chain.auctions.length, 0);
  // Closed without selling out still does not open the CCA.
  presale.soldOut = false;
  assert.equal((await advanceLaunch(waiting, chain)).phase, "presale_open");
  assert.equal(chain.auctions.length, 0);

  presale.soldOut = true;
  const opened = await advanceLaunch(waiting, chain);
  assert.equal(opened.phase, "round_open");
  assert.equal(chain.auctions.length, 1);
  const expectedFloor = (11n * (1n << 96n) + 999n) / 1000n;
  assert.equal(chain.auctions[0].plan.floorPriceQ96, expectedFloor);
  assert.equal(opened.rounds[0].floorPriceQ96, expectedFloor);
});

test("a retry after a failed presale-gated round keeps the same floor", async () => {
  const chain = new FakeChain();
  chain.readPresale = async () => ({
    soldOut: true,
    price: 10n ** 16n,
    tokenDecimals: 18,
  });
  const opened = await advanceLaunch(presaleCampaign(2), chain);
  const round = opened.rounds[0];
  const floor = round.floorPriceQ96;
  chain.settled.set(round.auction, {
    endBlock: round.endBlock,
    finalized: true,
    currencyRaised: 0n,
    graduated: false,
  });
  const failed = await advanceLaunch(opened, chain);
  assert.equal(failed.phase, "round_failed");
  const retried = await advanceLaunch(failed, chain);
  assert.equal(retried.phase, "round_open");
  assert.equal(retried.rounds[1].floorPriceQ96, floor);
  assert.equal(chain.auctions[1].plan.floorPriceQ96, floor);
  assert.equal(chain.sweeps.length, 1);
});

test("a presale campaign refuses to guess a floor without a presale reader", async () => {
  const chain = new FakeChain();
  await assert.rejects(
    advanceLaunch(presaleCampaign(), chain),
    /cannot read the presale/,
  );
  assert.equal(chain.auctions.length, 0);
});
