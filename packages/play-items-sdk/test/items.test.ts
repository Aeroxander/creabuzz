import assert from "node:assert/strict";
import test from "node:test";
import {
  itemOwnerFromSearch,
  itemSettingsFromSearch,
  ownedItems,
  readItemOwner,
} from "../src/index.ts";

const PACKAGE = "e6cbc9e56411656ec6dd9db8dc63b481c11b75d8bd74bef4f4f5ab9786c261dc";
const STORE = "0x1111111111111111111111111111111111111111";
const OWNER = "0x2222222222222222222222222222222222222222";
const ITEMS = [
  { sku: "star-hat", name: "Star Hat", priceWei: "1000000000000000", maxSupply: 100 },
  { sku: "moon-boots", name: "Moon Boots", description: "Soft.", priceWei: "2000000000000000", maxSupply: 0 },
];
const STAR = "0xe2c4df1ce4b6e93f87368e78851eeff1b02ace7b4cb644f7283fa481386da71c";

function rpc(balances: Record<string, string>, calls: string[] = []): typeof fetch {
  return (async (_url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { params: Array<{ data: string }> };
    const data = body.params[0]?.data ?? "";
    const tokenId = `0x${data.slice(-64)}`;
    calls.push(tokenId);
    return Response.json({ jsonrpc: "2.0", id: 1, result: balances[tokenId] ?? "0x0" });
  }) as typeof fetch;
}

test("owned items read balances for the package's token ids", async () => {
  const calls: string[] = [];
  const owned = await ownedItems({
    rpcUrl: "https://rpc.example",
    store: STORE,
    packageId: PACKAGE,
    owner: OWNER,
    items: ITEMS,
    fetchImpl: rpc({ [STAR]: "0x2" }, calls),
  });
  assert.equal(calls.length, 2);
  assert.equal(calls[0], STAR);
  assert.deepEqual(owned, [
    {
      sku: "star-hat",
      name: "Star Hat",
      tokenId: STAR,
      balance: 2n,
      priceWei: "1000000000000000",
    },
  ]);
});

test("an RPC refusal rejects instead of reporting an empty inventory", async () => {
  await assert.rejects(
    ownedItems({
      rpcUrl: "https://rpc.example",
      store: STORE,
      packageId: PACKAGE,
      owner: OWNER,
      items: ITEMS,
      fetchImpl: (async () => Response.json({ jsonrpc: "2.0", id: 1, error: { message: "boom" } })) as typeof fetch,
    }),
    /boom/,
  );
});

test("bad addresses, rpc urls and empty results are handled", async () => {
  await assert.rejects(
    ownedItems({ rpcUrl: "not a url", store: STORE, packageId: PACKAGE, owner: OWNER, items: ITEMS }),
    /RPC URL/,
  );
  await assert.rejects(
    ownedItems({ rpcUrl: "https://rpc.example", store: "nope", packageId: PACKAGE, owner: OWNER, items: ITEMS }),
    /store address/,
  );
  await assert.rejects(
    ownedItems({ rpcUrl: "https://rpc.example", store: STORE, packageId: PACKAGE, owner: "0x12", items: ITEMS }),
    /owner address/,
  );
  const none = await ownedItems({
    rpcUrl: "https://rpc.example",
    store: STORE,
    packageId: PACKAGE,
    owner: OWNER,
    items: ITEMS,
    fetchImpl: rpc({}),
  });
  assert.deepEqual(none, []);
});

test("the item owner query parameter is read only when it is an address", () => {
  assert.equal(itemOwnerFromSearch(`?creatonItemOwner=${OWNER}`), OWNER);
  assert.equal(itemOwnerFromSearch("?creatonItemOwner=0x12"), null);
  assert.equal(itemOwnerFromSearch(""), null);
});

test("readItemOwner asks the Play parent over the item bridge and resolves its reply", async () => {
  const listeners: Array<(event: unknown) => void> = [];
  const parent = { postMessage: (message: unknown, target: string) => { calls.push([message, target]); } };
  const calls: unknown[][] = [];
  const fakeWindow = {
    parent,
    location: { search: "" },
    addEventListener: (_type: string, listener: (event: unknown) => void) => { listeners.push(listener); },
    removeEventListener: (_type: string, listener: (event: unknown) => void) => {
      const index = listeners.indexOf(listener);
      if (index >= 0) listeners.splice(index, 1);
    },
    setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
    clearTimeout: (timer: ReturnType<typeof setTimeout>) => clearTimeout(timer),
  };
  const original = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = fakeWindow;
  try {
    const pending = readItemOwner({ timeoutMs: 1000 });
    assert.deepEqual(calls[0], [{ source: "creaton-items", type: "ready" }, "*"]);
    for (const listener of listeners) {
      listener({ source: parent, data: { source: "creaton-room", type: "item-owner", owner: OWNER } });
    }
    assert.equal(await pending, OWNER);
  } finally {
    (globalThis as { window?: unknown }).window = original;
  }
});

test("item settings come from the frame query only when store, RPC and package are valid", () => {
  const base = `creatonItemStore=${STORE}&creatonItemRpc=${encodeURIComponent("https://rpc.example")}&creatonItemPackage=${PACKAGE}`;
  assert.deepEqual(itemSettingsFromSearch(`?${base}`), {
    store: STORE,
    rpcUrl: "https://rpc.example",
    packageId: PACKAGE,
  });
  assert.equal(itemSettingsFromSearch("?creatonItemStore=" + STORE), null);
  assert.equal(itemSettingsFromSearch(`?${base.replace("https", "ftp")}`), null);
  assert.equal(itemSettingsFromSearch(`?${base.replace(PACKAGE, "short")}`), null);
  assert.equal(itemSettingsFromSearch(`?${base.replace(STORE, "nope")}`), null);
});
