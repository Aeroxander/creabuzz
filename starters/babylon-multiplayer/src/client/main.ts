/**
 * Orb Collect client — a Babylon.js scene fed by the authoritative Colyseus room.
 *
 * Everything here is starter code: swap the arena, avatar and orb meshes for your own world. The server still owns
 * movement, scoring and pickups; the client sends a direction and renders the state it receives.
 */
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Engine } from "@babylonjs/core/Engines/engine";
import { GlowLayer } from "@babylonjs/core/Layers/glowLayer";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { ImportMeshAsync } from "@babylonjs/core/Loading/sceneLoader";
import "@babylonjs/loaders/glTF/glTFFileLoader";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import "@babylonjs/core/Meshes/Builders/boxBuilder";
import "@babylonjs/core/Meshes/Builders/capsuleBuilder";
import "@babylonjs/core/Meshes/Builders/groundBuilder";
import "@babylonjs/core/Meshes/Builders/sphereBuilder";
import "@babylonjs/core/Meshes/Builders/torusBuilder";
import { Scene } from "@babylonjs/core/scene";
import {
  ownedItems,
  readItemEntitlement,
  readItemOwner,
  readItemSettings,
} from "@creaton/play-items-sdk";
import { connectMatch, type MatchConnection } from "@creaton/play-sdk";
import { ARENA_HALF, COLORS, ORB_RADIUS } from "../shared/constants.js";

const canvas = document.getElementById("scene") as HTMLCanvasElement;
const statusEl = document.getElementById("status") as HTMLElement;
const scoreEl = document.getElementById("score") as HTMLElement;
const leaderboardEl = document.getElementById("leaderboard") as HTMLElement;
const hintEl = document.getElementById("hint") as HTMLElement;

function setStatus(text: string, error = false): void {
  statusEl.textContent = text;
  statusEl.classList.toggle("error", error);
}

function colorOf(index: number): Color3 {
  const hex =
    COLORS[((index % COLORS.length) + COLORS.length) % COLORS.length] ??
    0x5eead4;
  return new Color3(
    ((hex >> 16) & 255) / 255,
    ((hex >> 8) & 255) / 255,
    (hex & 255) / 255,
  );
}

interface PlayerSnapshot {
  id: string;
  name: string;
  x: number;
  z: number;
  score: number;
  color: number;
}
interface OrbSnapshot {
  id: string;
  x: number;
  z: number;
  hue: number;
}

const engine = new Engine(
  canvas,
  true,
  { preserveDrawingBuffer: true, stencil: true },
  true,
);
const scene = new Scene(engine);
scene.clearColor = new Color4(0.016, 0.026, 0.06, 1);
scene.fogMode = Scene.FOGMODE_EXP2;
scene.fogDensity = 0.018;
scene.fogColor = new Color3(0.016, 0.026, 0.06);

const camera = new ArcRotateCamera(
  "camera",
  -Math.PI / 2,
  1.06,
  17,
  new Vector3(0, 0.8, 0),
  scene,
);
camera.lowerRadiusLimit = 10;
camera.upperRadiusLimit = 23;
camera.lowerBetaLimit = 0.55;
camera.upperBetaLimit = 1.38;
camera.wheelPrecision = 24;
camera.panningSensibility = 0;
camera.attachControl(canvas, true);

const ambient = new HemisphericLight("ambient", new Vector3(0, 1, 0), scene);
ambient.intensity = 0.72;
ambient.groundColor = new Color3(0.08, 0.1, 0.2);
const sun = new DirectionalLight("sun", new Vector3(-0.35, -1, 0.45), scene);
sun.intensity = 1.15;
sun.diffuse = new Color3(1, 0.93, 0.82);

const glow = new GlowLayer("glow", scene, { blurKernelSize: 32 });
glow.intensity = 0.72;

function material(
  name: string,
  hex: number,
  emissiveScale = 0,
): StandardMaterial {
  const mat = new StandardMaterial(name, scene);
  const color = colorOf(hex);
  mat.diffuseColor = color;
  mat.specularColor = new Color3(0.25, 0.25, 0.3);
  if (emissiveScale > 0) mat.emissiveColor = color.scale(emissiveScale);
  return mat;
}

// The floor, edge ring and a few pillars are the whole set; replace them with your level.
const arenaSize = ARENA_HALF * 2;
const floor = MeshBuilder.CreateGround(
  "floor",
  { width: arenaSize + 1.2, height: arenaSize + 1.2, subdivisions: 2 },
  scene,
);
floor.material = material("floor-mat", 0x0a1424, 0.15);
const edge = MeshBuilder.CreateTorus(
  "edge",
  { diameter: arenaSize, thickness: 0.16, tessellation: 96 },
  scene,
);
edge.position.y = 0.08;
const edgeMat = new StandardMaterial("edge-mat", scene);
edgeMat.emissiveColor = colorOf(0x38bdf8).scale(0.9);
edgeMat.disableLighting = true;
edge.material = edgeMat;
const ring = MeshBuilder.CreateTorus(
  "inner-ring",
  { diameter: 8, thickness: 0.05, tessellation: 64 },
  scene,
);
ring.position.y = 0.04;
ring.material = edgeMat;
for (let i = 0; i < 8; i += 1) {
  const angle = (Math.PI * 2 * i) / 8 + Math.PI / 8;
  const pillar = MeshBuilder.CreateBox(
    `pillar-${i}`,
    { width: 0.28, height: 2.6, depth: 0.28 },
    scene,
  );
  pillar.position.set(
    Math.cos(angle) * (ARENA_HALF + 0.5),
    1.3,
    Math.sin(angle) * (ARENA_HALF + 0.5),
  );
  pillar.rotation.y = -angle;
  pillar.material = material(`pillar-mat-${i}`, 0x1e3a5f, 0.22);
}

const playerViews = new Map<
  string,
  { root: TransformNode; ring: Mesh | null; hat: TransformNode | null }
>();
let wearsStarHat = false;
const STAR_HAT = [
  {
    sku: "star-hat",
    name: "Star Hat",
    priceWei: "1000000000000000",
    maxSupply: 100,
    asset: {
      format: "gltf" as const,
      url: "client/assets/star-hat.glb",
      slot: "head",
      attachBone: "Head",
      scale: 1,
    },
  },
];
const orbViews = new Map<
  string,
  { mesh: Mesh; phase: number; material: StandardMaterial }
>();

/** The fallback keeps older item builds working if the GLB is missing or cannot be parsed. */
function attachFallbackStarHat(
  view: { root: TransformNode; hat: TransformNode | null },
): void {
  const hat = MeshBuilder.CreateTorus(
    `star-hat-${view.root.name}`,
    { diameter: 0.82, thickness: 0.17, tessellation: 28 },
    scene,
  );
  hat.position.y = 2.23;
  hat.rotation.x = 0.18;
  hat.parent = view.root;
  const hatMat = new StandardMaterial(`star-hat-mat-${view.root.name}`, scene);
  hatMat.emissiveColor = colorOf(0xfacc15).scale(1.05);
  hatMat.diffuseColor = colorOf(0xfacc15);
  hatMat.disableLighting = true;
  hat.material = hatMat;
  view.hat = hat;
}

/**
 * The Star Hat's real GLB from the package manifest. The manifest URL is relative to the package root
 * (`client/assets/star-hat.glb`), while the entry is `client/index.html`, so resolve one level up.
 */
async function attachStarHat(view: {
  root: TransformNode;
  hat: TransformNode | null;
}): Promise<void> {
  if (view.hat) return;
  const asset = STAR_HAT[0]?.asset;
  if (!asset) {
    attachFallbackStarHat(view);
    return;
  }
  const root = new TransformNode(`star-hat-root-${view.root.name}`, scene);
  root.parent = view.root;
  root.position.y = 2.23;
  root.scaling.setAll(asset.scale ?? 1);
  view.hat = root;
  try {
    const url = new URL(`../${asset.url}`, window.location.href).toString();
    const result = await ImportMeshAsync(url, scene);
    for (const mesh of result.meshes) {
      if (!mesh.parent) mesh.parent = root;
      mesh.isPickable = false;
    }
  } catch {
    root.dispose(false, true);
    view.hat = null;
    attachFallbackStarHat(view);
  }
}

function makePlayer(
  id: string,
  colorIndex: number,
  local: boolean,
): { root: TransformNode; ring: Mesh | null; hat: TransformNode | null } {
  const root = new TransformNode(`player-${id}`, scene);
  const tone = colorOf(colorIndex);
  const bodyMat = new StandardMaterial(`player-body-${id}`, scene);
  bodyMat.diffuseColor = tone;
  bodyMat.emissiveColor = tone.scale(0.32);
  bodyMat.specularColor = new Color3(0.35, 0.35, 0.4);
  const body = MeshBuilder.CreateCapsule(
    `player-body-mesh-${id}`,
    { height: 1.75, radius: 0.42, tessellation: 16, subdivisions: 3 },
    scene,
  );
  body.position.y = 0.92;
  body.parent = root;
  body.material = bodyMat;
  const headMat = new StandardMaterial(`player-head-${id}`, scene);
  headMat.diffuseColor = tone;
  headMat.emissiveColor = tone.scale(0.55);
  const head = MeshBuilder.CreateSphere(
    `player-head-mesh-${id}`,
    { diameter: 0.62, segments: 16 },
    scene,
  );
  head.position.y = 1.88;
  head.parent = root;
  head.material = headMat;
  let localRing: Mesh | null = null;
  if (local) {
    localRing = MeshBuilder.CreateTorus(
      `local-ring-${id}`,
      { diameter: 1.35, thickness: 0.075, tessellation: 40 },
      scene,
    );
    localRing.position.y = 0.08;
    localRing.parent = root;
    const ringMat = new StandardMaterial(`local-ring-mat-${id}`, scene);
    ringMat.emissiveColor = colorOf(0x5eead4).scale(1.1);
    ringMat.disableLighting = true;
    localRing.material = ringMat;
  }
  return { root, ring: localRing, hat: null };
}

function makeOrb(
  id: string,
  hue: number,
): { mesh: Mesh; phase: number; material: StandardMaterial } {
  const mesh = MeshBuilder.CreateSphere(
    `orb-${id}`,
    { diameter: ORB_RADIUS * 1.15, segments: 18 },
    scene,
  );
  const material = new StandardMaterial(`orb-mat-${id}`, scene);
  const tone = colorOf(hue);
  material.diffuseColor = tone;
  material.emissiveColor = tone.scale(0.95);
  material.specularColor = new Color3(0.6, 0.6, 0.7);
  mesh.material = material;
  mesh.position.y = 0.8;
  return { mesh, phase: Math.random() * Math.PI * 2, material };
}

let match: MatchConnection | null = null;
let localId = "";
let players: PlayerSnapshot[] = [];
let orbs: OrbSnapshot[] = [];

function syncState(): void {
  if (!match) return;
  const state = match.room.state as
    | {
        players?: {
          forEach: (
            cb: (
              player: {
                name: string;
                x: number;
                z: number;
                score: number;
                color: number;
              },
              id: string,
            ) => void,
          ) => void;
        };
        orbs?: {
          forEach: (
            cb: (orb: {
              id: string;
              x: number;
              z: number;
              hue: number;
            }) => void,
          ) => void;
        };
      }
    | undefined;
  if (!state?.players) return;

  const nextPlayers: PlayerSnapshot[] = [];
  const seenPlayers = new Set<string>();
  state.players.forEach((player, id) => {
    seenPlayers.add(id);
    nextPlayers.push({
      id,
      name: player.name,
      x: player.x,
      z: player.z,
      score: player.score,
      color: player.color,
    });
    let view = playerViews.get(id);
    if (!view) {
      view = makePlayer(id, player.color, id === localId);
      playerViews.set(id, view);
    }
    if (id === localId && wearsStarHat) void attachStarHat(view);
    view.root.position.set(player.x, 0, player.z);
  });
  for (const [id, view] of playerViews) {
    if (!seenPlayers.has(id)) {
      view.root.dispose(false, true);
      playerViews.delete(id);
    }
  }

  const nextOrbs: OrbSnapshot[] = [];
  const seenOrbs = new Set<string>();
  state.orbs?.forEach((orb) => {
    seenOrbs.add(orb.id);
    nextOrbs.push({ id: orb.id, x: orb.x, z: orb.z, hue: orb.hue });
    if (!orbViews.has(orb.id)) orbViews.set(orb.id, makeOrb(orb.id, orb.hue));
    const view = orbViews.get(orb.id);
    if (view) {
      view.mesh.position.x = orb.x;
      view.mesh.position.z = orb.z;
    }
  });
  for (const [id, view] of orbViews) {
    if (!seenOrbs.has(id)) {
      view.mesh.dispose(false, true);
      view.material.dispose();
      orbViews.delete(id);
    }
  }

  players = nextPlayers;
  orbs = nextOrbs;
  renderHud();
}

function renderHud(): void {
  const me = players.find((p) => p.id === localId);
  scoreEl.textContent = me ? `${me.score} orbs` : "";
  leaderboardEl.replaceChildren(
    ...[...players]
      .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
      .map((player) => {
        const row = document.createElement("li");
        if (player.id === localId) row.className = "you";
        const name = document.createElement("span");
        name.className = "name";
        name.textContent =
          player.name + (player.id === localId ? " (you)" : "");
        const score = document.createElement("span");
        score.textContent = String(player.score);
        row.append(name, score);
        return row;
      }),
  );
  hintEl.textContent =
    players.length <= 1
      ? "Waiting for others — share the invite link from the Room."
      : "";
}

const keys = new Set<string>();
const MOVE_KEYS = new Set([
  "KeyW",
  "KeyA",
  "KeyS",
  "KeyD",
  "ArrowUp",
  "ArrowLeft",
  "ArrowDown",
  "ArrowRight",
]);
window.addEventListener("keydown", (event) => {
  if (MOVE_KEYS.has(event.code)) {
    keys.add(event.code);
    event.preventDefault();
  }
});
window.addEventListener("keyup", (event) => keys.delete(event.code));
window.addEventListener("blur", () => keys.clear());

function axis(minus: string, plus: string): number {
  return (keys.has(plus) ? 1 : 0) - (keys.has(minus) ? 1 : 0);
}

let lastSent = 0;
let lastVector = "0,0";
function sendMovement(now: number): void {
  if (!match) return;
  const forwardInput = axis("KeyS", "KeyW") + axis("ArrowDown", "ArrowUp");
  const rightInput = axis("KeyA", "KeyD") + axis("ArrowLeft", "ArrowRight");
  let vx = 0;
  let vz = 0;
  if (forwardInput !== 0 || rightInput !== 0) {
    const length = Math.hypot(forwardInput, rightInput);
    // Project the camera's look direction onto the floor; this avoids needing Babylon's picking/Ray side effects.
    const forward = camera.target.subtract(camera.position);
    forward.y = 0;
    forward.normalize();
    const right = Vector3.Cross(Vector3.Up(), forward).normalize();
    vx = (forward.x * forwardInput + right.x * rightInput) / length;
    vz = (forward.z * forwardInput + right.z * rightInput) / length;
  }
  const vector = `${vx.toFixed(3)},${vz.toFixed(3)}`;
  if (now - lastSent < 45 && vector === lastVector) return;
  if (vector !== lastVector || now - lastSent > 250) {
    match.send("move", { x: vx, z: vz });
    lastSent = now;
    lastVector = vector;
  }
}

let elapsed = 0;
let lastFrame = performance.now();
engine.runRenderLoop(() => {
  const now = performance.now();
  const delta = Math.min((now - lastFrame) / 1000, 0.1);
  lastFrame = now;
  elapsed += delta;
  sendMovement(now);

  for (const [id, view] of orbViews) {
    const base = orbs.find((orb) => orb.id === id);
    view.mesh.position.y = 0.72 + Math.sin(elapsed * 2.1 + view.phase) * 0.14;
    view.mesh.rotation.y += delta * 0.8;
    if (base) {
      view.mesh.position.x = base.x;
      view.mesh.position.z = base.z;
    }
  }

  const localView = playerViews.get(localId);
  if (localView) {
    const target = new Vector3(
      localView.root.position.x,
      0.85,
      localView.root.position.z,
    );
    camera.setTarget(
      Vector3.Lerp(camera.target, target, Math.min(1, delta * 6)),
    );
  }
  scene.render();
});

window.addEventListener("resize", () => engine.resize());

/**
 * Ask the trusted host to check ownership: the player's wallet signs an ItemEntitlement proof, the host verifies it
 * (ERC-1271 for smart accounts) and reads the ERC-1155 balance. Returns null when this is not a match frame, true only
 * when the host confirms the item, and false when a proof was required but refused/unavailable.
 */
async function hostVerifiesStarHat(): Promise<boolean | null> {
  const params = new URLSearchParams(window.location.search);
  const endpoint = params.get("creatonMatchEndpoint");
  const ticket = params.get("creatonMatchTicket");
  if (!endpoint || !ticket) return null;
  const proof = await readItemEntitlement({ skus: ["star-hat"] });
  if (!proof) return false;
  try {
    const response = await fetch(
      `${endpoint.replace(/\/+$/, "")}/__host/items/check`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ticket,
          owner: proof.owner,
          skus: ["star-hat"],
          deadline: proof.deadline,
          signature: proof.signature,
        }),
      },
    );
    if (!response.ok) return false;
    const body = (await response.json()) as {
      items?: Array<{ sku?: unknown; owned?: unknown }>;
    };
    return Boolean(
      body.items?.some((item) => item.sku === "star-hat" && item.owned === true),
    );
  } catch {
    return false;
  }
}

/** If the frame has item settings and the player owns `star-hat`, put the real GLB on their avatar. */
async function wearOwnedStarHat(connection: MatchConnection): Promise<void> {
  const settings = readItemSettings();
  if (!settings) return;
  try {
    const owner = await readItemOwner();
    if (!owner) return;
    const server = await hostVerifiesStarHat();
    if (server === false) return;
    if (server === null) {
      // Direct play outside a match has no host to ask; keep the local read for the single-player preview.
      const owned = await ownedItems({ ...settings, owner, items: STAR_HAT });
      if (!owned.some((item) => item.sku === "star-hat")) return;
    }
    wearsStarHat = true;
    const view = playerViews.get(connection.sessionId);
    if (view) await attachStarHat(view);
  } catch {
    // A cosmetic check that fails never stops the game; the player simply plays without the hat.
  }
}

async function start(): Promise<void> {
  setStatus("Connecting to the match…");
  try {
    const connection = await connectMatch();
    match = connection;
    localId = connection.sessionId;
    connection.onStateChange(() => syncState());
    connection.room.onError((code, message) => {
      setStatus(
        `The match hit an error (${code}): ${message ?? "try again"}.`,
        true,
      );
    });
    connection.room.onLeave(() => {
      setStatus(
        "Disconnected from the match. Reopen the room to rejoin.",
        true,
      );
    });
    setStatus("Connected — move with WASD");
    syncState();
    void wearOwnedStarHat(connection);
  } catch (error) {
    setStatus(
      error instanceof Error ? error.message : "Could not join the match.",
      true,
    );
  }
}

void start();

// A tiny handle for the starter's smoke test and for poking at state in devtools; not used by the game.
declare global {
  interface Window {
    __orbCollect?: { get match(): MatchConnection | null };
  }
}
window.__orbCollect = {
  get match() {
    return match;
  },
};
