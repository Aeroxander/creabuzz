// The agent wallet's shared sentences. Run with:
// node --experimental-strip-types --no-warnings --test src/pq/pq-words.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  PQ_PAY_GAS_MILLIONS,
  PQ_REGISTER_GAS_MILLIONS,
  technicalDetails,
} from "./pq-words.ts";

const root = (path) =>
  fileURLToPath(new URL(`../../../../${path}`, import.meta.url));

test("the technical details and every document say the same cost of a payment and of saving a key", () => {
  const said = technicalDetails({
    chainId: 31337,
    factory: `0x${"11".repeat(20)}`,
  }).join(" ");
  assert.match(
    said,
    new RegExp(`about ${PQ_REGISTER_GAS_MILLIONS} million gas`),
  );
  assert.match(
    said,
    new RegExp(`each payment about ${PQ_PAY_GAS_MILLIONS} million`),
  );
  for (const file of [
    "docs/next-version/PQ-AGENT-SETUP.md",
    "docs/next-version/PQ-AGENT-WALLET.md",
    "contracts/pq/README.md",
  ]) {
    const text = readFileSync(root(file), "utf8").replace(/\s+/g, " ");
    assert.match(
      text,
      new RegExp(`about ${PQ_PAY_GAS_MILLIONS} million gas`),
      file,
    );
    assert.match(
      text,
      new RegExp(`about ${PQ_REGISTER_GAS_MILLIONS} million`),
      file,
    );
    // Earlier figures, which the receipts of a real run did not bear out, are said nowhere.
    assert.doesNotMatch(text, /about (2\.1|10\.3) million/, file);
  }
});
