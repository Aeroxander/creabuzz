import {
  WorldConnection,
  discoverWorlds,
  type BaseWorldInfo,
} from "@creaton/game-client";
import { Hud, type ConnectionState } from "./hud";
import { resolveIdentity, type DevIdentity } from "./identity";
import {
  clampToBounds,
  describeFailure,
  describePromptFailure,
  distance2d,
  hubWorldInfoFromEntry,
  isRecord,
  normalizeYaw,
  parseCommandResult,
  parseInterest,
  parseWorldEvent,
  portalOutcome,
  promptOutcome,
  rollbackOutcome,
  type HubChatMessage,
  type HubCommandResult,
  type HubHistoryEntry,
  type HubInterest,
  type HubPlayerView,
  type HubPortal,
  type HubPortalSummary,
  type HubProp,
  type HubWorldInfo,
} from "./protocol";
import { HubScene } from "./scene";
import "./styles.css";

/**
 * hubweb entry point: resolve the dev identity, verify and join the host's hub
 * world through `@creaton/game-client`, and wire the Three.js scene and HUD to
 * host interest, events and command results.
 */

const DEFAULT_HOST = "http://127.0.0.1:4200";
const MOVE_SPEED = 6;
const MOVE_INTERVAL_MS = 100;
const PORTAL_RADIUS = 3.4;
const COMMAND_TIMEOUT_MS = 10_000;
const MOVEMENT_CODES = new Set([
  "KeyW",
  "KeyA",
  "KeyS",
  "KeyD",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
]);
const SNAP_DRIFT = 4;

interface HubWorld extends BaseWorldInfo {
  spawn?: unknown;
  bounds?: unknown;
  props?: unknown;
  portals?: unknown;
  revision?: unknown;
  propKinds?: unknown;
}

interface PendingCommand {
  type: string;
  timer: number;
  resolve: (result: HubCommandResult) => void;
}

interface LastPrompt {
  ok: boolean;
  text: string;
  revision?: number;
  ops?: number;
  reason?: string;
  message?: string;
}

interface LastPortal {
  ok: boolean;
  portalId: string;
  label?: string;
  gameName?: string;
  url?: string;
  reason?: string;
  message?: string;
}

const params = new URLSearchParams(window.location.search);

function normalizeHost(raw: string | null): string {
  const value = (raw ?? "").trim().replace(/\/+$/, "");
  if (value.length === 0) return DEFAULT_HOST;
  return /^https?:\/\//i.test(value) ? value : `http://${value}`;
}

const hostUrl = normalizeHost(params.get("host"));
const requestedWorldId = params.get("world")?.trim() || null;

const canvas = document.getElementById("scene");
const hudRoot = document.getElementById("hud");
if (
  !(canvas instanceof HTMLCanvasElement) ||
  !(hudRoot instanceof HTMLElement)
) {
  throw new Error(
    "hubweb: index.html must provide #scene canvas and #hud container",
  );
}

const scene = new HubScene(canvas);
const keys = new Set<string>();
let lastFrameAt = performance.now();

const state = {
  identity: null as DevIdentity | null,
  connection: "connecting" as ConnectionState,
  error: null as string | null,
  worldId: requestedWorldId ?? "commons",
  worldName: "The Commons",
  serverId: null as string | null,
  worldInfo: null as HubWorldInfo | null,
  interest: null as HubInterest | null,
  revision: 0,
  props: [] as HubProp[],
  portals: [] as HubPortal[],
  players: [] as HubPlayerView[],
  history: [] as HubHistoryEntry[],
  nearbyPortalId: null as string | null,
  lastPrompt: null as LastPrompt | null,
  lastPortal: null as LastPortal | null,
};

let connection: WorldConnection | null = null;
let portalBusy = false;
let nearbyPortalId: string | null = null;
let lastMoveSentAt = 0;
let moveWasActive = false;
let ownChatPending: { text: string; timer: number } | null = null;
let lastOwnEchoText = "";
let lastOwnEchoAt = 0;
const pending = new Map<string, PendingCommand>();

function isHubWorld(world: HubWorld): boolean {
  return (
    world.kind === "hub" ||
    Array.isArray((world as { props?: unknown }).props) ||
    Array.isArray((world as { portals?: unknown }).portals)
  );
}

function pickWorld(
  hubs: HubWorld[],
  requested: string | null,
): HubWorld | null {
  if (requested !== null) {
    const match = hubs.find((world) => world.worldId === requested);
    if (match) return match;
  }
  return hubs.find((world) => world.worldId === "commons") ?? hubs[0] ?? null;
}

function manifestServerId(world: HubWorld): string | null {
  if (!isRecord(world.manifest)) return null;
  return typeof world.manifest.serverId === "string" &&
    world.manifest.serverId.length > 0
    ? world.manifest.serverId
    : null;
}

const hud = new Hud(hudRoot, {
  onSubmitPrompt: (text) => {
    void handleSubmitPrompt(text);
  },
  onChat: (text) => {
    void handleChat(text);
  },
  onRollback: (revision) => {
    void handleRollback(revision);
  },
  onEnterPortal: (portalId, source) => {
    handleEnterPortalById(portalId, source);
  },
  onCloseOverlay: () => {
    hud.closePortalOverlay();
    keys.clear();
  },
  onRetry: () => {
    if (!state.identity) {
      window.location.reload();
      return;
    }
    void connect();
  },
  onReconnect: () => {
    if (!state.identity) {
      window.location.reload();
      return;
    }
    void connect();
  },
});

function resolvePendingAll(error: string): void {
  for (const [id, entry] of [...pending]) {
    window.clearTimeout(entry.timer);
    pending.delete(id);
    entry.resolve({ ok: false, error, raw: { ok: false, error } });
  }
}

async function sendCommand(
  type: string,
  payload: Record<string, unknown>,
): Promise<HubCommandResult> {
  const current = connection;
  if (!current || state.connection !== "connected") {
    return {
      ok: false,
      error: "Not connected to the hub yet.",
      raw: { ok: false, error: "not_connected" },
    };
  }
  let commandId: string;
  try {
    const sendPayload = payload as unknown as Parameters<
      WorldConnection["sendCommand"]
    >[1];
    commandId = current.sendCommand(type, sendPayload);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "The command could not be sent.";
    return { ok: false, error: message, raw: { ok: false, error: message } };
  }
  return new Promise<HubCommandResult>((resolve) => {
    const timer = window.setTimeout(() => {
      pending.delete(commandId);
      resolve({
        ok: false,
        error: "The host did not answer in time.",
        raw: { ok: false, error: "timeout" },
      });
    }, COMMAND_TIMEOUT_MS);
    pending.set(commandId, { resolve, timer, type });
  });
}

function handleCommandResult(raw: unknown): void {
  const result = parseCommandResult(raw);
  if (result.commandId) {
    const entry = pending.get(result.commandId);
    if (entry) {
      window.clearTimeout(entry.timer);
      pending.delete(result.commandId);
      entry.resolve(result);
      return;
    }
  }
  const oldest = pending.entries().next();
  if (!oldest.done) {
    const [id, entry] = oldest.value;
    window.clearTimeout(entry.timer);
    pending.delete(id);
    entry.resolve(result);
  }
}

function settleOwnChatEcho(chat: HubChatMessage): void {
  lastOwnEchoText = chat.text;
  lastOwnEchoAt = Date.now();
  if (ownChatPending && ownChatPending.text === chat.text) {
    window.clearTimeout(ownChatPending.timer);
    ownChatPending = null;
  }
}

function handleEvent(raw: unknown): void {
  const event = parseWorldEvent(raw);
  if (!event) return;
  if (event.type === "hub:chat") {
    const own = event.chat.from === state.identity?.pubkey;
    if (own) settleOwnChatEcho(event.chat);
    hud.appendChat(event.chat, own);
    return;
  }
  if (event.type === "hub:revision") {
    const revision = event.revision;
    if (revision.revision > state.revision) {
      state.revision = revision.revision;
      hud.setStats(state.revision, state.players.length + 1);
    }
    const detail = revision.prompt
      ? `“${revision.prompt}”`
      : revision.rollbackOf !== undefined
        ? `restored r${revision.rollbackOf}`
        : revision.opCount === 1
          ? "1 edit"
          : `${revision.opCount} edits`;
    hud.toast(
      `r${revision.revision} by ${revision.authorName}: ${detail}`,
      "info",
    );
  }
}

function handleInterest(raw: unknown): void {
  const interest = parseInterest(raw);
  if (!interest) return;
  const first = state.interest === null;
  state.interest = interest;
  state.revision = interest.revision;
  state.props = interest.props;
  state.players = interest.players;
  state.portals =
    interest.portals.length > 0 ? interest.portals : state.portals;
  state.history =
    interest.history.length > 0 ? interest.history : state.history;
  if (interest.worldId) state.worldId = interest.worldId;

  scene.setProps(interest.props);
  scene.setPortals(state.portals);
  scene.setRemotePlayers(interest.players);
  if (first) {
    scene.setLocalPosition(
      interest.self.x,
      interest.self.z,
      interest.self.yaw,
      true,
    );
  } else {
    const local = scene.getLocalPosition();
    if (
      distance2d(local.x, local.z, interest.self.x, interest.self.z) >
      SNAP_DRIFT
    ) {
      scene.setLocalPosition(
        interest.self.x,
        interest.self.z,
        interest.self.yaw,
      );
    }
  }

  hud.setStats(interest.revision, interest.players.length + 1);
  hud.setPortals(state.portals);
  hud.setHistory(
    state.history,
    interest.revision,
    state.identity?.pubkey ?? "",
  );

  if (state.connection !== "connected") {
    state.connection = "connected";
    state.error = null;
    hud.setConnection("connected");
    hud.setBanner(null);
    hud.hideBoot();
  }
}

function handleLeave(code: number, reason?: string): void {
  resolvePendingAll("Connection lost.");
  connection = null;
  state.connection = "disconnected";
  hud.setConnection("disconnected");
  hud.showPortalPrompt(null);
  nearbyPortalId = null;
  state.nearbyPortalId = null;
  keys.clear();
  const detail =
    reason && reason.length > 0
      ? ` (${reason})`
      : code
        ? ` (code ${code})`
        : "";
  state.error = `Connection lost${detail}.`;
  hud.setBanner(`Connection to the hub was lost${detail}.`, {
    label: "Reconnect",
    kind: "reconnect",
  });
  hud.toast("Connection lost.", "warn");
}

function cleanupConnection(): void {
  resolvePendingAll("Connection reset.");
  const current = connection;
  connection = null;
  if (current) void current.leave().catch(() => undefined);
  keys.clear();
}

async function connect(): Promise<void> {
  cleanupConnection();
  state.connection = "connecting";
  state.error = null;
  state.interest = null;
  state.history = [];
  state.players = [];
  state.revision = 0;
  state.lastPrompt = null;
  state.lastPortal = null;
  nearbyPortalId = null;
  state.nearbyPortalId = null;
  hud.setBanner(null);
  hud.setConnection("connecting");
  hud.setPromptResult("idle", "");
  hud.setHistoryBusy(false);
  hud.showPortalPrompt(null);
  const identity = state.identity;
  if (!identity) return;

  try {
    const discovered = await discoverWorlds<HubWorld>(hostUrl);
    const hubs = discovered.worlds.filter(isHubWorld);
    const world = pickWorld(hubs, requestedWorldId);
    if (!world) {
      const ignored =
        discovered.invalid.length > 0
          ? ` (ignored ${discovered.invalid.length} world(s) with invalid manifests)`
          : "";
      throw new Error(
        `This host has no hub world${ignored}. Start it with: pnpm --filter @creaton/world-rooms dev:hub`,
      );
    }
    const serverId = discovered.serverId ?? manifestServerId(world);
    if (!serverId)
      throw new Error(
        "The host did not identify itself in its signed manifest.",
      );
    if (!world.roomType)
      throw new Error("That world did not advertise a room to join.");

    state.worldId = world.worldId;
    state.worldName = world.name || "Hub";
    state.serverId = serverId;
    const info = hubWorldInfoFromEntry(world);
    state.worldInfo = info;
    state.revision = info.revision;
    state.props = info.props;
    state.portals = info.portals;
    scene.setBounds(info.bounds);
    scene.setProps(info.props);
    scene.setPortals(info.portals);
    scene.setLocalPosition(info.spawn.x, info.spawn.z, info.spawn.yaw, true);
    hud.setWorldName(state.worldName, hostUrl);
    hud.setPortals(info.portals);
    hud.setStats(info.revision, world.players ?? 0);
    hud.setHistory([], info.revision, identity.pubkey);

    const next = new WorldConnection({
      hostUrl,
      serverId,
      worldId: world.worldId,
      shardId: world.shardId,
      rulesetHash: world.rulesetHash,
      roomType: world.roomType,
      playerPubkey: identity.pubkey,
      playerName: identity.name,
      signer: identity.signer,
    });
    connection = next;
    next.onInterest((payload) => {
      if (connection === next) handleInterest(payload);
    });
    next.onEvent((event) => {
      if (connection === next) handleEvent(event);
    });
    next.onCommandResult((result) => {
      if (connection === next) handleCommandResult(result);
    });
    next.onLeave((code, reason) => {
      if (connection === next) handleLeave(code, reason);
    });
    await next.connect();
    if (connection !== next) return;
    state.connection = "connected";
    state.error = null;
    hud.setConnection("connected");
    hud.setBanner(null);
    hud.hideBoot();
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Could not reach the host.";
    state.connection = "error";
    state.error = message;
    hud.setConnection("error");
    hud.setBanner(`Could not join the hub at ${hostUrl}: ${message}`, {
      label: "Retry",
      kind: "retry",
    });
    hud.hideBoot();
    cleanupConnection();
  }
}

async function handleSubmitPrompt(rawText: string): Promise<void> {
  const text = rawText.trim();
  if (text.length === 0) {
    hud.setPromptResult(
      "error",
      "Type a prompt first, e.g. place bench at 4 -3",
    );
    return;
  }
  if (state.connection !== "connected") {
    hud.setPromptResult("error", "Not connected to the hub yet.");
    return;
  }
  hud.setPromptBusy(true);
  hud.setPromptResult("pending", "Applying prompt…");
  const result = await sendCommand("submitPrompt", { text });
  const outcome = promptOutcome(result);
  hud.setPromptBusy(false);
  if (outcome.ok) {
    const count = outcome.ops?.length ?? 0;
    const revision = outcome.revision ?? state.revision + 1;
    state.lastPrompt = {
      ok: true,
      text,
      revision,
      ...(outcome.ops === undefined ? {} : { ops: outcome.ops.length }),
    };
    hud.setPromptResult(
      "ok",
      count === 0
        ? `Revision r${revision} · world restored`
        : count === 1
          ? `Revision r${revision} · 1 edit applied`
          : `Revision r${revision} · ${count} edits applied`,
    );
    hud.clearPromptInput();
    hud.blurPromptInput();
  } else {
    state.lastPrompt = {
      ok: false,
      text,
      ...(outcome.reason === undefined ? {} : { reason: outcome.reason }),
      ...(outcome.message === undefined ? {} : { message: outcome.message }),
    };
    hud.setPromptResult("error", describePromptFailure(outcome));
  }
}

async function handleChat(rawText: string): Promise<void> {
  const text = rawText.trim();
  if (text.length === 0) return;
  const identity = state.identity;
  if (!identity) return;
  const result = await sendCommand("chat", { text });
  if (!result.ok) {
    const failure = describeFailure(
      { reason: result.code ?? result.reason, message: result.error },
      "The chat message was refused.",
    );
    hud.toast(`Chat failed: ${failure}`, "warn");
    return;
  }
  hud.clearChatInput();
  if (ownChatPending) {
    window.clearTimeout(ownChatPending.timer);
    ownChatPending = null;
  }
  const timer = window.setTimeout(() => {
    if (!ownChatPending || ownChatPending.text !== text) return;
    ownChatPending = null;
    if (lastOwnEchoText === text && Date.now() - lastOwnEchoAt < 2500) return;
    hud.appendChat(
      {
        from: identity.pubkey,
        name: identity.name,
        text,
        at: Math.floor(Date.now() / 1000),
      },
      true,
    );
  }, 700);
  ownChatPending = { text, timer };
}

async function handleRollback(toRevision: number): Promise<void> {
  if (state.connection !== "connected") {
    hud.toast("Not connected to the hub yet.", "warn");
    return;
  }
  hud.setHistoryBusy(true);
  const result = await sendCommand("rollback", { toRevision });
  hud.setHistoryBusy(false);
  const outcome = rollbackOutcome(result);
  if (outcome.ok) {
    hud.toast(
      outcome.revision !== undefined
        ? `Restored r${toRevision} as r${outcome.revision}`
        : `Restored r${toRevision}`,
      "good",
    );
  } else {
    hud.toast(
      `Rollback failed: ${describeFailure(outcome, "The host refused that rollback.")}`,
      "warn",
    );
  }
}

async function enterPortal(
  portal: { id: string },
  source: "panel" | "key",
): Promise<void> {
  if (portalBusy) return;
  if (state.connection !== "connected") {
    hud.toast("Not connected to the hub yet.", "warn");
    return;
  }
  portalBusy = true;
  const result = await sendCommand("enterPortal", { portalId: portal.id });
  portalBusy = false;
  const outcome = portalOutcome(result);
  if (!outcome.ok || !outcome.portal) {
    state.lastPortal = {
      ok: false,
      portalId: portal.id,
      ...(outcome.reason === undefined ? {} : { reason: outcome.reason }),
      ...(outcome.message === undefined ? {} : { message: outcome.message }),
    };
    hud.toast(
      `Portal refused: ${describeFailure(outcome, "That portal is not available.")}`,
      "warn",
    );
    return;
  }
  const resolved: HubPortalSummary = outcome.portal;
  state.lastPortal = {
    ok: true,
    portalId: resolved.id,
    label: resolved.label,
    gameName: resolved.target.gameName,
    url: resolved.target.url,
  };
  void source;
  keys.clear();
  hud.openPortalOverlay(resolved);
}

function handleEnterPortalById(
  portalId: string,
  source: "panel" | "key",
): void {
  const portal =
    state.portals.find((entry) => entry.id === portalId) ??
    hud.getPortalById(portalId);
  void enterPortal(portal ? { id: portal.id } : { id: portalId }, source);
}

function updateNearbyPortal(): void {
  const local = scene.getLocalPosition();
  let nearest: { portal: HubPortal; distance: number } | null = null;
  for (const portal of state.portals) {
    const distance = distance2d(local.x, local.z, portal.x, portal.z);
    if (
      distance <= PORTAL_RADIUS &&
      (nearest === null || distance < nearest.distance)
    ) {
      nearest = { portal, distance };
    }
  }
  const id = nearest?.portal.id ?? null;
  if (id !== nearbyPortalId) {
    nearbyPortalId = id;
    state.nearbyPortalId = id;
    hud.showPortalPrompt(nearest ? nearest.portal.label : null);
  }
}

function movementLoop(now: number): void {
  const dt = Math.min(0.05, Math.max(0.001, (now - lastFrameAt) / 1000));
  lastFrameAt = now;
  const blocked =
    hud.isTyping() || hud.isOverlayOpen() || state.connection !== "connected";
  let dx = 0;
  let dz = 0;
  if (!blocked) {
    if (keys.has("KeyW") || keys.has("ArrowUp")) dz -= 1;
    if (keys.has("KeyS") || keys.has("ArrowDown")) dz += 1;
    if (keys.has("KeyA") || keys.has("ArrowLeft")) dx -= 1;
    if (keys.has("KeyD") || keys.has("ArrowRight")) dx += 1;
  }
  const moving = dx !== 0 || dz !== 0;
  if (moving) {
    const length = Math.hypot(dx, dz);
    const step = MOVE_SPEED * dt;
    const local = scene.getLocalPosition();
    const bounds = scene.getBounds();
    const next = clampToBounds(
      local.x + (dx / length) * step,
      local.z + (dz / length) * step,
      bounds,
    );
    const yaw = normalizeYaw((Math.atan2(-dx, -dz) * 180) / Math.PI);
    scene.setLocalPosition(next.x, next.z, yaw);
    if (now - lastMoveSentAt >= MOVE_INTERVAL_MS) {
      lastMoveSentAt = now;
      void sendCommand("move", {
        x: Number(next.x.toFixed(3)),
        z: Number(next.z.toFixed(3)),
        yaw,
      });
    }
  } else if (moveWasActive) {
    const local = scene.getLocalPosition();
    void sendCommand("move", {
      x: Number(local.x.toFixed(3)),
      z: Number(local.z.toFixed(3)),
      yaw: local.yaw,
    });
    lastMoveSentAt = now;
  }
  moveWasActive = moving;
  updateNearbyPortal();
  window.requestAnimationFrame(movementLoop);
}

window.addEventListener("keydown", (event) => {
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  if (hud.isOverlayOpen()) return;
  if (event.key === "Enter" && !hud.isTyping()) {
    if (state.connection === "connected") {
      event.preventDefault();
      hud.focusChat();
    }
    return;
  }
  if (hud.isTyping()) return;
  if (event.code === "KeyE" || event.key === "e" || event.key === "E") {
    if (!event.repeat && nearbyPortalId !== null) {
      event.preventDefault();
      handleEnterPortalById(nearbyPortalId, "key");
    }
    return;
  }
  if (MOVEMENT_CODES.has(event.code)) {
    event.preventDefault();
    keys.add(event.code);
  }
});

window.addEventListener("keyup", (event) => {
  keys.delete(event.code);
});

window.addEventListener("blur", () => {
  keys.clear();
});

window.addEventListener("beforeunload", () => {
  if (connection) void connection.leave().catch(() => undefined);
});

function snapshot(): Record<string, unknown> {
  return {
    hostUrl,
    worldId: state.worldId,
    worldName: state.worldName,
    serverId: state.serverId,
    connection: state.connection,
    error: state.error,
    playerPubkey: state.identity?.pubkey ?? null,
    playerName: state.identity?.name ?? null,
    revision: state.revision,
    props: state.props.map((prop) => ({ ...prop })),
    portals: state.portals.map((portal) => ({
      ...portal,
      target: { ...portal.target },
    })),
    players: state.players.map((player) => ({ ...player })),
    history: state.history.map((entry) => ({ ...entry })),
    local: scene.getLocalPosition(),
    nearbyPortalId,
    chat: hud.getChatSnapshot(),
    promptResult: hud.getPromptResultSnapshot(),
    lastPrompt: state.lastPrompt,
    lastPortal: state.lastPortal,
    overlay: hud.getOverlaySnapshot(),
    tick: state.interest?.tick ?? 0,
  };
}

(
  window as unknown as {
    __hubweb?: { snapshot: () => Record<string, unknown> };
  }
).__hubweb = { snapshot };

hud.setWorldName(state.worldName, hostUrl);
hud.setConnection("connecting");

try {
  const identity = resolveIdentity(params);
  state.identity = identity;
  hud.setIdentity(identity.name, identity.pubkey);
  scene.setLocalName(identity.name);
  window.requestAnimationFrame(movementLoop);
  void connect();
} catch (error) {
  const message =
    error instanceof Error ? error.message : "Could not create a dev identity.";
  state.connection = "error";
  state.error = message;
  hud.setConnection("error");
  hud.hideBoot();
  hud.setBanner(message);
  window.requestAnimationFrame(movementLoop);
}
