import assert from "node:assert/strict";
import test from "node:test";

import { withReceiptBlocks } from "./robinhood-deployment-lib.mjs";

const ACCESS = "0x00000000000000000000000000000000000000Ac";
const SALES = "0x000000000000000000000000000000000000005A";
const deployed = {
  chainId: 46630,
  access: ACCESS,
  sales: SALES,
  block: 26_550_000,
  salesBlock: 26_550_001,
  blocksFrom: "script",
};
const broadcast = (over = {}) => ({
  chain: 46630,
  receipts: [
    {
      contractAddress: ACCESS.toLowerCase(),
      status: "0x1",
      blockNumber: "0x9c4a5e0",
    },
    { contractAddress: SALES, status: "0x1", blockNumber: "0x9c4a5f2" },
  ],
  ...over,
});

test("the receipts' blocks replace the script's own, and the file says so", () => {
  const next = withReceiptBlocks(deployed, broadcast());
  assert.equal(next.block, 0x9c4a5e0);
  assert.equal(next.salesBlock, 0x9c4a5f2);
  assert.equal(next.blocksFrom, "receipts");
  assert.equal(deployed.blocksFrom, "script", "the input is not changed");
  assert.equal(next.sales, SALES, "nothing else changes");
});

test("a broadcast of another chain, a missing receipt or a failed one is refused, never guessed around", () => {
  assert.throws(
    () => withReceiptBlocks(deployed, broadcast({ chain: 1 })),
    /not the same deploy/,
  );
  assert.throws(
    () => withReceiptBlocks(deployed, broadcast({ receipts: [] })),
    /no receipt in the broadcast creates access/,
  );
  assert.throws(
    () =>
      withReceiptBlocks(
        deployed,
        broadcast({ receipts: broadcast().receipts.slice(0, 1) }),
      ),
    /creates sales/,
  );
  const failed = broadcast();
  failed.receipts[1].status = "0x0";
  assert.throws(() => withReceiptBlocks(deployed, failed), /did not succeed/);
  const noBlock = broadcast();
  noBlock.receipts[0].blockNumber = "0xnope";
  assert.throws(() => withReceiptBlocks(deployed, noBlock));
  assert.throws(() => withReceiptBlocks(deployed, null), /not the same deploy/);
});
