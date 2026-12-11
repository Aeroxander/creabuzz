// The quality choice every mounted video follows: held for the page, saved on the device, and told to every player,
// in this tab and (through the storage event) in others. Driven through the store the hook reads, with a stand-in
// device storage and window.
// Run with: node --experimental-strip-types --test src/features/video/use-video-quality.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { QUALITY_KEY } from "@creaton/core/storage/video-quality.ts";
import * as first from "./use-video-quality.ts";

let loaded = 0;

/**
 * The module (it keeps the choice in a variable of its own, so every page but the first gets a fresh copy) with a
 * stand-in `localStorage` and `window`. `kept` is what the device holds; `fail` makes the device refuse reads, writes,
 * or the storage itself.
 */
async function page({ initial, fail = {}, again = true } = {}) {
  const kept = new Map(initial === undefined ? [] : [[QUALITY_KEY, initial]]);
  const reads = [];
  const handlers = new Set();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    get() {
      if (fail.storage) throw new Error("storage is off");
      return {
        getItem(key) {
          reads.push(key);
          if (fail.read) throw new Error("cannot read");
          return kept.has(key) ? kept.get(key) : null;
        },
        setItem(key, value) {
          if (fail.write) throw new Error("cannot write");
          kept.set(key, value);
        },
      };
    },
  });
  globalThis.window = {
    addEventListener(type, handler) {
      if (type === "storage") handlers.add(handler);
    },
    removeEventListener(type, handler) {
      if (type === "storage") handlers.delete(handler);
    },
  };
  loaded += 1;
  const module = again
    ? await import(`./use-video-quality.ts?copy=${loaded}`)
    : first;
  return {
    kept,
    reads,
    handlers,
    store: module.videoQualityStore,
    choose: module.chooseVideoQuality,
    /** Another tab chose: the device holds its value and the storage event arrives here. */
    other(value, key = QUALITY_KEY) {
      if (value !== undefined) kept.set(QUALITY_KEY, value);
      for (const handler of [...handlers]) handler({ key });
    },
  };
}

test("a choice is saved on the device and told to every video that follows it", async () => {
  // The module itself, as the app loads it: its first and only use here.
  const p = await page({ again: false });
  let told = 0;
  let toldToo = 0;
  const stop = p.store.subscribe(() => {
    told += 1;
  });
  const stopToo = p.store.subscribe(() => {
    toldToo += 1;
  });
  assert.equal(p.store.read(), null, "Auto until someone chooses");
  p.choose(720);
  assert.equal(p.kept.get(QUALITY_KEY), "720");
  assert.equal(p.store.read(), 720);
  assert.deepEqual([told, toldToo], [1, 1], "every mounted player is told");
  p.choose(null);
  assert.equal(p.kept.get(QUALITY_KEY), "auto");
  assert.equal(p.store.read(), null);
  assert.deepEqual([told, toldToo], [2, 2]);
  stop();
  stopToo();
});

test("the saved choice is what the page starts with, and it is read from the device once", async () => {
  const p = await page({ initial: "1080" });
  assert.equal(p.store.read(), 1080);
  assert.equal(p.store.read(), 1080);
  assert.equal(p.reads.length, 1, "later reads come from the page's own copy");
});

test("a choice made in another tab reaches the players of this one", async () => {
  const p = await page({ initial: "360" });
  assert.equal(p.store.read(), 360);
  let told = 0;
  const stop = p.store.subscribe(() => {
    told += 1;
  });
  p.other("720");
  assert.equal(told, 1);
  assert.equal(
    p.store.read(),
    720,
    "re-read from the device, not the old copy",
  );
  // The other tab cleared the device's storage: the event has no key, and what is left is Auto.
  p.kept.clear();
  p.other(undefined, null);
  assert.equal(told, 2);
  assert.equal(p.store.read(), null);
  stop();
});

test("a change to some other key on the device is none of this choice's business", async () => {
  const p = await page({ initial: "360" });
  p.store.read();
  let told = 0;
  const stop = p.store.subscribe(() => {
    told += 1;
  });
  const reads = p.reads.length;
  p.kept.set(QUALITY_KEY, "720");
  p.other(undefined, "creaton.theme");
  assert.equal(told, 0, "nobody is told");
  assert.equal(p.reads.length, reads, "nothing is read");
  assert.equal(p.store.read(), 360, "the choice stays as it was");
  stop();
});

test("a device that refuses to save still keeps the choice for the page, and the players are told", async () => {
  const p = await page({ fail: { write: true } });
  let told = 0;
  const stop = p.store.subscribe(() => {
    told += 1;
  });
  p.choose(720);
  assert.equal(p.kept.has(QUALITY_KEY), false, "nothing was saved");
  assert.equal(p.store.read(), 720, "but the page holds it");
  assert.equal(told, 1);
  stop();
});

test("no storage at all (private mode) is Auto, and a choice still works for the page", async () => {
  for (const fail of [{ storage: true }, { read: true, write: true }]) {
    const p = await page({ fail });
    assert.equal(p.store.read(), null);
    let told = 0;
    const stop = p.store.subscribe(() => {
      told += 1;
    });
    p.choose(1080);
    assert.equal(p.store.read(), 1080);
    assert.equal(told, 1);
    stop();
  }
});

test("a player that goes away stops being told and lets go of the window's event", async () => {
  const p = await page();
  let told = 0;
  const stop = p.store.subscribe(() => {
    told += 1;
  });
  assert.equal(p.handlers.size, 1);
  stop();
  assert.equal(p.handlers.size, 0, "the window listener is removed");
  p.choose(720);
  p.other("360");
  assert.equal(told, 0);
  // One per player, and each takes away only its own.
  const a = p.store.subscribe(() => {});
  const b = p.store.subscribe(() => {});
  assert.equal(p.handlers.size, 2);
  a();
  assert.equal(p.handlers.size, 1);
  b();
  assert.equal(p.handlers.size, 0);
});
