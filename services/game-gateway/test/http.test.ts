import assert from "node:assert/strict";
import { test } from "node:test";
import {
  LocalHostAgent,
  connectTunnel,
  httpRequest,
  readTunnel,
  sendHttpResponse,
  startGateway,
  startLocalHost,
  stopWebSocket,
  waitUntil,
} from "./helpers.js";

test("health and unknown hosts/routes", async () => {
  const gateway = await startGateway();
  try {
    const health = await httpRequest(`${gateway.base}/health`);
    assert.equal(health.status, 200);
    assert.equal(health.headers["access-control-allow-origin"], "*");
    assert.deepEqual(JSON.parse(health.body.toString()), {
      ok: true,
      hosts: 0,
    });

    const offline = await httpRequest(`${gateway.base}/h/no-such-host/hello`);
    assert.equal(offline.status, 502);
    assert.deepEqual(JSON.parse(offline.body.toString()), {
      error: "host_offline",
    });

    const bad = await httpRequest(`${gateway.base}/h/bad%21id/hello`);
    assert.equal(bad.status, 404);

    const notFound = await httpRequest(`${gateway.base}/elsewhere`);
    assert.equal(notFound.status, 404);

    const hosts = await httpRequest(`${gateway.base}/__hosts`);
    assert.equal(hosts.status, 200);
    assert.deepEqual(JSON.parse(hosts.body.toString()), { hosts: [] });
  } finally {
    await gateway.stop();
  }
});

test("HTTP GET, query, body, status and headers cross a real local host", async () => {
  const gateway = await startGateway();
  const local = await startLocalHost();
  const agent = await LocalHostAgent.start(
    gateway.wsBase,
    "http-host",
    local.port,
  );
  try {
    const health = await httpRequest(`${gateway.base}/health`);
    assert.deepEqual(JSON.parse(health.body.toString()), {
      ok: true,
      hosts: 1,
    });
    const hosts = await httpRequest(`${gateway.base}/__hosts`);
    assert.deepEqual(JSON.parse(hosts.body.toString()), {
      hosts: ["http-host"],
    });

    const get = await httpRequest(
      `${gateway.base}/h/http-host/hello?x=1&y=two`,
      {
        headers: {
          Origin: "https://app.test",
          "X-Custom": "abc",
        },
      },
    );
    assert.equal(get.status, 201);
    assert.equal(get.headers["x-local"], "yes");
    assert.equal(
      get.headers["access-control-allow-origin"],
      "https://app.test",
    );
    const getBody = JSON.parse(get.body.toString()) as {
      method: string;
      url: string;
      headers: Record<string, string>;
    };
    assert.equal(getBody.method, "GET");
    assert.equal(getBody.url, "/hello?x=1&y=two");
    assert.equal(getBody.headers["x-custom"], "abc");
    assert.equal(getBody.headers.origin, "https://app.test");
    assert.equal(
      getBody.headers["x-forwarded-host"],
      `127.0.0.1:${gateway.port}`,
    );
    assert.equal(getBody.headers["x-forwarded-proto"], "http");

    const post = await httpRequest(`${gateway.base}/h/http-host/post?q=1`, {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: "hello body",
    });
    assert.equal(post.status, 201);
    const postBody = JSON.parse(post.body.toString()) as {
      method: string;
      url: string;
      body: string;
    };
    assert.equal(postBody.method, "POST");
    assert.equal(postBody.url, "/post?q=1");
    assert.equal(postBody.body, "hello body");

    const root = await httpRequest(`${gateway.base}/h/http-host?z=1`);
    const rootBody = JSON.parse(root.body.toString()) as { url: string };
    assert.equal(rootBody.url, "/?z=1");

    const preflight = await httpRequest(`${gateway.base}/h/http-host/thing`, {
      method: "OPTIONS",
      headers: {
        Origin: "https://app.test",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type",
      },
    });
    assert.equal(preflight.status, 204);
    assert.equal(
      preflight.headers["access-control-allow-origin"],
      "https://app.test",
    );
    assert.equal(
      preflight.headers["access-control-allow-methods"],
      "GET, POST, OPTIONS",
    );
  } finally {
    await agent.close();
    await local.close();
    await gateway.stop();
  }
});

test("tunnel request fields are correct and hop-by-hop headers are removed", async () => {
  const gateway = await startGateway();
  const host = await connectTunnel(gateway.wsBase, "proto-host");
  const reader = readTunnel(host);
  try {
    const pending = httpRequest(`${gateway.base}/h/proto-host/abc?x=1`, {
      method: "POST",
      headers: {
        "X-Custom": "yes",
        Origin: "https://app.test",
        Connection: "keep-alive, x-hop",
        "Keep-Alive": "timeout=5",
      },
      body: "hi",
    });
    const request = await reader.next("http");
    assert.equal(request.type, "http");
    assert.equal(typeof request.id, "string");
    assert.equal(request.method, "POST");
    assert.equal(request.path, "/abc?x=1");
    const headers = request.headers as Record<string, string>;
    assert.equal(headers["x-custom"], "yes");
    assert.equal(headers.origin, "https://app.test");
    for (const dropped of [
      "connection",
      "upgrade",
      "transfer-encoding",
      "keep-alive",
      "host",
      "content-length",
    ]) {
      assert.equal(
        headers[dropped],
        undefined,
        `${dropped} must not be forwarded`,
      );
    }
    assert.equal(Buffer.from(String(request.body), "base64").toString(), "hi");

    sendHttpResponse(host, String(request.id), {
      status: 202,
      headers: {
        "Content-Type": "text/plain",
        "X-From-Host": "1",
        Connection: "close",
        "Transfer-Encoding": "chunked",
      },
      body: "from host",
    });
    const reply = await pending;
    assert.equal(reply.status, 202);
    assert.equal(reply.headers["x-from-host"], "1");
    assert.equal(reply.headers["content-type"], "text/plain");
    assert.equal(reply.headers["content-length"], "9");
    assert.equal(reply.headers["transfer-encoding"], undefined);
    assert.equal(reply.body.toString(), "from host");
  } finally {
    await stopWebSocket(host);
    await gateway.stop();
  }
});

test("a disconnected host fails pending and later requests", async () => {
  const gateway = await startGateway();
  const host = await connectTunnel(gateway.wsBase, "gone");
  const reader = readTunnel(host);
  try {
    const pending = httpRequest(`${gateway.base}/h/gone/slow`);
    const request = await reader.next("http");
    assert.equal(request.type, "http");
    await stopWebSocket(host);
    const reply = await pending;
    assert.equal(reply.status, 502);
    assert.deepEqual(JSON.parse(reply.body.toString()), {
      error: "host_disconnected",
    });
    await waitUntil(
      () => gateway.gateway.hosted().length === 0,
      "the gateway to drop the host",
    );
    const after = await httpRequest(`${gateway.base}/h/gone/after`);
    assert.equal(after.status, 502);
    assert.deepEqual(JSON.parse(after.body.toString()), {
      error: "host_offline",
    });
    const health = await httpRequest(`${gateway.base}/health`);
    assert.deepEqual(JSON.parse(health.body.toString()), {
      ok: true,
      hosts: 0,
    });
  } finally {
    await gateway.stop();
  }
});

test("pending HTTP requests per host are bounded", async () => {
  const gateway = await startGateway({ maxPendingHttpPerHost: 2 });
  const host = await connectTunnel(gateway.wsBase, "pending");
  const reader = readTunnel(host);
  try {
    const first = httpRequest(`${gateway.base}/h/pending/one`);
    const firstRequest = await reader.next("http");
    const second = httpRequest(`${gateway.base}/h/pending/two`);
    const secondRequest = await reader.next("http");
    const third = httpRequest(`${gateway.base}/h/pending/three`, {
      timeoutMs: 1_000,
    });
    // The third request must not be forwarded; it is refused while two are waiting.
    const thirdReply = await third;
    assert.equal(thirdReply.status, 503);
    assert.deepEqual(JSON.parse(thirdReply.body.toString()), {
      error: "too_many_pending_requests",
    });
    sendHttpResponse(host, String(firstRequest.id), {
      status: 200,
      body: "one",
    });
    sendHttpResponse(host, String(secondRequest.id), {
      status: 200,
      body: "two",
    });
    assert.equal((await first).status, 200);
    assert.equal((await second).status, 200);
  } finally {
    await stopWebSocket(host);
    await gateway.stop();
  }
});

test("a silent host is dropped by the tunnel heartbeat", async () => {
  const gateway = await startGateway({ heartbeatIntervalMs: 60 });
  const host = await connectTunnel(gateway.wsBase, "silent", {
    autoPong: false,
  });
  const reader = readTunnel(host);
  try {
    const pending = httpRequest(`${gateway.base}/h/silent/thing`);
    await reader.next("http");
    await waitUntil(
      () => gateway.gateway.hosted().length === 0,
      "the heartbeat to drop the silent host",
      3_000,
    );
    const reply = await pending;
    assert.equal(reply.status, 502);
    assert.deepEqual(JSON.parse(reply.body.toString()), {
      error: "host_disconnected",
    });
  } finally {
    await stopWebSocket(host);
    await gateway.stop();
  }
});

test("a host that does not answer times out, and a late response is ignored", async () => {
  const gateway = await startGateway({ requestTimeoutMs: 150 });
  const host = await connectTunnel(gateway.wsBase, "slow");
  const reader = readTunnel(host);
  try {
    const sentAt = Date.now();
    const slow = await httpRequest(`${gateway.base}/h/slow/first`, {
      timeoutMs: 2_000,
    });
    const request = await reader.next("http");
    assert.equal(slow.status, 504);
    assert.deepEqual(JSON.parse(slow.body.toString()), {
      error: "host_timeout",
    });
    assert.ok(
      Date.now() - sentAt >= 100,
      "the timeout should actually have waited",
    );

    sendHttpResponse(host, String(request.id), {
      status: 200,
      body: "too late",
    });
    await new Promise((resolve) => setTimeout(resolve, 30));

    const pending = httpRequest(`${gateway.base}/h/slow/second`);
    const next = await reader.next("http");
    sendHttpResponse(host, String(next.id), { status: 200, body: "ok" });
    const reply = await pending;
    assert.equal(reply.status, 200);
    assert.equal(reply.body.toString(), "ok");
  } finally {
    await stopWebSocket(host);
    await gateway.stop();
  }
});

test("an oversized request body is refused before it reaches the host", async () => {
  const gateway = await startGateway({ maxRequestBodyBytes: 1024 });
  const host = await connectTunnel(gateway.wsBase, "small");
  const reader = readTunnel(host);
  try {
    const tooBig = await httpRequest(`${gateway.base}/h/small/big`, {
      method: "POST",
      body: Buffer.alloc(1025, "x"),
    });
    assert.equal(tooBig.status, 413);
    assert.deepEqual(JSON.parse(tooBig.body.toString()), {
      error: "payload_too_large",
    });

    const pending = httpRequest(`${gateway.base}/h/small/small`, {
      method: "POST",
      body: "ok",
    });
    const request = await reader.next("http");
    assert.equal(
      request.path,
      "/small",
      "the oversized request must not be forwarded",
    );
    sendHttpResponse(host, String(request.id), {
      status: 200,
      body: "small ok",
    });
    const reply = await pending;
    assert.equal(reply.status, 200);
    assert.equal(reply.body.toString(), "small ok");
  } finally {
    await stopWebSocket(host);
    await gateway.stop();
  }
});

test("malformed tunnel JSON closes the tunnel and fails its pending request", async () => {
  const gateway = await startGateway();
  const host = await connectTunnel(gateway.wsBase, "bad-json");
  const reader = readTunnel(host);
  try {
    const closed = new Promise<number>((resolve) => {
      host.once("close", (code) => resolve(code));
    });
    const pending = httpRequest(`${gateway.base}/h/bad-json/thing`);
    await reader.next("http");
    host.send("{not json");
    const reply = await pending;
    assert.equal(reply.status, 502);
    assert.deepEqual(JSON.parse(reply.body.toString()), {
      error: "host_disconnected",
    });
    assert.equal(await closed, 1008);
    await waitUntil(
      () => gateway.gateway.hosted().length === 0,
      "the bad tunnel to be removed",
    );
  } finally {
    await gateway.stop();
  }
});

test("per-host tokens gate the tunnel and an admin token gates the host listing", async () => {
  const gateway = await startGateway({
    tunnelTokens: { tok: "tok-secret", tok2: "tok2-secret" },
    adminToken: "admin-secret",
  });
  try {
    await assert.rejects(
      connectTunnel(gateway.wsBase, "tok"),
      (error: Error & { status?: number }) => error.status === 401,
    );
    await assert.rejects(
      connectTunnel(gateway.wsBase, "tok", { token: "wrong" }),
      (error: Error & { status?: number }) => error.status === 401,
    );
    // A token belonging to another host is not accepted for this host.
    await assert.rejects(
      connectTunnel(gateway.wsBase, "tok", { token: "tok2-secret" }),
      (error: Error & { status?: number }) => error.status === 401,
    );
    await assert.rejects(
      connectTunnel(gateway.wsBase, "tok", {
        token: "wrong",
        tokenIn: "header",
      }),
      (error: Error & { status?: number }) => error.status === 401,
    );
    // A host id with no configured token cannot connect even if it knows another host's token.
    await assert.rejects(
      connectTunnel(gateway.wsBase, "other", { token: "tok-secret" }),
      (error: Error & { status?: number }) => error.status === 401,
    );

    const unauthorized = await httpRequest(`${gateway.base}/__hosts`);
    assert.equal(unauthorized.status, 401);

    const host = await connectTunnel(gateway.wsBase, "tok", {
      token: "tok-secret",
    });
    assert.equal(gateway.gateway.hosted().length, 1);
    const hosts = await httpRequest(`${gateway.base}/__hosts`, {
      headers: { "x-tunnel-token": "admin-secret" },
    });
    assert.equal(hosts.status, 200);
    assert.deepEqual(JSON.parse(hosts.body.toString()), { hosts: ["tok"] });
    await stopWebSocket(host);

    const headerHost = await connectTunnel(gateway.wsBase, "tok2", {
      token: "tok2-secret",
      tokenIn: "header",
    });
    assert.equal(gateway.gateway.hosted().length, 1);
    await stopWebSocket(headerHost);
    await waitUntil(
      () => gateway.gateway.hosted().length === 0,
      "host disconnect",
    );
  } finally {
    await gateway.stop();
  }
});

test("a duplicate host id replaces the old tunnel", async () => {
  const gateway = await startGateway();
  const first = await connectTunnel(gateway.wsBase, "same-id");
  const firstClosed = new Promise<number>((resolve) => {
    first.once("close", (code) => resolve(code));
  });
  try {
    const second = await connectTunnel(gateway.wsBase, "same-id");
    const secondReader = readTunnel(second);
    assert.equal(await firstClosed, 4001);
    assert.deepEqual(gateway.gateway.hosted(), ["same-id"]);
    assert.equal(
      gateway.gateway.hostBaseUrl("same-id"),
      "http://127.0.0.1:3120/h/same-id",
    );

    const pending = httpRequest(`${gateway.base}/h/same-id/who`);
    const request = await secondReader.next("http");
    sendHttpResponse(second, String(request.id), {
      status: 200,
      body: "second",
    });
    const reply = await pending;
    assert.equal(reply.status, 200);
    assert.equal(reply.body.toString(), "second");
    await stopWebSocket(second);
    await waitUntil(
      () => gateway.gateway.hosted().length === 0,
      "second host disconnect",
    );
  } finally {
    await stopWebSocket(first);
    await gateway.stop();
  }
});

test("an oversized or malformed host response becomes a 502", async () => {
  const gateway = await startGateway({ maxResponseBodyBytes: 64 });
  const host = await connectTunnel(gateway.wsBase, "resp");
  const reader = readTunnel(host);
  try {
    const tooBig = httpRequest(`${gateway.base}/h/resp/big`);
    const bigRequest = await reader.next("http");
    sendHttpResponse(host, String(bigRequest.id), {
      status: 200,
      body: Buffer.alloc(65, "x"),
    });
    const bigReply = await tooBig;
    assert.equal(bigReply.status, 502);
    assert.deepEqual(JSON.parse(bigReply.body.toString()), {
      error: "bad_host_response",
    });

    const bad = httpRequest(`${gateway.base}/h/resp/bad`);
    const badRequest = await reader.next("http");
    host.send(
      JSON.stringify({
        type: "httpResponse",
        id: badRequest.id,
        status: 200,
        headers: {},
        body: "not base64!",
      }),
    );
    const badReply = await bad;
    assert.equal(badReply.status, 502);
    assert.deepEqual(JSON.parse(badReply.body.toString()), {
      error: "bad_host_response",
    });
  } finally {
    await stopWebSocket(host);
    await gateway.stop();
  }
});

test("HTTP clients cannot address a URL outside the /h prefix", async () => {
  const gateway = await startGateway();
  try {
    const reply = await httpRequest(`${gateway.base}/h/`); // no host id
    assert.equal(reply.status, 404);
    const encodedSeparator = await httpRequest(`${gateway.base}/h/a%2Fb/thing`);
    assert.equal(encodedSeparator.status, 404);
    const doubleSlash = await httpRequest(`${gateway.base}/h/a//thing`);
    assert.equal(doubleSlash.status, 404);
    // A request target that looks like an absolute URL is not a host path.
    const absolute = await httpRequest(`${gateway.base}/http://127.0.0.1:1/x`);
    assert.equal(absolute.status, 404);
  } finally {
    await gateway.stop();
  }
});

test("Binary frames are a regular WebSocket payload; the tunnel itself uses JSON", async () => {
  const gateway = await startGateway();
  const host = await connectTunnel(gateway.wsBase, "bin");
  const reader = readTunnel(host);
  try {
    const pending = httpRequest(`${gateway.base}/h/bin/x`);
    const request = await reader.next("http");
    sendHttpResponse(host, String(request.id), { status: 200, body: "ok" });
    const reply = await pending;
    assert.equal(reply.status, 200);

    host.send(Buffer.from([0, 1, 2, 3]));
    const closed = await new Promise<number>((resolve) => {
      host.once("close", (code) => resolve(code));
    });
    assert.equal(closed, 1008);
    await waitUntil(
      () => gateway.gateway.hosted().length === 0,
      "binary tunnel close",
    );
  } finally {
    await gateway.stop();
  }
});
