import { PITCH_LIMIT } from "../shared/constants.js";

const LOOK_SPEED = 0.0022;

function wrapAngle(angle: number): number {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

/**
 * Keyboard and pointer-lock input. It only records intent; main.ts samples it
 * once per fixed input step and sends that frame to the server.
 */
export class InputController {
  private readonly keys = new Set<string>();
  private yawValue = 0;
  private pitchValue = 0;
  private firing = false;
  private queuedFire = false;
  private locked = false;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly onLockChange: (locked: boolean) => void,
  ) {
    document.addEventListener("pointerlockchange", this.onPointerLockChange);
    document.addEventListener("pointerlockerror", this.onPointerLockError);
    document.addEventListener("mousemove", this.onMouseMove);
    document.addEventListener("mousedown", this.onMouseDown);
    document.addEventListener("mouseup", this.onMouseUp);
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
    window.addEventListener("blur", this.clear);
    document.addEventListener("visibilitychange", this.clear);
    canvas.addEventListener("contextmenu", (event) => event.preventDefault());
  }

  get yaw(): number {
    return this.yawValue;
  }

  get pitch(): number {
    return this.pitchValue;
  }

  get isLocked(): boolean {
    return this.locked;
  }

  get isFiring(): boolean {
    return this.firing;
  }

  get moveX(): number {
    return (this.keys.has("KeyD") ? 1 : 0) - (this.keys.has("KeyA") ? 1 : 0);
  }

  get moveZ(): number {
    return (this.keys.has("KeyW") ? 1 : 0) - (this.keys.has("KeyS") ? 1 : 0);
  }

  setLook(yaw: number, pitch: number): void {
    this.yawValue = wrapAngle(yaw);
    this.pitchValue = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, pitch));
  }

  takeQueuedFire(): boolean {
    const queued = this.queuedFire;
    this.queuedFire = false;
    return queued;
  }

  dropQueuedFire(): void {
    this.queuedFire = false;
  }

  unlock(): void {
    if (document.pointerLockElement === this.canvas) document.exitPointerLock();
  }

  requestLock(): void {
    try {
      const result = this.canvas.requestPointerLock() as unknown;
      if (result && typeof (result as Promise<void>).catch === "function") {
        (result as Promise<void>).catch(() => this.onLockChange(false));
      }
    } catch {
      this.onLockChange(false);
    }
  }

  private clear = () => {
    if (document.hidden || !this.locked) {
      this.keys.clear();
      this.firing = false;
      this.queuedFire = false;
    }
  };

  private onPointerLockChange = () => {
    this.locked = document.pointerLockElement === this.canvas;
    if (!this.locked) {
      this.keys.clear();
      this.firing = false;
      this.queuedFire = false;
    }
    this.onLockChange(this.locked);
  };

  private onPointerLockError = () => {
    this.locked = false;
    this.onLockChange(false);
  };

  private onMouseMove = (event: MouseEvent) => {
    if (!this.locked) return;
    this.yawValue = wrapAngle(this.yawValue - event.movementX * LOOK_SPEED);
    this.pitchValue = Math.max(
      -PITCH_LIMIT,
      Math.min(PITCH_LIMIT, this.pitchValue - event.movementY * LOOK_SPEED),
    );
  };

  private onMouseDown = (event: MouseEvent) => {
    if (!this.locked || event.button !== 0) return;
    this.firing = true;
    this.queuedFire = true;
  };

  private onMouseUp = (event: MouseEvent) => {
    if (event.button === 0) this.firing = false;
  };

  private onKeyDown = (event: KeyboardEvent) => {
    if (!this.locked) return;
    if (
      event.code === "KeyW" ||
      event.code === "KeyA" ||
      event.code === "KeyS" ||
      event.code === "KeyD"
    ) {
      this.keys.add(event.code);
    }
  };

  private onKeyUp = (event: KeyboardEvent) => {
    this.keys.delete(event.code);
  };
}
