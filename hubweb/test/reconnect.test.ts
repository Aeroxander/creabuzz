import assert from "node:assert/strict";
import { test } from "node:test";
import {
  canRetryReconnect,
  HEARTBEAT_TIMEOUT_MS,
  heartbeatExpired,
  MAX_RECONNECT_ATTEMPTS,
  reconnectDelayMs,
} from "../src/reconnect.ts";

test("reconnectDelayMs follows the bounded backoff schedule", () => {
  assert.equal(reconnectDelayMs(1), 500);
  assert.equal(reconnectDelayMs(2), 1000);
  assert.equal(reconnectDelayMs(3), 2000);
  assert.equal(reconnectDelayMs(4), 3000);
  assert.equal(reconnectDelayMs(5), 5000);
  assert.equal(reconnectDelayMs(6), 5000);
  assert.equal(reconnectDelayMs(999), 5000);
  assert.equal(reconnectDelayMs(0), 500);
  assert.equal(reconnectDelayMs(Number.NaN), 500);
});

test("canRetryReconnect stops at the attempt cap", () => {
  assert.equal(canRetryReconnect(0), true);
  assert.equal(canRetryReconnect(MAX_RECONNECT_ATTEMPTS - 1), true);
  assert.equal(canRetryReconnect(MAX_RECONNECT_ATTEMPTS), false);
  assert.equal(canRetryReconnect(MAX_RECONNECT_ATTEMPTS + 1), false);
});

test("heartbeatExpired declares loss only after the window on a visible tab", () => {
  const now = 100_000;
  assert.equal(heartbeatExpired(now, now - 100, false), false);
  assert.equal(heartbeatExpired(now, now - HEARTBEAT_TIMEOUT_MS, false), false);
  assert.equal(
    heartbeatExpired(now, now - HEARTBEAT_TIMEOUT_MS - 1, false),
    true,
  );
  assert.equal(
    heartbeatExpired(now, now - HEARTBEAT_TIMEOUT_MS - 1, true),
    false,
  );
  assert.equal(heartbeatExpired(now, 0, false), false);
});
