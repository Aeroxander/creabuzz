import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildRuleset,
  generateServerKeypair,
  manifestHash,
  verifyManifest,
  type JsonValue,
} from "@creaton/game-framework";
import {
  DEFAULT_GALLERY_FEATURES,
  DEFAULT_GALLERY_WORLD_ID,
  DEFAULT_GALLERY_WORLD_NAME,
  DEFAULT_GALLERY_WORLDS,
  DEFAULT_HOST_ORIGINS,
  DEFAULT_MAX_EXPORT_AGE_SECONDS,
  DEFAULT_MANIFEST_TTL_SECONDS,
  DEFAULT_TAG_LIMITS,
  DEFAULT_WORLD_RULES,
  GalleryRuntime,
  runtimeSettings,
  worldHostAdapter,
  type GalleryHostConfig,
  type GalleryWorldDefinition,
} from "../src/index.js";
import { ALLOW_ALL, NOW, buildHost, makeClock, tempDir } from "./support.js";

/** Ruleset hash of the shared default rules; portals only match equal ruleset hashes. */
const SHARED_DEFAULT_RULESET_HASH = "5b5fe07458e815552550c52cc7095725c183f0009e0bf0a842ca31ccb9821807";

function validRaw(overrides: Partial<GalleryHostConfig> = {}): GalleryHostConfig {
  return {
    serverId: "gallery-test-host",
    url: "http://127.0.0.1:4399",
    dataDir: "/tmp/creaton-gallery-config-test",
    keypair: generateServerKeypair(),
    ...overrides,
  };
}

function galleryWorld(overrides: Partial<GalleryWorldDefinition> = {}): GalleryWorldDefinition {
  return { worldId: "gallery", name: "The Tag Wall", kind: "gallery", ...overrides };
}

test("defaults resolve to one tag wall whose ruleset matches the shared default hash", () => {
  const config = worldHostAdapter.resolveHostConfig(validRaw());

  assert.equal(worldHostAdapter.id, "game-gallery");
  assert.equal(config.serverId, "gallery-test-host");
  assert.equal(config.url, "http://127.0.0.1:4399");
  assert.deepEqual(config.origins, DEFAULT_HOST_ORIGINS);
  assert.equal(config.allowLegacyMove, false);
  assert.equal(config.adminToken, undefined);
  assert.equal(config.region, undefined);
  assert.equal(config.operatorKeypair, undefined);
  assert.equal(config.manifestTtlSeconds, DEFAULT_MANIFEST_TTL_SECONDS);
  assert.equal(config.maxExportAgeSeconds, DEFAULT_MAX_EXPORT_AGE_SECONDS);
  assert.deepEqual(config.trustedSourceManifests, []);
  assert.deepEqual(config.trustedSourceUrls, []);
  assert.deepEqual(config.directoryPeerUrls, []);
  assert.deepEqual(config.offerRelayUrls, []);
  assert.deepEqual(config.directoryRelayUrls, []);

  assert.equal(config.worlds.length, 1);
  const world = config.worlds[0]!;
  assert.equal(world.worldId, DEFAULT_GALLERY_WORLD_ID);
  assert.equal(world.name, DEFAULT_GALLERY_WORLD_NAME);
  assert.equal(world.kind, "gallery");
  assert.equal(world.shardId, "main");
  assert.equal(world.roomType, "world:gallery");
  assert.equal(world.playerCapacity, 32);
  assert.deepEqual(world.features, [...DEFAULT_GALLERY_FEATURES]);
  assert.deepEqual(world.gallery, {
    maxTags: DEFAULT_TAG_LIMITS.maxTags,
    maxTagLength: DEFAULT_TAG_LIMITS.maxTagLength,
    maxTagsPerPlayer: DEFAULT_TAG_LIMITS.maxTagsPerPlayer,
  });
  assert.equal(world.maxTags, 24);
  assert.equal(world.maxTagLength, 80);
  assert.equal(world.maxTagsPerPlayer, 3);
  assert.deepEqual(world.spawn, { x: 0, z: 0 });
  assert.equal(world.boundsHalfExtent, 24);

  assert.deepEqual(config.ruleset, {
    gameId: "creaton-v0",
    engine: "creaton-world-sdk",
    engineVersion: "0.1.0",
    stateSchemaVersion: 1,
    assetSchemaVersion: 1,
    economyMode: "none",
    rules: DEFAULT_WORLD_RULES,
  });
  assert.deepEqual(DEFAULT_WORLD_RULES, {
    tickRateHz: 10,
    movement: { speedUnitsPerSecond: 6, boundsHalfExtent: 24 },
    interest: { enterRadius: 12, exitRadius: 16, cellSize: 8 },
    chat: { maxLength: 240, minIntervalMs: 400 },
    maxPlayers: 32,
  });
  const settings = runtimeSettings(config.ruleset.rules);
  assert.equal(settings.tickRateHz, 10);
  assert.equal(settings.moveSpeed, 6);
  assert.equal(settings.boundsHalfExtent, 24);
  assert.deepEqual(settings.interest, { enterRadius: 12, exitRadius: 16, cellSize: 8 });
  assert.deepEqual(settings.chat, { maxLength: 240, minIntervalMs: 400 });
  assert.equal(settings.maxPlayers, 32);

  // Same ruleset/rules shape as the shared defaults: a portal ticket issued
  // against either genre's default host targets this ruleset hash.
  assert.equal(buildRuleset({ ...config.ruleset }).rulesetHash, SHARED_DEFAULT_RULESET_HASH);
  const manifest = worldHostAdapter.manifestForWorld(config, world, NOW);
  assert.equal(manifest.rulesetHash, SHARED_DEFAULT_RULESET_HASH);
  assert.equal(verifyManifest(manifest, { now: NOW }).ok, true);
});

test("custom worlds resolve limits, ids, capacity, spawn and the ruleset override", () => {
  const config = worldHostAdapter.resolveHostConfig(
    validRaw({
      ruleset: {
        gameId: "tag-wall-v1",
        engine: "creaton-world-sdk",
        engineVersion: "0.2.0",
        stateSchemaVersion: 2,
        assetSchemaVersion: 3,
        economyMode: "soft-only",
        rules: {
          tickRateHz: 20,
          movement: { speedUnitsPerSecond: 6, boundsHalfExtent: 40 },
          interest: { enterRadius: 12, exitRadius: 16, cellSize: 8 },
          maxPlayers: 64,
        },
      },
      region: "eu-west",
      origins: ["https://play.example", "https://play.example", "http://localhost:3100"],
      allowLegacyMove: true,
      adminToken: "secret-token",
      manifestTtlSeconds: 120,
      maxExportAgeSeconds: 90,
      trustedSourceUrls: ["https://peer.example/manifest.json"],
      directoryPeerUrls: ["https://peer.example/manifest.json"],
      offerRelayUrls: ["https://relay.example"],
      directoryRelayUrls: ["https://relay.example"],
      worlds: [
        {
          worldId: "tag-wall",
          name: "  Tag Wall  ",
          kind: "gallery",
          description: "A small wall of short notes.",
          shardId: "shard-a",
          roomType: "custom:tag-wall",
          playerCapacity: 8,
          features: ["presence", "portals", "tags", "presence"],
          maxTags: 12,
          gallery: { maxTagLength: 100, maxTagsPerPlayer: 2 },
          spawn: { x: 3, z: -4 },
        },
      ],
    }),
  );

  assert.equal(config.region, "eu-west");
  assert.deepEqual(config.origins, ["https://play.example", "http://localhost:3100"]);
  assert.equal(config.allowLegacyMove, true);
  assert.equal(config.adminToken, "secret-token");
  assert.equal(config.manifestTtlSeconds, 120);
  assert.equal(config.maxExportAgeSeconds, 90);
  assert.deepEqual(config.trustedSourceUrls, ["https://peer.example/manifest.json"]);
  assert.deepEqual(config.directoryPeerUrls, ["https://peer.example/manifest.json"]);
  assert.deepEqual(config.offerRelayUrls, ["https://relay.example"]);
  assert.deepEqual(config.directoryRelayUrls, ["https://relay.example"]);
  assert.equal(config.ruleset.gameId, "tag-wall-v1");
  assert.equal(config.ruleset.engineVersion, "0.2.0");
  assert.equal(config.ruleset.stateSchemaVersion, 2);
  assert.equal(config.ruleset.assetSchemaVersion, 3);
  assert.equal(config.ruleset.economyMode, "soft-only");
  assert.equal(runtimeSettings(config.ruleset.rules).tickRateHz, 20);
  assert.equal(runtimeSettings(config.ruleset.rules).boundsHalfExtent, 40);
  assert.equal(runtimeSettings(config.ruleset.rules).maxPlayers, 64);

  const world = config.worlds[0]!;
  assert.equal(world.worldId, "tag-wall");
  assert.equal(world.name, "Tag Wall");
  assert.equal(world.description, "A small wall of short notes.");
  assert.equal(world.shardId, "shard-a");
  assert.equal(world.roomType, "custom:tag-wall");
  assert.equal(world.playerCapacity, 8);
  assert.deepEqual(world.features, ["presence", "portals", "tags"]);
  assert.deepEqual(world.gallery, { maxTags: 12, maxTagLength: 100, maxTagsPerPlayer: 2 });
  assert.deepEqual(world.spawn, { x: 3, z: -4 });
  assert.equal(world.boundsHalfExtent, 40);

  // The default world list is a fresh, reusable definition; resolving twice is stable.
  assert.deepEqual(DEFAULT_GALLERY_WORLDS, [{ worldId: "gallery", name: "The Tag Wall", kind: "gallery" }]);
  assert.deepEqual(
    worldHostAdapter.resolveHostConfig(validRaw()).worlds.map((entry) => entry.worldId),
    ["gallery"],
  );
});

test("nested gallery limits can be used alone and conflicting top-level limits are refused", () => {
  const nested = worldHostAdapter.resolveHostConfig(
    validRaw({
      worlds: [
        galleryWorld({
          worldId: "nested",
          gallery: { maxTags: 5, maxTagLength: 40, maxTagsPerPlayer: 1 },
        }),
      ],
    }),
  );
  assert.deepEqual(nested.worlds[0]!.gallery, { maxTags: 5, maxTagLength: 40, maxTagsPerPlayer: 1 });

  const matching = worldHostAdapter.resolveHostConfig(
    validRaw({
      worlds: [
        galleryWorld({
          worldId: "matching",
          maxTags: 5,
          gallery: { maxTags: 5, maxTagLength: 50 },
        }),
      ],
    }),
  );
  assert.deepEqual(matching.worlds[0]!.gallery, { maxTags: 5, maxTagLength: 50, maxTagsPerPlayer: 3 });

  assert.throws(
    () =>
      worldHostAdapter.resolveHostConfig(
        validRaw({
          worlds: [
            galleryWorld({
              worldId: "conflict",
              maxTags: 5,
              gallery: { maxTags: 6 },
            }),
          ],
        }),
      ),
    /conflicting maxTags/,
  );
});

test("adapter exposes base config, world list, manifest and safe /worlds metadata", async (t) => {
  const dir = await tempDir(t);
  const sourceDir = await tempDir(t);
  const source = buildHost(sourceDir, { serverId: "source-host" });
  const trusted = source.manifest;

  const customWorld: GalleryWorldDefinition = {
    worldId: "tag-wall",
    name: "Tag Wall",
    kind: "gallery",
    description: "Short notes from visitors.",
    shardId: "shard-1",
    playerCapacity: 6,
    maxTags: 9,
    maxTagLength: 60,
    maxTagsPerPlayer: 2,
    spawn: { x: 2, z: 3 },
  };
  const host = buildHost(dir, {
    serverId: "gallery-host",
    url: "https://gallery.example",
    region: "eu-west",
    worlds: [customWorld],
    manifestTtlSeconds: 120,
    origins: ["https://play.example"],
    allowLegacyMove: true,
    adminToken: "admin-token",
    trustedSourceManifests: [trusted],
    trustedSourceUrls: ["https://peer.example/manifest.json"],
    directoryPeerUrls: ["https://directory.example/manifest.json"],
    offerRelayUrls: ["https://relay.example"],
    directoryRelayUrls: ["https://relay.example"],
  });

  const base = worldHostAdapter.baseConfig(host.config);
  assert.equal(base.serverId, "gallery-host");
  assert.equal(base.url, "https://gallery.example");
  assert.equal(base.dataDir, dir);
  assert.equal(base.region, "eu-west");
  assert.deepEqual(base.keypair, host.keypair);
  assert.equal(base.manifestTtlSeconds, 120);
  assert.deepEqual(base.origins, ["https://play.example"]);
  assert.equal(base.allowLegacyMove, true);
  assert.equal(base.adminToken, "admin-token");
  assert.deepEqual(base.trustedSourceManifests, [trusted]);
  assert.deepEqual(base.trustedSourceUrls, ["https://peer.example/manifest.json"]);
  assert.deepEqual(base.directoryPeerUrls, ["https://directory.example/manifest.json"]);
  assert.deepEqual(base.offerRelayUrls, ["https://relay.example"]);
  assert.deepEqual(base.directoryRelayUrls, ["https://relay.example"]);

  const worlds = worldHostAdapter.worlds(host.config);
  assert.equal(worlds.length, 1);
  assert.equal(worlds[0]!.worldId, "tag-wall");

  const manifest = worldHostAdapter.manifestForWorld(host.config, worlds[0]!, NOW);
  assert.equal(verifyManifest(manifest, { now: NOW }).ok, true);
  assert.equal(manifest.serverId, "gallery-host");
  assert.equal(manifest.worldId, "tag-wall");
  assert.equal(manifest.name, "Tag Wall");
  assert.equal(manifest.description, "Short notes from visitors.");
  assert.equal(manifest.url, "https://gallery.example");
  assert.equal(manifest.region, "eu-west");
  assert.equal(manifest.capacity, 6);
  assert.deepEqual(manifest.features, ["presence", "portals", "tags"]);
  assert.equal(manifest.issuedAt, NOW);
  assert.equal(manifest.expiresAt, NOW + 120);
  assert.deepEqual(manifest.shards, [
    { shardId: "shard-1", live: true, roomType: "world:tag-wall", playerCapacity: 6 },
  ]);
  assert.equal(manifest.rulesetHash, manifest.ruleset.rulesetHash);
  assert.deepEqual(manifest.gameplay, {
    schema: "creaton.gameplay.v1",
    collision: { boxes: [], circles: [] },
    boundsHalfExtent: 24,
    spawn: { x: 2, z: 3 },
    gallery: { maxTags: 9, maxTagLength: 60, maxTagsPerPlayer: 2 },
  });

  const clock = makeClock();
  const runtime = await worldHostAdapter.createRuntime({
    config: host.config,
    world: worlds[0]!,
    manifest,
    moderation: ALLOW_ALL,
    now: clock.now,
  });
  assert.ok(runtime instanceof GalleryRuntime);
  try {
    const info = worldHostAdapter.worldInfo(runtime);
    assert.deepEqual(info, {
      collision: { boxes: [], circles: [] },
      spawn: { x: 2, z: 3 },
      boundsHalfExtent: 24,
      gallery: { maxTags: 9, maxTagLength: 60, maxTagsPerPlayer: 2 },
    });
    assert.deepEqual(Object.keys(info).sort(), ["boundsHalfExtent", "collision", "gallery", "spawn"]);
    // Presentation fields are fresh, plain copies rather than live references.
    const again = worldHostAdapter.worldInfo(runtime);
    assert.notEqual(info.collision, (again as { collision: unknown }).collision);
    assert.equal(runtime.roomType, "world:tag-wall");
    assert.equal(runtime.rulesetHash, manifest.rulesetHash);
    assert.equal(runtime.manifestHash, manifestHash(manifest));
    assert.equal(runtime.settings.tickRateHz, 10);
    assert.deepEqual(runtime.world, worlds[0]);
    await runtime.flush();
  } finally {
    await runtime.dispose();
  }
});

test("invalid ids, capacities, limits, rulesets and host fields are rejected", () => {
  const cases: Array<{ name: string; config: Partial<GalleryHostConfig>; pattern: RegExp }> = [
    { name: "missing serverId", config: { serverId: "" }, pattern: /serverId is required/ },
    { name: "missing url", config: { url: "  " }, pattern: /url is required/ },
    { name: "missing dataDir", config: { dataDir: "" }, pattern: /dataDir is required/ },
    { name: "missing keypair", config: { keypair: undefined as unknown as GalleryHostConfig["keypair"] }, pattern: /keypair is required/ },
    { name: "empty worlds", config: { worlds: [] }, pattern: /at least one world is required/ },
    { name: "too many worlds", config: { worlds: Array.from({ length: 17 }, (_, index) => galleryWorld({ worldId: `wall-${index}`, roomType: `room:${index}` })) }, pattern: /at most 16 worlds/ },
    { name: "missing worldId", config: { worlds: [{ name: "X", kind: "gallery" } as unknown as GalleryWorldDefinition] }, pattern: /worlds\[0\]\.worldId is required/ },
    { name: "bad worldId", config: { worlds: [galleryWorld({ worldId: "../evil" })] }, pattern: /worldId is invalid/ },
    { name: "uppercase worldId", config: { worlds: [galleryWorld({ worldId: "Gallery" })] }, pattern: /worldId is invalid/ },
    { name: "duplicate worldId", config: { worlds: [galleryWorld(), galleryWorld({ roomType: "world:other" })] }, pattern: /duplicate worldId/ },
    { name: "duplicate roomType", config: { worlds: [galleryWorld({ worldId: "one", roomType: "shared" }), galleryWorld({ worldId: "two", roomType: "shared" })] }, pattern: /duplicate roomType/ },
    { name: "wrong kind", config: { worlds: [{ ...galleryWorld(), kind: "other" } as unknown as GalleryWorldDefinition] }, pattern: /must have kind "gallery"/ },
    { name: "empty name", config: { worlds: [galleryWorld({ name: " " })] }, pattern: /world name for gallery is required/ },
    { name: "long name", config: { worlds: [galleryWorld({ name: "x".repeat(81) })] }, pattern: /world name for gallery must be at most 80/ },
    { name: "long description", config: { worlds: [galleryWorld({ description: "x".repeat(281) })] }, pattern: /description for gallery must be at most 280/ },
    { name: "non-string description", config: { worlds: [{ ...galleryWorld(), description: 7 } as unknown as GalleryWorldDefinition] }, pattern: /description for gallery must be a string/ },
    { name: "bad shardId", config: { worlds: [galleryWorld({ shardId: "../main" })] }, pattern: /shardId for gallery is invalid/ },
    { name: "bad roomType", config: { worlds: [galleryWorld({ roomType: " bad room" })] }, pattern: /roomType for gallery is invalid/ },
    { name: "capacity zero", config: { worlds: [galleryWorld({ playerCapacity: 0 })] }, pattern: /playerCapacity for gallery must be between 1 and 1024/ },
    { name: "capacity fraction", config: { worlds: [galleryWorld({ playerCapacity: 1.5 })] }, pattern: /playerCapacity for gallery must be an integer/ },
    { name: "capacity too large", config: { worlds: [galleryWorld({ playerCapacity: 1025 })] }, pattern: /playerCapacity for gallery must be between 1 and 1024/ },
    { name: "features not an array", config: { worlds: [{ ...galleryWorld(), features: "tags" } as unknown as GalleryWorldDefinition] }, pattern: /features for gallery must be an array/ },
    { name: "empty feature", config: { worlds: [galleryWorld({ features: ["tags", " "] })] }, pattern: /features for gallery must contain only non-empty strings/ },
    { name: "too many features", config: { worlds: [galleryWorld({ features: Array.from({ length: 17 }, (_, index) => `f${index}`) })] }, pattern: /features for gallery supports at most 16/ },
    { name: "maxTags zero", config: { worlds: [galleryWorld({ maxTags: 0 })] }, pattern: /maxTags must be between 1 and 256/ },
    { name: "maxTags too large", config: { worlds: [galleryWorld({ maxTags: 257 })] }, pattern: /maxTags must be between 1 and 256/ },
    { name: "maxTags fraction", config: { worlds: [galleryWorld({ maxTags: 2.5 })] }, pattern: /maxTags must be an integer/ },
    { name: "maxTagLength zero", config: { worlds: [galleryWorld({ maxTagLength: 0 })] }, pattern: /maxTagLength must be between 1 and 240/ },
    { name: "maxTagLength too large", config: { worlds: [galleryWorld({ maxTagLength: 241 })] }, pattern: /maxTagLength must be between 1 and 240/ },
    { name: "player tag limit zero", config: { worlds: [galleryWorld({ maxTagsPerPlayer: 0 })] }, pattern: /maxTagsPerPlayer must be between 1 and 24/ },
    { name: "player tag limit over world cap", config: { worlds: [galleryWorld({ maxTags: 5, maxTagsPerPlayer: 6 })] }, pattern: /maxTagsPerPlayer must be between 1 and 5/ },
    { name: "spawn outside bounds", config: { worlds: [galleryWorld({ spawn: { x: 25, z: 0 } })] }, pattern: /spawn for gallery must be within/ },
    { name: "spawn non-finite", config: { worlds: [{ ...galleryWorld(), spawn: { x: Number.NaN, z: 0 } } as unknown as GalleryWorldDefinition] }, pattern: /spawn for gallery must have finite x and z/ },
    { name: "bad origins", config: { origins: ["", "http://localhost:3100"] }, pattern: /origins must contain only non-empty strings/ },
    { name: "bad allowLegacyMove", config: { allowLegacyMove: "yes" as unknown as boolean }, pattern: /allowLegacyMove must be a boolean/ },
    { name: "empty adminToken", config: { adminToken: "" }, pattern: /adminToken must be a non-empty string/ },
    { name: "manifest ttl zero", config: { manifestTtlSeconds: 0 }, pattern: /manifestTtlSeconds must be a positive number/ },
    { name: "export age zero", config: { maxExportAgeSeconds: 0 }, pattern: /maxExportAgeSeconds must be a positive number/ },
    { name: "trusted urls not array", config: { trustedSourceUrls: "https://peer.example" as unknown as string[] }, pattern: /trustedSourceUrls must be an array of strings/ },
    { name: "trusted manifests not array", config: { trustedSourceManifests: {} as unknown as GalleryHostConfig["trustedSourceManifests"] }, pattern: /trustedSourceManifests must be an array/ },
    { name: "trusted manifest wrong shape", config: { trustedSourceManifests: [42] as unknown as GalleryHostConfig["trustedSourceManifests"] }, pattern: /trustedSourceManifests entries must be signed manifest objects/ },
    { name: "ruleset null", config: { ruleset: null as unknown as GalleryHostConfig["ruleset"] }, pattern: /ruleset must be an object/ },
    { name: "ruleset gameId empty", config: { ruleset: { gameId: "" } }, pattern: /ruleset\.gameId is required/ },
    { name: "ruleset schema negative", config: { ruleset: { stateSchemaVersion: -1 } }, pattern: /ruleset\.stateSchemaVersion must be between/ },
    { name: "ruleset rules null", config: { ruleset: { rules: null as unknown as JsonValue } }, pattern: /ruleset\.rules must be an object/ },
    { name: "ruleset rules non-json", config: { ruleset: { rules: { tickRateHz: Number.NaN } as unknown as JsonValue } }, pattern: /ruleset is invalid/ },
  ];

  for (const { name, config, pattern } of cases) {
    assert.throws(() => worldHostAdapter.resolveHostConfig(validRaw(config)), pattern, name);
  }

  // Keypair material must be internally consistent.
  const first = generateServerKeypair();
  const second = generateServerKeypair();
  assert.throws(
    () =>
      worldHostAdapter.resolveHostConfig(
        validRaw({ keypair: { secretKey: first.secretKey, pubkey: second.pubkey } }),
      ),
    /keypair\.pubkey does not match its secretKey/,
  );
  assert.throws(
    () => worldHostAdapter.resolveHostConfig(validRaw({ keypair: { secretKey: new Uint8Array(4), pubkey: first.pubkey } })),
    /keypair\.secretKey must be a 32-byte Uint8Array/,
  );
  assert.throws(
    () =>
      worldHostAdapter.resolveHostConfig(
        validRaw({ operatorKeypair: { secretKey: first.secretKey, pubkey: second.pubkey } }),
      ),
    /operatorKeypair\.pubkey does not match its secretKey/,
  );
});

test("resolved config is serializable apart from key material and can be reused for a restart", async (t) => {
  const dir = await tempDir(t);
  const host = buildHost(dir, { ruleset: { rules: { tickRateHz: 5 } } });
  assert.equal(runtimeSettings(host.config.ruleset.rules).tickRateHz, 5);
  // Rules with omitted sub-fields fall back to the same documented defaults.
  assert.equal(runtimeSettings(host.config.ruleset.rules).boundsHalfExtent, 24);
  assert.equal(runtimeSettings(host.config.ruleset.rules).maxPlayers, 32);
  assert.equal(runtimeSettings(host.manifest.ruleset.rules).tickRateHz, 5);
  assert.equal(verifyManifest(host.manifest, { now: NOW }).ok, true);

  // A custom operator key is covered by the operator binding in the manifest.
  const operator = generateServerKeypair();
  const delegated = buildHost(dir, { operatorKeypair: operator });
  const delegatedManifest = worldHostAdapter.manifestForWorld(delegated.config, delegated.world, NOW);
  assert.equal(delegatedManifest.serverPubkey, delegated.keypair.pubkey);
  assert.equal(delegatedManifest.operatorPubkey, operator.pubkey);
  assert.ok(delegatedManifest.operatorSignature);
  assert.equal(verifyManifest(delegatedManifest, { now: NOW, expectedServerPubkey: delegated.keypair.pubkey }).ok, true);
  assert.equal(worldHostAdapter.baseConfig(delegated.config).operatorKeypair?.pubkey, operator.pubkey);
  assert.deepEqual(worldHostAdapter.baseConfig(delegated.config).operatorKeypair?.secretKey, operator.secretKey);
});
