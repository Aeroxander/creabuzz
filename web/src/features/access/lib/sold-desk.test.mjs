// The key desk of what is sold: the person's own library of locks first, the key servers asked with their wallet's signature, a
// refusal for lack of a purchase carrying the price from the chain, and a post with no lock on this device answered from the
// chain alone.
// Run with: node --experimental-strip-types --test src/features/access/lib/sold-desk.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { salesModel } from "@creaton/core/storage/access-buy-testing.mjs";
import { sealPeriodKey } from "@creaton/core/storage/seal-ibe.ts";
import { toBase64, toHex } from "@creaton/core/storage/seal-math.ts";
import { keySigner } from "@creaton/core/storage/seal-request.ts";
import { fakeServers, vectors } from "@creaton/core/storage/seal-testing.mjs";

import { saveHeader, savedHeader } from "./header-library.ts";
import { LockUnreachable, SoldDesk } from "./sold-desk.ts";

const D = 1_000_000n;
const bytes = (hex) => Uint8Array.from(Buffer.from(hex, "hex"));
const ACCESS = vectors.access;
const DOLLAR = `0x${"d0".repeat(20)}`;
const PLAN = vectors.plan;
const alice = keySigner(bytes("11".repeat(32)));
const serverKeys = vectors.servers.map((s) => ({
  id: bytes(s.id),
  publicKey: bytes(s.public_key),
}));
const periodKey = crypto.getRandomValues(new Uint8Array(32));
const sealed = await sealPeriodKey({
  chainId: vectors.chain_id,
  access: vectors.access,
  plan: bytes(vectors.plan),
  period: 3,
  servers: serverKeys,
  threshold: 2,
  periodKey,
});
const lock = { header: sealed.headerBase64, box: toBase64(sealed.box) };

const memory = () => {
  let text = null;
  return { read: () => text, write: (v) => (text = v) };
};

function desk({
  published,
  allowed = () => false,
  keep = true,
  signs = true,
  who = alice.address,
  model,
} = {}) {
  const fake = fakeServers({ allowed });
  const m = model ?? salesModel({ access: ACCESS, dollar: DOLLAR, plan: PLAN });
  const library = memory();
  if (keep) saveHeader(library, PLAN, 3, lock);
  return {
    fake,
    model: m,
    library,
    desk: new SoldDesk({
      network: {
        chainId: vectors.chain_id,
        access: [ACCESS],
        sells: [ACCESS],
        servers: fake.servers,
      },
      access: ACCESS,
      read: m.read,
      account: async () => who,
      ...(signs
        ? { signMessage: (_a, message) => alice.signMessage(message) }
        : {}),
      headers: () => library,
      ...(published ? { published } : {}),
      fetch: fake.fetch,
      now: () => 1_765_000_000,
      serverTimeoutMs: 200,
    }),
  };
}

test("with the lock in the library and a purchase on the chain, the servers give the key", async () => {
  const { desk: d, fake } = desk({
    allowed: (buyer) => buyer === alice.address,
  });
  const answer = await d.keyFor({ plan: PLAN, period: 3 });
  assert.equal(answer.ok, true);
  assert.equal(toHex(answer.key), toHex(periodKey));
  assert.equal(fake.log[0].request.buyer, alice.address);
});

test("with the lock but no purchase: needs-purchase, with the monthly price read from the chain", async () => {
  const { desk: d } = desk({ allowed: () => false });
  const answer = await d.keyFor({ plan: PLAN, period: 3 });
  assert.deepEqual(
    [answer.ok, answer.reason, answer.price],
    [false, "needs-purchase", 8n * D],
  );
});

test("a wallet that cannot sign text gets no key and no throw", async () => {
  const { desk: d } = desk({ allowed: () => true, signs: false });
  const answer = await d.keyFor({ plan: PLAN, period: 3 });
  assert.equal(answer.ok, false);
});

test("GUARD: with no lock on this device and none published, a known person is never offered a purchase: for sale, owned or a month, the answer is no-lock", async () => {
  const tail = 0x8000_0000;
  const { desk: d, model } = desk({ keep: false });
  // For sale: a purchase here could never be opened, so the Buy button must not show (no `needs-purchase`, no price).
  assert.deepEqual(await d.keyFor({ plan: PLAN, period: tail }), {
    ok: false,
    reason: "no-lock",
  });
  // Owned: there is no lock to ask the servers with, and trying again will not make one appear.
  model.state.owned.set(alice.address.toLowerCase(), new Set([0]));
  assert.deepEqual(await d.keyFor({ plan: PLAN, period: tail }), {
    ok: false,
    reason: "no-lock",
  });
  // Not sold on its own and not theirs: there is nothing to say about a lock.
  model.state.owned.clear();
  model.state.items[0].flags = 4;
  assert.deepEqual(await d.keyFor({ plan: PLAN, period: tail }), {
    ok: false,
    reason: "not-held",
  });
  // A month with no lock is the same as a post.
  assert.deepEqual(await d.keyFor({ plan: PLAN, period: 5 }), {
    ok: false,
    reason: "no-lock",
  });
});

test("the lock of a person is looked for in their library first, then where the creator published it, and a place that fails is no lock", async () => {
  const { desk: held, library } = desk({ keep: true });
  assert.equal((await held.lockOf(alice.address, PLAN, 3))?.fromLibrary, true);
  assert.equal(await held.lockOf(alice.address, PLAN, 4), null);
  assert.deepEqual(savedHeader(library, PLAN, 3), lock);
  const found = desk({ keep: false, published: async () => lock });
  assert.deepEqual(await found.desk.lockOf(alice.address, PLAN, 3), {
    sealed: lock,
    fromLibrary: false,
  });
  const broken = desk({
    keep: false,
    published: async () => {
      throw new Error("down");
    },
  });
  assert.equal(await broken.desk.lockOf(alice.address, PLAN, 3), null);
});

test("with no account shared with the page, nothing is asked of the servers and the price still shows", async () => {
  const { desk: d, fake } = desk({ who: null });
  const answer = await d.keyFor({ plan: PLAN, period: 3 });
  assert.deepEqual([answer.reason, answer.price], ["needs-purchase", 8n * D]);
  assert.equal(fake.log.length, 0);
});

test("a lock found where the creator published it is kept in the library once it has opened the post, and not before", async () => {
  const asked = [];
  const published = async (plan, period) => {
    asked.push([plan, period]);
    return lock;
  };
  // Refused: nothing is kept.
  const refused = desk({ keep: false, published, allowed: () => false });
  assert.equal(
    (await refused.desk.keyFor({ plan: PLAN, period: 3 })).reason,
    "needs-purchase",
  );
  assert.equal(savedHeader(refused.library, PLAN, 3), null);
  // Unlocked: kept, and the next ask does not go to the published place again.
  const open = desk({
    keep: false,
    published,
    allowed: (buyer) => buyer === alice.address,
  });
  assert.equal((await open.desk.keyFor({ plan: PLAN, period: 3 })).ok, true);
  assert.deepEqual(savedHeader(open.library, PLAN, 3), lock);
  assert.equal(asked.length, 2);
  const again = new open.desk.constructor({ ...open.desk.options, published });
  assert.equal((await again.keyFor({ plan: PLAN, period: 3 })).ok, true);
  assert.equal(asked.length, 2, "found in the library, not looked for again");
  // A place that fails is the same as no lock.
  const broken = desk({
    keep: false,
    published: async () => {
      throw new Error("down");
    },
  });
  assert.equal(
    (await broken.desk.keyFor({ plan: PLAN, period: 3 })).reason,
    "no-lock",
  );
});

test("GUARD: a place that could not be reached is not 'no lock': the lock is 'unreachable', the key answer is not-answering, and nothing is kept or offered", async () => {
  const unreachable = desk({
    keep: false,
    published: async () => {
      throw new LockUnreachable();
    },
  });
  assert.equal(
    await unreachable.desk.lockOf(alice.address, PLAN, 3),
    "unreachable",
  );
  assert.deepEqual(await unreachable.desk.keyFor({ plan: PLAN, period: 3 }), {
    ok: false,
    reason: "not-answering",
  });
  assert.equal(savedHeader(unreachable.library, PLAN, 3), null);
  assert.deepEqual(unreachable.fake.log, [], "no key server was asked");
  // The person's own library still answers before any place is asked.
  const held = desk({
    keep: true,
    published: async () => {
      throw new LockUnreachable();
    },
  });
  assert.equal(
    (await held.desk.lockOf(alice.address, PLAN, 3))?.fromLibrary,
    true,
  );
});

const ITEM = 0x8000_0000;
const itemSealed = await sealPeriodKey({
  chainId: vectors.chain_id,
  access: vectors.access,
  plan: bytes(vectors.plan),
  period: ITEM,
  servers: serverKeys,
  threshold: 2,
  periodKey,
});
const itemLock = {
  header: itemSealed.headerBase64,
  box: toBase64(itemSealed.box),
};

test("GUARD: a lock found where the creator published it, for an item this person owns nothing of, answers needs-purchase from the chain and asks no key server (no signature is requested before a purchase)", async () => {
  let signed = 0;
  const found = desk({ keep: false, published: async () => itemLock });
  const d = new found.desk.constructor({
    ...found.desk.options,
    signMessage: async (...args) => {
      signed += 1;
      return alice.signMessage(args[1]);
    },
  });
  const answer = await d.keyFor({ plan: PLAN, period: ITEM });
  assert.deepEqual(
    [answer.ok, answer.reason, answer.price],
    [false, "needs-purchase", found.model.state.items[0].price],
  );
  assert.ok(answer.price > 0n);
  assert.deepEqual(found.fake.log, [], "no key server was asked");
  assert.equal(signed, 0, "and the wallet was never asked to sign");
  assert.equal(savedHeader(found.library, PLAN, ITEM), null);
});

test("GUARD: once the chain says the person owns the item, the key servers are asked", async () => {
  const found = desk({ keep: false, published: async () => itemLock });
  found.model.state.owned.set(alice.address.toLowerCase(), new Set([0]));
  await found.desk.keyFor({ plan: PLAN, period: ITEM });
  assert.ok(found.fake.log.length > 0, "the servers decide for an owner");
});

test("a lock from the person's own library goes to the servers as it always did, and a chain that cannot be read leaves the decision to the servers", async () => {
  const kept = desk({ keep: false });
  saveHeader(kept.library, PLAN, ITEM, itemLock);
  await kept.desk.keyFor({ plan: PLAN, period: ITEM });
  assert.ok(
    kept.fake.log.length > 0,
    "a held lock is not second-guessed by the chain",
  );
  // The chain read fails: the shortcut says nothing, and the servers are asked.
  const base = desk({ keep: false, published: async () => itemLock });
  let fail = false;
  const broken = new base.desk.constructor({
    ...base.desk.options,
    read: async (...args) => {
      if (fail) throw new Error("the node is down");
      return base.model.read(...args);
    },
  });
  fail = true;
  await broken.keyFor({ plan: PLAN, period: ITEM }).catch(() => {});
  assert.ok(base.fake.log.length > 0, "the servers were asked");
});

test("GUARD: owning an item never opens or offers a purchase on an older post kept under a month's key, whatever its number", async () => {
  // The older post is sealed under a month (a raw number with no item bit); the item the person bought has number 0. A desk that
  // read the month's number as an item number would find the item owned: the person would be told they own what they do not.
  for (const period of [0, 3]) {
    const found = desk({ keep: false });
    found.model.state.terms.price = 0n; // no monthly sale either: nothing here is for sale
    found.model.state.owned.set(alice.address.toLowerCase(), new Set([0]));
    assert.deepEqual(
      await found.desk.keyFor({ plan: PLAN, period }),
      { ok: false, reason: "not-held" },
      `month ${period}: not held, not "no-lock" (which says an owned thing has no lock), never a key or a purchase`,
    );
    assert.deepEqual(found.fake.log, [], "no key server was asked");
  }
  // With a lock for the month on the device the servers decide, and owning an item is not something they are told or asked.
  const held = desk({ keep: true, allowed: () => false });
  held.model.state.owned.set(alice.address.toLowerCase(), new Set([0]));
  const answer = await held.desk.keyFor({ plan: PLAN, period: 3 });
  assert.equal(answer.ok, false, "an item purchase gives no month's key");
});
