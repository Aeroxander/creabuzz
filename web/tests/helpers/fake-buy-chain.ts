import { encodeParameters } from "@creaton/core/launchpad/evmAbi.ts";
import { decodeCall } from "@creaton/core/pot/abi-codec.ts";
import { ACCESS_SALES_ABI } from "@creaton/core/storage/access-sales-abi.generated.ts";
import { LIBRARY_TOPICS } from "@creaton/core/storage/access-library-read.ts";
import { salesModel } from "@creaton/core/storage/access-buy-testing.mjs";
import { sealItemKey } from "@creaton/core/storage/seal-ibe.ts";
import { fakeServers, vectors } from "@creaton/core/storage/seal-testing.mjs";
import { toBase64 } from "@creaton/core/storage/seal-math.ts";
import { buildLockFile } from "@creaton/core/storage/lock-file.ts";
import { joinPieces } from "@creaton/core/storage/file-pieces.ts";
import { storedVideoTag } from "@creaton/core/social/post-video.ts";
import { VIDEO_LIST_TYPE } from "@creaton/core/storage/video-list.ts";
import { pair } from "@creaton/core/storage/video-seal-testing.mjs";
import type { Page } from "@playwright/test";
import { finalizeEvent } from "nostr-tools/pure";

import type { StoredMedia } from "./media-store";
import { type FakePotChain, installFakePotChain } from "./fake-pot-chain";
import { SALES } from "./fake-sales-chain";

/**
 * The buyer's side of the sales contract for the browser specs (`buying.spec.ts`): the core's stateful model of the contract and
 * its dollar (`access-buy-testing.mjs`) answers the node's reads and applies the calls the wallet sends, with the contract's
 * own refusals (a price above the ceiling, a post already held), beside the pot stand-in. The three key servers answer through
 * `page.route` on the ports the sales build names (`scripts/web-pot-mock-e2e.sh`), each asking the model "does this person
 * own it". The logs a buyer's library is read from are written as each purchase lands.
 */

/** The plan under test: the pot's key as a 32-byte word. */
export const PLAN_HEX = "cd".repeat(32);
export const PLAN = `0x${PLAN_HEX}`;
/** The dollar the model counts in. */
export const DOLLAR = `0x${"d0".repeat(20)}`;
/** The wallet the specs buy with (the example chain's second account) and the key that signs for it. */
export const BUYER = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";
export const BUYER_KEY =
  "59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";
export const D = 1_000_000n;
/** The chain the sales build names. */
export const CHAIN_ID = 31337;
const KEY_PORT = 9101;
const ITEM_TAIL = 0x8000_0000;

const bytesOf = (hex: string) =>
  Uint8Array.from(Buffer.from(hex.replace(/^0x/, ""), "hex"));
const topicOf = (address: string) =>
  `0x${"0".repeat(24)}${address.replace(/^0x/, "").toLowerCase()}`;

/** The model, with the buyer holding some dollars and an allowance of none. */
export function newBuyModel(
  patch?: (state: ReturnType<typeof salesModel>["state"]) => void,
) {
  const now = Math.floor(Date.now() / 1000);
  const model = salesModel({ access: SALES, dollar: DOLLAR, plan: PLAN, now });
  model.state.items = [
    { publishedAt: now - 9 * 86_400, price: 4n * D, flags: 0 },
    { publishedAt: now - 3 * 86_400, price: 6n * D, flags: 0 },
  ];
  model.state.balances.set(BUYER, 100n * D);
  patch?.(model.state);
  return model;
}
export type BuyModel = ReturnType<typeof newBuyModel>;

/** The pot's stand-in wired to the model: reads, landing, and the logs of what was bought. */
export async function installBuyChain(
  page: Page,
  model: BuyModel,
  options: { account?: string; privateKey?: string; connected?: boolean } = {},
): Promise<FakePotChain> {
  const chain = await installFakePotChain(page, {
    wallet: {
      account: options.account ?? BUYER,
      connected: options.connected ?? true,
      privateKey: options.privateKey ?? BUYER_KEY,
    },
    answers: { supportsInterface: [true] },
    prefer: [{ address: SALES, abi: ACCESS_SALES_ABI }],
  });
  chain.abis.push(ACCESS_SALES_ABI);
  chain.nodeHook = (method, params) => {
    if (method === "eth_getCode") return { result: "0x" };
    if (method !== "eth_call") return undefined;
    const tx = params[0] as { to: string; data: string };
    const to = tx.to.toLowerCase();
    if (to !== SALES && to !== DOLLAR) return undefined;
    try {
      return { result: model.readNow(to, tx.data) };
    } catch (error) {
      // A function the model only writes is refused as the node would, by the send's own reason (the stand-in's `call`).
      return String(error).includes("no answer")
        ? undefined
        : { error: { code: 3, message: String(error) } };
    }
  };
  let block = 900;
  chain.refuseSend = (tx) => {
    try {
      model.land({ to: tx.to, data: tx.data }, tx.from);
    } catch (error) {
      const refusal = (error as { refusal?: string }).refusal;
      if (refusal) return refusal;
      throw error;
    }
    const call = decodeCall(ACCESS_SALES_ABI, tx.data);
    if (call) log(call, tx.from);
    return null;
  };
  const log = (
    call: NonNullable<ReturnType<typeof decodeCall>>,
    from: string,
  ) => {
    block += 1;
    const a = call.args as unknown[];
    const plan = String(a[0]);
    const push = (topics: string[], types: string[], values: unknown[]) =>
      chain.logs.push({
        address: SALES,
        topics,
        data: encodeParameters(types, values),
        block,
      });
    if (call.name === "buyItem")
      push(
        [LIBRARY_TOPICS.ItemBought, plan, topicOf(String(a[2])), topicOf(from)],
        ["uint32", "uint256"],
        [BigInt(a[1] as number | bigint), 4n * D],
      );
    else if (call.name === "buyPass")
      push(
        [LIBRARY_TOPICS.PassBought, plan, topicOf(String(a[1])), topicOf(from)],
        ["uint8", "uint256", "uint64"],
        [BigInt(a[2] as number | bigint), 20n * D, 5n],
      );
    else if (call.name === "subscribe")
      push(
        [LIBRARY_TOPICS.Subscribed, plan, topicOf(from)],
        ["uint64", "uint256", "uint64"],
        [9n, 8n * D, 8n * D],
      );
    else if (call.name === "giftMonths")
      push(
        [LIBRARY_TOPICS.Gifted, plan, topicOf(String(a[1])), topicOf(from)],
        ["uint8", "uint64", "uint256"],
        [BigInt(a[2] as number | bigint), 9n, 8n * D],
      );
  };
  return chain;
}

/** Puts a purchase the buyer made before the spec in the logs, as the library reads it. */
export function bought(
  chain: FakePotChain,
  kind: "item" | "subscribed",
  who: string,
  number = 0,
) {
  if (kind === "item")
    chain.logs.push({
      address: SALES,
      topics: [LIBRARY_TOPICS.ItemBought, PLAN, topicOf(who), topicOf(who)],
      data: encodeParameters(["uint32", "uint256"], [BigInt(number), 4n * D]),
      block: 880,
    });
  else
    chain.logs.push({
      address: SALES,
      topics: [LIBRARY_TOPICS.Subscribed, PLAN, topicOf(who)],
      data: encodeParameters(
        ["uint64", "uint256", "uint64"],
        [9n, 8n * D, 8n * D],
      ),
      block: 880,
    });
}

/** The three key servers, each asking the model whether the buyer owns the item (the one under test is `item`). */
export async function installKeyServers(
  page: Page,
  model: BuyModel,
  item: number,
) {
  const fake = fakeServers({
    allowed: (buyer: string) =>
      model.state.owned.get(buyer.toLowerCase())?.has(item) ?? false,
  });
  const headers = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "*",
    "access-control-allow-methods": "GET, POST, OPTIONS",
  };
  await page.route(/^http:\/\/127\.0\.0\.1:910[1-3]\//, async (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS")
      return route.fulfill({ status: 204, headers });
    const url = new URL(request.url());
    const at = Number(url.port) - KEY_PORT;
    // A creator's page asks who each server is before locking a video to it: the server's own proof of its key, as the real
    // one answers `GET /v1/service`.
    if (request.method() === "GET" && url.pathname === "/v1/service")
      return route.fulfill({
        status: 200,
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify(vectors.servers[at].service_info),
      });
    const answer = await fake.fetch(`http://key-${at}.test${url.pathname}`, {
      method: request.method(),
      body: request.postData() ?? "",
    });
    return route.fulfill({
      status: answer.status,
      headers: { ...headers, "content-type": "application/json" },
      body: await answer.text(),
    });
  });
  return fake;
}

/** A locked post for sale: the post (signed by `by`), the files it names, and the lock a buyer's device holds for it. */
export async function lockedPost(item: number, by: Uint8Array, origin: string) {
  const periodKey = new Uint8Array(32).fill(9);
  const { sealedVideo } = await pair({
    plan: PLAN_HEX,
    item,
    periodKey,
    clearSegments: 0,
  });
  const files: StoredMedia[] = sealedVideo.files.map(
    (file: { part: { hash: string }; pieces: Uint8Array[]; what: string }) => ({
      hash: file.part.hash,
      type: file.what === "list" ? VIDEO_LIST_TYPE : "application/octet-stream",
      body: Buffer.from(joinPieces(file.pieces)),
    }),
  );
  const list = files.find((file) => file.type === VIDEO_LIST_TYPE);
  if (!list) throw new Error("the sealed video has no list");
  const parsed = JSON.parse(list.body.toString("utf8")) as {
    durationMs: number;
    sizes: { width: number; height: number }[];
  };
  const biggest = parsed.sizes.at(-1);
  const event = finalizeEvent(
    {
      kind: 1,
      created_at: Math.floor(Date.now() / 1000) - 60,
      tags: [
        storedVideoTag({
          list: { hash: list.hash, bytes: list.body.length },
          listUrl: `${origin}/media/${list.hash}.json`,
          posterUrl: null,
          width: biggest?.width ?? 1280,
          height: biggest?.height ?? 720,
          durationMs: parsed.durationMs,
        }),
      ],
      content: "A video for sale",
    },
    by,
  );
  const servers = vectors.servers.map(
    (s: { id: string; public_key: string }) => ({
      id: bytesOf(s.id),
      publicKey: bytesOf(s.public_key),
    }),
  );
  const sealed = await sealItemKey({
    chainId: CHAIN_ID,
    access: SALES,
    plan: bytesOf(PLAN),
    item,
    servers,
    threshold: 2,
    periodKey,
  });
  const sealedKey = { header: sealed.headerBase64, box: toBase64(sealed.box) };
  // The lock file as a creator publishes it: what the chain names by its hash and a buyer on an empty library fetches.
  const lockFile = buildLockFile({ sealed: sealedKey, list: list.hash });
  const lockMedia: StoredMedia = {
    hash: lockFile.hash,
    type: "application/octet-stream",
    body: Buffer.from(lockFile.bytes),
  };
  return {
    event,
    files,
    list: list.hash,
    lockFile,
    lockMedia,
    sealedKey,
    /** What a device that was given the lock holds: `[name, lock]`, as the library keeps it. */
    lock: [
      `${PLAN_HEX}:${item + ITEM_TAIL}`,
      { header: sealed.headerBase64, box: toBase64(sealed.box) },
    ] as const,
  };
}

/** Puts the lock in this account's library of locks on the device, before the page loads. */
export async function seedLock(
  page: Page,
  account: string,
  lock: readonly [string, unknown],
) {
  await page.addInitScript(
    ([name, entry]) =>
      window.localStorage.setItem(name as string, JSON.stringify([entry])),
    [`creaton.access.headers.${account.toLowerCase()}`, lock] as const,
  );
}

/**
 * The chain's record of the post's lock, as the creator's publish writes it: the lock file's hash and the list's hash, so the
 * buyer's device can fetch the lock by the chain's own word. Pass other words to stage a creator who published something else.
 */
export function publishLock(
  model: BuyModel,
  item: number,
  words: { lockHash: string; listHash: string },
) {
  model.state.locks.set(item, {
    lockHash: `0x${words.lockHash}`,
    listHash: `0x${words.listHash}`,
  });
}
