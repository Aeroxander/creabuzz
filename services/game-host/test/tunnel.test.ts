import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { after, test } from "node:test";
import { WebSocketServer, type WebSocket } from "ws";
import { TunnelClient } from "../src/tunnel.js";
import { freePort, waitFor } from "./helpers.js";

const cleanups: Array<() => Promise<void>> = [];
after(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

function base64(text: string | Buffer): string {
  return Buffer.from(text).toString("base64");
}

function readBody(request: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => resolve(Buffer.concat(chunks)));
  });
}

async function localEchoServer(): Promise<{ port: number; closed: Promise<string> }> {
  let resolveClosed: (path: string) => void = () => {};
  const closed = new Promise<string>((resolve) => {
    resolveClosed = resolve;
  });
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    void readBody(request).then((body) => {
      if (request.url?.startsWith("/echo")) {
        response.writeHead(201, { "content-type": "application/json", "x-local": "yes" });
        response.end(
          JSON.stringify({
            method: request.method,
            url: request.url,
            body: body.toString("utf8"),
            authorization: request.headers.authorization ?? null,
          }),
        );
        return;
      }
      response.writeHead(200, { "content-type": "application/json" });
      response.end('{"ok":true}');
    });
  });
  const wss = new WebSocketServer({ server });
  wss.on("connection", (socket, request) => {
    if (request.url?.startsWith("/closeself")) {
      resolveClosed(request.url);
      socket.close(1000, "bye");
      return;
    }
    socket.on("message", (data, isBinary) => {
      socket.send(data, { binary: isBinary });
    });
  });
  const port = await freePort();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  cleanups.push(
    () =>
      new Promise<void>((resolve) => {
        for (const client of wss.clients) client.terminate();
        wss.close(() => {
          server.close(() => resolve());
          server.closeAllConnections?.();
        });
      }),
  );
  return { port, closed };
}

interface FakeGateway {
  port: number;
  url: string;
  connections: string[];
  socket: () => WebSocket;
  send: (message: unknown) => void;
  waitForMessage: (predicate: (message: Record<string, unknown>) => boolean) => Promise<Record<string, unknown>>;
}

async function fakeGateway(): Promise<FakeGateway> {
  const connections: string[] = [];
  const received: Array<Record<string, unknown>> = [];
  let current: WebSocket | undefined;
  const wss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await new Promise<void>((resolve) => wss.once("listening", resolve));
  const address = wss.address();
  const port = typeof address === "object" && address ? address.port : 0;
  wss.on("connection", (socket, request) => {
    current = socket;
    connections.push(request.url ?? "");
    socket.on("message", (data) => {
      try {
        received.push(JSON.parse(String(data)) as Record<string, unknown>);
      } catch {
        // A malformed host message is a test failure seen via the timeout.
      }
    });
  });
  cleanups.push(
    () =>
      new Promise<void>((resolve) => {
        for (const client of wss.clients) client.terminate();
        wss.close(() => resolve());
      }),
  );
  const gateway: FakeGateway = {
    port,
    url: `ws://127.0.0.1:${port}`,
    connections,
    socket: () => {
      if (!current) throw new Error("no gateway socket yet");
      return current;
    },
    send: (message) => {
      gateway.socket().send(JSON.stringify(message));
    },
    waitForMessage: (predicate) => {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("timed out waiting for tunnel message")), 3_000);
        const poll = () => {
          const found = received.find(predicate);
          if (found) {
            clearTimeout(timer);
            resolve(found);
            return;
          }
          setTimeout(poll, 10);
        };
        poll();
      });
    },
  };
  return gateway;
}

test("forwards HTTP and WebSocket traffic through a fake gateway", async () => {
  const local = await localEchoServer();
  const gateway = await fakeGateway();
  const tunnel = new TunnelClient({
    gatewayUrl: gateway.url,
    hostId: "host-42",
    token: "tunnel-token",
    localHost: "127.0.0.1",
    localPort: local.port,
    reconnectBaseMs: 50,
    reconnectMaxMs: 100,
  });
  cleanups.push(async () => tunnel.stop());
  tunnel.start();
  await waitFor(() => gateway.connections.length === 1, "tunnel connection");
  assert.match(gateway.connections[0] ?? "", /\/__tunnel\?/);
  const query = new URL(gateway.connections[0] ?? "", "ws://gateway").searchParams;
  assert.equal(query.get("hostId"), "host-42");
  assert.equal(query.get("token"), "tunnel-token");
  await waitFor(() => tunnel.connected, "tunnel open");

  const httpReply = gateway.waitForMessage((message) => message.type === "httpResponse" && message.id === "http-1");
  gateway.send({
    type: "http",
    id: "http-1",
    method: "POST",
    path: "/echo?x=1",
    headers: { authorization: "Bearer ticket", "content-type": "application/json" },
    body: base64("hello"),
  });
  const reply = await httpReply;
  assert.equal(reply.status, 201);
  assert.equal((reply.headers as Record<string, string>)["x-local"], "yes");
  const echoed = JSON.parse(Buffer.from(String(reply.body), "base64").toString("utf8")) as {
    method: string;
    url: string;
    body: string;
    authorization: string;
  };
  assert.equal(echoed.method, "POST");
  assert.equal(echoed.url, "/echo?x=1");
  assert.equal(echoed.body, "hello");
  assert.equal(echoed.authorization, "Bearer ticket");

  gateway.send({
    type: "wsOpen",
    id: "ws-1",
    path: "/ws?session=abc",
    headers: { origin: "http://game.test" },
  });
  gateway.send({ type: "wsData", id: "ws-1", data: base64("ping") });
  const echoedWs = await gateway.waitForMessage(
    (message) => message.type === "wsData" && message.id === "ws-1" && message.data === base64("ping"),
  );
  assert.equal(echoedWs.data, base64("ping"));

  // The local side closing makes the host tell the gateway.
  gateway.send({ type: "wsOpen", id: "ws-close", path: "/closeself", headers: {} });
  const closed = await gateway.waitForMessage(
    (message) => message.type === "wsClose" && message.id === "ws-close",
  );
  assert.equal(closed.type, "wsClose");
  assert.ok((await local.closed).startsWith("/closeself"));

  // Gateway closing the client closes the local socket without echoing another close.
  gateway.send({ type: "wsOpen", id: "ws-2", path: "/ws?session=def", headers: {} });
  await new Promise((resolve) => setTimeout(resolve, 50));
  gateway.send({ type: "wsClose", id: "ws-2" });
  gateway.send({ type: "wsData", id: "ws-1", data: base64("after-close") });
  await new Promise((resolve) => setTimeout(resolve, 100));
  tunnel.stop();
});

test("reconnects to the gateway after the tunnel drops", async () => {
  const local = await localEchoServer();
  const gateway = await fakeGateway();
  const tunnel = new TunnelClient({
    gatewayUrl: gateway.url,
    hostId: "reconnect-host",
    localHost: "127.0.0.1",
    localPort: local.port,
    reconnectBaseMs: 30,
    reconnectMaxMs: 60,
  });
  cleanups.push(async () => tunnel.stop());
  tunnel.start();
  await waitFor(() => gateway.connections.length === 1, "first tunnel connection");
  await waitFor(() => tunnel.connected, "first tunnel open");
  gateway.socket().close();
  await waitFor(() => gateway.connections.length >= 2, "tunnel reconnection");
  await waitFor(() => tunnel.connected, "second tunnel open");
  assert.equal(new URL(gateway.connections[1] ?? "", "ws://gateway").searchParams.get("hostId"), "reconnect-host");
  tunnel.stop();
});
