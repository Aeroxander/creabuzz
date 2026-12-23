import {
  Client as ColyseusClient,
  Predict,
  type InputHandle,
  type Room as MatchRoom,
} from "@colyseus/sdk";
import { LERP_DELAY_MS } from "../shared/constants.js";
import { applyMovement, type PlayerBody } from "../shared/movement.js";
import { ArenaInput, type ArenaState } from "../shared/schema.js";
import { Hud } from "./hud.js";
import { InputController } from "./input.js";
import { ArenaScene } from "./scene.js";

const overlay = document.getElementById("overlay");
const statusLine = document.getElementById("status");
const hintLine = document.getElementById("hint");
const enterButton = document.getElementById("enter");

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function setStatus(text: string, error = false): void {
  if (!statusLine) return;
  statusLine.textContent = text;
  statusLine.classList.toggle("error", error);
}

function setHint(text: string): void {
  if (hintLine) hintLine.textContent = text;
}

function showOverlay(
  status: string,
  hint: string,
  button: string | null,
  error = false,
): void {
  if (overlay) overlay.hidden = false;
  setStatus(status, error);
  setHint(hint);
  if (enterButton) {
    enterButton.hidden = button === null;
    if (button !== null) enterButton.textContent = button;
  }
}

function showError(message: string): void {
  showOverlay(message, "Check the match link and try again.", null, true);
  const hud = document.getElementById("hud");
  if (hud) hud.hidden = true;
}

function fail(message: string): void {
  console.error("[arena]", message);
  showError(message);
}

function waitForSelf(room: MatchRoom<unknown, ArenaState>): Promise<void> {
  if (room.state?.players?.has(room.sessionId)) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(
      () => reject(new Error("The match did not send its state.")),
      10_000,
    );
    room.onStateChange.once((state: ArenaState) => {
      if (state.players.has(room.sessionId)) {
        window.clearTimeout(timer);
        resolve();
      }
    });
    room.onLeave.once(() => {
      window.clearTimeout(timer);
      reject(new Error("The match closed before it started."));
    });
  });
}

for (const id of ["overlay", "status", "hint", "enter"]) {
  if (!document.getElementById(id)) throw new Error(`missing #${id}`);
}

const stage = document.getElementById("stage");
if (!stage) throw new Error("missing #stage");

let scene: ArenaScene;
let hud: Hud;
let controls: InputController;
try {
  scene = new ArenaScene(stage);
  hud = new Hud();
  controls = new InputController(scene.canvas, onLockChange);
} catch (error) {
  fail(
    error instanceof Error
      ? `This browser could not start the 3D view: ${error.message}`
      : "This browser could not start the 3D view.",
  );
  throw error;
}

const params = new URLSearchParams(window.location.search);
const endpoint = params.get("creatonMatchEndpoint")?.trim() ?? "";
const roomId = params.get("creatonMatchRoom")?.trim() ?? "";
const ticket = params.get("creatonMatchTicket")?.trim() ?? "";

let room: MatchRoom<unknown, ArenaState> | null = null;
let predict: Predict<ArenaState> | null = null;
let input: InputHandle<ArenaInput> | null = null;
let selfId = "";
let joined = false;
let left = false;
let wasAlive = true;

function onLockChange(locked: boolean): void {
  if (!joined || left) return;
  if (overlay) overlay.hidden = locked;
  hud.setVisible(locked);
  if (!locked) {
    showOverlay(
      "Paused",
      "Click to resume. The match is still running.",
      "Resume",
    );
  }
}

function handleShot(payload: unknown, now: number): void {
  if (!isRecord(payload) || typeof payload.from !== "string") return;
  const team = room?.state.players.get(payload.from)?.team ?? 0;
  scene.showShot(payload, team, now);
  if (payload.from === selfId) scene.muzzleFlash(now);
}

function handleHit(payload: unknown): void {
  if (isRecord(payload) && payload.killed === true) hud.hitmarker(true);
  else hud.hitmarker(false);
}

function startFrameLoop(): void {
  let lastAlive = wasAlive;
  const frame = (now: number) => {
    if (left || !room || !predict || !input) return;
    requestAnimationFrame(frame);

    // Colyseus owns the fixed input cadence. Send exactly the steps it says are
    // due, then read predicted values for rendering (send before read).
    const steps = predict.tick(now);
    const rawSelf = room.state.players.get(selfId);
    const canAct = controls.isLocked && (rawSelf?.alive ?? false);
    for (let step = 0; step < steps; step += 1) {
      const queued = controls.takeQueuedFire();
      const fire =
        canAct && room.state.phase === 0 && (controls.isFiring || queued);
      input.data.moveX = canAct ? controls.moveX : 0;
      input.data.moveZ = canAct ? controls.moveZ : 0;
      input.data.yaw = controls.yaw;
      input.data.pitch = controls.pitch;
      input.data.fire = fire;
      if (!canAct) controls.dropQueuedFire();
      input.send();
    }

    if (rawSelf) {
      if (rawSelf.alive && !lastAlive) {
        controls.setLook(rawSelf.yaw, rawSelf.pitch);
      }
      lastAlive = rawSelf.alive;
      wasAlive = rawSelf.alive;
    }

    scene.render(
      room.state,
      predict,
      selfId,
      controls.yaw,
      controls.pitch,
      now,
    );
    hud.update(room.state, selfId, now);
  };
  requestAnimationFrame(frame);
}

async function boot(): Promise<void> {
  if (!endpoint || !roomId || !ticket) {
    showError("This match link is missing its connection details.");
    return;
  }
  setHint("Negotiating a seat with the host.");
  const client = new ColyseusClient(endpoint);
  client.http.authToken = ticket;

  try {
    room = await client.joinById<ArenaState>(roomId);
  } catch (error) {
    fail(
      error instanceof Error
        ? `Could not join the match: ${error.message}`
        : "Could not join the match.",
    );
    return;
  }

  selfId = room.sessionId;
  room.onMessage("shot", (payload: unknown) =>
    handleShot(payload, performance.now()),
  );
  room.onMessage("hit", (payload: unknown) => handleHit(payload));
  room.onMessage("kill", (payload: unknown) => hud.addKill(payload, selfId));
  room.onDrop(() => {
    if (left) return;
    hud.showNetStatus("Connection lost. Reconnecting…");
  });
  room.onReconnect(() => hud.showNetStatus(null));
  room.onLeave(() => {
    left = true;
    hud.setVisible(false);
    hud.showNetStatus(null);
    controls.unlock();
    showOverlay("The match has ended", "Reload to play again.", null, true);
  });

  try {
    await waitForSelf(room);
  } catch (error) {
    fail(error instanceof Error ? error.message : "The match did not start.");
    return;
  }

  const self = room.state.players.get(selfId);
  if (!self) {
    fail("The match did not create your player.");
    return;
  }
  controls.setLook(self.yaw, self.pitch);
  wasAlive = self.alive;

  predict = Predict.get(room, { mode: "lerp", delay: LERP_DELAY_MS });
  predict.attachAll("players", {
    mode: "lerp",
    fields: ["x", "z"],
    snap: 3,
  });
  predict.attachAll("players", {
    mode: "lerp",
    fields: ["yaw"],
    angle: true,
    snap: 3,
  });
  input = room.input({ type: ArenaInput });
  predict.reconciler(self, {
    input,
    fields: ["x", "z", "yaw"],
    step: (ctx, state, command) =>
      applyMovement(state as unknown as PlayerBody, command, ctx.dt),
    smoothMs: 65,
    snap: 3,
  });

  if (params.get("creatonDebug") === "1") {
    (window as unknown as { __arenaDebug?: unknown }).__arenaDebug = {
      room,
      predict,
      input,
      controls,
      scene,
      selfId: () => selfId,
    };
  }
  joined = true;
  showOverlay("Click to enter the arena", "", "Enter");
  if (enterButton) {
    enterButton.onclick = () => controls.requestLock();
  }
  overlay?.addEventListener("click", (event) => {
    if (event.target === overlay && joined && !left) controls.requestLock();
  });
  startFrameLoop();
}

void boot();
