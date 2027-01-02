/**
 * Reconnect and liveness policy for the hub connection.
 *
 * Colyseus' default auto-reconnect keeps retrying quietly for ~56 seconds, so
 * a killed host looks connected with frozen state. hubweb disables that SDK
 * retry loop and owns a short, bounded reconnect schedule plus an interest
 * heartbeat so a lost host is visible within seconds. Pure helpers live here so
 * the schedule and timeout rules are unit-testable.
 */

export const RECONNECT_DELAYS_MS = [500, 1000, 2000, 3000, 5000] as const;
export const MAX_RECONNECT_ATTEMPTS = 24;
export const HEARTBEAT_TIMEOUT_MS = 6000;

/** Delay before reconnect attempt `attempt` (1-based); capped at the last step. */
export function reconnectDelayMs(attempt: number): number {
  if (!Number.isFinite(attempt) || attempt < 1) return RECONNECT_DELAYS_MS[0];
  const index = Math.min(
    Math.floor(attempt) - 1,
    RECONNECT_DELAYS_MS.length - 1,
  );
  return RECONNECT_DELAYS_MS[index] ?? 5000;
}

/** True while another automatic reconnect attempt is allowed. */
export function canRetryReconnect(
  attempts: number,
  maxAttempts: number = MAX_RECONNECT_ATTEMPTS,
): boolean {
  return attempts < maxAttempts;
}

/**
 * True when a connected client has heard no interest longer than the heartbeat
 * window. A hidden tab is never declared lost (browsers throttle its timers).
 */
export function heartbeatExpired(
  nowMs: number,
  lastInterestAtMs: number,
  hidden: boolean,
  timeoutMs: number = HEARTBEAT_TIMEOUT_MS,
): boolean {
  if (hidden) return false;
  if (lastInterestAtMs <= 0) return false;
  return nowMs - lastInterestAtMs > timeoutMs;
}
