/**
 * Forge game client — one bundle for every generated game. The per-game config (spec + gameKey) is injected by
 * `client/config.js`, and the client joins the trusted generic room: either the forge's own Colyseus endpoint
 * (joinOrCreate by gameKey) or a Play match host when `creatonMatchEndpoint/Room/Ticket` are in the URL.
 *
 * Everything rendered here is driven by the authoritative room state; the client only sends a movement direction.
 */
import { Client as ColyseusClient } from "@colyseus/sdk";
import {
  BoxGeometry,
  CanvasTexture,
  CapsuleGeometry,
  Color,
  ConeGeometry,
  DirectionalLight,
  Fog,
  GridHelper,
  Group,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  TorusGeometry,
  WebGLRenderer,
} from "three";

interface ForgeSpec {
  version: number;
  archetype: "collect" | "tag";
  name: string;
  goal: string;
  arenaSize: number;
  objectCount: number;
  speed: number;
  colors: { background: string; accent: string; objects: string[] };
  maxPlayers: number;
  tickRate: number;
  duration: number;
}

interface ForgeGameConfig {
  spec: ForgeSpec;
  gameKey: string;
}

interface PlayerSnapshot {
  id: string;
  name: string;
  x: number;
  z: number;
  score: number;
  color: number;
  it: boolean;
}

interface OrbSnapshot {
  id: string;
  x: number;
  z: number;
  hue: number;
}

interface RawPlayer {
  name: string;
  x: number;
  z: number;
  score: number;
  color: number;
  it: boolean;
}

interface RawOrb {
  id: string;
  x: number;
  z: number;
  hue: number;
}

interface RoomStateLike {
  players: {
    forEach: (cb: (player: RawPlayer, id: string) => void) => void;
  };
  orbs: {
    forEach: (cb: (orb: RawOrb) => void) => void;
  };
  timeLeft: number;
  phase: number;
  winner: string;
}

interface RoomLike {
  sessionId: string;
  state: RoomStateLike;
  onStateChange: (cb: (state: RoomStateLike) => void) => unknown;
  onError: (cb: (code: number, message?: string) => void) => unknown;
  onLeave: (cb: (code?: number) => void) => unknown;
  send: (type: string, message?: unknown) => void;
}

interface PlayerView {
  group: Group;
  bodyMaterial: MeshStandardMaterial;
  headMaterial: MeshStandardMaterial;
  itMarker: Mesh;
  label: Sprite;
  labelText: string;
}

interface OrbView {
  mesh: Mesh;
  phase: number;
  hue: number;
}

declare global {
  interface Window {
    __FORGE_GAME__?: ForgeGameConfig;
    __forgeGame?: {
      readonly room: RoomLike | null;
      readonly state: RoomStateLike | null;
      readonly spec: ForgeSpec;
      readonly sessionId: string;
    };
  }
}

function byId<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`missing #${id}`);
  return element as T;
}

const canvas = byId<HTMLCanvasElement>("scene");
const statusEl = byId<HTMLDivElement>("status");
const timerEl = byId<HTMLDivElement>("timer");
const roleEl = byId<HTMLDivElement>("role");
const scoreEl = byId<HTMLDivElement>("score");
const leaderboardEl = byId<HTMLOListElement>("leaderboard");
const goalEl = byId<HTMLDivElement>("goal");
const nameEl = byId<HTMLSpanElement>("game-name");
const modeEl = byId<HTMLElement>("game-mode");
const brandDot = byId<HTMLSpanElement>("brand-dot");

function setStatus(text: string, error = false): void {
  statusEl.textContent = text;
  statusEl.classList.toggle("error", error);
}

function cleanName(value: string | null): string {
  if (!value) return "";
  let cleaned = "";
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (code >= 0x20 && code !== 0x7f) cleaned += char;
  }
  return cleaned.replace(/\s+/g, " ").trim().slice(0, 24);
}

const config = window.__FORGE_GAME__;
if (!config || !config.spec) {
  setStatus("This game is missing its configuration.", true);
  throw new Error("window.__FORGE_GAME__ is missing");
}
const spec = config.spec;
const gameKey = config.gameKey;
const palette = spec.colors.objects;
const accent = new Color(spec.colors.accent);
const background = new Color(spec.colors.background);

document.documentElement.style.setProperty("--accent", spec.colors.accent);
document.documentElement.style.setProperty("--bg", spec.colors.background);
brandDot.style.background = spec.colors.accent;
nameEl.textContent = spec.name;
modeEl.textContent = spec.archetype === "tag" ? "Tag" : "Collect";
goalEl.textContent = spec.goal;
document.title = `${spec.name} — Creaton`;

const renderer = new WebGLRenderer({
  canvas,
  antialias: true,
  powerPreference: "high-performance",
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight, false);

const scene = new Scene();
scene.background = background;
scene.fog = new Fog(background, spec.arenaSize * 1.4, spec.arenaSize * 3.4);

const camera = new PerspectiveCamera(
  50,
  window.innerWidth / Math.max(1, window.innerHeight),
  0.1,
  400,
);
camera.position.set(0, spec.arenaSize * 0.82, spec.arenaSize * 0.92);
camera.lookAt(0, 0, 0);

const hemisphere = new HemisphereLight(0xffffff, 0x1a2438, 0.95);
scene.add(hemisphere);
const sun = new DirectionalLight(0xffffff, 1.25);
sun.position.set(
  spec.arenaSize * 0.5,
  spec.arenaSize * 1.4,
  spec.arenaSize * 0.8,
);
scene.add(sun);

const half = spec.arenaSize / 2;
const groundMaterial = new MeshStandardMaterial({
  color: background.clone().lerp(new Color("#ffffff"), 0.07),
  roughness: 0.95,
  metalness: 0.05,
});
const ground = new Mesh(
  new PlaneGeometry(spec.arenaSize + 2, spec.arenaSize + 2),
  groundMaterial,
);
ground.rotation.x = -Math.PI / 2;
scene.add(ground);

const grid = new GridHelper(
  spec.arenaSize,
  Math.max(4, Math.round(spec.arenaSize / 2)),
  accent,
  accent,
);
const gridMaterial = Array.isArray(grid.material)
  ? grid.material[0]
  : grid.material;
if (gridMaterial) {
  gridMaterial.transparent = true;
  gridMaterial.opacity = 0.18;
}
grid.position.y = 0.02;
scene.add(grid);

const edgeMaterial = new MeshStandardMaterial({
  color: accent,
  emissive: accent,
  emissiveIntensity: 0.75,
  roughness: 0.4,
});
const edgeX = new BoxGeometry(spec.arenaSize + 0.6, 0.5, 0.16);
const edgeZ = new BoxGeometry(0.16, 0.5, spec.arenaSize + 0.6);
const north = new Mesh(edgeX, edgeMaterial);
north.position.set(0, 0.25, -half - 0.2);
const south = new Mesh(edgeX, edgeMaterial);
south.position.set(0, 0.25, half + 0.2);
const west = new Mesh(edgeZ, edgeMaterial);
west.position.set(-half - 0.2, 0.25, 0);
const east = new Mesh(edgeZ, edgeMaterial);
east.position.set(half + 0.2, 0.25, 0);
scene.add(north, south, west, east);

const orbGeometry = new SphereGeometry(0.36, 16, 12);
const orbMaterials = palette.map((hex) => {
  const color = new Color(hex);
  return new MeshStandardMaterial({
    color,
    emissive: color,
    emissiveIntensity: 0.95,
    roughness: 0.25,
    metalness: 0.1,
  });
});
const firstOrbMaterial = orbMaterials[0] ?? new MeshStandardMaterial();
const playerMaterials = palette.map((hex) => {
  const color = new Color(hex);
  return {
    body: new MeshStandardMaterial({
      color,
      emissive: color,
      emissiveIntensity: 0.35,
      roughness: 0.55,
    }),
    head: new MeshStandardMaterial({
      color,
      emissive: color,
      emissiveIntensity: 0.55,
      roughness: 0.5,
    }),
  };
});
const bodyGeometry = new CapsuleGeometry(0.38, 0.9, 6, 12);
const headGeometry = new SphereGeometry(0.28, 16, 12);
const ringGeometry = new TorusGeometry(0.72, 0.06, 8, 32);
const itGeometry = new ConeGeometry(0.28, 0.55, 16);
const ringMaterial = new MeshStandardMaterial({
  color: accent,
  emissive: accent,
  emissiveIntensity: 1,
  roughness: 0.4,
});
const itMaterial = new MeshStandardMaterial({
  color: 0xf97316,
  emissive: 0xf97316,
  emissiveIntensity: 1.1,
  roughness: 0.4,
});

function materialAt(index: number): {
  body: MeshStandardMaterial;
  head: MeshStandardMaterial;
} {
  const material = playerMaterials[index % playerMaterials.length];
  return material ?? { body: groundMaterial, head: groundMaterial };
}

function makeLabel(text: string): Sprite {
  const labelCanvas = document.createElement("canvas");
  labelCanvas.width = 256;
  labelCanvas.height = 64;
  const context = labelCanvas.getContext("2d");
  if (context) {
    context.clearRect(0, 0, 256, 64);
    context.font = "600 34px ui-sans-serif, system-ui, sans-serif";
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.lineWidth = 8;
    context.strokeStyle = "rgba(4, 10, 20, 0.85)";
    context.strokeText(text, 128, 34);
    context.fillStyle = "#f8fafc";
    context.fillText(text, 128, 34);
  }
  const texture = new CanvasTexture(labelCanvas);
  const sprite = new Sprite(
    new SpriteMaterial({
      map: texture,
      transparent: true,
      depthWrite: false,
    }),
  );
  sprite.scale.set(2.6, 0.65, 1);
  sprite.position.y = 2.6;
  return sprite;
}

const playerViews = new Map<string, PlayerView>();
const orbViews = new Map<string, OrbView>();
let room: RoomLike | null = null;
let localId = "";
let players: PlayerSnapshot[] = [];
let orbs: OrbSnapshot[] = [];

function makePlayerView(id: string, player: PlayerSnapshot): PlayerView {
  const material = materialAt(player.color);
  const group = new Group();
  group.name = `player-${id}`;
  const body = new Mesh(bodyGeometry, material.body);
  body.position.y = 0.92;
  const head = new Mesh(headGeometry, material.head);
  head.position.y = 1.88;
  const label = makeLabel(player.name);
  group.add(body, head, label);
  if (id === localId) {
    const ring = new Mesh(ringGeometry, ringMaterial);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.06;
    group.add(ring);
  }
  const itMarker = new Mesh(itGeometry, itMaterial);
  itMarker.position.y = 2.95;
  itMarker.rotation.x = Math.PI;
  itMarker.visible = player.it;
  group.add(itMarker);
  scene.add(group);
  return {
    group,
    bodyMaterial: material.body,
    headMaterial: material.head,
    itMarker,
    label,
    labelText: player.name,
  };
}

function syncState(): void {
  if (!room) return;
  const state = room.state;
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
      it: Boolean(player.it),
    });
    let view = playerViews.get(id);
    if (!view) {
      view = makePlayerView(
        id,
        nextPlayers[nextPlayers.length - 1] as PlayerSnapshot,
      );
      playerViews.set(id, view);
    }
    view.group.position.set(player.x, 0, player.z);
    view.itMarker.visible = Boolean(player.it);
    if (view.labelText !== player.name) {
      view.group.remove(view.label);
      view.label = makeLabel(player.name);
      view.labelText = player.name;
      view.group.add(view.label);
    }
  });
  for (const [id, view] of playerViews) {
    if (seenPlayers.has(id)) continue;
    scene.remove(view.group);
    view.label.material.map?.dispose();
    view.label.material.dispose();
    playerViews.delete(id);
  }

  const nextOrbs: OrbSnapshot[] = [];
  const seenOrbs = new Set<string>();
  state.orbs?.forEach((orb) => {
    seenOrbs.add(orb.id);
    nextOrbs.push({ id: orb.id, x: orb.x, z: orb.z, hue: orb.hue });
    let view = orbViews.get(orb.id);
    if (!view) {
      const mesh = new Mesh(orbGeometry, firstOrbMaterial);
      mesh.position.set(orb.x, 0.85, orb.z);
      scene.add(mesh);
      view = { mesh, phase: Math.random() * Math.PI * 2, hue: orb.hue };
      orbViews.set(orb.id, view);
    }
    view.mesh.position.x = orb.x;
    view.mesh.position.z = orb.z;
    if (view.hue !== orb.hue) {
      view.hue = orb.hue;
      view.mesh.material =
        orbMaterials[orb.hue % orbMaterials.length] ?? firstOrbMaterial;
    }
  });
  for (const [id, view] of orbViews) {
    if (seenOrbs.has(id)) continue;
    scene.remove(view.mesh);
    orbViews.delete(id);
  }

  players = nextPlayers;
  orbs = nextOrbs;
  renderHud(state);
}

function renderHud(state: RoomStateLike): void {
  const me = players.find((player) => player.id === localId);
  const itPlayer = players.find((player) => player.it);
  const seconds = Math.max(0, Math.ceil(state.timeLeft));
  if (state.phase === 1) {
    timerEl.textContent = "Round over";
    roleEl.textContent = state.winner
      ? `${state.winner} wins! Next round starts soon…`
      : "Next round starts soon…";
  } else {
    timerEl.textContent = `${seconds}s`;
    if (spec.archetype === "tag") {
      roleEl.textContent = me?.it
        ? "You are IT — tag someone!"
        : itPlayer
          ? `${itPlayer.name} is IT — run!`
          : "Waiting for the glow…";
    } else {
      roleEl.textContent = me
        ? `You have ${me.score} ${me.score === 1 ? "point" : "points"}`
        : "Waiting for your player…";
    }
  }
  scoreEl.textContent = me
    ? `${me.score} ${me.score === 1 ? "point" : "points"} · ${players.length}/${spec.maxPlayers} players`
    : `${players.length}/${spec.maxPlayers} players`;
  leaderboardEl.replaceChildren(
    ...[...players]
      .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
      .map((player) => {
        const row = document.createElement("li");
        if (player.id === localId) row.className = "you";
        const name = document.createElement("span");
        name.className = "name";
        const suffix = player.id === localId ? " (you)" : "";
        const itSuffix = spec.archetype === "tag" && player.it ? " · IT" : "";
        name.textContent = `${player.name}${suffix}${itSuffix}`;
        const score = document.createElement("span");
        score.className = "score";
        score.textContent = String(player.score);
        row.append(name, score);
        return row;
      }),
  );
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
  if (!room) return;
  // The camera sits on +z looking at the origin: W/up is -z (up-screen), S/down is +z.
  const vertical = axis("KeyW", "KeyS") + axis("ArrowUp", "ArrowDown");
  const right = axis("KeyA", "KeyD") + axis("ArrowLeft", "ArrowRight");
  let x = 0;
  let z = 0;
  if (vertical !== 0 || right !== 0) {
    const length = Math.hypot(right, vertical);
    x = right / length;
    z = vertical / length;
  }
  const vector = `${x.toFixed(3)},${z.toFixed(3)}`;
  if (now - lastSent < 45 && vector === lastVector) return;
  if (vector !== lastVector || now - lastSent > 250) {
    room.send("move", { x, z });
    lastSent = now;
    lastVector = vector;
  }
}

let elapsed = 0;
let lastFrame = performance.now();
function frame(now: number): void {
  const delta = Math.min((now - lastFrame) / 1000, 0.1);
  lastFrame = now;
  elapsed += delta;
  sendMovement(now);
  for (const [id, view] of orbViews) {
    const orb = orbs.find((candidate) => candidate.id === id);
    view.mesh.position.y = 0.85 + Math.sin(elapsed * 2.1 + view.phase) * 0.14;
    view.mesh.rotation.y += delta * 0.9;
    if (orb) {
      view.mesh.position.x = orb.x;
      view.mesh.position.z = orb.z;
    }
  }
  const localView = playerViews.get(localId);
  if (localView) {
    localView.group.rotation.y = Math.sin(elapsed * 1.6) * 0.04;
  }
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

window.addEventListener("resize", () => {
  camera.aspect = window.innerWidth / Math.max(1, window.innerHeight);
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight, false);
});

function validEndpoint(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      (url.protocol === "http:" || url.protocol === "https:") &&
      !url.username &&
      !url.password &&
      !url.hash
    );
  } catch {
    return false;
  }
}

async function connect(): Promise<RoomLike> {
  const params = new URLSearchParams(window.location.search);
  const name =
    cleanName(params.get("name")) ||
    `Player ${100 + Math.floor(Math.random() * 900)}`;
  const endpoint = params.get("creatonMatchEndpoint")?.trim() ?? "";
  const roomId = params.get("creatonMatchRoom")?.trim() ?? "";
  const ticket = params.get("creatonMatchTicket")?.trim() ?? "";
  if (endpoint && roomId && ticket) {
    if (!validEndpoint(endpoint)) throw new Error("The match link is invalid.");
    const client = new ColyseusClient(endpoint.replace(/\/+$/, ""));
    client.http.authToken = ticket;
    return (await client.joinById(roomId, { name })) as unknown as RoomLike;
  }
  const client = new ColyseusClient(window.location.origin);
  return (await client.joinOrCreate("forge", {
    gameKey,
    name,
  })) as unknown as RoomLike;
}

async function start(): Promise<void> {
  setStatus("Connecting to the match…");
  try {
    room = await connect();
    localId = room.sessionId;
    room.onStateChange(() => syncState());
    room.onError((code, message) => {
      setStatus(
        `The match hit an error (${code}): ${message ?? "try again"}.`,
        true,
      );
    });
    room.onLeave(() => {
      setStatus(
        "Disconnected from the match. Reopen the page to rejoin.",
        true,
      );
    });
    setStatus("Connected — WASD / arrows to move");
    syncState();
  } catch (error) {
    setStatus(
      error instanceof Error ? error.message : "Could not join the match.",
      true,
    );
  }
}

window.__forgeGame = {
  get room() {
    return room;
  },
  get state() {
    return room?.state ?? null;
  },
  spec,
  get sessionId() {
    return room?.sessionId ?? "";
  },
};

requestAnimationFrame(frame);
void start();
