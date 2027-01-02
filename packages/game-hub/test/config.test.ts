import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { generateServerKeypair, verifyManifest } from "@creaton/game-framework";
import {
  DEFAULT_HOST_ORIGINS,
  DEFAULT_HUB_PORTALS,
  DEFAULT_HUB_WORLD_ID,
  DEFAULT_HUB_WORLD_NAME,
  DEFAULT_WORLD_RULES,
  PROP_KINDS,
  hubWorldInfo,
  manifestForWorld,
  resolveHostConfig,
  worldHostAdapter,
  type HubHostConfig,
  type HubWorldDefinition,
} from "../src/index.js";
import { NOW, buildHost, makeClock, openRuntime, tempDir, TWO_PORTALS } from "./support.js";

const DEFAULT_RULESET_HASH = "5b5fe07458e815552550c52cc7095725c183f0009e0bf0a842ca31ccb9821807";

function rawConfig(dataDir: string, overrides: Partial<HubHostConfig> = {}): HubHostConfig {
  return {
    serverId: "hub-host",
    url: "http://127.0.0.1:4300",
    dataDir,
    keypair: generateServerKeypair(),
    ...overrides,
  };
}

test("resolveHostConfig opens the default Commons world with shared default rules", () => {
  const config = resolveHostConfig(rawConfig("/tmp/hub"));
  assert.deepEqual(config.origins, DEFAULT_HOST_ORIGINS);
  assert.deepEqual(config.origins, ["http://localhost:3200", "http://127.0.0.1:3200"]);
  assert.deepEqual(config.ruleset.rules, DEFAULT_WORLD_RULES);
  assert.equal(config.worlds.length, 1);
  const world = config.worlds[0]!;
  assert.equal(world.worldId, DEFAULT_HUB_WORLD_ID);
  assert.equal(world.worldId, "commons");
  assert.equal(world.name, DEFAULT_HUB_WORLD_NAME);
  assert.equal(world.kind, "hub");
  assert.equal(world.roomType, "world:commons");
  assert.equal(world.shardId, "main");
  assert.equal(world.playerCapacity, 32);
  assert.equal(world.tickRateHz, 10);
  assert.deepEqual(world.spawn, { x: 0, z: 0, yaw: 0 });
  assert.deepEqual(world.bounds, { minX: -24, maxX: 24, minZ: -24, maxZ: 24 });
  assert.deepEqual(world.props, []);
  assert.deepEqual(world.portals, DEFAULT_HUB_PORTALS);
  assert.equal(world.portals.length, 2);
  assert.deepEqual(world.features, ["presence", "portals", "chat", "prompt-edits", "revisions", "prompt-plans"]);
});

test("the default hub ruleset hash matches the shared default ruleset (portal-compatible)", async (t) => {
  const dir = await tempDir(t);
  const host = buildHost(dir);
  assert.equal(host.manifest.rulesetHash, DEFAULT_RULESET_HASH);
  assert.equal(host.manifest.ruleset.gameId, "creaton-v0");
  assert.equal(verifyManifest(host.manifest, { now: NOW, expectedServerPubkey: host.keypair.pubkey }).ok, true);
});

test("examples/hub.json resolves to the Commons with eight seed props and two Play portals", async () => {
  const raw = JSON.parse(await readFile(new URL("../examples/hub.json", import.meta.url), "utf8")) as Record<string, unknown>;
  const config = resolveHostConfig({ ...raw, keypair: generateServerKeypair() } as unknown as HubHostConfig);
  assert.equal(config.serverId, "hub-host");
  assert.deepEqual(config.origins, ["http://localhost:3200", "http://127.0.0.1:3200"]);
  assert.equal(config.worlds.length, 1);
  const world = config.worlds[0]!;
  assert.equal(world.worldId, "commons");
  assert.equal(world.name, "The Commons");
  assert.equal(world.kind, "hub");
  assert.equal(world.playerCapacity, 32);
  assert.equal(world.tickRateHz, 10);
  assert.deepEqual(world.spawn, { x: 0, z: 6, yaw: 0 });
  assert.deepEqual(world.bounds, { minX: -24, maxX: 24, minZ: -24, maxZ: 24 });
  assert.equal(world.props.length, 8);
  assert.equal(new Set(world.props.map((prop) => prop.id)).size, 8);
  assert.equal(world.portals.length, 2);
  assert.deepEqual(
    world.portals.map((portal) => [portal.id, portal.label, portal.target.kind, portal.target.gameName]),
    [
      ["portal-arena", "Arena", "play", "Arena"],
      ["portal-orbs", "Orb Collect", "play", "Orb Collect"],
    ],
  );
  assert.deepEqual(
    world.portals.map((portal) => [portal.id, portal.target.url]),
    [
      ["portal-arena", "http://127.0.0.1:4175/play"],
      ["portal-orbs", "http://127.0.0.1:4185/play"],
    ],
  );
});

test("seed props and portals are canonicalised (defaults, yaw wrapping, lowercase colour)", () => {
  const config = resolveHostConfig(
    rawConfig("/tmp/hub", {
      worlds: [
        {
          worldId: "commons",
          name: "The Commons",
          kind: "hub",
          bounds: { minX: -10, maxX: 10, minZ: -10, maxZ: 10 },
          props: [
            { id: "bench-1", kind: "bench", x: 1, z: -2, yaw: -90, scale: 2, color: "#AABBCC" },
            { id: "tree-1", kind: "tree", x: -5, z: 5 },
          ],
          portals: [
            { id: "p-1", label: "  Arena  ", x: -4, z: -8, yaw: 360, target: { kind: "play", gameName: " Arena ", url: "https://example.com/play" } },
            { id: "p-2", label: "Orbs", x: 4, z: -8, target: { kind: "play", gameName: "Orbs", url: "http://localhost:3100/play" } },
          ],
        },
      ],
    }),
  );
  const world = config.worlds[0]!;
  assert.deepEqual(world.props[0], {
    id: "bench-1",
    kind: "bench",
    x: 1,
    z: -2,
    yaw: 270,
    scale: 2,
    color: "#aabbcc",
  });
  assert.deepEqual(world.props[1], {
    id: "tree-1",
    kind: "tree",
    x: -5,
    z: 5,
    yaw: 0,
    scale: 1,
    color: "#4f8a5b",
  });
  assert.equal(world.portals[0]!.label, "Arena");
  assert.equal(world.portals[0]!.yaw, 0);
  assert.equal(world.portals[0]!.target.gameName, "Arena");
  assert.equal(world.portals[1]!.yaw, 0);
});

test("world validation rejects out-of-range props, portals, bounds, spawn and tick rate", () => {
  const base = (world: Partial<HubWorldDefinition>): HubHostConfig =>
    rawConfig("/tmp/hub", {
      worlds: [{ worldId: "commons", name: "The Commons", kind: "hub", ...world }],
    });
  const cases: Array<[string, Partial<HubWorldDefinition>, RegExp]> = [
    ["wrong kind", { kind: "gallery" as never }, /must have kind "hub"/],
    ["too many props", { props: Array.from({ length: 65 }, (_, i) => ({ id: `p-${i}`, kind: "cube" as const, x: 0, z: 0, yaw: 0, scale: 1, color: "#ffffff" })) }, /at most 64/],
    ["duplicate prop id", { props: [{ id: "p-1", kind: "cube", x: 0, z: 0, yaw: 0, scale: 1, color: "#ffffff" }, { id: "p-1", kind: "sphere", x: 1, z: 1, yaw: 0, scale: 1, color: "#ffffff" }] }, /duplicate prop id/],
    ["scale too small", { props: [{ id: "p-1", kind: "cube", x: 0, z: 0, yaw: 0, scale: 0.4, color: "#ffffff" }] }, /scale must be between/],
    ["scale too large", { props: [{ id: "p-1", kind: "cube", x: 0, z: 0, yaw: 0, scale: 3.1, color: "#ffffff" }] }, /scale must be between/],
    ["prop on the bounds edge", { props: [{ id: "p-1", kind: "cube", x: 23.5, z: 0, yaw: 0, scale: 1, color: "#ffffff" }] }, /inset by 1/],
    ["prop outside bounds", { props: [{ id: "p-1", kind: "cube", x: 30, z: 0, yaw: 0, scale: 1, color: "#ffffff" }] }, /inset by 1/],
    ["bad colour", { props: [{ id: "p-1", kind: "cube", x: 0, z: 0, yaw: 0, scale: 1, color: "red" }] }, /#rrggbb/],
    ["unknown kind", { props: [{ id: "p-1", kind: "dragon" as never, x: 0, z: 0, yaw: 0, scale: 1, color: "#ffffff" }] }, /kind must be one of/],
    ["bad yaw", { props: [{ id: "p-1", kind: "cube", x: 0, z: 0, yaw: 361, scale: 1, color: "#ffffff" }] }, /yaw must be between/],
    ["bad prop id", { props: [{ id: "Bad ID", kind: "cube", x: 0, z: 0, yaw: 0, scale: 1, color: "#ffffff" }] }, /prop id must match/],
    ["one portal", { portals: [TWO_PORTALS![0]!] }, /at least 2/],
    ["nine portals", { portals: Array.from({ length: 9 }, (_, i) => ({ id: `p-${i}`, label: "P", x: 0, z: 0, yaw: 0, target: { kind: "play" as const, gameName: "G", url: "http://localhost:3100/play" } })) }, /at most 8/],
    ["duplicate portal id", { portals: [TWO_PORTALS![0]!, TWO_PORTALS![0]!] }, /duplicate portal id/],
    ["portal not play", { portals: [TWO_PORTALS![0]!, { ...TWO_PORTALS![1]!, target: { kind: "world", gameName: "G", url: "http://localhost:3100/play" } as never }] }, /kind must be "play"/],
    ["portal bad url", { portals: [TWO_PORTALS![0]!, { ...TWO_PORTALS![1]!, target: { kind: "play", gameName: "G", url: "javascript:alert(1)" } }] }, /http or https/],
    ["portal outside bounds", { portals: [TWO_PORTALS![0]!, { ...TWO_PORTALS![1]!, x: 30 }] }, /inset by 1/],
    ["bounds wider than ruleset", { bounds: { minX: -30, maxX: 30, minZ: -24, maxZ: 24 } }, /half-extent/],
    ["bounds inverted", { bounds: { minX: 5, maxX: -5, minZ: -10, maxZ: 10 } }, /minX < maxX/],
    ["spawn outside bounds", { spawn: { x: 30, z: 0, yaw: 0 } }, /spawn .* inside the world bounds/],
    ["spawn bad yaw", { spawn: { x: 0, z: 0, yaw: 400 } }, /spawn\.yaw/],
    ["tick rate zero", { tickRateHz: 0 }, /tickRateHz .*must be between/],
    ["tick rate too high", { tickRateHz: 61 }, /tickRateHz .*must be between/],
    ["capacity zero", { playerCapacity: 0 }, /playerCapacity .*must be between/],
    ["duplicate world", { worldId: "commons" }, /duplicate worldId/],
  ];
  for (const [name, world, pattern] of cases) {
    const config = name === "duplicate world"
      ? rawConfig("/tmp/hub", { worlds: [{ worldId: "commons", name: "A", kind: "hub" }, { worldId: "commons", name: "B", kind: "hub" }] })
      : base(world);
    assert.throws(() => resolveHostConfig(config), pattern, name);
  }
});

test("a world can shrink its bounds inside the ruleset half-extent", () => {
  const config = resolveHostConfig(
    rawConfig("/tmp/hub", {
      worlds: [
        {
          worldId: "commons",
          name: "The Commons",
          kind: "hub",
          bounds: { minX: -8, maxX: 8, minZ: -6, maxZ: 10 },
          portals: [
            { id: "p-1", label: "A", x: -4, z: -4, yaw: 0, target: { kind: "play", gameName: "A", url: "http://localhost:3100/play" } },
            { id: "p-2", label: "B", x: 4, z: -4, yaw: 0, target: { kind: "play", gameName: "B", url: "http://localhost:3100/play" } },
          ],
        },
      ],
    }),
  );
  assert.deepEqual(config.worlds[0]!.bounds, { minX: -8, maxX: 8, minZ: -6, maxZ: 10 });
});

test("manifest gameplay carries spawn, bounds, portals and propKinds, never live props or revision", async (t) => {
  const dir = await tempDir(t);
  const host = buildHost(dir, {
    worlds: [
      {
        worldId: "commons",
        name: "The Commons",
        kind: "hub",
        spawn: { x: 0, z: 6, yaw: 180 },
        props: [{ id: "seed-bench", kind: "bench", x: 2, z: 3, yaw: 90, scale: 1, color: "#8b5e3c" }],
        portals: TWO_PORTALS,
      },
    ],
  });
  const manifest = worldHostAdapter.manifestForWorld(host.config, host.world, NOW);
  assert.equal(manifest.worldId, "commons");
  assert.equal(manifest.name, "The Commons");
  assert.equal(manifest.rulesetHash, DEFAULT_RULESET_HASH);
  assert.deepEqual(manifest.features, ["presence", "portals", "chat", "prompt-edits", "revisions", "prompt-plans"]);
  const gameplay = manifest.gameplay as Record<string, any>;
  assert.equal(gameplay.schema, "creaton.gameplay.v1");
  assert.deepEqual(gameplay.collision, { boxes: [], circles: [] });
  assert.equal(gameplay.boundsHalfExtent, 24);
  assert.deepEqual(gameplay.spawn, { x: 0, z: 6, yaw: 180 });
  assert.deepEqual(gameplay.bounds, { minX: -24, maxX: 24, minZ: -24, maxZ: 24 });
  assert.equal(gameplay.portals.length, 2);
  assert.deepEqual(gameplay.portals.map((portal: any) => portal.id), ["portal-arena", "portal-orbs"]);
  assert.deepEqual(gameplay.portals[0].target, {
    kind: "play",
    gameName: "Arena",
    url: "http://localhost:3100/play",
  });
  assert.deepEqual(gameplay.propKinds, [...PROP_KINDS]);
  assert.equal(gameplay.props, undefined);
  assert.equal(gameplay.revision, undefined);
  assert.equal(JSON.stringify(manifest).includes("seed-bench"), false);
  assert.equal(verifyManifest(manifest, { now: NOW, expectedServerPubkey: host.keypair.pubkey }).ok, true);
});

test("worldInfo returns live props and revision, static portals and bounds", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const host = buildHost(dir, {
    worlds: [
      {
        worldId: "commons",
        name: "The Commons",
        kind: "hub",
        spawn: { x: 1, z: 2, yaw: 45 },
        props: [{ id: "seed-bench", kind: "bench", x: 2, z: 3, yaw: 90, scale: 1, color: "#8b5e3c" }],
        portals: TWO_PORTALS,
      },
    ],
  });
  const runtime = await openRuntime(host, { clock });
  try {
    const info = hubWorldAdapterInfo(runtime);
    assert.deepEqual(info, {
      spawn: { x: 1, z: 2, yaw: 45 },
      bounds: { minX: -24, maxX: 24, minZ: -24, maxZ: 24 },
      props: [{ id: "seed-bench", kind: "bench", x: 2, z: 3, yaw: 90, scale: 1, color: "#8b5e3c" }],
      portals: TWO_PORTALS,
      revision: 0,
      propKinds: [...PROP_KINDS],
    });
    assert.equal(worldHostAdapter.id, "game-hub");
    assert.equal(worldHostAdapter.baseConfig(host.config).serverId, "hub-host");
    assert.deepEqual(worldHostAdapter.worlds(host.config), host.config.worlds);
  } finally {
    await runtime.dispose();
  }
});

function hubWorldAdapterInfo(runtime: Parameters<typeof hubWorldInfo>[0]): Record<string, unknown> {
  return worldHostAdapter.worldInfo(runtime);
}

test("resolveHostConfig rejects missing host identity and malformed keypairs", () => {
  assert.throws(() => resolveHostConfig({ ...rawConfig("/tmp/hub"), serverId: "" }), /serverId is required/);
  assert.throws(() => resolveHostConfig({ ...rawConfig("/tmp/hub"), url: " " }), /url is required/);
  assert.throws(() => resolveHostConfig({ ...rawConfig("/tmp/hub"), dataDir: "" }), /dataDir is required/);
  const keypair = generateServerKeypair();
  assert.throws(
    () => resolveHostConfig({ ...rawConfig("/tmp/hub"), keypair: { pubkey: "00".repeat(32), secretKey: keypair.secretKey } }),
    /does not match its secretKey/,
  );
  assert.throws(() => resolveHostConfig({ ...rawConfig("/tmp/hub"), worlds: [] }), /at least one world is required/);
  assert.throws(
    () => resolveHostConfig({ ...rawConfig("/tmp/hub"), ruleset: { rules: "nope" as never } }),
    /ruleset\.rules must be an object/,
  );
  assert.throws(
    () => resolveHostConfig({ ...rawConfig("/tmp/hub"), manifestTtlSeconds: 0 }),
    /manifestTtlSeconds must be a positive number/,
  );
});
