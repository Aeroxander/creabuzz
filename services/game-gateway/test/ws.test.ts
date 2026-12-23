import assert from "node:assert/strict";
import { test } from "node:test";
import { WebSocket } from "ws";
import {
  LocalHostAgent,
  connectTunnel,
  readTunnel,
  startGateway,
  startLocalHost,
  stopWebSocket,
  waitForOpen,
  waitUntil,
} from "./helpers.js";

function nextFrame(
  ws: WebSocket,
): Promise<{ data: Buffer; isBinary: boolean }> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off("message", onMessage);
      reject(new Error("timed out waiting for a WebSocket frame"));
    }, 3_000);
    const onMessage = (data: WebSocket.RawData, isBinary: boolean) => {
      clearTimeout(timer);
      ws.off("message", onMessage);
      resolve({ data: Buffer.from(data as ArrayBuffer), isBinary });
    };
    ws.on("message", onMessage);
  });
}

function closeCode(ws: WebSocket): Promise<number> {
  if (ws.readyState === WebSocket.CLOSED) return Promise.resolve(-1);
  return new Promise((resolve) => {
    ws.once("close", (code) => resolve(code));
  });
}

function expectWsRejected(url: string, status: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.once("open", () => {
      ws.terminate();
      reject(new Error("the WebSocket upgrade should have been rejected"));
    });
    ws.once("unexpected-response", (_request, response) => {
      const got = response.statusCode ?? 0;
      response.resume();
      ws.terminate();
      try {
        assert.equal(got, status);
        resolve();
      } catch (error) {
        reject(error);
      }
    });
    ws.once("error", (error) => reject(error));
  });
}

function base64(text: string | Buffer): string {
  return Buffer.from(text).toString("base64");
}

test("player WebSocket frames echo through a real local ws server, and both close directions propagate", async () => {
  const gateway = await startGateway();
  const local = await startLocalHost();
  const agent = await LocalHostAgent.start(
    gateway.wsBase,
    "ws-host",
    local.port,
  );
  const client = new WebSocket(`${gateway.wsBase}/h/ws-host/ws?room=1`, {
    headers: { Origin: "https://app.test", "X-Custom": "client" },
  });
  const second = new WebSocket(`${gateway.wsBase}/h/ws-host/ws?room=2`);
  try {
    await waitForOpen(client);
    await waitUntil(
      () => local.events.includes("open:/ws?room=1"),
      "the local WebSocket to open",
    );
    assert.equal(gateway.gateway.hosted().length, 1);

    const received: Buffer[] = [];
    const gotThree = new Promise<void>((resolve) => {
      client.on("message", (data) => {
        received.push(Buffer.from(data as ArrayBuffer));
        if (received.length === 3) resolve();
      });
    });
    client.send(Buffer.from("one"));
    client.send(Buffer.from("two"));
    client.send(Buffer.from([0, 1, 2, 3]));
    await gotThree;
    assert.deepEqual(received, [
      Buffer.from("one"),
      Buffer.from("two"),
      Buffer.from([0, 1, 2, 3]),
    ]);

    // Client → gateway → host → local closes the local socket; the tunnel itself stays up.
    const clientClosed = closeCode(client);
    client.close(1000);
    assert.equal(await clientClosed, 1000);
    await waitUntil(
      () => local.events.includes("close:/ws?room=1"),
      "the local WebSocket to close after the player leaves",
    );
    assert.equal(gateway.gateway.hosted().length, 1);

    // Local closes → gateway tells the host/player and the player's socket closes.
    await waitForOpen(second);
    await waitUntil(
      () => local.events.includes("open:/ws?room=2"),
      "the second local WebSocket to open",
    );
    const secondClosed = closeCode(second);
    second.send("close");
    assert.equal(await secondClosed, 1000);
    await waitUntil(
      () => local.events.includes("close:/ws?room=2"),
      "the local WebSocket to close after the host closes it",
    );
  } finally {
    await stopWebSocket(client);
    await stopWebSocket(second);
    await agent.close();
    await local.close();
    await gateway.stop();
  }
});

test("early player frames, wsOpen paths/headers, host closes, and frame caps work on the wire protocol", async () => {
  const gateway = await startGateway({ maxWsFrameBytes: 128 });
  const host = await connectTunnel(gateway.wsBase, "proto-ws");
  const reader = readTunnel(host);
  const client = new WebSocket(`${gateway.wsBase}/h/proto-ws/ws?x=1`, {
    headers: { Origin: "https://app.test", "X-Custom": "hello" },
  });
  try {
    await waitForOpen(client);
    const open = await reader.next("wsOpen");
    assert.equal(typeof open.id, "string");
    assert.equal(open.path, "/ws?x=1");
    const headers = open.headers as Record<string, string>;
    assert.equal(headers.origin, "https://app.test");
    assert.equal(headers["x-custom"], "hello");
    assert.equal(headers["sec-websocket-key"], undefined);
    assert.equal(headers.connection, undefined);

    // The host has not opened any local socket yet; the frame is still forwarded, to be queued by the host agent.
    client.send(Buffer.from("early"));
    const early = await reader.next("wsData");
    assert.equal(early.id, open.id);
    assert.equal(Buffer.from(String(early.data), "base64").toString(), "early");

    const reply = nextFrame(client);
    host.send(
      JSON.stringify({ type: "wsData", id: open.id, data: base64("reply") }),
    );
    assert.deepEqual(await reply, {
      data: Buffer.from("reply"),
      isBinary: true,
    });

    const closed = closeCode(client);
    host.send(JSON.stringify({ type: "wsClose", id: open.id }));
    assert.equal(await closed, 1000);
    await waitUntil(
      () => gateway.gateway.hosted().length === 1,
      "tunnel still connected",
    );

    // A player who leaves before the host opens its local side still sends wsClose to the host.
    const earlyClose = new WebSocket(`${gateway.wsBase}/h/proto-ws/ws?early=1`);
    await waitForOpen(earlyClose);
    const earlyOpen = await reader.next("wsOpen");
    const earlyClosed = closeCode(earlyClose);
    earlyClose.close(1000);
    assert.equal(await earlyClosed, 1000);
    const earlyHostClose = await reader.next("wsClose");
    assert.equal(earlyHostClose.id, earlyOpen.id);
  } finally {
    await stopWebSocket(client);
    await stopWebSocket(host);
  }

  // Host data larger than the per-frame cap closes the affected player with 1011 and tells the host to close it.
  const host2 = await connectTunnel(gateway.wsBase, "proto-ws-big");
  const reader2 = readTunnel(host2);
  const client2 = new WebSocket(`${gateway.wsBase}/h/proto-ws-big/ws`);
  try {
    await waitForOpen(client2);
    const open2 = await reader2.next("wsOpen");
    const closed2 = closeCode(client2);
    host2.send(
      JSON.stringify({
        type: "wsData",
        id: open2.id,
        data: base64(Buffer.alloc(129, "x")),
      }),
    );
    assert.equal(await closed2, 1011);
    const wsClose = await reader2.next("wsClose");
    assert.equal(wsClose.id, open2.id);

    const client3 = new WebSocket(`${gateway.wsBase}/h/proto-ws-big/ws`);
    await waitForOpen(client3);
    const open3 = await reader2.next("wsOpen");
    const closed3 = closeCode(client3);
    client3.send(Buffer.alloc(129, "y"));
    assert.equal(await closed3, 1009);
    const wsClose3 = await reader2.next("wsClose");
    assert.equal(wsClose3.id, open3.id);
  } finally {
    await stopWebSocket(client2);
    await stopWebSocket(host2);
    await gateway.stop();
  }
});

test("unknown hosts reject WebSocket upgrades, and a host disconnect closes its players", async () => {
  const gateway = await startGateway();
  const local = await startLocalHost();
  const agent = await LocalHostAgent.start(
    gateway.wsBase,
    "closing-host",
    local.port,
  );
  try {
    await expectWsRejected(`${gateway.wsBase}/h/no-such-host/ws`, 502);

    const client = new WebSocket(`${gateway.wsBase}/h/closing-host/ws?room=1`);
    await waitForOpen(client);
    await waitUntil(
      () => local.events.includes("open:/ws?room=1"),
      "the local WebSocket to open",
    );
    const closed = closeCode(client);
    await agent.close();
    assert.equal(await closed, 1011);
    await waitUntil(
      () => gateway.gateway.hosted().length === 0,
      "the gateway to drop the disconnected host",
    );
    await waitUntil(
      () => local.events.includes("close:/ws?room=1"),
      "the local WebSocket to close when the tunnel goes away",
    );
    await expectWsRejected(`${gateway.wsBase}/h/closing-host/ws`, 502);
    const health = await fetch(`${gateway.base}/health`).then((response) =>
      response.json(),
    );
    assert.deepEqual(health, { ok: true, hosts: 0 });
  } finally {
    await agent.close();
    await local.close();
    await gateway.stop();
  }
});

test("a replacement host closes the old tunnel's WebSocket clients", async () => {
  const gateway = await startGateway();
  const first = await connectTunnel(gateway.wsBase, "replace-ws");
  const reader = readTunnel(first);
  const client = new WebSocket(`${gateway.wsBase}/h/replace-ws/ws`);
  try {
    await waitForOpen(client);
    const open = await reader.next("wsOpen");
    assert.equal(typeof open.id, "string");
    const closed = closeCode(client);
    const second = await connectTunnel(gateway.wsBase, "replace-ws");
    assert.equal(await closed, 1011);
    assert.deepEqual(gateway.gateway.hosted(), ["replace-ws"]);
    await stopWebSocket(second);
  } finally {
    await stopWebSocket(client);
    await stopWebSocket(first);
    await gateway.stop();
  }
});
