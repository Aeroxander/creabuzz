import assert from "node:assert/strict";
import { test } from "node:test";

import {
  homeTab,
  homeTabSearch,
  rememberHomeTab,
  storedHomeTab,
} from "./home-tab.ts";

const memory = () => {
  const map = new Map();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
  };
};
const refusing = {
  getItem: () => {
    throw new Error("blocked");
  },
  setItem: () => {
    throw new Error("blocked");
  },
};

test("Home opens on the timeline of every post for everyone, signed in or not", () => {
  assert.equal(homeTab({ asked: undefined, stored: null }), "everyone");
});

test("Updates is still a tab: asked for by the address or picked, it opens there", () => {
  assert.equal(homeTab({ asked: "updates", stored: null }), "updates");
  assert.equal(homeTab({ asked: undefined, stored: "updates" }), "updates");
});

test("a tab in the address wins over the pick, and the pick wins over the landing", () => {
  assert.equal(
    homeTab({ asked: "following", stored: "everyone" }),
    "following",
  );
  assert.equal(homeTab({ asked: undefined, stored: "everyone" }), "everyone");
  assert.equal(homeTab({ asked: "updates", stored: "everyone" }), "updates");
});

test("a pick is kept for that person on that server only", () => {
  const store = memory();
  assert.equal(storedHomeTab(store, "host:ana"), null);
  rememberHomeTab(store, "host:ana", "everyone");
  assert.equal(storedHomeTab(store, "host:ana"), "everyone");
  // Someone else signing in on the same browser, or the same person on another server, starts on the landing.
  assert.equal(storedHomeTab(store, "host:ben"), null);
  assert.equal(storedHomeTab(store, "other:ana"), null);
  // A visitor has no pick to keep.
  rememberHomeTab(store, null, "following");
  assert.equal(storedHomeTab(store, null), null);
  assert.equal(storedHomeTab(store, "host:ana"), "everyone");
});

test("a note that is not a tab, or a browser that refuses, reads as no pick", () => {
  const store = memory();
  store.setItem("creaton.home.tab", '{"scope":"host:ana","tab":"prices"}');
  assert.equal(storedHomeTab(store, "host:ana"), null);
  // Boards was a tab once: a pick kept by that version is no pick now, and Home opens on its landing.
  store.setItem("creaton.home.tab", '{"scope":"host:ana","tab":"boards"}');
  assert.equal(storedHomeTab(store, "host:ana"), null);
  store.setItem("creaton.home.tab", "not json");
  assert.equal(storedHomeTab(store, "host:ana"), null);
  assert.equal(storedHomeTab(refusing, "host:ana"), null);
  assert.equal(storedHomeTab(null, "host:ana"), null);
  assert.doesNotThrow(() => rememberHomeTab(refusing, "host:ana", "following"));
});

test("the address is bare only for the tab the bare address opens on", () => {
  // The pick was kept: the bare address opens on it.
  assert.deepEqual(homeTabSearch("everyone", "everyone"), {});
  // Nothing was kept (a visitor, or a browser that refused): the tab rides in the address, except the landing.
  assert.deepEqual(homeTabSearch("everyone", null), {});
  assert.deepEqual(homeTabSearch("updates", null), { tab: "updates" });
  // Going back to Updates after picking it: kept, so bare.
  assert.deepEqual(homeTabSearch("updates", "updates"), {});
});
