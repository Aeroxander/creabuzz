import type { CommandEnvelope, JsonValue } from "@creaton/game-framework";
import type { CommandResult } from "./commands.js";

/** Public player view; no secrets. */
export interface PlayerRef {
  pubkey: string;
  name?: string;
}

/** A non-state event a module wants the host to broadcast (chat line, emote, sound cue). */
export interface WorldEvent {
  type: string;
  data?: JsonValue;
}

/** Shared context passed to optional feature modules. */
export interface FeatureContext<S> {
  state: S;
  worldId: string;
  shardId: string;
  rulesetHash: string;
  /** Unix seconds. */
  now: number;
  tick: number;
  /** Ask the host to broadcast an event to in-range observers. */
  emit(event: WorldEvent): void;
}

/**
 * Optional world feature module: claims, plots, social features, NPC scripts
 * and similar content live here rather than in the protocol kernel. A world
 * with no modules (the Plaza) works fine.
 */
export interface WorldFeatureModule<S = unknown> {
  readonly id: string;
  onJoin?(context: FeatureContext<S>, player: PlayerRef): void | Promise<void>;
  onLeave?(context: FeatureContext<S>, player: PlayerRef): void | Promise<void>;
  /** Return a result to claim a command type, or undefined to let the next module / router handle it. */
  onCommand?(context: FeatureContext<S>, command: CommandEnvelope): CommandResult | undefined | Promise<CommandResult | undefined>;
  /**
   * Advance the module by one host tick. Must be synchronous: the host runs
   * every module before it snapshots interest, so async work here would either
   * race the snapshot or silently land after it. Put deferred work on the next
   * ordered tick instead.
   */
  onTick?(context: FeatureContext<S>, dtSeconds: number): void;
}

/**
 * Ordered registry of optional feature modules. First module returning a
 * command result wins; all modules receive join/leave/tick hooks.
 */
export class FeatureRegistry<S> {
  private readonly modules: WorldFeatureModule<S>[] = [];

  /** Register a module. Rejects duplicate ids. */
  register(module: WorldFeatureModule<S>): void {
    if (!module.id) throw new Error("modules: id must be non-empty");
    if (this.modules.some((candidate) => candidate.id === module.id)) {
      throw new Error(`modules: duplicate module id ${module.id}`);
    }
    this.modules.push(module);
  }

  get ids(): string[] {
    return this.modules.map((module) => module.id);
  }

  async join(context: FeatureContext<S>, player: PlayerRef): Promise<void> {
    for (const module of this.modules) await module.onJoin?.(context, player);
  }

  async leave(context: FeatureContext<S>, player: PlayerRef): Promise<void> {
    for (const module of this.modules) await module.onLeave?.(context, player);
  }

  async command(context: FeatureContext<S>, command: CommandEnvelope): Promise<CommandResult | undefined> {
    for (const module of this.modules) {
      const result = await module.onCommand?.(context, command);
      if (result !== undefined) return result;
    }
    return undefined;
  }

  /**
   * Run every module's tick in registration order. Synchronous by contract so
   * a second module cannot slip behind interest snapshots at an await point.
   */
  tick(context: FeatureContext<S>, dtSeconds: number): void {
    for (const module of this.modules) module.onTick?.(context, dtSeconds);
  }
}
