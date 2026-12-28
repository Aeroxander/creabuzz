/**
 * Framework-free turnip farming model for the cozy game.
 *
 * Each plot runs one deterministic lifecycle:
 *
 * `untilled --till--> tilled --plant--> seeded --water--> watered
 * --tick (now >= readyAt)--> ready --harvest--> tilled`
 *
 * Time is injected (seconds) so tests and an authoritative host can drive the
 * model with a fake or shared clock. `tick()` is the only transition from
 * `watered` to `ready`; `apply()` accepts only the action valid for the
 * current state and never changes state or inventory on failure.
 */

/** The lifecycle stage of one farm plot. */
export type FarmPlotState = "untilled" | "tilled" | "seeded" | "watered" | "ready"

/** The four actions a player can take on a plot. */
export type FarmAction = "till" | "plant" | "water" | "harvest"

/** Construction data for a plot. */
export interface FarmPlotInput {
  id: string
  x: number
  z: number
}

/** An immutable snapshot of one plot. */
export interface FarmPlotSnapshot {
  id: string
  x: number
  z: number
  state: FarmPlotState
  /** When the plot becomes harvestable, present for `watered` and `ready`. */
  readyAt?: number
}

/** The action currently available on a plot plus its player-facing prompt. */
export interface FarmActionInfo {
  action: FarmAction
  prompt: string
}

/** Construction options. */
export interface FarmOptions {
  /** Seconds from watering to harvest readiness. Default 12. */
  growSeconds?: number
  /** Clock returning seconds. Default `Date.now() / 1000`. */
  now?: () => number
}

interface MutablePlot {
  id: string
  x: number
  z: number
  state: FarmPlotState
  readyAt: number | undefined
}

const CROP = "turnip"
const DEFAULT_GROW_SECONDS = 12

/** The valid action and prompt for each lifecycle stage. */
const ACTION_BY_STATE: Readonly<
  Partial<Record<FarmPlotState, { action: FarmAction; prompt: string }>>
> = {
  untilled: { action: "till", prompt: "Till soil" },
  tilled: { action: "plant", prompt: "Plant turnip" },
  seeded: { action: "water", prompt: "Water turnip" },
  ready: { action: "harvest", prompt: "Harvest turnip" },
}

/** Whether a runtime value is one of the four supported farm actions. */
function isFarmAction(value: string): value is FarmAction {
  return value === "till" || value === "plant" || value === "water" || value === "harvest"
}

/** Copy one mutable plot into a defensive snapshot. */
function snapshotOf(plot: MutablePlot): FarmPlotSnapshot {
  const snapshot: FarmPlotSnapshot = {
    id: plot.id,
    x: plot.x,
    z: plot.z,
    state: plot.state,
  }
  if (plot.readyAt !== undefined) snapshot.readyAt = plot.readyAt
  return snapshot
}

/**
 * Deterministic farm state for a set of plots and a turnip inventory.
 *
 * Plots are listed and processed in construction order. Snapshots returned by
 * {@link list} are fresh objects, so mutating them cannot affect the model.
 * The inventory object is frozen and replaced whenever it changes; read the
 * current value through {@link inventory}.
 */
export class FarmModel {
  private readonly plots: MutablePlot[] = []
  private readonly plotsById = new Map<string, MutablePlot>()
  private readonly growSeconds: number
  private readonly now: () => number
  private inventoryState: Readonly<Record<string, number>> = Object.freeze({
    [CROP]: 0,
  })

  /**
   * Create a farm. Duplicate plot ids throw, so a stable id always names
   * exactly one plot.
   *
   * @param plots Plot positions in display order. Copied on construction.
   * @param options Optional grow time and clock.
   * @throws Error when two plots share an id.
   */
  constructor(plots: readonly FarmPlotInput[], options: FarmOptions = {}) {
    this.growSeconds = options.growSeconds ?? DEFAULT_GROW_SECONDS
    this.now = options.now ?? (() => Date.now() / 1000)
    for (const plot of plots) {
      if (this.plotsById.has(plot.id)) {
        throw new Error(`Duplicate farm plot id: ${JSON.stringify(plot.id)}`)
      }
      const mutable: MutablePlot = {
        id: plot.id,
        x: plot.x,
        z: plot.z,
        state: "untilled",
        readyAt: undefined,
      }
      this.plots.push(mutable)
      this.plotsById.set(plot.id, mutable)
    }
  }

  /**
   * The current inventory. Always contains the `turnip` key (starting at 0).
   * The object is frozen and replaced after a harvest, so read the property
   * again after calling {@link apply}.
   */
  get inventory(): Readonly<Record<string, number>> {
    return this.inventoryState
  }

  /**
   * Advance growth. Every `watered` plot whose `now()` has reached `readyAt`
   * (inclusive) becomes `ready`, keeping its `readyAt`. Other plots are
   * unchanged. Safe to call every frame; the clock is read once per call.
   */
  tick(): void {
    const now = this.now()
    for (const plot of this.plots) {
      if (
        plot.state === "watered" &&
        plot.readyAt !== undefined &&
        now >= plot.readyAt
      ) {
        plot.state = "ready"
      }
    }
  }

  /**
   * Snapshot every plot in construction order.
   *
   * Each call returns new objects, so callers may sort, modify or retain the
   * result without affecting the model.
   */
  list(): FarmPlotSnapshot[] {
    return this.plots.map(snapshotOf)
  }

  /**
   * The action currently available on a plot and its prompt.
   *
   * `untilled` → till, `tilled` → plant, `seeded` → water, `ready` → harvest,
   * and `watered` → `null` (it is growing). An unknown plot id also returns
   * `null`. Does not advance growth; call {@link tick} first.
   *
   * @param plotId Plot identifier.
   */
  nextAction(plotId: string): FarmActionInfo | null {
    const plot = this.plotsById.get(plotId)
    if (plot === undefined) return null
    const info = ACTION_BY_STATE[plot.state]
    return info === undefined ? null : { action: info.action, prompt: info.prompt }
  }

  /**
   * Apply an action to a plot.
   *
   * Only the action valid for the plot's current state succeeds. Failure
   * leaves state and inventory untouched and returns `{ ok: false, error }`
   * with one of:
   * - `"unknown_plot"` — no plot has that id (checked first);
   * - `"unknown_action"` — the action is not till/plant/water/harvest;
   * - `"not_ready"` — harvest attempted on a `watered` plot that has not
   *   become `ready` yet (including when the clock has passed `readyAt` but
   *   {@link tick} has not run);
   * - `"action_not_available"` — any other mismatch with the current state.
   *
   * Watering sets `readyAt` to `now() + growSeconds`. Harvesting a `ready`
   * plot returns it to `tilled` and adds one turnip. `tick()` is not called
   * implicitly.
   *
   * @param plotId Plot identifier.
   * @param action Action to attempt.
   */
  apply(plotId: string, action: FarmAction): { ok: boolean; error?: string } {
    const plot = this.plotsById.get(plotId)
    if (plot === undefined) return { ok: false, error: "unknown_plot" }
    if (!isFarmAction(action)) return { ok: false, error: "unknown_action" }

    const valid = ACTION_BY_STATE[plot.state]
    if (valid !== undefined && valid.action === action) {
      switch (action) {
        case "till":
          plot.state = "tilled"
          plot.readyAt = undefined
          return { ok: true }
        case "plant":
          plot.state = "seeded"
          plot.readyAt = undefined
          return { ok: true }
        case "water":
          plot.state = "watered"
          plot.readyAt = this.now() + this.growSeconds
          return { ok: true }
        case "harvest":
          plot.state = "tilled"
          plot.readyAt = undefined
          this.inventoryState = Object.freeze({
            ...this.inventoryState,
            [CROP]: (this.inventoryState[CROP] ?? 0) + 1,
          })
          return { ok: true }
      }
    }

    if (action === "harvest" && plot.state === "watered") {
      return { ok: false, error: "not_ready" }
    }
    return { ok: false, error: "action_not_available" }
  }
}
