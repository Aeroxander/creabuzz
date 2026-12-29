import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { generateServerKeypair } from "@creaton/game-framework";
import { DEFAULT_WORLDS, resolveHostConfig } from "@creaton/game-mmorpg";
import { worldHostAdapter } from "@creaton/game-mmorpg/host-adapter";
import { loadHostAdapter, requireHostAdapter, selectAdapterSpecifier } from "../src/cli.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.resolve(HERE, "../src/cli.ts");

test("generic CLI fails clearly when no adapter is configured", async () => {
  const env: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: "test" };
  delete env.WORLD_HOST_ADAPTER;
  delete env.WORLD_HOST_CONFIG;
  const child = spawn(process.execPath, ["--import", "tsx", CLI], {
    cwd: path.resolve(HERE, ".."),
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout?.on("data", (chunk: Buffer) => {
    output += chunk.toString("utf8");
  });
  child.stderr?.on("data", (chunk: Buffer) => {
    output += chunk.toString("utf8");
  });
  const [code] = (await Promise.race([
    once(child, "exit"),
    new Promise<never>((_resolve, reject) => setTimeout(() => reject(new Error(`CLI did not exit:\n${output}`)), 15_000)),
  ])) as [number | null, NodeJS.Signals | null];
  assert.equal(code, 2);
  assert.match(output, /no host adapter configured/);
  assert.match(output, /--adapter/);
});

test("CLI adapter selection prefers flag, then environment, then raw config", () => {
  const previous = process.env.WORLD_HOST_ADAPTER;
  try {
    delete process.env.WORLD_HOST_ADAPTER;
    assert.equal(selectAdapterSpecifier({}, { adapter: "from-config" }), "from-config");
    process.env.WORLD_HOST_ADAPTER = "from-env";
    assert.equal(selectAdapterSpecifier({}, { adapter: "from-config" }), "from-env");
    assert.equal(selectAdapterSpecifier({ adapter: "from-flag" }, { adapter: "from-config" }), "from-flag");
    delete process.env.WORLD_HOST_ADAPTER;
    assert.throws(() => selectAdapterSpecifier({}, {}), /no host adapter configured/);
  } finally {
    if (previous === undefined) delete process.env.WORLD_HOST_ADAPTER;
    else process.env.WORLD_HOST_ADAPTER = previous;
  }
});

test("adapter loading supports package subpath exports and local file paths", async () => {
  const fromPackage = await loadHostAdapter("@creaton/game-mmorpg/host-adapter");
  assert.equal(fromPackage.id, "game-mmorpg");

  const fixture = path.resolve(HERE, "support/fixture-adapter.ts");
  const fromAbsolute = await loadHostAdapter(fixture);
  assert.equal(fromAbsolute.id, "game-mmorpg");
  const relative = path.relative(process.cwd(), fixture);
  if (!relative.startsWith("..")) {
    const fromRelative = await loadHostAdapter(`./${relative}`);
    assert.equal(fromRelative.id, "game-mmorpg");
  }
});

test("adapter shape validation names the missing method", () => {
  assert.throws(() => requireHostAdapter(null, "adapter \"broken\""), /must export a host adapter/);
  assert.throws(
    () => requireHostAdapter({ id: "broken", resolveHostConfig: () => ({}), baseConfig: () => ({}), worlds: () => [] }, "adapter \"broken\""),
    /missing manifestForWorld\(\)/,
  );
});

test("farm adapter accepts raw, already-resolved and partial configs", () => {
  const base = {
    serverId: "adapter-test",
    url: "http://127.0.0.1:4999",
    dataDir: "/tmp/adapter-test",
    keypair: generateServerKeypair(),
  };
  const raw = { ...base, worlds: [{ worldId: "plaza", name: "Plaza", kind: "plaza" as const }] };
  const resolved = resolveHostConfig(raw);
  assert.equal(worldHostAdapter.resolveHostConfig(resolved), resolved);
  assert.equal(worldHostAdapter.baseConfig(resolved), resolved);
  assert.deepEqual(worldHostAdapter.worlds(resolved).map((world) => world.worldId), ["plaza"]);

  const defaults = worldHostAdapter.resolveHostConfig(base);
  assert.deepEqual(
    defaults.worlds.map((world) => world.worldId),
    DEFAULT_WORLDS.map((world) => world.worldId),
  );
});
