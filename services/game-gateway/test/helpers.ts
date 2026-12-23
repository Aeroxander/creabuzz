import http, {
  type IncomingHttpHeaders,
  type OutgoingHttpHeaders,
} from "node:http";
import type { AddressInfo } from "node:net";
import { type RawData, WebSocket, WebSocketServer } from "ws";
import {
  createGateway,
  type GameGateway,
  type GatewayOptions,
} from "../src/gateway.js";
import {
  collectNodeResponseHeaders,
  encodeBase64,
  type HeaderRecord,
} from "../src/protocol.js";

export interface RunningGateway {
  gateway: GameGateway;
  port: number;
  base: string;
  wsBase: string;
  stop: () => Promise<void>;
}

export async function startGateway(
  options: GatewayOptions = {},
): Promise<RunningGateway> {
  const gateway = createGateway(options);
  await new Promise<void>((resolve, reject) => {
    gateway.server.once("error", reject);
    gateway.server.listen(0, "127.0.0.1", () => {
      gateway.server.off("error", reject);
      resolve();
    });
  });
  const address = gateway.server.address() as AddressInfo;
  return {
    gateway,
    port: address.port,
    base: `http://127.0.0.1:${address.port}`,
    wsBase: `ws://127.0.0.1:${address.port}`,
    stop: () => gateway.close(),
  };
}

export interface HttpReply {
  status: number;
  headers: IncomingHttpHeaders;
  body: Buffer;
}

export function httpRequest(
  url: string,
  options: {
    method?: string;
    headers?: OutgoingHttpHeaders;
    body?: string | Buffer;
    timeoutMs?: number;
  } = {},
): Promise<HttpReply> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const request = http.request(
      {
        hostname: parsed.hostname,
        port: parsed.port,
        path: `${parsed.pathname}${parsed.search}`,
        method: options.method ?? "GET",
        headers: options.headers,
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("end", () => {
          resolve({
            status: response.statusCode ?? 0,
            headers: response.headers,
            body: Buffer.concat(chunks),
          });
        });
      },
    );
    request.on("error", reject);
    request.setTimeout(options.timeoutMs ?? 5_000, () => {
      request.destroy(new Error("test HTTP request timed out"));
    });
    if (options.body !== undefined) request.write(options.body);
    request.end();
  });
}

export async function waitUntil(
  condition: () => boolean,
  what = "the condition",
  timeoutMs = 2_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`timed out waiting for ${what}`);
}

export interface TunnelReader {
  next<T = Record<string, unknown>>(
    type: string,
    timeoutMs?: number,
  ): Promise<T>;
}

/** Read typed JSON messages from one tunnel socket, buffering messages that arrive before `next()`. */
export function readTunnel(ws: WebSocket): TunnelReader {
  const queued: Array<Record<string, unknown>> = [];
  const waiters: Array<{
    type: string;
    resolve: (message: Record<string, unknown>) => void;
    reject: (error: Error) => void;
    timer: NodeJS.Timeout;
  }> = [];

  ws.on("message", (raw) => {
    if (Array.isArray(raw)) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(Buffer.from(raw as ArrayBuffer).toString("utf8"));
    } catch {
      return;
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
    const message = parsed as Record<string, unknown>;
    const index = waiters.findIndex((waiter) => waiter.type === message.type);
    if (index !== -1) {
      const [waiter] = waiters.splice(index, 1);
      if (waiter) {
        clearTimeout(waiter.timer);
        waiter.resolve(message);
      }
    } else {
      queued.push(message);
    }
  });

  return {
    next<T = Record<string, unknown>>(
      type: string,
      timeoutMs = 3_000,
    ): Promise<T> {
      const index = queued.findIndex((message) => message.type === type);
      if (index !== -1) {
        const [message] = queued.splice(index, 1);
        return Promise.resolve(message as T);
      }
      return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => {
          const at = waiters.findIndex((waiter) => waiter.timer === timer);
          if (at !== -1) waiters.splice(at, 1);
          reject(new Error(`timed out waiting for tunnel message "${type}"`));
        }, timeoutMs);
        waiters.push({
          type,
          timer,
          resolve: (message) => resolve(message as T),
          reject,
        });
      });
    },
  };
}

export interface TunnelConnectOptions {
  token?: string;
  tokenIn?: "query" | "header";
  /** Set false to impersonate a dead/silent host for heartbeat tests. */
  autoPong?: boolean;
}

/** Open the host side of the tunnel. Rejects with `.status` when the gateway refuses the upgrade. */
export async function connectTunnel(
  webSocketBase: string,
  hostId: string,
  options: TunnelConnectOptions = {},
): Promise<WebSocket> {
  let url = `${webSocketBase}/__tunnel?hostId=${encodeURIComponent(hostId)}`;
  if (options.token && options.tokenIn !== "header") {
    url += `&token=${encodeURIComponent(options.token)}`;
  }
  const headers: Record<string, string> =
    options.token && options.tokenIn === "header"
      ? { "x-tunnel-token": options.token }
      : {};
  const ws = new WebSocket(url, { headers, autoPong: options.autoPong });
  await new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      ws.off("open", onOpen);
      ws.off("error", onError);
      ws.off("unexpected-response", onUnexpected);
    };
    const onOpen = () => {
      cleanup();
      resolve();
    };
    const onError = (error: Error) => {
      cleanup();
      reject(error);
    };
    const onUnexpected = (
      _request: http.ClientRequest,
      response: http.IncomingMessage,
    ) => {
      const status = response.statusCode ?? 0;
      response.resume();
      cleanup();
      reject(
        Object.assign(new Error(`tunnel rejected with ${status}`), { status }),
      );
    };
    ws.once("open", onOpen);
    ws.once("error", onError);
    ws.once("unexpected-response", onUnexpected);
  });
  return ws;
}

export async function waitForOpen(ws: WebSocket): Promise<void> {
  if (ws.readyState === WebSocket.OPEN) return;
  await new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });
}

export function sendHttpResponse(
  ws: WebSocket,
  id: string,
  response: { status: number; headers?: HeaderRecord; body?: Buffer | string },
): void {
  const body =
    typeof response.body === "string"
      ? Buffer.from(response.body, "utf8")
      : (response.body ?? Buffer.alloc(0));
  ws.send(
    JSON.stringify({
      type: "httpResponse",
      id,
      status: response.status,
      headers: response.headers ?? {},
      body: encodeBase64(body),
    }),
  );
}

export async function stopWebSocket(ws: WebSocket): Promise<void> {
  if (ws.readyState === WebSocket.CLOSED) return;
  await new Promise<void>((resolve) => {
    ws.once("close", () => resolve());
    ws.close();
    setTimeout(() => {
      if (ws.readyState !== WebSocket.CLOSED) ws.terminate();
      resolve();
    }, 500).unref();
  });
}

/** A tiny HTTP + WebSocket server standing in for a creator's local Colyseus process. */
export interface LocalHost {
  port: number;
  server: http.Server;
  /** `open:<path>` and `close:<path>` for the local WebSocket connections, for close-propagation assertions. */
  events: string[];
  close: () => Promise<void>;
}

export async function startLocalHost(): Promise<LocalHost> {
  const wss = new WebSocketServer({ noServer: true });
  const events: string[] = [];
  const server = http.createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      if (request.method === "OPTIONS") {
        response.writeHead(204, {
          "access-control-allow-origin": String(request.headers.origin ?? "*"),
          "access-control-allow-headers": "content-type, x-custom",
          "access-control-allow-methods": "GET, POST, OPTIONS",
        });
        response.end();
        return;
      }
      response.writeHead(201, {
        "content-type": "application/json",
        "x-local": "yes",
        "access-control-allow-origin": "https://app.test",
      });
      response.end(
        JSON.stringify({
          method: request.method,
          url: request.url,
          headers: request.headers,
          body: Buffer.concat(chunks).toString("utf8"),
        }),
      );
    });
  });
  server.on("upgrade", (request, socket, head) => {
    let pathname = "";
    try {
      pathname = new URL(request.url ?? "/", "http://local").pathname;
    } catch {
      socket.destroy();
      return;
    }
    if (pathname !== "/ws") {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit("connection", ws, request);
    });
  });
  wss.on("connection", (ws, request) => {
    const path = request.url ?? "";
    events.push(`open:${path}`);
    ws.on("close", () => events.push(`close:${path}`));
    ws.on("message", (data, isBinary) => {
      if (Buffer.from(data as ArrayBuffer).toString("utf8") === "close") {
        ws.close(4001, "local closing");
        return;
      }
      ws.send(data, { binary: isBinary });
    });
  });
  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve()),
  );
  const port = (server.address() as AddressInfo).port;
  return {
    port,
    server,
    events,
    close: async () => {
      for (const client of wss.clients) client.terminate();
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
    },
  };
}

interface LocalClient {
  ws: WebSocket;
  open: boolean;
  queue: Buffer[];
}

/**
 * The local half of a host agent, sufficient to exercise the tunnel: it forwards HTTP requests to a real local HTTP
 * server and WebSocket opens/data/closes to a real local ws server. The production host agent speaks the same protocol.
 */
export class LocalHostAgent {
  private readonly tunnel: WebSocket;
  private readonly localPort: number;
  private readonly clients = new Map<string, LocalClient>();
  private closed = false;

  private constructor(tunnel: WebSocket, localPort: number) {
    this.tunnel = tunnel;
    this.localPort = localPort;
    tunnel.on("message", (raw) => void this.onMessage(raw));
    tunnel.on("close", () => this.onTunnelClosed());
  }

  static async start(
    webSocketBase: string,
    hostId: string,
    localPort: number,
    options: TunnelConnectOptions = {},
  ): Promise<LocalHostAgent> {
    const ws = await connectTunnel(webSocketBase, hostId, options);
    return new LocalHostAgent(ws, localPort);
  }

  close(): Promise<void> {
    return stopWebSocket(this.tunnel);
  }

  private async onMessage(raw: RawData): Promise<void> {
    let message: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(
        Buffer.from(raw as ArrayBuffer).toString("utf8"),
      );
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
        return;
      message = parsed as Record<string, unknown>;
    } catch {
      return;
    }
    if (message.type === "http") await this.onHttp(message);
    else if (message.type === "wsOpen") this.onWsOpen(message);
    else if (message.type === "wsData") this.onWsData(message);
    else if (message.type === "wsClose") this.onWsClose(message);
  }

  private async onHttp(message: Record<string, unknown>): Promise<void> {
    if (typeof message.id !== "string") return;
    const method = typeof message.method === "string" ? message.method : "GET";
    const path = typeof message.path === "string" ? message.path : "/";
    const headers = (message.headers ?? {}) as HeaderRecord;
    const body = Buffer.from(String(message.body ?? ""), "base64");
    const localHeaders: OutgoingHttpHeaders = {
      ...headers,
      "content-length": String(body.length),
    };
    let reply: HttpReply;
    try {
      reply = await httpRequest(`http://127.0.0.1:${this.localPort}${path}`, {
        method,
        headers: localHeaders,
        body: body.length > 0 ? body : undefined,
      });
    } catch {
      this.send({
        type: "httpResponse",
        id: message.id,
        status: 502,
        headers: { "content-type": "text/plain" },
        body: encodeBase64(Buffer.from("local request failed")),
      });
      return;
    }
    this.send({
      type: "httpResponse",
      id: message.id,
      status: reply.status,
      headers: collectNodeResponseHeaders(reply.headers),
      body: encodeBase64(reply.body),
    });
  }

  private onWsOpen(message: Record<string, unknown>): void {
    if (typeof message.id !== "string" || typeof message.path !== "string")
      return;
    const headers = (message.headers ?? {}) as HeaderRecord;
    const local = new WebSocket(
      `ws://127.0.0.1:${this.localPort}${message.path}`,
      {
        headers,
      },
    );
    const state: LocalClient = { ws: local, open: false, queue: [] };
    this.clients.set(message.id, state);
    local.on("open", () => {
      state.open = true;
      for (const queued of state.queue) local.send(queued, { binary: true });
      state.queue = [];
    });
    local.on("message", (data, _isBinary) => {
      this.send({
        type: "wsData",
        id: message.id,
        data: encodeBase64(Buffer.from(data as ArrayBuffer)),
      });
    });
    local.on("close", () => {
      const current = this.clients.get(message.id as string);
      if (current === state) {
        this.clients.delete(message.id as string);
        this.send({ type: "wsClose", id: message.id });
      }
    });
    local.on("error", () => {
      // The close handler reports the failure to the gateway.
    });
  }

  private onWsData(message: Record<string, unknown>): void {
    if (typeof message.id !== "string" || typeof message.data !== "string")
      return;
    const state = this.clients.get(message.id);
    if (!state) return;
    const bytes = Buffer.from(message.data, "base64");
    if (state.open) state.ws.send(bytes, { binary: true });
    else state.queue.push(bytes);
  }

  private onWsClose(message: Record<string, unknown>): void {
    if (typeof message.id !== "string") return;
    const state = this.clients.get(message.id);
    if (!state) return;
    this.clients.delete(message.id);
    state.ws.close();
  }

  private onTunnelClosed(): void {
    this.closed = true;
    for (const state of this.clients.values()) state.ws.close();
    this.clients.clear();
  }

  private send(message: Record<string, unknown>): void {
    if (this.closed || this.tunnel.readyState !== WebSocket.OPEN) return;
    try {
      this.tunnel.send(JSON.stringify(message));
    } catch {
      // Ignore.
    }
  }
}
