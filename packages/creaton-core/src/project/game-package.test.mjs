import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_GAME_HOSTING,
  GAME_PACKAGE_FORMAT,
  gameHostingTerms,
  isGamePackageId,
  packagePath,
  parseGameManifest,
} from "./game-package.ts";

const base = {
  format: GAME_PACKAGE_FORMAT,
  name: "Arena",
  entry: "client/index.html",
};

test("a manifest needs a version, a name and a safe entry path", () => {
  assert.deepEqual(parseGameManifest(base), {
    format: 1,
    name: "Arena",
    entry: "client/index.html",
  });
  assert.equal(parseGameManifest({ ...base, format: 2 }), null);
  assert.equal(parseGameManifest({ ...base, name: " " }), null);
  assert.equal(parseGameManifest({ ...base, entry: "/index.html" }), null);
  assert.equal(parseGameManifest({ ...base, entry: "../index.html" }), null);
  assert.equal(
    parseGameManifest({ ...base, entry: "client//index.html" }),
    null,
  );
  assert.equal(
    parseGameManifest({ ...base, entry: "client\\index.html" }),
    null,
  );
  assert.equal(
    parseGameManifest({ ...base, entry: "index.html" }).entry,
    "index.html",
  );
});

test("a server block is optional and takes safe defaults", () => {
  assert.equal(parseGameManifest(base).server, undefined);
  assert.deepEqual(
    parseGameManifest({
      ...base,
      server: { entry: "server/index.js", room: "arena" },
    }).server,
    { entry: "server/index.js", room: "arena", tickRate: 30, maxPlayers: 8 },
  );
  assert.deepEqual(
    parseGameManifest({
      ...base,
      server: {
        entry: "server/index.js",
        room: "arena_2",
        tickRate: 60,
        maxPlayers: 5,
      },
    }).server,
    { entry: "server/index.js", room: "arena_2", tickRate: 60, maxPlayers: 5 },
  );
  assert.equal(
    parseGameManifest({ ...base, server: { entry: "x.js", room: "Arena" } }),
    null,
  );
  assert.equal(
    parseGameManifest({
      ...base,
      server: { entry: "x.js", room: "a", tickRate: 0 },
    }),
    null,
  );
  assert.equal(
    parseGameManifest({
      ...base,
      server: { entry: "x.js", room: "a", maxPlayers: 1 },
    }),
    null,
  );
});

test("package ids are lower-case SHA-256 digests and paths stay relative", () => {
  assert.equal(isGamePackageId("a".repeat(64)), true);
  assert.equal(isGamePackageId("A".repeat(64)), false);
  assert.equal(isGamePackageId("a".repeat(63)), false);
  assert.equal(packagePath("client/index.html"), "client/index.html");
  assert.equal(packagePath("client/./index.html"), null);
  assert.equal(packagePath("client/../index.html"), null);
  assert.equal(packagePath(""), null);
});

test("hosting policy and host-share terms are parsed, defaulted and validated", () => {
  assert.deepEqual(parseGameManifest({ ...base, hosting: {} }).hosting, {
    community: true,
    hostShareBps: 2500,
  });
  assert.deepEqual(
    parseGameManifest({
      ...base,
      hosting: { community: false, hostShareBps: 0 },
    }).hosting,
    { community: false, hostShareBps: 0 },
  );
  assert.deepEqual(
    parseGameManifest({
      ...base,
      hosting: { community: true, hostShareBps: 10000 },
    }).hosting,
    { community: true, hostShareBps: 10000 },
  );
  assert.equal(
    parseGameManifest({ ...base, hosting: { community: "yes" } }),
    null,
  );
  assert.equal(
    parseGameManifest({ ...base, hosting: { hostShareBps: 10001 } }),
    null,
  );
  assert.equal(
    parseGameManifest({ ...base, hosting: { hostShareBps: 25.5 } }),
    null,
  );
  assert.equal(parseGameManifest({ ...base, hosting: [] }), null);
  assert.deepEqual(
    gameHostingTerms(parseGameManifest(base)),
    DEFAULT_GAME_HOSTING,
  );
  assert.deepEqual(gameHostingTerms(undefined), DEFAULT_GAME_HOSTING);
});

test("an item can carry a validated glTF/VRM asset block for in-game use", () => {
  const item = {
    sku: "star-hat",
    name: "Star Hat",
    priceWei: "1",
    maxSupply: 10,
  };
  const asset = {
    format: "gltf",
    url: "client/assets/star-hat.glb",
    sha256: "a".repeat(64),
    mime: "model/gltf-binary",
    slot: "head",
    attachBone: "Head",
    scale: 1.2,
    preview: "https://media.example/star-hat.webp",
    animations: ["idle"],
  };
  assert.deepEqual(
    parseGameManifest({ ...base, items: [{ ...item, asset }] }).items?.[0]
      ?.asset,
    asset,
  );
  assert.equal(
    parseGameManifest({
      ...base,
      items: [{ ...item, asset: { format: "obj", url: "x.glb" } }],
    }),
    null,
  );
  assert.equal(
    parseGameManifest({
      ...base,
      items: [{ ...item, asset: { format: "vrm", url: "../secret.vrm" } }],
    }),
    null,
  );
  assert.equal(
    parseGameManifest({
      ...base,
      items: [
        {
          ...item,
          asset: { format: "gltf", url: "https://x.test/a.glb", scale: 99 },
        },
      ],
    }),
    null,
  );
  assert.equal(
    parseGameManifest({
      ...base,
      items: [
        {
          ...item,
          asset: {
            format: "vrm",
            url: "https://x.test/avatar.vrm",
            slot: "Avatar!",
          },
        },
      ],
    }),
    null,
  );
});
