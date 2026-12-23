/**
 * Optional outbound tunnel for creator/community hosts.
 *
 * When a gateway is configured the host connects to `${gatewayUrl}/__tunnel?hostId=...` and serves the gateway's
 * tunnel messages locally. Players connect to the gateway's public `/h/<hostId>` base; the gateway forwards HTTP
 * (including Colyseus matchmaking) and WebSocket frames through this one outbound socket. No port forwarding or
 * certificate is needed on the host, and its home IP is not exposed.
 */

import {
  request as httpRequest,
  type IncomingHttpHeaders,
  type IncomingMessage,
} from "node:http";
import { WebSocket, type RawData } from "ws";

export type HeaderRecord = Record<string, string>;

interface HttpRequestMessage {
  type: "http";
  id: string;
  method: string;
  path: string;
  headers: HeaderRecord;
  body: string;
}

interface WsOpenMessage {
  type: "wsOpen";
  id: string;
  path: string;
  headers: HeaderRecord;
}

type GatewayMessage =
  | HttpRequestMessage
  | WsOpenMessage
  | { type: "wsData"; id: string; data: string }
  | { type: "wsClose"; id: string };

type HostMessage =
  | {
      type: "httpResponse";
      id: string;
      status: number;
      headers: HeaderRecord;
      body: string;
    }
  | { type: "wsData"; id: string; data: string }
  | { type: "wsClose"; id: string };

export interface TunnelClientOptions {
  gatewayUrl: string;
  hostId: string;
  token?: string;
  localHost: string;
  localPort: number;
  onError?: (message: string, error?: unknown) => void;
  reconnectBaseMs?: number;
  reconnectMaxMs?: number;
  maxHttpBodyBytes?: number;
  maxWsFrameBytes?: number;
}

interface LocalWs {
  id: string;
  ws: WebSocket;
  open: boolean;
  closed: boolean;
  pending: Buffer[];
  pendingBytes: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function asBuffer(data: RawData): Buffer {
  if (Buffer.isBuffer(data)) return data;
  if (Array.isArray(data)) return Buffer.concat(data);
  return Buffer.from(data as ArrayBuffer);
}

function encodeBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64");
}

function decodeBase64(value: unknown, maxBytes: number): Buffer | null {
  if (typeof value !== "string") return null;
  if (value.length > Math.ceil((maxBytes * 4) / 3) + 4) return null;
  try {
    const bytes = Buffer.from(value, "base64");
    return bytes.byteLength > maxBytes ? null : bytes;
  } catch {
    return null;
  }
}

function headerRecord(source: IncomingHttpHeaders): HeaderRecord {
  const out: HeaderRecord = {};
  for (const [name, value] of Object.entries(source)) {
    if (value === undefined) continue;
    out[name.toLowerCase()] = Array.isArray(value) ? value.join(", ") : value;
  }
  return out;
}

const DROP_REQUEST_HEADERS = new Set([
  "connection",
  "upgrade",
  "transfer-encoding",
  "keep-alive",
  "te",
  "trailer",
  "host",
  "content-length",
]);
const DROP_LOCAL_WS_HEADERS = new Set([
  ...DROP_REQUEST_HEADERS,
  "sec-websocket-key",
  "sec-websocket-version",
  "sec-websocket-extensions",
  "sec-websocket-protocol",
  "sec-websocket-accept",
]);

function filtHeaders(
  source: HeaderRecord,
  drop: ReadonlySet<string>,
): HeaderRecord {
  const out: HeaderRecord = {};
  for (const [name, value] of Object.entries(source)) {
    if (typeof value !== "string") continue;
    const lower = name.toLowerCase();
    if (!drop.has(lower)) out[lower] = value;
  }
  return out;
}

function formatHost(host: string): string {
  return host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
}

export class TunnelClient {
  private readonly gatewayTunnelUrl: string;
  private readonly localHttpBase: string;
  private readonly localWsBase: string;
  private readonly onError: (message: string, error?: unknown) => void;
  private readonly reconnectBaseMs: number;
  private readonly reconnectMaxMs: number;
  private readonly maxHttpBodyBytes: number;
  private readonly maxWsFrameBytes: number;
  private readonly local = new Map<string, LocalWs>();
  private running = false;
  private gateway?: WebSocket;
  private reconnectTimer?: NodeJS.Timeout;
  private attempts = 0;
  private generation = 0;

  constructor(options: TunnelClientOptions) {
    const gateway = new URL(options.gatewayUrl.replace(/\/+$/, ""));
    const tunnel = new URL(`${gateway.href.replace(/\/+$/, "")}/__tunnel`);
    tunnel.searchParams.set("hostId", options.hostId);
    if (options.token) tunnel.searchParams.set("token", options.token);
    this.gatewayTunnelUrl = tunnel.href;
    const host = formatHost(options.localHost);
    this.localHttpBase = `http://${host}:${options.localPort}`;
    this.localWsBase = `ws://${host}:${options.localPort}`;
    this.onError = options.onError ?? (() => {});
    this.reconnectBaseMs = Math.max(50, options.reconnectBaseMs ?? 500);
    this.reconnectMaxMs = Math.max(
      this.reconnectBaseMs,
      options.reconnectMaxMs ?? 10_000,
    );
    this.maxHttpBodyBytes = Math.max(
      1,
      options.maxHttpBodyBytes ?? 8 * 1024 * 1024,
    );
    this.maxWsFrameBytes = Math.max(
      1,
      options.maxWsFrameBytes ?? 8 * 1024 * 1024,
    );
  }

  get connected(): boolean {
    return this.gateway?.readyState === WebSocket.OPEN;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.attempts = 0;
    this.connect(++this.generation);
  }

  stop(): void {
    this.running = false;
    this.generation += 1;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
    const gateway = this.gateway;
    this.gateway = undefined;
    try {
      gateway?.close();
    } catch {
      // Already closing.
    }
    this.closeLocalSockets();
  }

  private connect(generation: number): void {
    if (!this.running || generation !== this.generation) return;
    const ws = new WebSocket(this.gatewayTunnelUrl);
    this.gateway = ws;
    ws.on("open", () => {
      if (generation !== this.generation) return;
      this.attempts = 0;
    });
    ws.on("message", (data, isBinary) => {
      if (generation !== this.generation || isBinary) return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(asBuffer(data).toString("utf8"));
      } catch {
        return;
      }
      if (!isRecord(parsed) || typeof parsed.type !== "string") return;
      this.onGatewayMessage(parsed as unknown as GatewayMessage);
    });
    ws.on("close", () => {
      if (this.gateway === ws) this.gateway = undefined;
      if (generation !== this.generation) return;
      this.closeLocalSockets();
      this.scheduleReconnect(generation);
    });
    ws.on("error", (error) => {
      this.onError("game-host: tunnel connection error", error);
    });
  }

  private scheduleReconnect(generation: number): void {
    if (!this.running || generation !== this.generation) return;
    const delay = Math.min(
      this.reconnectMaxMs,
      this.reconnectBaseMs * 2 ** Math.min(this.attempts, 8),
    );
    this.attempts += 1;
    this.reconnectTimer = setTimeout(() => this.connect(generation), delay);
    this.reconnectTimer.unref?.();
  }

  private send(message: HostMessage): boolean {
    const ws = this.gateway;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    try {
      ws.send(JSON.stringify(message));
      return true;
    } catch {
      return false;
    }
  }

  private sendHttpError(id: string, status: number, error: string): void {
    const body = Buffer.from(JSON.stringify({ error }), "utf8");
    this.send({
      type: "httpResponse",
      id,
      status,
      headers: { "content-type": "application/json" },
      body: encodeBase64(body),
    });
  }

  private onGatewayMessage(message: GatewayMessage): void {
    switch (message.type) {
      case "http":
        void this.forwardHttp(message);
        break;
      case "wsOpen":
        this.openLocalWs(message);
        break;
      case "wsData":
        this.gatewayWsData(message);
        break;
      case "wsClose": {
        const state = this.local.get(message.id);
        if (!state) break;
        state.closed = true;
        this.local.delete(message.id);
        try {
          state.ws.close();
        } catch {
          // Already gone.
        }
        break;
      }
      default:
        break;
    }
  }

  private validateId(value: unknown): string | null {
    return typeof value === "string" && value.length > 0 && value.length <= 128
      ? value
      : null;
  }

  private localPath(path: unknown): string | null {
    if (
      typeof path !== "string" ||
      !path.startsWith("/") ||
      path.startsWith("//")
    )
      return null;
    try {
      const target = new URL(path, this.localHttpBase);
      if (target.origin !== new URL(this.localHttpBase).origin) return null;
      return `${target.pathname}${target.search}`;
    } catch {
      return null;
    }
  }

  private async forwardHttp(message: HttpRequestMessage): Promise<void> {
    const id = this.validateId(message.id);
    const path = this.localPath(message.path);
    if (!id || !path || typeof message.method !== "string") return;
    const body = decodeBase64(message.body ?? "", this.maxHttpBodyBytes);
    if (!body) {
      this.sendHttpError(id, 413, "request_too_large");
      return;
    }
    const headers = filtHeaders(
      isRecord(message.headers) ? (message.headers as HeaderRecord) : {},
      DROP_REQUEST_HEADERS,
    );
    headers.host = new URL(this.localHttpBase).host;
    await new Promise<void>((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      let request: ReturnType<typeof httpRequest>;
      try {
        request = httpRequest(
          {
            hostname: new URL(this.localHttpBase).hostname,
            port: Number(new URL(this.localHttpBase).port),
            path,
            method: message.method,
            headers,
          },
          (response: IncomingMessage) => {
            const chunks: Buffer[] = [];
            let total = 0;
            let tooLarge = false;
            response.on("data", (chunk: Buffer) => {
              total += chunk.byteLength;
              if (total > this.maxHttpBodyBytes) {
                tooLarge = true;
                response.destroy();
                return;
              }
              chunks.push(chunk);
            });
            response.on("error", () => {
              if (!tooLarge)
                this.sendHttpError(id, 502, "local_response_failed");
              finish();
            });
            response.on("end", () => {
              if (tooLarge) {
                this.sendHttpError(id, 502, "response_too_large");
              } else if (!response.complete) {
                this.sendHttpError(id, 502, "local_response_failed");
              } else {
                this.send({
                  type: "httpResponse",
                  id,
                  status: response.statusCode ?? 502,
                  headers: headerRecord(response.headers),
                  body: encodeBase64(Buffer.concat(chunks)),
                });
              }
              finish();
            });
          },
        );
      } catch {
        this.sendHttpError(id, 502, "local_request_failed");
        finish();
        return;
      }
      request.setTimeout(15_000, () =>
        request.destroy(new Error("local request timed out")),
      );
      request.on("error", () => {
        this.sendHttpError(id, 502, "local_unreachable");
        finish();
      });
      if (body.byteLength > 0) request.write(body);
      request.end();
    });
  }

  private openLocalWs(message: WsOpenMessage): void {
    const id = this.validateId(message.id);
    const path = this.localPath(message.path);
    if (!id || !path) {
      if (id) this.send({ type: "wsClose", id });
      return;
    }
    const previous = this.local.get(id);
    if (previous) {
      previous.closed = true;
      this.local.delete(id);
      try {
        previous.ws.close();
      } catch {
        // Already gone.
      }
    }
    const headers = filtHeaders(
      isRecord(message.headers) ? (message.headers as HeaderRecord) : {},
      DROP_LOCAL_WS_HEADERS,
    );
    let ws: WebSocket;
    try {
      ws = new WebSocket(`${this.localWsBase}${path}`, { headers });
    } catch {
      this.send({ type: "wsClose", id });
      return;
    }
    const state: LocalWs = {
      id,
      ws,
      open: false,
      closed: false,
      pending: [],
      pendingBytes: 0,
    };
    this.local.set(id, state);
    ws.on("open", () => {
      state.open = true;
      for (const frame of state.pending.splice(0)) {
        try {
          ws.send(frame, { binary: true });
        } catch {
          this.finishLocal(state);
          return;
        }
      }
      state.pendingBytes = 0;
    });
    ws.on("message", (data) => {
      if (state.closed) return;
      this.send({ type: "wsData", id, data: encodeBase64(asBuffer(data)) });
    });
    ws.on("close", () => this.finishLocal(state));
    ws.on("error", () => this.finishLocal(state));
  }

  private finishLocal(state: LocalWs): void {
    if (state.closed) return;
    state.closed = true;
    if (this.local.get(state.id) === state) this.local.delete(state.id);
    this.send({ type: "wsClose", id: state.id });
  }

  private gatewayWsData(message: { id: string; data: string }): void {
    const state = this.local.get(message.id);
    if (!state || state.closed) return;
    const bytes = decodeBase64(message.data, this.maxWsFrameBytes);
    if (!bytes) {
      this.finishLocal(state);
      try {
        state.ws.close(1009, "message too big");
      } catch {
        // Already closing.
      }
      return;
    }
    if (state.open) {
      try {
        state.ws.send(bytes, { binary: true });
      } catch {
        this.finishLocal(state);
      }
      return;
    }
    state.pending.push(bytes);
    state.pendingBytes += bytes.byteLength;
    if (state.pendingBytes > this.maxWsFrameBytes) {
      this.finishLocal(state);
      try {
        state.ws.terminate();
      } catch {
        // Already gone.
      }
    }
  }

  private closeLocalSockets(): void {
    for (const state of [...this.local.values()]) {
      state.closed = true;
      try {
        state.ws.close();
      } catch {
        // Already gone.
      }
    }
    this.local.clear();
  }
}
