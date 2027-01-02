import type { HubEmote, HubPresenceEventData, HubReaction } from "./protocol";

/**
 * Pure helpers for the hub's social layer: invite link/error copy, presence
 * lines, emote labels and click throttling. DOM/Three-free so they unit-test
 * without a browser.
 */

export const EMOTE_LABELS: Readonly<Record<HubEmote, string>> = {
  wave: "Wave",
  dance: "Dance",
  cheer: "Cheer",
  sit: "Sit",
  point: "Point",
};

export function emoteLabel(emote: HubEmote): string {
  return EMOTE_LABELS[emote];
}

export function reactionLabel(emoji: HubReaction): string {
  return `React ${emoji}`;
}

/** Build the shareable hubweb deep link that carries host/world/invite. */
export function buildInviteLink(
  hubWebUrl: string,
  invite: { hostUrl?: string; worldId: string; token: string },
): string {
  const url = new URL(hubWebUrl);
  if (invite.hostUrl !== undefined)
    url.searchParams.set("host", invite.hostUrl);
  url.searchParams.set("world", invite.worldId);
  url.searchParams.set("invite", invite.token);
  return url.toString();
}

export const INVITE_JOIN_ERROR_CODES = [
  "invite_invalid",
  "invite_expired",
  "invite_wrong_world",
  "invite_wrong_server",
  "invite_wrong_shard",
  "invite_unknown",
  "invite_superseded",
] as const;

export type InviteJoinErrorCode = (typeof INVITE_JOIN_ERROR_CODES)[number];

const INVITE_JOIN_ERROR_SET: ReadonlySet<string> = new Set(
  INVITE_JOIN_ERROR_CODES,
);

export function isInviteJoinError(
  value: unknown,
): value is InviteJoinErrorCode {
  return typeof value === "string" && INVITE_JOIN_ERROR_SET.has(value);
}

/** Find an invite rejection code in a join error (string, Error or SDK error object). */
export function matchInviteJoinError(
  error: unknown,
): InviteJoinErrorCode | null {
  const candidates: string[] = [];
  if (typeof error === "string") {
    candidates.push(error);
  } else if (error !== null && typeof error === "object") {
    const record = error as {
      message?: unknown;
      code?: unknown;
      reason?: unknown;
    };
    for (const value of [record.message, record.code, record.reason]) {
      if (typeof value === "string") candidates.push(value);
    }
    try {
      const text = String(error);
      if (text.length > 0 && text !== "[object Object]") candidates.push(text);
    } catch {
      // An exotic error object can throw on String(); ignore it.
    }
  }
  for (const text of candidates) {
    const trimmed = text.trim();
    if (isInviteJoinError(trimmed)) return trimmed;
    for (const code of INVITE_JOIN_ERROR_CODES) {
      const pattern = new RegExp(`(^|[^A-Za-z0-9_])${code}([^A-Za-z0-9_]|$)`);
      if (pattern.test(text)) return code;
    }
  }
  return null;
}

/** Banner copy for a join rejected because of its invite token. */
export function describeInviteJoinError(code: string): string {
  switch (code) {
    case "invite_expired":
      return "This invite link has expired. Ask for a fresh link, or join without the invite.";
    case "invite_wrong_world":
    case "invite_wrong_server":
    case "invite_wrong_shard":
      return "This invite is for a different hub. Join without the invite to enter this one.";
    case "invite_unknown":
      return "This invite is no longer valid — the host may have restarted. Join without the invite.";
    case "invite_superseded":
      return "A newer invite replaced this one. Ask for the latest link, or join without the invite.";
    default:
      return "This invite link isn't valid. Ask for a fresh link, or join without the invite.";
  }
}

/** Readable copy for a failed `createInvite` command. */
export function describeInviteError(reason?: string, message?: string): string {
  switch (reason) {
    case "invite_rate_limited":
      return "One moment — try again in a few seconds";
    case "not_joined":
      return "Join the hub before inviting anyone.";
    case "invalid_payload":
      return "Could not create an invite link.";
    default:
      if (message && message.length > 0 && message !== reason) return message;
      return "Could not create an invite link.";
  }
}

/** Readable copy for a failed `emote` / `react` command. */
export function describeSocialError(reason?: string, message?: string): string {
  switch (reason) {
    case "emote_unknown":
      return "That emote isn't available.";
    case "react_unknown":
      return "That reaction isn't available.";
    case "emote_rate_limited":
    case "react_rate_limited":
      return "Slow down a moment — try again.";
    case "muted":
      return "You are muted by a host moderator.";
    case "not_joined":
      return "Join the hub before doing that.";
    case "invalid_payload":
      return "That emote or reaction wasn't accepted.";
    default:
      if (message && message.length > 0 && message !== reason) return message;
      return "That didn't go through.";
  }
}

/** Chat/activity feed line for a `hub:presence` event. */
export function describePresence(
  event: HubPresenceEventData,
  selfPubkey: string,
): string {
  if (event.action === "left") return `${event.name} left`;
  if (event.inviterPubkey !== undefined && event.inviterPubkey === selfPubkey) {
    return `${event.name} joined from your invite`;
  }
  if (event.welcome === true) return `Welcome, ${event.name}`;
  return `${event.name} joined`;
}

/** Emote duration in ms from the host's `at`/`expiresAt` pair, clamped defensively. */
export function eventDurationMs(
  at: number,
  expiresAt: number,
  fallbackMs = 2000,
): number {
  const span = (expiresAt - at) * 1000;
  if (!Number.isFinite(span) || span <= 0) return fallbackMs;
  return Math.min(30_000, Math.max(250, span));
}

export interface ClickThrottle {
  tryAcquire(): boolean;
  remainingMs(): number;
  reset(): void;
}

/** Leading-edge click throttle: one accepted call per `intervalMs`. */
export function createClickThrottle(
  intervalMs: number,
  now: () => number = () => Date.now(),
): ClickThrottle {
  let lastAt = Number.NEGATIVE_INFINITY;
  return {
    tryAcquire(): boolean {
      const current = now();
      if (current - lastAt < intervalMs) return false;
      lastAt = current;
      return true;
    },
    remainingMs(): number {
      const elapsed = now() - lastAt;
      return elapsed >= intervalMs ? 0 : Math.max(0, intervalMs - elapsed);
    },
    reset(): void {
      lastAt = Number.NEGATIVE_INFINITY;
    },
  };
}
