import assert from "node:assert/strict";
import { test } from "node:test";
import { manifestHash } from "@creaton/game-framework";
import {
  checkWorldManifest,
  discoverDirectory,
  discoverWorlds,
  verifyWorldList,
  type BaseWorldInfo,
} from "../src/index.js";
import { jsonResponse, makeFetch, makeManifest, NOW } from "./helpers.js";

interface TestWorld extends BaseWorldInfo {
  cooking?: { recipes: string[] };
}

function worldEntry(manifest: ReturnType<typeof makeManifest>["manifest"]): TestWorld {
  const shard = manifest.shards[0]!;
  return {
    worldId: manifest.worldId,
    name: manifest.name,
    kind: "garden",
    roomType: shard.roomType ?? "garden",
    shardId: shard.shardId,
    roomId: "room-1",
    url: manifest.url,
    players: 2,
    capacity: 16,
    rulesetHash: manifest.rulesetHash,
    manifestHash: manifestHash(manifest),
    manifest,
    cooking: { recipes: ["turnip-soup"] },
  };
}

test("checkWorldManifest verifies signatures and binds host/world/expiry", () => {
  const { manifest } = makeManifest();
  const check = checkWorldManifest(manifest, { serverId: "host-a", worldId: "plaza", now: NOW });
  assert.equal(check.ok, true);
  assert.equal(check.hash, manifestHash(manifest));
  assert.deepEqual(checkWorldManifest(manifest, { serverId: "host-b", now: NOW }), {
    ok: false,
    reason: "manifest_wrong_server",
  });
  assert.deepEqual(checkWorldManifest(manifest, { worldId: "garden", now: NOW }), {
    ok: false,
    reason: "manifest_wrong_world",
  });
  assert.deepEqual(checkWorldManifest(null, { now: NOW }), { ok: false, reason: "manifest_missing" });
  assert.deepEqual(checkWorldManifest({ ...manifest, name: "Tampered" }, { now: NOW }), {
    ok: false,
    reason: "manifest_bad_signature",
  });
  assert.deepEqual(checkWorldManifest(manifest, { now: manifest.expiresAt }), {
    ok: false,
    reason: "manifest_expired",
  });
});

test("verifyWorldList keeps valid worlds with hash flags and reports invalid entries", () => {
  const { manifest } = makeManifest();
  const entry = worldEntry(manifest);
  const ghost = { worldId: "ghost" } as TestWorld;
  const result = verifyWorldList<TestWorld>(
    [entry, { ...entry, manifest: { ...manifest, name: "Tampered" } }, ghost],
    "host-a",
    NOW,
  );
  assert.equal(result.valid.length, 1);
  const [valid] = result.valid;
  assert.equal(valid?.worldId, "plaza");
  assert.equal(valid?.manifestVerified, true);
  assert.equal(valid?.verifiedManifestHash, manifestHash(manifest));
  assert.deepEqual(valid?.cooking, { recipes: ["turnip-soup"] });
  assert.deepEqual(result.invalid, [
    { worldId: "plaza", reason: "manifest_bad_signature" },
    { worldId: "ghost", reason: "manifest_missing" },
  ]);
});

test("discoverWorlds fetches /worlds with no-store and returns only verified genre worlds", async () => {
  const { manifest } = makeManifest();
  const entry = worldEntry(manifest);
  const tampered = { ...entry, manifest: { ...manifest, name: "Tampered" } };
  const { fetch, requests } = makeFetch((request) => {
    assert.equal(request.url, "http://host.test/worlds");
    assert.equal(request.method, undefined);
    assert.equal(request.cache, "no-store");
    return jsonResponse(200, { serverId: "host-a", worlds: [entry, tampered] });
  });

  const result = await discoverWorlds<TestWorld>("http://host.test/", { fetch, now: NOW });
  assert.equal(requests.length, 1);
  assert.equal(result.serverId, "host-a");
  assert.equal(result.worlds.length, 1);
  assert.equal(result.worlds[0]?.worldId, "plaza");
  assert.equal(result.worlds[0]?.manifestVerified, true);
  assert.deepEqual(result.worlds[0]?.cooking, { recipes: ["turnip-soup"] });
  assert.deepEqual(result.invalid, [{ worldId: "plaza", reason: "manifest_bad_signature" }]);
});

test("discoverWorlds falls back to the first manifest serverId and handles empty payloads", async () => {
  const { manifest } = makeManifest();
  const entry = worldEntry(manifest);
  const { fetch } = makeFetch((request) => {
    if (request.url.endsWith("/fallback/worlds")) return jsonResponse(200, { worlds: [entry] });
    return jsonResponse(200, {});
  });
  const fallback = await discoverWorlds<TestWorld>("http://host.test/fallback", { fetch, now: NOW });
  assert.equal(fallback.serverId, "host-a");
  assert.equal(fallback.worlds.length, 1);

  const empty = await discoverWorlds<TestWorld>("http://host.test/empty", { fetch, now: NOW });
  assert.equal(empty.serverId, null);
  assert.deepEqual(empty.worlds, []);
  assert.deepEqual(empty.invalid, []);
});

test("discoverWorlds surfaces host errors with the requested label", async () => {
  const { fetch } = makeFetch(() => jsonResponse(503, { ok: false }));
  await assert.rejects(discoverWorlds("http://host.test", { fetch }), /host answered HTTP 503/);
  await assert.rejects(
    discoverWorlds("http://host.test", { fetch, errorLabel: "target host" }),
    /target host answered HTTP 503/,
  );
});

test("discoverDirectory accepts direct signed manifests and nested {manifest} wrappers", async () => {
  const plaza = makeManifest();
  const garden = makeManifest({
    serverId: "host-b",
    worldId: "garden",
    name: "Garden",
    url: "http://garden.test",
    shards: [{ shardId: "main", live: true, roomType: "garden" }],
  });
  const tampered = { ...plaza.manifest, name: "Tampered" };
  const wrapped = {
    worldId: "garden",
    name: "Wrapped Garden",
    kind: "garden",
    url: "http://wrapped.test",
    serverId: "host-b",
    manifest: garden.manifest,
  };
  const { fetch, requests } = makeFetch((request) => {
    assert.equal(request.url, "http://directory.test/directory");
    return jsonResponse(200, {
      serverId: "host-a",
      hosts: [
        { serverId: "host-a", url: "http://host-a.test", manifests: [plaza.manifest, tampered] },
        { serverId: "host-b", url: "http://host-b.test", manifests: [wrapped] },
        { serverId: "host-c", url: "http://host-c.test", manifests: [tampered] },
      ],
    });
  });

  const result = await discoverDirectory("http://directory.test", { fetch, now: NOW });
  assert.equal(requests.length, 1);
  assert.equal(result.serverId, "host-a");
  assert.equal(result.hosts.length, 2);

  const first = result.hosts[0]!;
  assert.equal(first.serverId, "host-a");
  assert.equal(first.url, "http://host-a.test");
  assert.deepEqual(first.manifests, [
    {
      worldId: "plaza",
      name: "Plaza",
      url: plaza.manifest.url,
      serverId: "host-a",
      manifest: plaza.manifest,
    },
  ]);

  const second = result.hosts[1]!;
  assert.equal(second.serverId, "host-b");
  assert.deepEqual(second.manifests, [
    {
      worldId: "garden",
      name: "Wrapped Garden",
      kind: "garden",
      url: "http://wrapped.test",
      serverId: "host-b",
      manifest: garden.manifest,
    },
  ]);

  assert.deepEqual(
    result.invalid.map((entry) => entry.reason).sort(),
    ["manifest_bad_signature", "manifest_wrong_server"],
  );
  assert.deepEqual(
    result.invalid.map((entry) => entry.worldId),
    ["plaza", "plaza"],
  );
});

test("discoverDirectory rejects a wrapper whose worldId disagrees with its manifest", async () => {
  const { manifest } = makeManifest({ worldId: "plaza", serverId: "host-a" });
  const { fetch } = makeFetch(() =>
    jsonResponse(200, {
      serverId: "host-a",
      hosts: [
        {
          serverId: "host-a",
          url: "http://host-a.test",
          manifests: [{ worldId: "garden", name: "Mismatch", manifest }],
        },
      ],
    }),
  );
  const result = await discoverDirectory("http://directory.test", { fetch, now: NOW });
  assert.deepEqual(result.hosts, []);
  assert.deepEqual(result.invalid, [{ serverId: "host-a", worldId: "garden", reason: "manifest_wrong_world" }]);
});
