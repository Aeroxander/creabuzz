import assert from "node:assert/strict";
import test from "node:test";
import { gameItemTokenId } from "@creaton/core/play/game-items.ts";
import {
  itemEntitlementSkusHash,
  signItemEntitlement,
} from "@creaton/core/play/item-entitlement.ts";
import {
  ownerAcceptsEntitlement,
  readItemBalances,
} from "../src/entitlements.ts";

const KEY =
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const OWNER = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const STORE = "0x1111111111111111111111111111111111111111";
const PACKAGE = "b".repeat(64);
const ENTRY = {
  chainId: 31337,
  itemStore: STORE,
  owner: OWNER,
  matchKey: `0x${"a".repeat(64)}`,
  packageId: PACKAGE,
  skus: ["star-hat"],
  deadline: 1_900_000_000,
};

test("the host reads each item balance from the GameItems store", async () => {
  const calls: Array<{ method: string; params: unknown[] }> = [];
  const fetchImpl = (async (
    _url: string | URL | Request,
    init?: RequestInit,
  ) => {
    const body = JSON.parse(String(init?.body));
    calls.push(body);
    return new Response(
      JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x1" }),
      {
        status: 200,
        headers: { "Content-Type": "application/json" },
      },
    );
  }) as typeof fetch;
  const balances = await readItemBalances({
    rpcUrl: "http://rpc.test",
    store: STORE,
    owner: OWNER,
    packageId: PACKAGE,
    skus: ["star-hat", "pass"],
    fetchImpl,
  });
  assert.deepEqual(
    balances.map((item) => item.owned),
    [true, true],
  );
  assert.equal(balances[0]?.tokenId, gameItemTokenId(PACKAGE, "star-hat"));
  assert.equal(calls[0]?.method, "eth_call");
  assert.equal(calls.length, 2);
});

test("the host verifies EOA and smart-account entitlement signatures", async () => {
  const signature = signItemEntitlement(ENTRY, KEY);
  const eoaFetch = (async () =>
    new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x" }), {
      status: 200,
    })) as typeof fetch;
  assert.equal(
    await ownerAcceptsEntitlement({
      rpcUrl: "http://rpc.test",
      owner: OWNER,
      entitlement: ENTRY,
      signature,
      fetchImpl: eoaFetch,
    }),
    true,
  );
  assert.equal(
    await ownerAcceptsEntitlement({
      rpcUrl: "http://rpc.test",
      owner: "0x2222222222222222222222222222222222222222",
      entitlement: ENTRY,
      signature,
      fetchImpl: eoaFetch,
    }),
    false,
  );
  // A smart account's contract code makes the host ask ERC-1271 for the magic value.
  const smartCalls: unknown[] = [];
  const smartFetch = (async (
    _url: string | URL | Request,
    init?: RequestInit,
  ) => {
    const body = JSON.parse(String(init?.body));
    smartCalls.push(body);
    const result = body.method === "eth_getCode" ? "0x6001" : "0x1626ba7e";
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }), {
      status: 200,
    });
  }) as typeof fetch;
  assert.equal(
    await ownerAcceptsEntitlement({
      rpcUrl: "http://rpc.test",
      owner: OWNER,
      entitlement: ENTRY,
      signature: "0x1234",
      fetchImpl: smartFetch,
    }),
    true,
  );
  assert.equal(smartCalls.length, 2);
});

test("the SKU list hash is order-independent and bounded", () => {
  assert.equal(
    itemEntitlementSkusHash(["star-hat", "pass"]),
    itemEntitlementSkusHash(["pass", "star-hat"]),
  );
  assert.throws(() => itemEntitlementSkusHash([]));
  assert.throws(() => itemEntitlementSkusHash(["Bad SKU!"]));
});
