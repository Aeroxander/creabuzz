import assert from "node:assert/strict";
import test from "node:test";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import {
  itemEntitlementDigest,
  itemEntitlementSkusHash,
  itemEntitlementTypedData,
  verifyItemEntitlementSignature,
} from "./item-entitlement.ts";

const KEY =
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const OWNER = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const INPUT = {
  chainId: 31337,
  itemStore: "0x1111111111111111111111111111111111111111",
  owner: OWNER,
  matchKey: `0x${"a".repeat(64)}`,
  packageId: "b".repeat(64),
  skus: ["star-hat"],
  deadline: 1_900_000_000,
};

test("the item entitlement proof binds owner, match, package, SKUs and deadline", () => {
  const typed = itemEntitlementTypedData(INPUT);
  assert.equal(typed.primaryType, "ItemEntitlement");
  assert.equal(typed.domain.name, "CreatonPlayEntitlement");
  assert.equal(typed.message.skusHash, itemEntitlementSkusHash(["star-hat"]));
  assert.equal(
    itemEntitlementSkusHash(["star-hat", "pass", "star-hat"]),
    itemEntitlementSkusHash(["pass", "star-hat"]),
  );
  assert.ok(itemEntitlementDigest(INPUT).startsWith("0x"));
  const other = itemEntitlementDigest({ ...INPUT, skus: ["pass"] });
  assert.notEqual(itemEntitlementDigest(INPUT), other);
});

test("an EOA signature verifies for the owner and fails for another proof", () => {
  const digest = hexToBytes(itemEntitlementDigest(INPUT).slice(2));
  const signed = secp256k1.sign(digest, hexToBytes(KEY.slice(2)), {
    prehash: false,
    format: "recovered",
  });
  const rs = signed.slice(1);
  const signature = `0x${bytesToHex(rs)}${(27 + signed[0]).toString(16).padStart(2, "0")}`;
  assert.equal(verifyItemEntitlementSignature(INPUT, signature), true);
  assert.equal(
    verifyItemEntitlementSignature({ ...INPUT, skus: ["pass"] }, signature),
    false,
  );
  assert.equal(
    verifyItemEntitlementSignature(
      { ...INPUT, deadline: INPUT.deadline + 1 },
      signature,
    ),
    false,
  );
  assert.equal(verifyItemEntitlementSignature(INPUT, "0x1234"), false);
});
