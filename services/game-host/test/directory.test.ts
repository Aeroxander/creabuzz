import assert from "node:assert/strict";
import { createServer, type IncomingHttpHeaders } from "node:http";
import { after, test } from "node:test";
import { HostDirectory } from "../src/directory.js";
import { freePort, waitFor } from "./helpers.js";

interface Seen {
  path: string;
  headers: IncomingHttpHeaders;
  body: Record<string, unknown>;
}

const servers: Array<() => Promise<void>> = [];
after(async () => {
  for (const close of servers.splice(0)) await close();
});

async function fakeRooms(options: { failRegistrations?: number } = {}): Promise<{
  url: string;
  seen: Seen[];
}> {
  const seen: Seen[] = [];
  let registerCount = 0;
  const server = createServer((request, response) => {
    let raw = "";
    request.on("data", (chunk) => {
      raw += String(chunk);
    });
    request.on("end", () => {
      const path = request.url ?? "";
      let body: Record<string, unknown> = {};
      try {
        body = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        // Keep {} for malformed input; the assertions below will show it.
      }
      seen.push({ path, headers: request.headers, body });
      if (path === "/hosts/register") {
        registerCount += 1;
        if (registerCount <= (options.failRegistrations ?? 0)) {
          response.writeHead(503, { "content-type": "application/json" });
          response.end('{"error":"starting"}');
          return;
        }
      }
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ ok: true, id: body.id }));
    });
  });
  const port = await freePort();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  servers.push(
    () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      }),
  );
  return { url: `http://127.0.0.1:${port}`, seen };
}

const HOST = {
  id: "creator-host-1",
  name: "Sam's spare PC",
  region: "eu-west",
  url: "https://g.example/h/creator-host-1",
  packages: ["*"],
  capacity: 4,
};

test("registers, heartbeats, and sends the host token only when configured", async () => {
  const rooms = await fakeRooms();
  const directory = new HostDirectory({
    roomsUrl: `${rooms.url}/`,
    host: HOST,
    hostToken: "shared-secret",
    heartbeatIntervalMs: 30,
    retryBaseMs: 5,
    retryMaxMs: 20,
  });
  try {
    directory.start();
    await waitFor(() => rooms.seen.filter((entry) => entry.path === "/hosts/register").length === 1, "registration");
    await waitFor(() => rooms.seen.filter((entry) => entry.path === "/hosts/heartbeat").length >= 2, "two heartbeats");
    const registration = rooms.seen.find((entry) => entry.path === "/hosts/register");
    assert.ok(registration);
    assert.equal(registration.headers.authorization, "Bearer shared-secret");
    assert.deepEqual(registration.body, HOST);
    const heartbeat = rooms.seen.find((entry) => entry.path === "/hosts/heartbeat");
    assert.ok(heartbeat);
    assert.equal(heartbeat.headers.authorization, "Bearer shared-secret");
    assert.deepEqual(heartbeat.body, { id: HOST.id, packages: HOST.packages, capacity: HOST.capacity });
    assert.equal(directory.isRegistered, true);
  } finally {
    directory.stop();
  }
});

test("omits Authorization when no host token is set", async () => {
  const rooms = await fakeRooms();
  const directory = new HostDirectory({ roomsUrl: rooms.url, host: HOST });
  assert.equal(await directory.registerOnce(), true);
  assert.equal(rooms.seen[0]?.headers.authorization, undefined);
  assert.equal(await directory.heartbeatOnce(), true);
  assert.equal(rooms.seen[1]?.headers.authorization, undefined);
});

test("retries a failing registration with bounded backoff, then recovers", async () => {
  const rooms = await fakeRooms({ failRegistrations: 2 });
  const errors: string[] = [];
  const directory = new HostDirectory({
    roomsUrl: rooms.url,
    host: HOST,
    heartbeatIntervalMs: 500,
    retryBaseMs: 5,
    retryMaxMs: 15,
    onError: (message) => errors.push(message),
  });
  try {
    directory.start();
    await waitFor(() => rooms.seen.filter((entry) => entry.path === "/hosts/register").length >= 3, "third registration attempt");
    await waitFor(() => directory.isRegistered, "registration recovery");
    assert.equal(rooms.seen.filter((entry) => entry.path === "/hosts/register").length, 3);
    assert.ok(errors.some((message) => message.includes("refused")));
  } finally {
    directory.stop();
  }
});
