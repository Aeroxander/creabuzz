import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  createPlayerSessionProofEvent,
  serverKeypairFromHex,
  type CommandEnvelope,
  type JsonValue,
  type ServerKeypair,
} from "@creaton/game-framework";
import { resolveHostConfig, type WorldDefinition } from "../src/config.js";
import { manifestForWorld, WorldRuntime, type SessionTransport } from "../src/runtime.js";

const PLAYER_KEYS = serverKeypairFromHex("11".repeat(32));
const T0_MS = 1_800_000_000_000;
const DAY_MS = 360_000;

const RULES: JsonValue = {
  tickRateHz: 20,
  movement: { speedUnitsPerSecond: 2000, boundsHalfExtent: 24 },
  interest: { enterRadius: 100, exitRadius: 110, cellSize: 20 },
  chat: { maxLength: 100, minIntervalMs: 0 },
  maxPlayers: 8,
};

class MockTransport implements SessionTransport {
  readonly messages: Array<{ type: "world:interest" | "world:event"; payload: unknown }> = [];
  send(type: "world:interest" | "world:event", payload: unknown): void {
    this.messages.push({ type, payload });
  }
  latest(type: "world:interest" | "world:event"): any {
    return [...this.messages].reverse().find((message) => message.type === type)?.payload;
  }
  events(): any[] {
    return this.messages.filter((message) => message.type === "world:event").map((message) => message.payload);
  }
}

function authFor(runtime: WorldRuntime, keypair: ServerKeypair, nowSeconds: number) {
  return createPlayerSessionProofEvent(
    {
      purpose: "join",
      playerPubkey: keypair.pubkey,
      serverId: runtime.config.serverId,
      worldId: runtime.world.worldId,
      shardId: runtime.world.shardId,
      nonce: "calendar-runtime-auth",
      issuedAt: nowSeconds,
      expiresAt: nowSeconds + 120,
    },
    keypair.secretKey,
    { now: nowSeconds },
  );
}

let commands = 0;
function commandFor(runtime: WorldRuntime, type: string, payload: JsonValue): CommandEnvelope {
  commands += 1;
  return {
    protocolVersion: "creaton-game-world/0.1",
    commandId: `calendar-runtime-${commands}`,
    playerPubkey: PLAYER_KEYS.pubkey,
    worldId: runtime.world.worldId,
    shardId: runtime.world.shardId,
    rulesetHash: runtime.rulesetHash,
    type,
    payload,
    issuedAt: T0_MS / 1000,
  } as CommandEnvelope;
}

const WORLD: WorldDefinition = {
  worldId: "garden",
  name: "Garden",
  kind: "garden",
  playerCapacity: 8,
  coins: { starting: 30 },
  environment: {
    dayLengthSeconds: 360,
    weather: {
      lengthSeconds: 45,
      cycle: [
        { id: "clear", name: "Clear" },
        { id: "rain", name: "Rain", watersCrops: true },
      ],
    },
  },
  garden: {
    plots: [{ plotId: "plot-1", x: 2, z: 0, width: 2, depth: 2 }],
    seasons: {
      cycle: [
        { id: "spring", name: "Spring" },
        { id: "summer", name: "Summer" },
        { id: "autumn", name: "Autumn" },
        { id: "winter", name: "Winter" },
      ],
    },
    cropTable: {
      turnip: { name: "Turnip", seasons: ["spring"], days: [1, 1, 1], harvest: 1, sellPrice: 8 },
    },
    calendar: {
      dayLengthSeconds: 360,
      seasonDays: 10,
      start: { season: "spring", day: 1, year: 1, weekday: 0 },
      weather: { seed: "runtime-weather", rainChance: 0 },
    },
    energy: { max: 10, starting: 10, plantCost: 2, waterCost: 2, harvestCost: 1, regenPerSecond: 9 },
    shipping: { cutoffHour: 17 },
  },
};

test("calendar runtime interest carries date, clock, forecast, shipment and daily stamina through a shared rollover", async () => {
  let nowMs = T0_MS;
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-calendar-runtime-"));
  const config = resolveHostConfig({
    serverId: "calendar-runtime-test",
    url: "http://127.0.0.1:4999",
    dataDir,
    keypair: serverKeypairFromHex("44".repeat(32)),
    ruleset: { gameId: "calendar-runtime-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
    worlds: [WORLD],
  });
  const runtime = await WorldRuntime.create({
    world: config.worlds[0]!,
    config,
    manifest: manifestForWorld(config, config.worlds[0]!),
    now: () => nowMs,
  });
  try {
    const transport = new MockTransport();
    const joined = await runtime.joinSession("sA", transport, {
      pubkey: PLAYER_KEYS.pubkey,
      name: "Ada",
      auth: authFor(runtime, PLAYER_KEYS, T0_MS / 1000),
    });
    assert.equal(joined.ok, true, JSON.stringify(joined));
    runtime.tick(50);
    let interest = transport.latest("world:interest");
    assert.equal(interest.calendar.dayIndex, 0);
    assert.equal(interest.calendar.season.id, "spring");
    assert.equal(interest.calendar.day, 1);
    assert.equal(interest.calendar.weekday.name, "Monday");
    assert.equal(interest.calendar.weather.id, "clear");
    assert.equal(interest.season, undefined, "calendar worlds do not send the legacy season view");
    assert.deepEqual(interest.self.shipment, { items: {}, value: 0 });
    assert.equal(interest.self.coins, 30);
    assert.equal(interest.environment.weather.id, "clear");
    assert.deepEqual(interest.environment.weather.next, {
      index: interest.calendar.forecast.id === "rain" ? 1 : 0,
      id: interest.calendar.forecast.id,
      name: interest.calendar.forecast.name,
    });

    // Act at midday on day 0.
    nowMs = T0_MS + 180_000;
    runtime.tick(100);
    interest = transport.latest("world:interest");
    assert.equal(interest.calendar.hour, 12);
    const player = runtime.state.players[PLAYER_KEYS.pubkey]!;
    player.inventory["turnip-seed"] = 1;
    assert.equal((await runtime.handleCommand("sA", commandFor(runtime, "claim", { plotId: "plot-1" }))).ok, true);
    assert.equal((await runtime.handleCommand("sA", commandFor(runtime, "till", { plotId: "plot-1" }))).ok, true);
    assert.equal(
      (await runtime.handleCommand("sA", commandFor(runtime, "plant", { plotId: "plot-1", crop: "turnip" }))).ok,
      true,
    );
    assert.equal((await runtime.handleCommand("sA", commandFor(runtime, "water", { plotId: "plot-1" }))).ok, true);
    assert.equal(player.energy, 4);
    assert.equal(player.inventory["turnip-seed"], undefined, "planting consumed the seed");

    // The shared day rolls over at T0 + 6 minutes: one watered night grows the
    // crop and sleep restores full stamina (the legacy regen value is ignored).
    nowMs = T0_MS + DAY_MS;
    runtime.tick(1000);
    interest = transport.latest("world:interest");
    assert.equal(interest.calendar.dayIndex, 1);
    assert.equal(interest.calendar.hour, 0);
    assert.equal(player.energy, 10, "sleep restores stamina");
    const plot = interest.plots.find((entry: any) => entry.plotId === "plot-1");
    assert.equal(plot.tilled, true);
    assert.equal(plot.crop.daysGrown, 1);
    assert.equal(plot.crop.stage, 1);
    assert.equal(plot.crop.watered, false);
    assert.equal(Object.hasOwn(plot.crop, "readyAt"), false, "daily crops expose day counts, not legacy readyAt");

    // A midday tick on day 1 does not regenerate stamina or grow the dry crop.
    nowMs = T0_MS + DAY_MS + 180_000;
    runtime.tick(1000);
    assert.equal(player.energy, 10);
    assert.equal(runtime.state.crops["plot-1"]?.daysGrown, 1);
    interest = transport.latest("world:interest");
    assert.equal(interest.calendar.hour, 12);

    // Ship two turnips before the cutoff; coins stay put until the next day.
    player.inventory.turnip = 2;
    const shipped = await runtime.handleCommand("sA", commandFor(runtime, "ship", { item: "turnip", count: 2 }));
    assert.equal(shipped.ok, true);
    assert.deepEqual(shipped.ok ? shipped.result : undefined, { item: "turnip", count: 2, value: 16, pendingValue: 16 });
    runtime.tick(100);
    interest = transport.latest("world:interest");
    assert.deepEqual(interest.self.shipment, { items: { turnip: 2 }, value: 16 });
    assert.equal(interest.self.coins, 30);

    nowMs = T0_MS + 2 * DAY_MS;
    runtime.tick(1000);
    interest = transport.latest("world:interest");
    assert.equal(interest.calendar.dayIndex, 2);
    assert.equal(interest.self.coins, 46, "shipping pays at the next day rollover");
    assert.deepEqual(interest.self.shipment, { items: {}, value: 0 });
    const events = transport.events();
    assert.ok(events.some((event) => event.type === "garden:shipment-paid" && event.data?.value === 16));
    assert.ok(events.some((event) => event.type === "garden:new-day" && event.data?.dayIndex === 2));
    // The dry crop stayed at one day grown across two more nights.
    assert.equal(runtime.state.crops["plot-1"]?.daysGrown, 1);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});
