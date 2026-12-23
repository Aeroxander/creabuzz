import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import {
  matchPublicKeyFromSeed,
  signMatchTicket,
} from "@creaton/core/play/match-ticket.ts";
import { matchKeyToBytes32 } from "@creaton/core/play/match-attestation.ts";
import { signItemEntitlement } from "@creaton/core/play/item-entitlement.ts";
import { createGameHost, type GameHost } from "../src/server.js";
import {
  fixturePackage,
  freePort,
  scratchDataDir,
  startContentServer,
} from "./helpers.js";

const seed = randomBytes(32).toString("base64url");
const publicKey = matchPublicKeyFromSeed(seed);
const KEY =
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const OWNER = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const STORE = "0x1111111111111111111111111111111111111111";
const fixture = fixturePackage({ roomName: "items_check_arena" });
const packageId = fixture.id;
const MATCH = "lobby-items-1";
let content: Awaited<ReturnType<typeof startContentServer>>;
let scratch: Awaited<ReturnType<typeof scratchDataDir>>;
let host: GameHost;
let rpc: ReturnType<typeof createServer>;
let base = "";

before(async () => {
  scratch = await scratchDataDir();
  content = await startContentServer(new Map([[packageId, fixture.zip]]));
  rpc = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      const call = JSON.parse(body) as { method: string };
      const result = call.method === "eth_getCode" ? "0x" : "0x1";
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify({ jsonrpc: "2.0", id: 1, result }));
    });
  });
  await new Promise<void>((resolve) => rpc.listen(0, "127.0.0.1", resolve));
  const rpcUrl = `http://127.0.0.1:${(rpc.address() as AddressInfo).port}`;
  host = await createGameHost({
    hostId: "items-host",
    contentUrl: content.url,
    packages: [packageId],
    dataDir: scratch.dir,
    publicKey,
    itemStore: STORE,
    itemRpcUrl: rpcUrl,
    itemChainId: 31337,
  });
  const port = await freePort();
  await host.listen(port, "127.0.0.1");
  base = `http://127.0.0.1:${port}`;
});

after(async () => {
  await host?.close();
  await content?.close();
  await scratch?.cleanup();
  await new Promise<void>((resolve) => rpc?.close(() => resolve()));
});

test("the host verifies a signed entitlement proof before reading item ownership", async () => {
  const matched = await fetch(`${base}/__host/matches`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ matchKey: MATCH, packageId }),
  });
  assert.equal(matched.status, 201);
  const { roomId } = (await matched.json()) as { roomId: string };
  const ticket = signMatchTicket(
    { matchKey: MATCH, roomId, name: "Ada" },
    seed,
  );
  const deadline = Math.floor(Date.now() / 1000) + 120;
  const entitlement = {
    chainId: 31337,
    itemStore: STORE,
    owner: OWNER,
    matchKey: matchKeyToBytes32(MATCH),
    packageId,
    skus: ["star-hat"],
    deadline,
  };
  const signature = signItemEntitlement(entitlement, KEY);
  const call = (body: unknown) =>
    fetch(`${base}/__host/items/check`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

  const ok = await call({
    ticket,
    owner: OWNER,
    skus: ["star-hat"],
    deadline,
    signature,
  });
  assert.equal(ok.status, 200);
  const result = (await ok.json()) as {
    items: Array<{ sku: string; owned: boolean; balance: string }>;
  };
  assert.equal(result.items[0]?.sku, "star-hat");
  assert.equal(result.items[0]?.owned, true);
  assert.equal(result.items[0]?.balance, "1");

  // A different owner or a proof for another SKU cannot pass through the same signature.
  assert.equal(
    (
      await call({
        ticket,
        owner: "0x2222222222222222222222222222222222222222",
        skus: ["star-hat"],
        deadline,
        signature,
      })
    ).status,
    401,
  );
  assert.equal(
    (await call({ ticket, owner: OWNER, skus: ["pass"], deadline, signature }))
      .status,
    401,
  );
  assert.equal(
    (
      await call({
        ticket,
        owner: OWNER,
        skus: ["star-hat"],
        deadline: deadline + 1000,
        signature,
      })
    ).status,
    401,
  );
});
