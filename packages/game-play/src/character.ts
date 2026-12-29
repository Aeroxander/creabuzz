/**
 * Framework-free character controller for the cozy game.
 *
 * The controller owns a 2D circle on the XZ plane plus simple vertical motion:
 * walk/run acceleration, jumping, gravity and landing on an injected
 * `groundHeight(x, z)` surface. Horizontal movement always goes through
 * {@link moveWithCollisions}; jumping never disables XZ collision, so a jump
 * cannot clear a crate, wall or fence.
 */

import { moveWithCollisions } from "./collision.ts";
import type { CollisionWorld } from "./collision.ts";

/** Default collision radius for a player character, in world units. */
export const PLAYER_RADIUS = 0.38;
/** Default jump impulse and gravity, shared so the host can simulate the same arc as client prediction. */
export const JUMP_SPEED = 5.4;
export const GRAVITY = 16;

/** One frame of player intent. Directions are world-space, not camera-relative. */
export interface CharacterInput {
  /** Desired X direction. Magnitudes above 1 are normalised with `moveZ`. */
  moveX: number
  /** Desired Z direction. Magnitudes above 1 are normalised with `moveX`. */
  moveZ: number
  /** Hold to use `runSpeed` instead of `walkSpeed`. */
  sprint?: boolean
  /** Press to jump. Ignored unless the character is grounded. */
  jump?: boolean
}

/** The current character pose and velocities. */
export interface CharacterState {
  x: number
  /** Height above the world's zero plane (the ground surface is `groundHeight`). */
  y: number
  z: number
  /** Facing angle in radians. `0` faces +Z; increases towards +X. */
  yaw: number
  /** Horizontal velocity X in units per second. */
  vx: number
  /** Vertical velocity in units per second. Positive is up. */
  vy: number
  /** Horizontal velocity Z in units per second. */
  vz: number
  /** Horizontal speed (`hypot(vx, vz)`) in units per second. */
  speed: number
  /** True when standing on the ground surface. */
  grounded: boolean
}

/** Edge events produced by the most recent {@link CharacterController.update} only. */
export interface CharacterEvents {
  /** A jump started on this update. */
  jumped: boolean
  /** The character touched the ground on this update (never true while merely standing). */
  landed: boolean
  /** A horizontal move was blocked on this update by a collider or the bounds. */
  collided: boolean
}

/** Tunable controller values. Every field is optional and falls back to the default. */
export interface CharacterOptions {
  /** Walking speed in units per second. Default 3.2. */
  walkSpeed?: number
  /** Sprinting speed in units per second. Default 5.2. */
  runSpeed?: number
  /** Horizontal acceleration in units per second squared. Default 22. */
  acceleration?: number
  /** Horizontal deceleration when there is no move input. Default 26. */
  deceleration?: number
  /** Upward speed applied by a jump in units per second. Default 5.4. */
  jumpSpeed?: number
  /** Downward acceleration in units per second squared. Default 16. */
  gravity?: number
  /** Collision radius. Default {@link PLAYER_RADIUS} (0.38). */
  radius?: number
  /** Ground surface height at XZ. Default `() => 0`. */
  groundHeight?: (x: number, z: number) => number
  /** Initial position. `x` and `z` default to 0; `y` defaults to the ground height there. */
  spawn?: { x?: number; z?: number; y?: number }
}

/** Move `current` towards `target` by at most `maxDelta` without overshooting. */
function approach(current: number, target: number, maxDelta: number): number {
  if (maxDelta <= 0) return current
  const delta = target - current
  if (Math.abs(delta) <= maxDelta) return target
  return current + Math.sign(delta) * maxDelta
}

/**
 * A deterministic walk/run/jump controller over a {@link CollisionWorld}.
 *
 * Typical use is one `update(dt, input)` per fixed simulation step. Negative
 * or non-finite `dt` is treated as zero. The `state` and `events` objects are
 * live: read them after each update rather than cloning them.
 *
 * Vertical rules:
 * - A jump needs `grounded === true` at the start of the update; no double jump.
 * - Gravity is applied on every update. While standing still on the ground it is
 *   cancelled by ground contact, keeping `vy` at zero.
 * - The character lands when its new height is at or below `groundHeight(x, z)`.
 *   Walking up a rise steps onto it; walking off a ledge becomes airborne and
 *   falls. A jump still resolves horizontal collisions normally.
 */
export class CharacterController {
  /** Live pose. Mutated in place by {@link update} and {@link teleport}. */
  readonly state: CharacterState
  /** Live event flags. Reset at the start of every {@link update}. */
  readonly events: CharacterEvents

  private readonly world: CollisionWorld
  private readonly walkSpeed: number
  private readonly runSpeed: number
  private readonly acceleration: number
  private readonly deceleration: number
  private readonly jumpSpeed: number
  private readonly gravity: number
  private readonly radius: number
  private readonly groundHeight: (x: number, z: number) => number

  /**
   * Create a controller. The spawn `y` defaults to `groundHeight(x, z)`, so a
   * custom terrain starts the character on its surface. An explicit `y` below
   * the ground is raised to it; an explicit `y` above the ground starts
   * airborne and falls under gravity.
   *
   * @param world Collision data used for horizontal movement.
   * @param options Optional tuning and spawn overrides.
   */
  constructor(world: CollisionWorld, options: CharacterOptions = {}) {
    this.world = world
    this.walkSpeed = options.walkSpeed ?? 3.2
    this.runSpeed = options.runSpeed ?? 5.2
    this.acceleration = options.acceleration ?? 22
    this.deceleration = options.deceleration ?? 26
    this.jumpSpeed = options.jumpSpeed ?? JUMP_SPEED
    this.gravity = options.gravity ?? GRAVITY
    this.radius = options.radius ?? PLAYER_RADIUS
    this.groundHeight = options.groundHeight ?? (() => 0)

    const x = options.spawn?.x ?? 0
    const z = options.spawn?.z ?? 0
    const groundY = this.groundHeight(x, z)
    const requestedY = options.spawn?.y ?? groundY
    const y = requestedY < groundY ? groundY : requestedY

    this.state = {
      x,
      y,
      z,
      yaw: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      speed: 0,
      grounded: y <= groundY,
    }
    this.events = { jumped: false, landed: false, collided: false }
  }

  /**
   * Advance the controller by `dt` seconds.
   *
   * Horizontal velocity approaches the (normalised, world-space) input target
   * at `acceleration`; with no input it approaches zero at `deceleration`.
   * The resulting horizontal velocity is moved through the collision world.
   * Blocked axes zero their velocity component and raise `events.collided`.
   * `yaw` follows the horizontal velocity while `speed > 0.1`, otherwise it is
   * kept. Jumping is only possible while grounded. Negative or non-finite `dt`
   * is treated as zero: no time elapses, though a jump press may still start a
   * jump as it would at `dt = 0`.
   *
   * @param dt Elapsed seconds for this update.
   * @param input Desired movement direction, sprint and jump flags.
   * @returns The live {@link CharacterState}.
   */
  update(dt: number, input: CharacterInput): CharacterState {
    const state = this.state
    const events = this.events
    events.jumped = false
    events.landed = false
    events.collided = false

    const step = Number.isFinite(dt) && dt > 0 ? dt : 0

    let moveX = Number.isFinite(input.moveX) ? input.moveX : 0
    let moveZ = Number.isFinite(input.moveZ) ? input.moveZ : 0
    const inputLength = Math.hypot(moveX, moveZ)
    if (inputLength > 1) {
      moveX /= inputLength
      moveZ /= inputLength
    }
    const usingInput = inputLength > 0
    const maxSpeed = input.sprint ? this.runSpeed : this.walkSpeed
    const rate = usingInput ? this.acceleration : this.deceleration

    state.vx = approach(state.vx, moveX * maxSpeed, rate * step)
    state.vz = approach(state.vz, moveZ * maxSpeed, rate * step)

    const moved = moveWithCollisions(
      this.world,
      state.x,
      state.z,
      state.vx * step,
      state.vz * step,
      this.radius,
    )
    state.x = moved.x
    state.z = moved.z
    if (moved.hitX) state.vx = 0
    if (moved.hitZ) state.vz = 0
    if (moved.hitX || moved.hitZ) events.collided = true

    const wasGrounded = state.grounded
    if (input.jump && state.grounded) {
      state.vy = this.jumpSpeed
      state.grounded = false
      events.jumped = true
    }

    // Gravity applies every update; ground contact below cancels it.
    state.vy -= this.gravity * step
    let nextY = state.y + state.vy * step
    const groundY = this.groundHeight(state.x, state.z)

    if (nextY <= groundY) {
      nextY = groundY
      if (events.jumped && state.vy > 0) {
        // A zero-length or very short update can trigger a jump without leaving
        // the ground yet; keep the jump alive for the next update.
        state.grounded = false
      } else {
        state.vy = 0
        state.grounded = true
        if (!wasGrounded) events.landed = true
      }
    } else {
      state.grounded = false
    }
    state.y = nextY

    state.speed = Math.hypot(state.vx, state.vz)
    if (state.speed > 0.1) state.yaw = Math.atan2(state.vx, state.vz)

    return state
  }

  /**
   * Move instantly to a new position and cancel all motion.
   *
   * `y` defaults to `groundHeight(x, z)`. A requested `y` below the ground is
   * raised to it; one above leaves the character airborne so the next update
   * falls and raises `landed`. Yaw is kept, velocities and event flags are
   * cleared, and no collision check is done here.
   *
   * @param x New X position.
   * @param z New Z position.
   * @param y Optional new height.
   */
  teleport(x: number, z: number, y?: number): void {
    const state = this.state
    const groundY = this.groundHeight(x, z)
    const requestedY = y ?? groundY
    const nextY = requestedY < groundY ? groundY : requestedY

    state.x = x
    state.z = z
    state.y = nextY
    state.vx = 0
    state.vy = 0
    state.vz = 0
    state.speed = 0
    state.grounded = nextY <= groundY

    this.events.jumped = false
    this.events.landed = false
    this.events.collided = false
  }
}
