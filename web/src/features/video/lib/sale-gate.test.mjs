// Who may touch a draft's video while it is put up for sale. Run with:
// node --experimental-strip-types --test src/features/video/lib/sale-gate.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { SaleGate } from "./sale-gate.ts";

test("GUARD: a second press while one is running starts nothing, so the wallet is asked once", () => {
  const gate = new SaleGate();
  assert.equal(gate.begin(), true);
  assert.equal(gate.begin(), false, "the second click of a double click");
  assert.equal(gate.busy, true);
  gate.end();
  assert.equal(gate.begin(), true, "pressed again after the press is over");
});

test("GUARD: the video is not removed from under a press, nor once its sale is on the network", () => {
  const gate = new SaleGate();
  assert.equal(gate.canRemove(), true, "before any press");
  gate.begin();
  assert.equal(gate.canRemove(), false, "during a press");
  gate.end();
  assert.equal(
    gate.canRemove(),
    true,
    "a press that stopped: the video may go",
  );
  gate.begin();
  gate.markLive();
  gate.end();
  assert.equal(gate.isLive, true);
  assert.equal(
    gate.canRemove(),
    false,
    "the sale is live: only its post is left",
  );
});
