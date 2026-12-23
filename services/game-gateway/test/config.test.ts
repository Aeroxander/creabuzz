import assert from "node:assert/strict";
import { test } from "node:test";
import {
  gatewayConfigFromEnv,
  listenAddress,
  publicUrlFromEnv,
} from "../src/config.js";

test("listen address and public URL defaults and overrides", () => {
  assert.deepEqual(listenAddress({}), { hostname: "127.0.0.1", port: 3120 });
  assert.deepEqual(listenAddress({ HOST: "0.0.0.0", PORT: "4567" }), {
    hostname: "0.0.0.0",
    port: 4567,
  });
  assert.deepEqual(
    listenAddress({ BUZZ_GAME_GATEWAY_LISTEN: "127.0.0.1:4000", PORT: "4567" }),
    { hostname: "127.0.0.1", port: 4000 },
  );
  assert.deepEqual(listenAddress({ BUZZ_GAME_GATEWAY_LISTEN: "[::1]:4000" }), {
    hostname: "::1",
    port: 4000,
  });
  assert.throws(() => listenAddress({ PORT: "nope" }));
  assert.throws(() => listenAddress({ BUZZ_GAME_GATEWAY_LISTEN: "localhost" }));

  assert.equal(
    publicUrlFromEnv({}, { hostname: "127.0.0.1", port: 3120 }),
    "http://127.0.0.1:3120",
  );
  assert.equal(
    publicUrlFromEnv({ BUZZ_GAME_GATEWAY_PUBLIC_URL: "https://play.example/" }),
    "https://play.example",
  );
  assert.throws(() =>
    publicUrlFromEnv({ BUZZ_GAME_GATEWAY_PUBLIC_URL: "ftp://play.example" }),
  );
  assert.throws(() =>
    publicUrlFromEnv({
      BUZZ_GAME_GATEWAY_PUBLIC_URL: "https://play.example?x=1",
    }),
  );
});

test("config reads env limits and per-host tunnel tokens", () => {
  const defaults = gatewayConfigFromEnv({});
  assert.deepEqual(defaults.tunnelTokens, {});
  assert.equal(defaults.adminToken, undefined);
  assert.equal(defaults.requestTimeoutMs, 30_000);
  assert.equal(defaults.maxRequestBodyBytes, 4 * 1024 * 1024);

  const explicit = gatewayConfigFromEnv({
    BUZZ_GAME_TUNNEL_TOKENS: " host-a:s3cret , host-b:other-token ",
    BUZZ_GAME_GATEWAY_ADMIN_TOKEN: "admin",
    BUZZ_GAME_GATEWAY_REQUEST_TIMEOUT_MS: "150",
  });
  assert.deepEqual(explicit.tunnelTokens, {
    "host-a": "s3cret",
    "host-b": "other-token",
  });
  assert.equal(explicit.adminToken, "admin");
  assert.equal(explicit.requestTimeoutMs, 150);
  assert.deepEqual(
    gatewayConfigFromEnv({ BUZZ_GAME_TUNNEL_TOKENS: "  " }).tunnelTokens,
    {},
  );
  assert.throws(() =>
    gatewayConfigFromEnv({ BUZZ_GAME_TUNNEL_TOKENS: "no-colon" }),
  );
  assert.throws(() =>
    gatewayConfigFromEnv({ BUZZ_GAME_TUNNEL_TOKENS: ":token" }),
  );
  assert.throws(() =>
    gatewayConfigFromEnv({ BUZZ_GAME_TUNNEL_TOKENS: "host:" }),
  );
});
