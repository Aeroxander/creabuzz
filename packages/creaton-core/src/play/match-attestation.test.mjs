import assert from "node:assert/strict";
import test from "node:test";
import {
  ITEM_STORE_EIP712_NAME,
  ITEM_STORE_EIP712_VERSION,
  MATCH_ATTESTATION_TYPEHASH,
  matchAttestationDigest,
  matchAttestorAddress,
  signMatchAttestation,
} from "./match-attestation.ts";

const STORE = "0x1111111111111111111111111111111111111111";
const HOST = "0x2222222222222222222222222222222222222222";
const MATCH = `0x${"a".repeat(64)}`;
const PACKAGE = "b".repeat(64);
const KEY =
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80"; // anvil account 0

test("the EIP-712 domain/type and digest match the Solidity GameItems contract", () => {
  assert.equal(ITEM_STORE_EIP712_NAME, "CreatonGameItems");
  assert.equal(ITEM_STORE_EIP712_VERSION, "1");
  assert.equal(
    MATCH_ATTESTATION_TYPEHASH,
    "0x41fd63d24e4fbf65aa4b1afa89321910e2a2e8de51046a1fca021d36ad588340",
  );
  // Cross-checked with cast: domainSeparator, structHash and keccak(0x1901||domain||struct).
  assert.equal(
    matchAttestationDigest({
      chainId: 31337,
      itemStore: STORE,
      matchKey: MATCH,
      packageId: PACKAGE,
      host: HOST,
      hostShareBps: 2500,
    }),
    "0xd496235489f7d2bf1b569355910b0a666279c3f4090d9dae75bfcf93ab0fbd7c",
  );
});

test("the attestor address and 65-byte signature are derived from the platform key", () => {
  assert.equal(
    matchAttestorAddress(KEY),
    "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266",
  );
  const signature = signMatchAttestation(
    {
      chainId: 31337,
      itemStore: STORE,
      matchKey: MATCH,
      packageId: PACKAGE,
      host: HOST,
      hostShareBps: 2500,
    },
    KEY,
  );
  assert.match(signature, /^0x[0-9a-f]{130}$/);
  assert.ok(["1b", "1c"].includes(signature.slice(-2)));
});

test("bad match attestation inputs are refused", () => {
  const good = {
    chainId: 31337,
    itemStore: STORE,
    matchKey: MATCH,
    packageId: PACKAGE,
    host: HOST,
    hostShareBps: 2500,
  };
  assert.throws(() =>
    matchAttestationDigest({ ...good, host: "0x" + "0".repeat(40) }),
  );
  assert.throws(() => matchAttestationDigest({ ...good, hostShareBps: 10001 }));
  assert.throws(() =>
    matchAttestationDigest({ ...good, matchKey: "0x" + "0".repeat(64) }),
  );
  assert.throws(() => matchAttestationDigest({ ...good, packageId: "nope" }));
  assert.throws(() => signMatchAttestation(good, "0x1234"));
  assert.throws(() => matchAttestorAddress("0x" + "0".repeat(64)));
});
