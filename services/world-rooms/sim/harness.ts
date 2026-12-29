import {
  createPlayerSessionProofEvent,
  PROTOCOL_VERSION,
  type CommandEnvelope,
  type JsonValue,
} from "@creaton/game-framework";
import {
  calendarDateAt,
  normalizeGardenEnergy,
  validateWorldSave,
  type InterestPayload,
  type RuntimeStore,
  type SessionTransport,
  WorldRuntime,
  type WorldSave,
} from "@creaton/game-mmorpg";
import { seededRandom } from "@creaton/game-world-sdk";
import { checkWorldInvariants, stateHash } from "./invariants.js";
import { choosePolicyAction, chooseTalkChoice, type PolicyAction } from "./policy.js";
import {
  resolveSimWorld,
  SIM_HOME,
  SIM_MAX_PLAYERS,
  SIM_PLAYER_NAMES,
  SIM_T0_MS,
  SIM_TICKS_PER_DAY,
  SIM_TICK_RATE_HZ,
  simPlayerKeys,
  type SimWorld,
} from "./world.js";

export interface SimOptions {
  seed: number | string;
  /** Simulated days; each is 2 s / 40 ticks. */
  days?: number;
  players?: number;
  /** Probability that a player attempts an action on a tick while at home. */
  actionChance?: number;
  /** Network fault rates in [0, 1]. Dropped commands are logged but never executed. */
  dropRate?: number;
  duplicateRate?: number;
  delayRate?: number;
  delayMaxTicks?: number;
  /** Crash/restart every N ticks (0 disables). `restartFlush=false` loses unsaved progress. */
  restartEveryTicks?: number;
  restartFlush?: boolean;
  /** 1-based store.save() attempts that should reject (auto-saves, explicit flushes and final flush count). */
  failSaveAt?: number[];
}

export interface ResolvedSimOptions {
  seed: string;
  days: number;
  players: number;
  actionChance: number;
  dropRate: number;
  duplicateRate: number;
  delayRate: number;
  delayMaxTicks: number;
  restartEveryTicks: number;
  restartFlush: boolean;
  failSaveAt: number[];
}

export interface SimClock {
  nowMs: number;
}

export type SimEvent =
  | { tick: number; type: "join"; player: number }
  | { tick: number; type: "leave"; player: number }
  | { tick: number; type: "restart"; mode: "graceful" | "crash" }
  | {
      tick: number;
      type: "command";
      player: number;
      command: CommandEnvelope;
      delivery: "first" | "duplicate";
      dropped?: boolean;
      /** Set on a first delivery that was held back by the delay fault. */
      delayed?: boolean;
      note?: string;
    };

export interface SimCommandStats {
  attempted: number;
  delivered: number;
  accepted: number;
  rejected: number;
  dropped: number;
  delayed: number;
  duplicates: number;
  duplicateCacheHits: number;
  errorsByCode: Record<string, number>;
  okByType: Record<string, number>;
}

export interface SimCoverage {
  days: number;
  seasons: string[];
  claims: number;
  crops: number;
  plantings: number;
  tills: number;
  waterings: number;
  harvests: number;
  seedTrades: number;
  barterTrades: number;
  cooks: number;
  eats: number;
  shipments: number;
  rests: number;
  talks: number;
  choiceReplies: number;
  chats: number;
  emotes: number;
  walks: number;
  coinsTotal: number;
  minEnergy: number | null;
  toolsUnlocked: number;
  questsDone: number;
  plantedByCrop: Record<string, number>;
  harvestedByCrop: Record<string, number>;
}

export interface SimFailure {
  tick: number;
  message: string;
}

export interface SimResult {
  ok: boolean;
  seed: string;
  options: ResolvedSimOptions;
  ticks: number;
  events: SimEvent[];
  stateHash: string;
  finalState: WorldSave | null;
  invariants: string[];
  firstFailure?: SimFailure;
  commands: SimCommandStats;
  coverage: SimCoverage;
  saveAttempts: number;
  saveFailures: number;
  restarts: number;
  wallMs: number;
}

class SimAbortError extends Error {
  constructor(
    readonly tick: number,
    message: string,
  ) {
    super(message);
  }
}

function requireInteger(name: string, value: number, min: number, max: number): number {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`world-sim: ${name} must be an integer in ${min}..${max}`);
  }
  return value;
}

function requireRate(name: string, value: number): number {
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    throw new Error(`world-sim: ${name} must be a finite number in 0..1`);
  }
  return value;
}

/** Validate and fill defaults for simulator options; throws on malformed input. */
export function resolveSimOptions(input: SimOptions): ResolvedSimOptions {
  if (input === null || typeof input !== "object") throw new Error("world-sim: options must be an object");
  const seed = String(input.seed ?? 1);
  if (seed.length === 0 || seed.length > 40) throw new Error("world-sim: seed must be 1..40 characters");
  const days = requireInteger("days", input.days ?? 20, 1, 60);
  const players = requireInteger("players", input.players ?? 4, 1, SIM_MAX_PLAYERS);
  const actionChance = requireRate("actionChance", input.actionChance ?? 0.55);
  const dropRate = requireRate("dropRate", input.dropRate ?? 0);
  const duplicateRate = requireRate("duplicateRate", input.duplicateRate ?? 0);
  const delayRate = requireRate("delayRate", input.delayRate ?? 0);
  const delayMaxTicks = requireInteger("delayMaxTicks", input.delayMaxTicks ?? 0, 0, 1000);
  const restartEveryTicks = requireInteger("restartEveryTicks", input.restartEveryTicks ?? 0, 0, 100_000);
  const restartFlush = input.restartFlush ?? true;
  if (typeof restartFlush !== "boolean") throw new Error("world-sim: restartFlush must be a boolean");
  const failSaveAt = [...new Set(input.failSaveAt ?? [])]
    .map((attempt) => requireInteger("failSaveAt entry", attempt, 1, 1_000_000))
    .sort((left, right) => left - right);
  return {
    seed,
    days,
    players,
    actionChance,
    dropRate,
    duplicateRate,
    delayRate,
    delayMaxTicks,
    restartEveryTicks,
    restartFlush,
    failSaveAt,
  };
}

/**
 * In-memory, fault-injectable persistence for deterministic runs.
 *
 * `save()` captures the snapshot synchronously before any failure decision, so
 * a failed write leaves the previous snapshot intact. `failSaveAt` numbers are
 * 1-based store.save() calls (auto-saves, explicit flushes and the final flush
 * all count). Entries are injected and counted; the runtime is expected to
 * stay alive, remain dirty and retry.
 */
export class SimStore implements RuntimeStore {
  snapshot: string | null = null;
  saveCount = 0;
  failedSaveCount = 0;
  private readonly failSaveAt: Set<number>;

  constructor(failSaveAt: Iterable<number> = []) {
    this.failSaveAt = new Set(failSaveAt);
  }

  async load(): Promise<WorldSave | null> {
    if (this.snapshot === null) return null;
    return JSON.parse(this.snapshot) as WorldSave;
  }

  async save(snapshot: WorldSave): Promise<void> {
    this.saveCount += 1;
    const serialized = JSON.stringify(snapshot);
    if (this.failSaveAt.has(this.saveCount)) {
      this.failedSaveCount += 1;
      throw new Error(`world-sim: injected save failure #${this.saveCount}`);
    }
    this.snapshot = serialized;
  }

  async whenIdle(): Promise<void> {
    return undefined;
  }

  /** Deep copy of the last durable snapshot, for scripted restart/corruption tests. */
  durableState(): WorldSave | null {
    return this.snapshot === null ? null : (JSON.parse(this.snapshot) as WorldSave);
  }
}

/** Bounded telemetry transport: counts messages and keeps only the latest interest payload. */
export class SimTransport implements SessionTransport {
  interestCount = 0;
  eventCount = 0;
  eventTypes: Record<string, number> = {};
  lastInterest: InterestPayload | null = null;

  send(type: "world:interest" | "world:event", payload: unknown): void {
    if (type === "world:interest") {
      this.interestCount += 1;
      this.lastInterest = payload as InterestPayload;
      return;
    }
    this.eventCount += 1;
    const eventType = payload !== null && typeof payload === "object" ? (payload as { type?: unknown }).type : undefined;
    if (typeof eventType === "string") this.eventTypes[eventType] = (this.eventTypes[eventType] ?? 0) + 1;
  }
}

/** Open the in-memory runtime for one simulation run. No lock or file I/O is touched. */
export async function openSimRuntime(
  simWorld: SimWorld,
  store: RuntimeStore,
  clock: SimClock,
  newId: () => string = (() => {
    let next = 0;
    return () => `sim-export-${(next += 1)}`;
  })(),
): Promise<WorldRuntime> {
  return WorldRuntime.createWithStore({
    world: simWorld.world,
    config: simWorld.config,
    manifest: simWorld.manifest,
    store,
    now: () => clock.nowMs,
    newId,
    validate: validateWorldSave,
  });
}

/**
 * Authenticate and join one simulated player with a real signed session proof.
 * `joinNumber` must increase for every join across restarts: proof ids are
 * consumed by the ledger, so reusing an id would be correctly refused.
 */
export async function joinSimPlayer(
  runtime: WorldRuntime,
  playerIndex: number,
  joinNumber: number,
  nowMs: number,
): Promise<{ sessionId: string; transport: SimTransport }> {
  const keys = simPlayerKeys(playerIndex);
  const nowSeconds = Math.floor(nowMs / 1000);
  const auth = createPlayerSessionProofEvent(
    {
      purpose: "join",
      playerPubkey: keys.pubkey,
      serverId: runtime.config.serverId,
      worldId: runtime.world.worldId,
      shardId: runtime.world.shardId,
      nonce: `sim-${joinNumber}`,
      issuedAt: nowSeconds,
      expiresAt: nowSeconds + 120,
    },
    keys.secretKey,
    { now: nowSeconds },
  );
  const transport = new SimTransport();
  const sessionId = `sim-${playerIndex}-${joinNumber}`;
  const result = await runtime.joinSession(sessionId, transport, {
    pubkey: keys.pubkey,
    name: SIM_PLAYER_NAMES[playerIndex] ?? `Sim ${playerIndex + 1}`,
    auth,
  });
  if (!result.ok) throw new Error(`world-sim: join failed for player ${playerIndex}: ${result.reason}`);
  return { sessionId, transport };
}

/** Build a command envelope from a simulated player at simulated time `nowMs`. */
export function makeSimCommand(
  runtime: WorldRuntime,
  playerIndex: number,
  type: string,
  payload: JsonValue,
  nowMs: number,
  commandId: string,
): CommandEnvelope {
  return {
    protocolVersion: PROTOCOL_VERSION,
    commandId,
    playerPubkey: simPlayerKeys(playerIndex).pubkey,
    worldId: runtime.world.worldId,
    shardId: runtime.world.shardId,
    rulesetHash: runtime.rulesetHash,
    type,
    payload,
    issuedAt: nowMs / 1000,
  };
}

interface SimPlayerState {
  index: number;
  pubkey: string;
  sessionId: string | null;
}

interface StepCounts {
  claim: number;
  till: number;
  plant: number;
  water: number;
  harvest: number;
  cook: number;
  eat: number;
  ship: number;
  rest: number;
  trade: number;
  talk: number;
  chat: number;
  emote: number;
  walk: number;
  choice: number;
}

function emptyStats(): SimCommandStats {
  return {
    attempted: 0,
    delivered: 0,
    accepted: 0,
    rejected: 0,
    dropped: 0,
    delayed: 0,
    duplicates: 0,
    duplicateCacheHits: 0,
    errorsByCode: {},
    okByType: {},
  };
}

function emptySteps(): StepCounts {
  return { claim: 0, till: 0, plant: 0, water: 0, harvest: 0, cook: 0, eat: 0, ship: 0, rest: 0, trade: 0, talk: 0, chat: 0, emote: 0, walk: 0, choice: 0 };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function increment(record: Record<string, number>, key: string): void {
  record[key] = (record[key] ?? 0) + 1;
}

function summarizeCoverage(
  runtime: WorldRuntime,
  steps: StepCounts,
  plantedByCrop: Record<string, number>,
  harvestedByCrop: Record<string, number>,
): SimCoverage {
  const state = runtime.state;
  const garden = runtime.world.garden;
  let coinsTotal = 0;
  let minEnergy: number | null = null;
  let toolsUnlocked = 0;
  let questsDone = 0;
  for (const player of Object.values(state.players)) {
    if (runtime.world.coins !== undefined) coinsTotal += player.coins ?? runtime.world.coins.starting;
    if (garden?.energy !== undefined) {
      const energy = normalizeGardenEnergy(player.energy ?? garden.energy.starting, garden.energy);
      minEnergy = minEnergy === null ? energy : Math.min(minEnergy, energy);
    }
    toolsUnlocked += player.tools?.length ?? 0;
    for (const quests of Object.values(player.quests ?? {})) {
      for (const status of Object.values(quests)) if (status === "done") questsDone += 1;
    }
  }
  const seasons = new Set<string>();
  const dayIndex = state.calendar?.dayIndex ?? 0;
  if (garden?.calendar !== undefined && garden.seasons !== undefined) {
    for (let day = 0; day <= dayIndex; day += 1) {
      seasons.add(calendarDateAt(garden.calendar, garden.seasons, day).season.id);
    }
  }
  return {
    days: dayIndex,
    seasons: [...seasons],
    claims: Object.keys(state.claims.claims).length,
    crops: Object.keys(state.crops).length,
    plantings: steps.plant,
    tills: steps.till,
    waterings: steps.water,
    harvests: steps.harvest,
    seedTrades: steps.trade,
    barterTrades: 0,
    cooks: steps.cook,
    eats: steps.eat,
    shipments: steps.ship,
    rests: steps.rest,
    talks: steps.talk,
    choiceReplies: steps.choice,
    chats: steps.chat,
    emotes: steps.emote,
    walks: steps.walk,
    coinsTotal,
    minEnergy,
    toolsUnlocked,
    questsDone,
    plantedByCrop,
    harvestedByCrop,
  };
}

interface RunState {
  runtime: WorldRuntime;
  simWorld: SimWorld;
  store: SimStore;
  clock: SimClock;
  players: SimPlayerState[];
  /** Next dialogue-tree reply per player; `readyTick` clears the host's 250 ms talk cooldown. */
  pendingChoices: Map<number, { npcId: string; choiceId: string; readyTick: number }>;
  nextTalkTick: Map<number, number>;
  lastAccepted: Map<string, { ok: boolean; epoch: number }>;
  joinCounter: number;
  newId: () => string;
  epoch: number;
  stats: SimCommandStats;
  steps: StepCounts;
  seedTrades: number;
  barterTrades: number;
  restarts: number;
  plantedByCrop: Record<string, number>;
  harvestedByCrop: Record<string, number>;
}

async function applyEvent(event: SimEvent, run: RunState): Promise<void> {
  switch (event.type) {
    case "join": {
      const player = run.players[event.player];
      if (player === undefined) throw new SimAbortError(event.tick, `join for unknown player ${event.player}`);
      if (player.sessionId !== null) throw new SimAbortError(event.tick, `player ${event.player} is already joined`);
      run.joinCounter += 1;
      const joined = await joinSimPlayer(run.runtime, event.player, run.joinCounter, run.clock.nowMs);
      player.sessionId = joined.sessionId;
      break;
    }
    case "leave": {
      const player = run.players[event.player];
      if (player?.sessionId !== null && player?.sessionId !== undefined) {
        await run.runtime.leaveSession(player.sessionId);
        player.sessionId = null;
      }
      break;
    }
    case "restart": {
      if (event.mode === "graceful") {
        // A graceful restart must persist the exact state before abandoning the
        // process; a rejected flush is therefore a real failure, not a retry.
        await run.runtime.flush();
      }
      for (const player of run.players) player.sessionId = null;
      run.pendingChoices.clear();
      run.nextTalkTick.clear();
      run.epoch += 1;
      run.restarts += 1;
      run.runtime = await openSimRuntime(run.simWorld, run.store, run.clock, run.newId);
      break;
    }
    case "command": {
      if (event.dropped === true) {
        run.stats.dropped += 1;
        break;
      }
      const player = run.players[event.player];
      if (player?.sessionId === null || player?.sessionId === undefined) {
        run.stats.rejected += 1;
        increment(run.stats.errorsByCode, "no_session");
        break;
      }
      const command = event.command;
      const isDuplicateDelivery = event.delivery === "duplicate";
      const previous = run.lastAccepted.get(command.commandId);
      const before = isDuplicateDelivery ? stateHash(run.runtime.state) : "";
      const result = await run.runtime.handleCommand(player.sessionId, command);
      run.stats.delivered += 1;
      if (isDuplicateDelivery) run.stats.duplicates += 1;
      if (isDuplicateDelivery && previous !== undefined && previous.ok && previous.epoch === run.epoch) {
        if (result.duplicate !== true) {
          throw new SimAbortError(event.tick, `duplicate delivery ${command.commandId} re-executed instead of hitting the idempotency cache`);
        }
        if (stateHash(run.runtime.state) !== before) {
          throw new SimAbortError(event.tick, `duplicate delivery ${command.commandId} mutated state`);
        }
        run.stats.duplicateCacheHits += 1;
      }
      if (result.duplicate === true) {
        // Cached retry: already counted on its first delivery.
      } else if (result.ok) {
        run.stats.accepted += 1;
        increment(run.stats.okByType, command.type);
        const payload = isRecord(command.payload) ? command.payload : {};
        const resultValue = isRecord(result.result) ? result.result : {};
        const action = typeof resultValue.action === "string" ? resultValue.action : command.type;
        if (action === "claim" || action === "till" || action === "plant" || action === "water" || action === "harvest") {
          run.steps[action] += 1;
          if (action === "plant") {
            const crop = typeof resultValue.crop === "string" ? resultValue.crop : typeof payload.crop === "string" ? payload.crop : "turnip";
            increment(run.plantedByCrop, crop);
          } else if (action === "harvest" && typeof resultValue.crop === "string") {
            increment(run.harvestedByCrop, resultValue.crop);
          }
        } else if (action === "cook" || action === "eat" || action === "ship" || action === "rest" || action === "trade" || action === "chat" || action === "emote" || action === "walk") {
          run.steps[action] += 1;
        }
        if (command.type === "talk") {
          run.steps.talk += 1;
          if (typeof payload.choiceId === "string") run.steps.choice += 1;
          const npcId = typeof resultValue.npcId === "string" ? resultValue.npcId : typeof payload.npcId === "string" ? payload.npcId : "";
          const storedPlayer = run.runtime.state.players[player.pubkey];
          const choice = chooseTalkChoice(npcId, result.result, storedPlayer?.quests);
          // Talk cooldown is 250 ms; wait 6 ticks (300 ms at 20 Hz) before the reply.
          run.nextTalkTick.set(player.index, event.tick + 6);
          if (choice !== undefined) run.pendingChoices.set(player.index, { npcId, choiceId: choice, readyTick: event.tick + 6 });
          else run.pendingChoices.delete(player.index);
        }
        if (command.type === "trade") {
          const tradeId = typeof payload.tradeId === "string" ? payload.tradeId : "";
          if (tradeId.startsWith("buy-")) run.seedTrades += 1;
          else run.barterTrades += 1;
        }
      } else {
        run.stats.rejected += 1;
        increment(run.stats.errorsByCode, typeof result.code === "string" ? result.code : "error");
        if (command.type === "talk") run.pendingChoices.delete(player.index);
      }
      if (!isDuplicateDelivery) run.lastAccepted.set(command.commandId, { ok: result.ok === true, epoch: run.epoch });
      break;
    }
  }
}

function schedule(due: Map<number, SimEvent[]>, tick: number, event: SimEvent): void {
  const list = due.get(tick);
  if (list === undefined) due.set(tick, [event]);
  else list.push(event);
}

function checkInvariants(run: RunState, tick: number, boundary: string): void {
  const failures = checkWorldInvariants(run.runtime, run.clock.nowMs / 1000);
  if (failures.length > 0) {
    throw new SimAbortError(tick, `${boundary}: ${failures[0]!}`);
  }
}

async function executeSimulation(options: ResolvedSimOptions, plan: Map<number, SimEvent[]> | null): Promise<SimResult> {
  const startedAt = Date.now();
  const ticks = options.days * SIM_TICKS_PER_DAY;
  const simWorld = resolveSimWorld({ seed: options.seed, nowMs: SIM_T0_MS });
  const store = new SimStore(options.failSaveAt);
  const clock: SimClock = { nowMs: SIM_T0_MS };
  const players: SimPlayerState[] = Array.from({ length: options.players }, (_, index) => ({
    index,
    pubkey: simPlayerKeys(index).pubkey,
    sessionId: null,
  }));
  const events: SimEvent[] = [];
  const invariantFailures: string[] = [];
  let firstFailure: SimFailure | undefined;
  const stats = emptyStats();
  const steps = emptySteps();
  let runRef: RunState | null = null;
  let idCounter = 0;
  const newId = () => `sim-export-${(idCounter += 1)}`;
  let tick = 0;
  try {
    const initialRuntime = await openSimRuntime(simWorld, store, clock, newId);
    const run: RunState = {
      runtime: initialRuntime,
      simWorld,
      store,
      clock,
      players,
      pendingChoices: new Map(),
      nextTalkTick: new Map(),
      lastAccepted: new Map(),
      joinCounter: 0,
      newId,
      epoch: 0,
      stats,
      steps,
      seedTrades: 0,
      barterTrades: 0,
      restarts: 0,
      plantedByCrop: {},
      harvestedByCrop: {},
    };
    runRef = run;
    const rng = seededRandom(`${options.seed}:policy`);
    const due = new Map<number, SimEvent[]>();
    let commandCounter = 0;

    const deliver = async (event: SimEvent): Promise<void> => {
      events.push(event);
      try {
        await applyEvent(event, run);
      } catch (error) {
        if (error instanceof SimAbortError) throw error;
        throw new SimAbortError(event.tick, error instanceof Error ? error.message : String(error));
      }
      checkInvariants(run, event.tick, `after ${event.type}${event.type === "command" ? ` ${event.command.type}` : ""}`);
    };

    for (tick = 0; tick < ticks; tick += 1) {
      if (plan !== null) {
        for (const event of plan.get(tick) ?? []) await deliver(event);
      } else {
        if (options.restartEveryTicks > 0 && tick > 0 && tick % options.restartEveryTicks === 0) {
          await deliver({ tick, type: "restart", mode: options.restartFlush ? "graceful" : "crash" });
        }
        for (const player of players) {
          if (player.sessionId === null) await deliver({ tick, type: "join", player: player.index });
        }
        const dueEvents = due.get(tick);
        if (dueEvents !== undefined) {
          due.delete(tick);
          for (const event of dueEvents) await deliver(event);
        }
        for (const player of players) {
          if (player.sessionId === null) continue;
          let action: PolicyAction | null = null;
          const pending = run.pendingChoices.get(player.index);
          if (pending !== undefined) {
            if (tick < pending.readyTick) continue;
            run.pendingChoices.delete(player.index);
            action = { type: "talk", payload: { npcId: pending.npcId, choiceId: pending.choiceId } };
          } else if (rng() < options.actionChance) {
            action = choosePolicyAction({
              runtime: run.runtime,
              playerIndex: player.index,
              nowMs: clock.nowMs,
              random: rng,
            });
            // Skip a talk attempt while the per-session cooldown is still hot so
            // the policy's talk coverage reflects real dialogue, not refusals.
            if (action !== null && action.type === "talk" && tick < (run.nextTalkTick.get(player.index) ?? 0)) continue;
          }
          if (action === null) continue;
          const command = makeSimCommand(
            run.runtime,
            player.index,
            action.type,
            action.payload,
            clock.nowMs,
            `${options.seed}-cmd-${(commandCounter += 1)}`,
          );
          const first: SimEvent = { tick, type: "command", player: player.index, command, delivery: "first" };
          if (rng() < options.dropRate) {
            run.stats.attempted += 1;
            await deliver({ ...first, dropped: true });
            continue;
          }
          if (options.delayMaxTicks > 0 && rng() < options.delayRate) {
            const dueTick = tick + 1 + Math.floor(rng() * options.delayMaxTicks);
            run.stats.attempted += 1;
            run.stats.delayed += 1;
            if (dueTick < ticks) schedule(due, dueTick, { ...first, tick: dueTick, delayed: true });
            else await deliver({ ...first, dropped: true, delayed: true, note: "delayed past run end" });
            continue;
          }
          run.stats.attempted += 1;
          await deliver(first);
          if (rng() < options.duplicateRate) {
            const duplicateTick = tick + 1;
            if (duplicateTick < ticks) {
              schedule(due, duplicateTick, { ...first, tick: duplicateTick, delivery: "duplicate" });
            }
          }
        }
      }
      await run.runtime.advance(1000 / SIM_TICK_RATE_HZ);
      clock.nowMs += 1000 / SIM_TICK_RATE_HZ;
      checkInvariants(run, tick, "tick end");
    }
    // Ensure all persisted work is durable before hashing the final state.
    await run.runtime.flush();
    await run.runtime.settle();
  } catch (error) {
    const failureTick = error instanceof SimAbortError ? error.tick : tick;
    const message = error instanceof Error ? error.message : String(error);
    firstFailure = { tick: failureTick, message };
    invariantFailures.push(`tick ${failureTick}: ${message}`);
  }

  let finalState: WorldSave | null = null;
  let hash = "";
  let coverage: SimCoverage = emptyCoverage();
  const activeRun = runRef;
  const activeRuntime = activeRun?.runtime ?? null;
  if (activeRuntime !== null) {
    try {
      finalState = JSON.parse(JSON.stringify(activeRuntime.state)) as WorldSave;
      hash = stateHash(finalState);
      coverage = summarizeCoverage(
        activeRuntime,
        steps,
        activeRun?.plantedByCrop ?? {},
        activeRun?.harvestedByCrop ?? {},
      );
    } catch (error) {
      if (firstFailure === undefined) {
        firstFailure = { tick, message: `final state snapshot failed: ${error instanceof Error ? error.message : String(error)}` };
      }
    }
  }
  return {
    ok: firstFailure === undefined && invariantFailures.length === 0,
    seed: options.seed,
    options,
    ticks,
    events,
    stateHash: hash,
    finalState,
    invariants: invariantFailures,
    ...(firstFailure === undefined ? {} : { firstFailure }),
    commands: {
      ...stats,
      // These two are properties of the generated event log, so a replay that
      // only consumes events reports the same counts as the original run.
      attempted: events.filter((event) => event.type === "command" && event.delivery === "first").length,
      delayed: events.filter((event) => event.type === "command" && event.delayed === true).length,
    },
    coverage: {
      ...coverage,
      seedTrades: activeRun?.seedTrades ?? 0,
      barterTrades: activeRun?.barterTrades ?? 0,
      plantedByCrop: activeRun?.plantedByCrop ?? {},
      harvestedByCrop: activeRun?.harvestedByCrop ?? {},
    },
    saveAttempts: store.saveCount,
    saveFailures: store.failedSaveCount,
    restarts: activeRun?.restarts ?? 0,
    wallMs: Date.now() - startedAt,
  };
}

/** Zero coverage for a run that failed before state could be summarized. */
function emptyCoverage(): SimCoverage {
  return {
    days: 0,
    seasons: [],
    claims: 0,
    crops: 0,
    plantings: 0,
    tills: 0,
    waterings: 0,
    harvests: 0,
    seedTrades: 0,
    barterTrades: 0,
    cooks: 0,
    eats: 0,
    shipments: 0,
    rests: 0,
    talks: 0,
    choiceReplies: 0,
    chats: 0,
    emotes: 0,
    walks: 0,
    coinsTotal: 0,
    minEnergy: null,
    toolsUnlocked: 0,
    questsDone: 0,
    plantedByCrop: {},
    harvestedByCrop: {},
  };
}

/** Run a seeded deterministic simulation of the real host runtime. */
export async function runSimulation(input: SimOptions): Promise<SimResult> {
  const options = resolveSimOptions(input);
  return executeSimulation(options, null);
}

/** Replay an exact event log (same options, same events) and verify it reproduces the run. */
export async function replaySimulation(plan: { options: ResolvedSimOptions; events: SimEvent[] }): Promise<SimResult> {
  const options = resolveSimOptions(plan.options as SimOptions);
  const ticks = options.days * SIM_TICKS_PER_DAY;
  const byTick = new Map<number, SimEvent[]>();
  for (const event of plan.events) {
    if (!Number.isInteger(event.tick) || event.tick < 0 || event.tick >= ticks) {
      throw new Error(`world-sim: event tick ${event.tick} is outside 0..${ticks - 1}`);
    }
    const list = byTick.get(event.tick);
    if (list === undefined) byTick.set(event.tick, [event]);
    else list.push(event);
  }
  return executeSimulation(options, byTick);
}

export { SIM_HOME, SIM_T0_MS, SIM_HOST_KEYS, simPlayerKeys } from "./world.js";
