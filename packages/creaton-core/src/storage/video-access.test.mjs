// The access block and list version 2: strict, fail-closed reading, and the lock that ties a video's key to its plan,
// period and id. Hostile lists are made by changing one field of a real sealed list.
// Run with: node --experimental-strip-types --test src/storage/video-access.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import {
  ACCESS_SCOPE,
  MAX_SLOTS,
  parseAccess,
  unwrapVideoKey,
} from "./video-access.ts";
import { parseVideoList, VIDEO_LIST_VERSION } from "./video-list.ts";
import { keyOf, PERIOD, PLAN, pair } from "./video-seal-testing.mjs";
import { video } from "./video-testing.mjs";

const { sealedVideo, periodKey } = await pair();
const sealed = JSON.parse(JSON.stringify(sealedVideo.list));
const hashes = () =>
  new Set([...sealed.sizes, sealed.audio].map((track) => track.pack.hash));
/** The sealed list with `change` applied to a copy. */
const changed = (change) => {
  const copy = JSON.parse(JSON.stringify(sealed));
  change(copy);
  return copy;
};

test("a sealed list is version 2 and reads back with its access block", () => {
  assert.equal(sealed.version, 2);
  const list = parseVideoList(sealed);
  assert.equal(list.version, 2);
  assert.equal(list.access.scope, ACCESS_SCOPE);
  assert.equal(list.access.plan, PLAN);
  assert.equal(list.access.period, PERIOD);
  assert.deepEqual(list, sealedVideo.list);
  assert.equal(Object.keys(list.access.slots).length, 3);
});

test("an old version 1 list still parses exactly as before, with no access block", () => {
  const { list } = video();
  assert.equal(list.version, VIDEO_LIST_VERSION);
  const read = parseVideoList(JSON.parse(JSON.stringify(list)));
  assert.equal(read.version, 1);
  assert.equal("access" in read, false);
});

test("a version 1 list that carries an access block is still a public list: only version 2 makes a video private", () => {
  const stray = { ...JSON.parse(JSON.stringify(sealed)), version: 1 };
  const list = parseVideoList(stray);
  assert.equal(list.version, 1);
  assert.equal("access" in list, false);
});

test("a version 2 list with no access block, or a version this code does not know, is refused", () => {
  assert.equal(parseVideoList(changed((l) => delete l.access)), null);
  assert.equal(
    parseVideoList(
      changed((l) => {
        l.access = null;
      }),
    ),
    null,
  );
  assert.equal(
    parseVideoList(
      changed((l) => {
        l.access = [];
      }),
    ),
    null,
  );
  assert.equal(
    parseVideoList(
      changed((l) => {
        l.version = 3;
      }),
    ),
    null,
  );
  assert.equal(
    parseVideoList(
      changed((l) => {
        l.version = "2";
      }),
    ),
    null,
  );
  assert.equal(
    parseVideoList(
      changed((l) => {
        l.version = 0;
      }),
    ),
    null,
  );
});

test("the reserved scope: any value but the one this code knows refuses the whole list", () => {
  for (const scope of ["step", "video", "", null, 1, undefined, "Period"]) {
    assert.equal(
      parseVideoList(
        changed((l) => {
          l.access.scope = scope;
        }),
      ),
      null,
      String(scope),
    );
  }
  assert.equal(parseVideoList(changed((l) => delete l.access.scope)), null);
});

test("an access block with anything unknown, missing or out of range is refused", () => {
  const bad = [
    (a) => {
      a.extra = 1;
    },
    (a) => delete a.plan,
    (a) => delete a.period,
    (a) => delete a.videoId,
    (a) => delete a.wrappedKey,
    (a) => delete a.clearSegments,
    (a) => delete a.slots,
    (a) => {
      a.plan = "";
    },
    (a) => {
      a.plan = "x".repeat(65);
    },
    (a) => {
      a.plan = "has space";
    },
    (a) => {
      a.plan = 5;
    },
    (a) => {
      a.period = -1;
    },
    (a) => {
      a.period = 1.5;
    },
    (a) => {
      a.period = 2 ** 32;
    },
    (a) => {
      a.period = "7";
    },
    (a) => {
      a.videoId = "ab";
    },
    (a) => {
      a.videoId = "AB".repeat(16);
    },
    (a) => {
      a.videoId = "zz".repeat(16);
    },
    (a) => {
      a.wrappedKey = a.wrappedKey.slice(2);
    },
    (a) => {
      a.wrappedKey += "00";
    },
    (a) => {
      a.wrappedKey = "g".repeat(120);
    },
    (a) => {
      a.clearSegments = -1;
    },
    (a) => {
      a.clearSegments = 21_601;
    },
    (a) => {
      a.clearSegments = 1.5;
    },
    (a) => {
      a.clearSegments = "0";
    },
    (a) => {
      a.slots = [];
    },
    (a) => {
      a.slots = "x";
    },
    (a) => {
      a.slots = {};
    },
  ];
  bad.forEach((change, i) => {
    assert.equal(
      parseVideoList(changed((l) => change(l.access))),
      null,
      `case ${i}`,
    );
  });
});

test("slots must be for exactly the packs the list names, each once, each with its own slot", () => {
  const [first, second] = Object.keys(sealed.access.slots);
  const cases = {
    "a pack that is not in the list": (s) => {
      delete s[first];
      s["0".repeat(64)] = 0;
    },
    "a missing pack": (s) => delete s[first],
    "an extra pack": (s) => {
      s["f".repeat(64)] = 7;
    },
    "two packs in one slot": (s) => {
      s[first] = s[second];
    },
    "a slot out of range": (s) => {
      s[first] = MAX_SLOTS;
    },
    "a negative slot": (s) => {
      s[first] = -1;
    },
    "a slot that is not whole": (s) => {
      s[first] = 0.5;
    },
    "a slot that is not a number": (s) => {
      s[first] = "0";
    },
    "a name that is not a hash": (s) => {
      s.nothash = s[first];
      delete s[first];
    },
  };
  for (const [name, change] of Object.entries(cases)) {
    assert.equal(
      parseVideoList(changed((l) => change(l.access.slots))),
      null,
      name,
    );
  }
  assert.equal(parseAccess(sealed.access, new Set()), null);
  assert.ok(parseAccess(sealed.access, hashes()));
});

test("the video's key opens only with the period key it was locked under, for this plan, period and video", async () => {
  const access = sealedVideo.list.access;
  const opened = await unwrapVideoKey(access, periodKey);
  assert.equal(opened.length, 32);
  assert.equal(await unwrapVideoKey(access, keyOf(1)), null);
  // Moved to another plan, period or video: the lock is bound to all three.
  assert.equal(
    await unwrapVideoKey({ ...access, plan: "sam" }, periodKey),
    null,
  );
  assert.equal(
    await unwrapVideoKey({ ...access, period: PERIOD + 1 }, periodKey),
    null,
  );
  assert.equal(
    await unwrapVideoKey({ ...access, videoId: "00".repeat(16) }, periodKey),
    null,
  );
  // A changed byte of the wrapped key.
  const flipped = access.wrappedKey.replace(/^../, (h) =>
    ((Number.parseInt(h, 16) ^ 1) & 255).toString(16).padStart(2, "0"),
  );
  assert.equal(
    await unwrapVideoKey({ ...access, wrappedKey: flipped }, periodKey),
    null,
  );
});
