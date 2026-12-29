/**
 * Framework-free animation state machine for the cozy game's glTF avatar.
 *
 * It maps locomotion state (speed and grounded) onto the five clip names the
 * game's character rig uses: `Idle`, `Walk`, `Run`, `Jump` and `Use`. The
 * machine owns only timing and metadata; applying a clip, crossfade or
 * playback rate to a renderer is the caller's job.
 */

/** Logical animation states. Each maps 1:1 to a glTF clip name in {@link CLIP_NAMES}. */
export type AnimationState = "idle" | "walk" | "run" | "jump" | "use"

/** A sample of the character's locomotion and airborne state. */
export interface AnimationInput {
  /** Horizontal speed in units per second. */
  speed: number
  /** Whether the character is standing on the ground. */
  grounded: boolean
  /** Reserved for future fall/land clips; the current state machine does not read it. */
  verticalVelocity?: number
}

/** A copy of everything a renderer needs to play the current clip. */
export interface AnimationSnapshot {
  state: AnimationState
  /** glTF animation name: `Idle`, `Walk`, `Run`, `Jump` or `Use`. */
  clip: string
  /**
   * Crossfade duration in seconds. Equals `fadeSeconds` in the snapshot that
   * reports a state change (including the snapshot produced by `triggerUse`),
   * and 0 on every subsequent snapshot while the state is unchanged.
   */
  fade: number
  /** Clip speed multiplier. */
  playbackRate: number
  /** True only while the `use` one-shot is playing. */
  oneShot: boolean
}

/** Tunable thresholds and durations. Every field is optional. */
export interface AnimationStateOptions {
  /** Speeds at or above this value are `walk`. Default 0.15. */
  walkThreshold?: number
  /** Speeds at or above this value are `run`. Default 4.2. */
  runThreshold?: number
  /** How long a `use` one-shot owns the state, in seconds. Default 0.55. */
  useDuration?: number
  /** Crossfade time reported on a state change, in seconds. Default 0.22. */
  fadeSeconds?: number
}

const CLIP_NAMES: Readonly<Record<AnimationState, string>> = {
  idle: "Idle",
  walk: "Walk",
  run: "Run",
  jump: "Jump",
  use: "Use",
}

const WALK_SPEED_REFERENCE = 3.2
const RUN_SPEED_REFERENCE = 5.2

/** Clamp `value` into `[low, high]`. */
function clamp(value: number, low: number, high: number): number {
  return value < low ? low : value > high ? high : value
}

/** The playback rate for a locomotion clip given the current speed. */
function playbackRateFor(state: "idle" | "walk" | "run" | "jump", speed: number): number {
  if (state === "walk") return clamp(speed / WALK_SPEED_REFERENCE, 0.5, 1.5)
  if (state === "run") return clamp(speed / RUN_SPEED_REFERENCE, 0.7, 1.3)
  return 1
}

/**
 * Deterministic state machine for `Idle`, `Walk`, `Run`, `Jump` and `Use`.
 *
 * Priority per update:
 * 1. an active `use` one-shot while its timer is still above zero;
 * 2. `jump` whenever the character is not grounded;
 * 3. `run` at or above `runThreshold`, `walk` at or above `walkThreshold`,
 *    otherwise `idle`.
 *
 * A `use` action locks the state for `useDuration` seconds: movement and jump
 * samples do not change the snapshot until the timer expires. `triggerUse()`
 * starts the use state immediately and reports `fadeSeconds` as its fade,
 * because that call is the state change; the following `update()` reports 0
 * while the state remains `use`. Calling `triggerUse()` during an active use
 * does nothing (the timer is not restarted and the snapshot is untouched).
 *
 * `update` with a negative or non-finite `dt` treats it as zero.
 */
export class AnimationStateMachine {
  /** Live snapshot. It is replaced in place so callers can keep the reference. */
  readonly snapshot: AnimationSnapshot

  private readonly walkThreshold: number
  private readonly runThreshold: number
  private readonly useDuration: number
  private readonly fadeSeconds: number

  private useRemaining = 0
  private useActive = false

  /**
   * Create a state machine in the `idle` state.
   *
   * @param options Optional thresholds, use duration and fade time.
   */
  constructor(options: AnimationStateOptions = {}) {
    this.walkThreshold = options.walkThreshold ?? 0.15
    this.runThreshold = options.runThreshold ?? 4.2
    this.useDuration = Math.max(0, options.useDuration ?? 0.55)
    this.fadeSeconds = Math.max(0, options.fadeSeconds ?? 0.22)
    this.snapshot = {
      state: "idle",
      clip: CLIP_NAMES.idle,
      fade: 0,
      playbackRate: 1,
      oneShot: false,
    }
  }

  /**
   * Start the `use` one-shot immediately.
   *
   * Ignored while a use action is already active. When it starts, the
   * snapshot becomes `{ state: "use", clip: "Use", oneShot: true,
   * playbackRate: 1, fade: fadeSeconds }`. The action then runs for
   * `useDuration` seconds, counted down by {@link update}; once the timer
   * reaches zero the next update (or the update that crosses zero) resumes
   * locomotion and reports the state-change fade.
   */
  triggerUse(): void {
    if (this.useActive) return
    this.useActive = true
    this.useRemaining = this.useDuration
    this.snapshot.state = "use"
    this.snapshot.clip = CLIP_NAMES.use
    this.snapshot.fade = this.fadeSeconds
    this.snapshot.playbackRate = 1
    this.snapshot.oneShot = true
  }

  /**
   * Advance timers and recompute the snapshot for this sample.
   *
   * The fade reported is `fadeSeconds` whenever the state differs from the
   * state before this update, otherwise 0. While a `use` action is active it
   * wins over jump and locomotion; when its timer expires, locomotion for the
   * same sample is chosen immediately.
   *
   * @param dt Elapsed seconds. Negative or non-finite values count as zero.
   * @param input Current speed and grounded state.
   * @returns The live {@link AnimationSnapshot}.
   */
  update(dt: number, input: AnimationInput): AnimationSnapshot {
    const step = Number.isFinite(dt) && dt > 0 ? dt : 0
    const previousState = this.snapshot.state
    let nextState: AnimationState

    if (this.useActive) {
      this.useRemaining -= step
      if (this.useRemaining > 0) {
        nextState = "use"
      } else {
        this.useActive = false
        this.useRemaining = 0
        nextState = this.locomotionState(input)
      }
    } else {
      nextState = this.locomotionState(input)
    }

    this.applyState(nextState, input.speed)
    this.snapshot.fade = nextState === previousState ? 0 : this.fadeSeconds
    return this.snapshot
  }

  /**
   * Return to the initial `idle` snapshot, cancelling any active `use`.
   *
   * The snapshot reports no fade; use it for respawns, cutscenes or resets.
   */
  reset(): void {
    this.useActive = false
    this.useRemaining = 0
    this.snapshot.state = "idle"
    this.snapshot.clip = CLIP_NAMES.idle
    this.snapshot.fade = 0
    this.snapshot.playbackRate = 1
    this.snapshot.oneShot = false
  }

  /** Pick the non-use state for a speed/grounded sample. */
  private locomotionState(input: AnimationInput): AnimationState {
    if (!input.grounded) return "jump"
    const speed = Number.isFinite(input.speed) ? input.speed : 0
    if (speed >= this.runThreshold) return "run"
    if (speed >= this.walkThreshold) return "walk"
    return "idle"
  }

  /** Write state, clip, playback rate and one-shot flag into the snapshot. */
  private applyState(state: AnimationState, speed: number): void {
    const safeSpeed = Number.isFinite(speed) ? speed : 0
    this.snapshot.state = state
    this.snapshot.clip = CLIP_NAMES[state]
    this.snapshot.playbackRate =
      state === "use" ? 1 : playbackRateFor(state, safeSpeed)
    this.snapshot.oneShot = state === "use"
  }
}
