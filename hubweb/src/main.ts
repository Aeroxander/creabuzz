import { Client } from "@colyseus/sdk";
import {
  WorldConnection,
  discoverWorlds,
  type BaseWorldInfo,
  type FetchLike,
  type WorldRoomFactory,
  type WorldRoomLike,
} from "@creaton/game-client";
import { ForgeClient, normalizeForgeBaseUrl, playUrlWithName } from "./forge";
import { ForgePanel } from "./forgePanel";
import { Hud, type ConnectionState } from "./hud";
import { resolveIdentity, type DevIdentity } from "./identity";
import {
  PLAN_STALE_NOTICE,
  derivePlanPhase,
  describePlanError,
  planIsStale,
  planNeedsClear,
  type PlanUiState,
} from "./plan";
import {
  canRetryReconnect,
  heartbeatExpired,
  reconnectDelayMs,
} from "./reconnect";
import {
  clampToBounds,
  describeFailure,
  describePromptFailure,
  distance2d,
  hubWorldInfoFromEntry,
  isRecord,
  normalizeYaw,
  parseApplyPlanOutcome,
  parseCancelPlanOutcome,
  parseCommandResult,
  parseInterest,
  parsePlanPromptOutcome,
  parseWorldEvent,
  portalOutcome,
  promptOutcome,
  rollbackOutcome,
  inviteOutcome,
  type HubChatMessage,
  type HubCommandResult,
  type HubEmote,
  type HubEvent,
  type HubHistoryEntry,
  type HubInterest,
  type HubPlan,
  type HubPlanProvenance,
  type HubPlayerView,
  type HubPortal,
  type HubPortalSummary,
  type HubProp,
  type HubReaction,
  type HubWorldInfo,
} from "./protocol";
import { HubScene } from "./scene";
import {
  buildInviteLink,
  createClickThrottle,
  describeInviteError,
  describeInviteJoinError,
  describePresence,
  describeSocialError,
  eventDurationMs,
  matchInviteJoinError,
} from "./social";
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
const DISCOVERY_TIMEOUT_MS = 5000;
const JOIN_TIMEOUT_MS = 8000;
const PLAN_CLIENT_TIMEOUT_MS = 12_000;
const PLAN_MIN_INTERVAL_MS = 550;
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

/** The pieces of the Colyseus SDK room hubweb configures before handing it to WorldConnection. */
interface RawRoomHandle {
  reconnection: { enabled: boolean };
  connection?: { close?: (code?: number, reason?: string) => void };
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

interface PlanPending {
  prompt: string;
  planId: string | null;
  timer: number | null;
  cancelled: boolean;
}

interface LastPlanApplied {
  planId: string;
  prompt: string;
  revision?: number;
  summary?: string;
  plan?: HubPlanProvenance;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

const params = new URLSearchParams(window.location.search);

function normalizeHost(raw: string | null): string {
  const value = (raw ?? "").trim().replace(/\/+$/, "");
  if (value.length === 0) return DEFAULT_HOST;
  return /^https?:\/\//i.test(value) ? value : `http://${value}`;
}

const hostUrl = normalizeHost(params.get("host"));
const requestedWorldId = params.get("world")?.trim() || null;
const forgeUrl = normalizeForgeBaseUrl(params.get("forge"));
let joinInvite: string | null = params.get("invite")?.trim() || null;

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
  reconnecting: false,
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
  plan: null as HubPlan | null,
  planPending: null as PlanPending | null,
  planError: null as string | null,
  planNotice: null as string | null,
  planConfirming: false,
  planBusy: null as "apply" | "cancel" | null,
  lastPlanPrompt: "",
  lastPlanApplied: null as LastPlanApplied | null,
  inviteError: null as string | null,
  lastInviteLink: null as string | null,
  lastSocialError: null as string | null,
};

let connection: WorldConnection | null = null;
let currentRawRoom: RawRoomHandle | null = null;
let pendingRawRoom: RawRoomHandle | null = null;
let connectGeneration = 0;
let reconnectTimer: number | null = null;
let reconnectAttempts = 0;
let lastInterestAt = 0;
let portalBusy = false;
let nearbyPortalId: string | null = null;
let lastMoveSentAt = 0;
let moveWasActive = false;
let ownChatPending: { text: string; timer: number } | null = null;
let lastOwnEchoText = "";
let lastOwnEchoAt = 0;
let lastPlanPromptSentAt = 0;
let inviteBusy = false;
const emoteThrottle = createClickThrottle(600);
const reactThrottle = createClickThrottle(600);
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
  onPreviewPrompt: (text) => {
    void handlePlanPrompt(text);
  },
  onApplyPlan: () => {
    void handleApplyPlan();
  },
  onConfirmApply: () => {
    void handleConfirmApply();
  },
  onDismissConfirm: () => {
    state.planConfirming = false;
    renderPlanUi();
  },
  onCancelPlan: () => {
    void handleCancelPlan();
  },
  onEditPlanPrompt: () => {
    const prompt = state.plan?.prompt ?? state.lastPlanPrompt;
    if (prompt.length > 0) hud.fillPromptInput(prompt);
  },
  onAskAgain: () => {
    const prompt = state.plan?.prompt ?? state.lastPlanPrompt;
    if (prompt.trim().length > 0) void handlePlanPrompt(prompt);
  },
  onSuggestionChip: (text) => {
    hud.setPromptValue(text);
    void handlePlanPrompt(text);
  },
  onDismissPlan: () => {
    clearPlanState();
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
    forgePanel?.notifyOverlayClosed();
  },
  onOpenForge: () => {
    forgePanel?.open();
  },
  onForgeKeep: () => {
    const kept = forgePanel?.keepCurrent() ?? false;
    if (kept) hud.markOverlayForgeKept();
  },
  onForgeEdit: () => {
    hud.closePortalOverlay();
    keys.clear();
    forgePanel?.open("spec");
  },
  onForgeNewPrompt: () => {
    hud.closePortalOverlay();
    keys.clear();
    forgePanel?.open("prompt");
  },
  onRetry: () => {
    if (!state.identity) {
      window.location.reload();
      return;
    }
    void openConnection("manual");
  },
  onReconnect: () => {
    if (!state.identity) {
      window.location.reload();
      return;
    }
    void openConnection(state.reconnecting ? "auto" : "manual");
  },
  onJoinWithoutInvite: () => {
    joinWithoutInvite();
  },
  onCreateInvite: () => {
    void handleCreateInvite();
  },
  onEmote: (emote) => {
    void handleEmote(emote);
  },
  onReact: (emoji) => {
    void handleReact(emoji);
  },
});

let forgePanel: ForgePanel | null = null;
const forgeClient = new ForgeClient(forgeUrl);
forgePanel = new ForgePanel({
  root: hud.getForgeDrawer(),
  client: forgeClient,
  forgeUrl,
  getDisplayName: () => state.identity?.name ?? "Traveler",
  onPlayInHub: (game) => {
    const url = playUrlWithName(
      game.playUrl,
      state.identity?.name ?? "Traveler",
    );
    if (url === null) {
      hud.toast("That game link isn't safe to open.", "warn");
      return;
    }
    keys.clear();
    hud.openPortalOverlay(
      {
        id: `forge:${game.packageId}`,
        label: game.name,
        target: { kind: "play", gameName: game.name, url },
      },
      { forge: true },
    );
  },
  onToast: (text, tone) => hud.toast(text, tone),
});

/** Host discovery fetch with an abort deadline so a frozen host cannot hang reconnect. */
const discoveryFetch: FetchLike = async (url, init) => {
  const controller = new AbortController();
  const timer = window.setTimeout(
    () => controller.abort(),
    DISCOVERY_TIMEOUT_MS,
  );
  try {
    const request: RequestInit = {
      ...(init as RequestInit | undefined),
      signal: controller.signal,
    };
    return await fetch(url, request);
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error(
        `The host at ${hostUrl} did not answer within ${Math.round(DISCOVERY_TIMEOUT_MS / 1000)}s.`,
      );
    }
    throw error;
  } finally {
    window.clearTimeout(timer);
  }
};

async function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  message: string,
): Promise<T> {
  let timer: number | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = window.setTimeout(() => reject(new Error(message)), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (timer !== undefined) window.clearTimeout(timer);
  }
}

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

function currentPlanUi(): PlanUiState {
  const plan = state.plan;
  const stale = plan !== null && planIsStale(plan, state.revision);
  const thinking = state.planPending !== null;
  const phase = derivePlanPhase({
    plan,
    thinking,
    stale,
    error: state.planError,
    notice: state.planNotice,
  });
  const prompt =
    plan?.prompt ??
    state.planPending?.prompt ??
    (state.planError !== null || state.planNotice !== null
      ? state.lastPlanPrompt
      : "");
  return {
    phase,
    prompt,
    plan,
    error: state.planError,
    notice: state.planNotice,
    confirming: state.planConfirming,
    busy: state.planBusy,
    canAskAgain: state.lastPlanPrompt.trim().length > 0,
  };
}

function renderPlanUi(): void {
  hud.setPlan(currentPlanUi());
  hud.setPreviewBusy(state.planPending !== null);
}

function cancelPendingTimer(pendingPlan: PlanPending | null): void {
  if (!pendingPlan) return;
  if (pendingPlan.timer !== null) window.clearTimeout(pendingPlan.timer);
  pendingPlan.timer = null;
}

/** Clear the shown plan, any pending preview, the ghost preview and inline plan messages. */
function clearPlanState(
  options: { error?: string | null; notice?: string | null } = {},
): void {
  const pendingPlan = state.planPending;
  if (pendingPlan) {
    pendingPlan.cancelled = true;
    cancelPendingTimer(pendingPlan);
  }
  state.planPending = null;
  state.plan = null;
  state.planConfirming = false;
  state.planBusy = null;
  state.planError = options.error ?? null;
  state.planNotice = options.notice ?? null;
  scene.setPlanPreview(null);
  renderPlanUi();
}

function acceptPlan(plan: HubPlan): void {
  state.plan = plan;
  state.planError = null;
  state.planConfirming = false;
  state.planBusy = null;
  const stale = planIsStale(plan, state.revision);
  state.planNotice = stale ? PLAN_STALE_NOTICE : null;
  if (plan.prompt.trim().length > 0) state.lastPlanPrompt = plan.prompt;
  scene.setPlanPreview(stale ? null : plan);
  renderPlanUi();
}

/** Advance the client revision and clear a plan the new revision invalidated. */
function handleRevisionAdvance(nextRevision: number): void {
  const previous = state.revision;
  if (nextRevision <= previous) return;
  const plan = state.plan;
  state.revision = nextRevision;
  hud.setStats(state.revision, state.players.length + 1);
  if (plan === null || !planNeedsClear(plan, previous, nextRevision)) return;
  state.plan = null;
  state.planConfirming = false;
  scene.setPlanPreview(null);
  if (state.planBusy === "apply") {
    renderPlanUi();
    return;
  }
  state.planError = null;
  state.planNotice = PLAN_STALE_NOTICE;
  renderPlanUi();
}

function handlePlanEvent(event: Extract<HubEvent, { type: "hub:plan" }>): void {
  const pendingPlan = state.planPending;
  if (!pendingPlan || pendingPlan.planId !== event.planId) return;
  cancelPendingTimer(pendingPlan);
  if (pendingPlan.cancelled) return;
  state.planPending = null;
  if (event.status === "ready") {
    acceptPlan(event.plan);
    hud.clearPromptInput();
    hud.blurPromptInput();
    return;
  }
  state.planError = describePlanError(event.code, event.error);
  renderPlanUi();
}

async function handlePlanPrompt(rawText: string): Promise<void> {
  const text = rawText.trim();
  if (text.length === 0) {
    clearPlanState({ error: describePlanError("prompt_empty") });
    return;
  }
  if (state.connection !== "connected") {
    clearPlanState({ error: describePlanError("not_connected") });
    return;
  }
  if (state.planPending) return;
  const pendingPlan: PlanPending = {
    prompt: text,
    planId: null,
    timer: null,
    cancelled: false,
  };
  state.plan = null;
  state.planError = null;
  state.planNotice = null;
  state.planConfirming = false;
  state.planBusy = null;
  state.planPending = pendingPlan;
  state.lastPlanPrompt = text;
  scene.setPlanPreview(null);
  hud.setPromptResult("idle", "");
  renderPlanUi();
  const wait = PLAN_MIN_INTERVAL_MS - (Date.now() - lastPlanPromptSentAt);
  if (wait > 0) await sleep(wait);
  if (state.planPending !== pendingPlan || pendingPlan.cancelled) return;
  lastPlanPromptSentAt = Date.now();
  const result = await sendCommand("planPrompt", { text });
  if (state.planPending !== pendingPlan) {
    if (pendingPlan.cancelled) {
      const outcome = parsePlanPromptOutcome(result);
      if (outcome.ok) {
        const planId =
          outcome.status === "pending" ? outcome.planId : outcome.plan.planId;
        if (state.connection === "connected") {
          void sendCommand("cancelPlan", { planId });
        }
      }
    }
    return;
  }
  const outcome = parsePlanPromptOutcome(result);
  if (!outcome.ok) {
    state.planPending = null;
    state.planError = describePlanError(outcome.reason, outcome.message);
    renderPlanUi();
    return;
  }
  if (outcome.status === "ready") {
    state.planPending = null;
    acceptPlan(outcome.plan);
    hud.clearPromptInput();
    hud.blurPromptInput();
    return;
  }
  pendingPlan.planId = outcome.planId;
  pendingPlan.timer = window.setTimeout(() => {
    pendingPlan.timer = null;
    void handlePlanClientTimeout(pendingPlan, outcome.planId);
  }, PLAN_CLIENT_TIMEOUT_MS);
  renderPlanUi();
}

async function handlePlanClientTimeout(
  pendingPlan: PlanPending,
  planId: string,
): Promise<void> {
  if (state.planPending !== pendingPlan) return;
  state.planPending = null;
  state.planError = describePlanError("planner_timeout");
  renderPlanUi();
  if (state.connection === "connected") {
    void sendCommand("cancelPlan", { planId });
  }
}

async function handleCancelPlan(): Promise<void> {
  const pendingPlan = state.planPending;
  if (pendingPlan) {
    pendingPlan.cancelled = true;
    cancelPendingTimer(pendingPlan);
    state.planPending = null;
    state.planError = null;
    state.planNotice = null;
    renderPlanUi();
    const planId = pendingPlan.planId;
    if (planId !== null && state.connection === "connected") {
      await sendCommand("cancelPlan", { planId });
    }
    return;
  }
  const plan = state.plan;
  if (!plan) {
    clearPlanState();
    return;
  }
  state.planBusy = "cancel";
  renderPlanUi();
  let result: HubCommandResult;
  try {
    result = await sendCommand("cancelPlan", { planId: plan.planId });
  } finally {
    state.planBusy = null;
  }
  const outcome = parseCancelPlanOutcome(result);
  state.plan = null;
  state.planConfirming = false;
  state.planError = null;
  state.planNotice = null;
  scene.setPlanPreview(null);
  renderPlanUi();
  if (!outcome.ok && outcome.reason !== "plan_not_found") {
    hud.toast(describePlanError(outcome.reason, outcome.message), "warn");
  }
}

async function handleApplyPlan(): Promise<void> {
  const plan = state.plan;
  if (plan?.status !== "ready" || state.planBusy !== null) return;
  if (planIsStale(plan, state.revision)) {
    state.planNotice = PLAN_STALE_NOTICE;
    scene.setPlanPreview(null);
    renderPlanUi();
    return;
  }
  if (plan.requiresConfirm && !state.planConfirming) {
    state.planConfirming = true;
    renderPlanUi();
    return;
  }
  await applyCurrentPlan(plan);
}

async function handleConfirmApply(): Promise<void> {
  const plan = state.plan;
  if (plan?.status !== "ready" || state.planBusy !== null) return;
  state.planConfirming = true;
  await applyCurrentPlan(plan);
}

async function applyCurrentPlan(plan: HubPlan): Promise<void> {
  if (state.connection !== "connected") {
    state.planError = describePlanError("not_connected");
    renderPlanUi();
    return;
  }
  state.planBusy = "apply";
  state.planError = null;
  renderPlanUi();
  const result = await sendCommand("applyPlan", { planId: plan.planId });
  const outcome = parseApplyPlanOutcome(result);
  state.planBusy = null;
  if (outcome.ok) {
    const revision = outcome.revision ?? state.revision + 1;
    state.planPending = null;
    state.plan = null;
    state.planConfirming = false;
    state.planError = null;
    state.planNotice = null;
    scene.setPlanPreview(null);
    const applied: LastPlanApplied = {
      planId: plan.planId,
      prompt: plan.prompt,
    };
    if (outcome.revision !== undefined) applied.revision = outcome.revision;
    if (outcome.summary !== undefined) applied.summary = outcome.summary;
    if (outcome.plan !== undefined) applied.plan = outcome.plan;
    state.lastPlanApplied = applied;
    hud.clearPromptInput();
    hud.blurPromptInput();
    hud.setPromptResult("ok", `Revision r${revision} · plan applied`);
    hud.toast(`Applied plan · revision r${revision}`, "good");
    renderPlanUi();
    return;
  }
  const reason = outcome.reason ?? "";
  const terminal =
    reason === "plan_stale" ||
    reason === "plan_expired" ||
    reason === "plan_consumed" ||
    reason === "plan_cancelled" ||
    reason === "plan_not_found" ||
    reason === "plan_not_owner";
  if (terminal) {
    state.plan = null;
    state.planConfirming = false;
    scene.setPlanPreview(null);
    if (reason === "plan_stale") {
      state.planError = null;
      state.planNotice = PLAN_STALE_NOTICE;
    } else {
      state.planError = describePlanError(outcome.reason, outcome.message);
      state.planNotice = null;
    }
    renderPlanUi();
    return;
  }
  state.planError = describePlanError(outcome.reason, outcome.message);
  renderPlanUi();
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
  if (event.type === "hub:emote") {
    scene.applyEmote(
      event.emote.pubkey,
      event.emote.emote,
      eventDurationMs(event.emote.at, event.emote.expiresAt, 2000),
    );
    return;
  }
  if (event.type === "hub:react") {
    scene.spawnReaction(event.react.pubkey, event.react.emoji);
    return;
  }
  if (event.type === "hub:presence") {
    const text = describePresence(event.presence, state.identity?.pubkey ?? "");
    hud.appendPresence(text, event.presence.at);
    return;
  }
  if (event.type === "hub:plan") {
    handlePlanEvent(event);
    return;
  }
  if (event.type === "hub:revision") {
    const revision = event.revision;
    if (revision.revision > state.revision) {
      handleRevisionAdvance(revision.revision);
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
  lastInterestAt = Date.now();
  const first = state.interest === null;
  state.interest = interest;
  if (interest.revision > state.revision) {
    handleRevisionAdvance(interest.revision);
  } else {
    state.revision = interest.revision;
  }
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
    state.reconnecting = false;
    reconnectAttempts = 0;
    state.error = null;
    if (reconnectTimer !== null) {
      window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    lastInterestAt = Date.now();
    scene.setStale(false);
    hud.setHistoryError(null);
    hud.setConnection("connected");
    hud.setBanner(null);
    hud.hideBoot();
  }
}

function handleLeave(code: number, reason?: string): void {
  resolvePendingAll("Connection lost.");
  clearPlanState();
  connection = null;
  currentRawRoom = null;
  pendingRawRoom = null;
  const detail =
    reason && reason.length > 0
      ? ` (${reason})`
      : code
        ? ` (code ${code})`
        : "";
  state.error = `Connection lost${detail}.`;
  enterReconnecting();
}

function cleanupConnection(): void {
  resolvePendingAll("Connection reset.");
  clearPlanState();
  const current = connection;
  connection = null;
  if (current) void current.leave().catch(() => undefined);
  currentRawRoom = null;
  pendingRawRoom = null;
  keys.clear();
}

function enterReconnecting(): void {
  if (reconnectTimer !== null) {
    window.clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  state.connection = "connecting";
  state.reconnecting = true;
  reconnectAttempts = 0;
  keys.clear();
  clearPlanState();
  nearbyPortalId = null;
  state.nearbyPortalId = null;
  hud.showPortalPrompt(null);
  state.players = [];
  scene.setRemotePlayers([]);
  scene.setStale(true);
  hud.setConnection("connecting", "Reconnecting…");
  hud.setBanner("Connection lost — reconnecting…", {
    label: "Retry now",
    kind: "reconnect",
  });
  scheduleReconnect();
}

function scheduleReconnect(): void {
  if (!state.reconnecting || !state.identity) return;
  if (reconnectTimer !== null) return;
  if (!canRetryReconnect(reconnectAttempts)) {
    state.reconnecting = false;
    state.connection = "disconnected";
    state.error = "Connection lost — the host is not responding.";
    hud.setConnection("disconnected");
    hud.setBanner(
      `Connection lost — the host at ${hostUrl} is not responding.`,
      { label: "Reconnect", kind: "reconnect" },
    );
    return;
  }
  reconnectAttempts += 1;
  const delay = reconnectDelayMs(reconnectAttempts);
  reconnectTimer = window.setTimeout(() => {
    reconnectTimer = null;
    if (!state.reconnecting) return;
    void openConnection("auto");
  }, delay);
}

/** Tear down a silent or half-open connection after the heartbeat expires. */
function forceConnectionLoss(detail: string): void {
  const current = connection;
  connection = null;
  const raw = currentRawRoom;
  currentRawRoom = null;
  pendingRawRoom = null;
  if (raw?.connection?.close) {
    try {
      raw.connection.close(1000, detail);
    } catch {
      // The socket may already be closed; reconnecting below still runs.
    }
  }
  if (current) void current.leave().catch(() => undefined);
  resolvePendingAll("Connection lost.");
  clearPlanState();
  state.error = `Connection lost (${detail}).`;
  enterReconnecting();
}

async function openConnection(
  mode: "initial" | "manual" | "auto",
): Promise<void> {
  const identity = state.identity;
  if (!identity) return;
  if (reconnectTimer !== null) {
    window.clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  const generation = ++connectGeneration;
  cleanupConnection();
  if (mode !== "auto") {
    state.reconnecting = false;
    reconnectAttempts = 0;
    state.connection = "connecting";
    state.error = null;
    state.interest = null;
    state.history = [];
    state.players = [];
    state.revision = 0;
    state.lastPrompt = null;
    state.lastPortal = null;
    state.lastPlanPrompt = "";
    state.lastPlanApplied = null;
    state.inviteError = null;
    clearPlanState();
    nearbyPortalId = null;
    state.nearbyPortalId = null;
    hud.setBanner(null);
    hud.setConnection("connecting");
    hud.setPromptResult("idle", "");
    hud.setHistoryBusy(false);
    hud.setHistoryError(null);
    hud.showPortalPrompt(null);
  } else {
    state.connection = "connecting";
    hud.setConnection("connecting", "Reconnecting…");
  }

  try {
    const discovered = await discoverWorlds<HubWorld>(hostUrl, {
      fetch: discoveryFetch,
    });
    if (generation !== connectGeneration) return;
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

    const createRoom: WorldRoomFactory = async (request) => {
      const client = new Client(request.hostUrl);
      const room = await client.joinOrCreate(request.roomType, request.join);
      const raw = room as unknown as RawRoomHandle;
      // Colyseus otherwise retries silently for ~56 s; hubweb owns the
      // reconnect loop and wants the drop reported immediately.
      raw.reconnection.enabled = false;
      pendingRawRoom = raw;
      return room as unknown as WorldRoomLike;
    };

    const next = new WorldConnection({
      hostUrl,
      serverId,
      worldId: world.worldId,
      shardId: world.shardId,
      rulesetHash: world.rulesetHash,
      roomType: world.roomType,
      playerPubkey: identity.pubkey,
      playerName: identity.name,
      ...(joinInvite !== null ? { invite: joinInvite } : {}),
      signer: identity.signer,
      createRoom,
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
    await withTimeout(
      next.connect(),
      JOIN_TIMEOUT_MS,
      "The host did not answer the join request.",
    );
    if (generation !== connectGeneration || connection !== next) return;
    joinInvite = null;
    currentRawRoom = pendingRawRoom;
    pendingRawRoom = null;
    state.connection = "connected";
    state.reconnecting = false;
    reconnectAttempts = 0;
    state.error = null;
    lastInterestAt = Date.now();
    scene.setStale(false);
    hud.setHistoryError(null);
    hud.setConnection("connected");
    hud.setBanner(null);
    hud.hideBoot();
  } catch (error) {
    if (generation !== connectGeneration) return;
    const message =
      error instanceof Error ? error.message : "Could not reach the host.";
    cleanupConnection();
    const inviteFailure =
      joinInvite !== null ? matchInviteJoinError(error) : null;
    if (inviteFailure !== null) {
      state.reconnecting = false;
      state.connection = "error";
      state.error = message;
      state.inviteError = inviteFailure;
      hud.setConnection("error");
      hud.setBanner(describeInviteJoinError(inviteFailure), {
        label: "Join without the invite",
        kind: "no-invite",
      });
      hud.hideBoot();
      return;
    }
    if (mode === "auto" && state.reconnecting) {
      state.connection = "connecting";
      state.error = message;
      hud.setConnection("connecting", "Reconnecting…");
      hud.setBanner("Connection lost — reconnecting…", {
        label: "Retry now",
        kind: "reconnect",
      });
      scheduleReconnect();
    } else {
      state.reconnecting = false;
      state.connection = "error";
      state.error = message;
      hud.setConnection("error");
      hud.setBanner(`Could not join the hub at ${hostUrl}: ${message}`, {
        label: "Retry",
        kind: "retry",
      });
      hud.hideBoot();
    }
  }
}

function clearInviteParamFromUrl(): void {
  const url = new URL(window.location.href);
  if (!url.searchParams.has("invite")) return;
  url.searchParams.delete("invite");
  window.history.replaceState(
    null,
    "",
    `${url.pathname}${url.search}${url.hash}`,
  );
}

function joinWithoutInvite(): void {
  joinInvite = null;
  state.inviteError = null;
  clearInviteParamFromUrl();
  if (!state.identity) {
    window.location.reload();
    return;
  }
  void openConnection("manual");
}

async function handleCreateInvite(): Promise<void> {
  if (inviteBusy) return;
  if (state.connection !== "connected") {
    const message = describeInviteError("not_joined");
    state.inviteError = "not_joined";
    hud.setInviteError(message);
    hud.toast(message, "warn");
    return;
  }
  inviteBusy = true;
  state.inviteError = null;
  hud.setInviteBusy(true);
  let result: HubCommandResult;
  try {
    result = await sendCommand("createInvite", {});
  } finally {
    inviteBusy = false;
    hud.setInviteBusy(false);
  }
  const outcome = inviteOutcome(result);
  if (!outcome.ok || !outcome.invite) {
    const reason = outcome.reason ?? result.code ?? result.reason;
    const message = describeInviteError(
      reason,
      outcome.message ?? result.error,
    );
    state.inviteError = reason ?? "invite_failed";
    hud.setInviteError(message);
    hud.toast(message, "warn");
    return;
  }
  const worldId =
    outcome.invite.worldId.length > 0 ? outcome.invite.worldId : state.worldId;
  const link = buildInviteLink(`${window.location.origin}/`, {
    hostUrl,
    worldId,
    token: outcome.invite.token,
  });
  state.lastInviteLink = link;
  state.inviteError = null;
  await hud.showInviteLink(link);
}

async function handleEmote(emote: HubEmote): Promise<void> {
  if (state.connection !== "connected") {
    const message = describeSocialError("not_joined");
    state.lastSocialError = message;
    hud.toast(message, "warn");
    return;
  }
  if (!emoteThrottle.tryAcquire()) return;
  const result = await sendCommand("emote", { emote });
  if (result.ok) {
    state.lastSocialError = null;
    return;
  }
  const message = describeSocialError(
    result.code ?? result.reason,
    result.error,
  );
  state.lastSocialError = message;
  hud.toast(message, "warn");
}

async function handleReact(emoji: HubReaction): Promise<void> {
  if (state.connection !== "connected") {
    const message = describeSocialError("not_joined");
    state.lastSocialError = message;
    hud.toast(message, "warn");
    return;
  }
  if (!reactThrottle.tryAcquire()) return;
  const result = await sendCommand("react", { emoji });
  if (result.ok) {
    state.lastSocialError = null;
    return;
  }
  const message = describeSocialError(
    result.code ?? result.reason,
    result.error,
  );
  state.lastSocialError = message;
  hud.toast(message, "warn");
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
  hud.setHistoryError(null);
  let result: HubCommandResult;
  try {
    result = await sendCommand("rollback", { toRevision });
  } finally {
    hud.setHistoryBusy(false);
  }
  const outcome = rollbackOutcome(result);
  if (outcome.ok) {
    hud.toast(
      outcome.revision !== undefined
        ? `Restored r${toRevision} as r${outcome.revision}`
        : `Restored r${toRevision}`,
      "good",
    );
  } else {
    const message = describeFailure(outcome, "The host refused that rollback.");
    hud.setHistoryError(`Rollback to r${toRevision} failed: ${message}`);
    hud.toast(`Rollback failed: ${message}`, "warn");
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
  if (state.connection !== "connected") {
    if (nearbyPortalId !== null) {
      nearbyPortalId = null;
      state.nearbyPortalId = null;
      hud.showPortalPrompt(null);
    }
    return;
  }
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
    hud.isTyping() ||
    hud.isOverlayOpen() ||
    forgePanel?.isOpen() === true ||
    state.connection !== "connected";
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
  if (hud.isTyping()) return;
  if (forgePanel?.isOpen()) return;
  if (event.key === "Enter") {
    if (state.connection === "connected") {
      event.preventDefault();
      hud.focusChat();
    }
    return;
  }
  if (event.code === "KeyF" || event.key === "f" || event.key === "F") {
    if (!event.repeat) {
      event.preventDefault();
      forgePanel?.open();
    }
    return;
  }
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
  if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
  if (connection) void connection.leave().catch(() => undefined);
});

window.setInterval(() => {
  if (state.connection !== "connected" || connection === null) return;
  if (heartbeatExpired(Date.now(), lastInterestAt, document.hidden)) {
    forceConnectionLoss("the host stopped responding");
  }
}, 1000);

document.addEventListener("visibilitychange", () => {
  if (!document.hidden && state.connection === "connected") {
    lastInterestAt = Date.now();
  }
});

function snapshot(): Record<string, unknown> {
  return {
    hostUrl,
    worldId: state.worldId,
    worldName: state.worldName,
    serverId: state.serverId,
    connection: state.connection,
    reconnecting: state.reconnecting,
    error: state.error,
    banner: hud.getBannerMessage(),
    historyError: hud.getHistoryError(),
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
    plan: {
      ...currentPlanUi(),
      pendingPlanId: state.planPending?.planId ?? null,
      ghosts: scene.getPlanPreviewSnapshot(),
      lastApplied: state.lastPlanApplied,
    },
    invite: {
      ...hud.getInviteSnapshot(),
      error: state.inviteError,
      active: joinInvite !== null,
      lastLink: state.lastInviteLink,
    },
    activity: hud.getActivitySnapshot(),
    social: scene.getRitualSnapshot(),
    lastSocialError: state.lastSocialError,
    overlay: hud.getOverlaySnapshot(),
    forge: forgePanel?.getSnapshot() ?? null,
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
  scene.setLocalName(identity.name, identity.pubkey);
  window.requestAnimationFrame(movementLoop);
  void openConnection("initial");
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
