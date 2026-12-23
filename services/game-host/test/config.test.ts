import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { after, test } from "node:test";
import { matchPublicKeyFromSeed } from "@creaton/core/play/match-ticket.ts";
import {
  hostKindFromEnv,
  packageAllowlistFromEnv,
  listenAddress,
} from "../src/config.js";
import { isMatchPublicKey, resolveMatchPublicKey } from "../src/keys.js";
import { freePort } from "./helpers.js";

const cleanups: Array<() => Promise<void>> = [];
after(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

test("package allowlists accept ids and * but refuse other strings", () => {
  const id = "a".repeat(64);
  assert.deepEqual(packageAllowlistFromEnv(` ${id}, * ,${id}`), [id, "*"]);
  assert.deepEqual(packageAllowlistFromEnv(undefined), []);
  assert.throws(() => packageAllowlistFromEnv("not-a-package"));
  assert.deepEqual(
    listenAddress({ BUZZ_GAME_HOST_LISTEN: "127.0.0.1:3210", PORT: "1" }),
    {
      hostname: "127.0.0.1",
      port: 3210,
    },
  );
  assert.deepEqual(listenAddress({ PORT: "3211" }), {
    hostname: "127.0.0.1",
    port: 3211,
  });
  assert.throws(() => listenAddress({ PORT: "nope" }));
});

test("the host kind defaults to community and accepts first-party explicitly", () => {
  assert.equal(hostKindFromEnv(undefined), "community");
  assert.equal(hostKindFromEnv(" community "), "community");
  assert.equal(hostKindFromEnv("first-party"), "first-party");
  assert.throws(() => hostKindFromEnv("official"));
});

test("the match public key comes from env or the rooms service", async () => {
  const seed = randomBytes(32).toString("base64url");
  const publicKey = matchPublicKeyFromSeed(seed);
  assert.equal(isMatchPublicKey(publicKey), true);
  assert.equal(isMatchPublicKey("not-a-key"), false);
  assert.equal(await resolveMatchPublicKey({ envKey: publicKey }), publicKey);
  await assert.rejects(resolveMatchPublicKey({ envKey: "bad" }), /base64url/);
  await assert.rejects(resolveMatchPublicKey({}), /required/);

  const server = createServer((request, response) => {
    if (request.url === "/game-keys") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ publicKey }));
      return;
    }
    response.writeHead(404).end();
  });
  const port = await freePort();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  cleanups.push(
    () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      }),
  );
  const resolved = await resolveMatchPublicKey({
    roomsUrl: `http://127.0.0.1:${port}`,
    attempts: 1,
  });
  assert.equal(resolved, publicKey);
  await assert.rejects(
    resolveMatchPublicKey({
      roomsUrl: `http://127.0.0.1:${port}/missing`,
      attempts: 1,
    }),
    /game-keys/,
  );
});
