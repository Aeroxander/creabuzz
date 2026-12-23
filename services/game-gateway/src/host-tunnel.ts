import { randomUUID } from "node:crypto";
import { WebSocket, type RawData } from "ws";
import {
  type GatewayTunnelMessage,
  type HeaderRecord,
  type HostTunnelMessage,
  type TunnelHttpResponse,
  MAX_HTTP_HEADER_BYTES,
  decodeBase64,
  encodeBase64,
  isRecord,
} from "./protocol.js";

export class TunnelError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message = code) {
    super(message);
    this.name = "TunnelError";
    this.status = status;
    this.code = code;
  }
}

export interface HostTunnelOptions {
  hostId: string;
  requestTimeoutMs: number;
  maxResponseBodyBytes: number;
  maxWsFrameBytes: number;
  maxPendingHttp: number;
  maxWsClients: number;
  /** The ws layer pings the host this often; a host that misses a ping is dropped. */
  heartbeatIntervalMs: number;
  onClosed?: (tunnel: HostTunnel) => void;
}

interface PendingHttp {
  resolve: (response: TunnelHttpResponse) => void;
  reject: (error: TunnelError) => void;
  timer: NodeJS.Timeout;
}

interface ClientState {
  id: string;
  ws: WebSocket;
  closed: boolean;
}

function asBuffer(data: RawData): Buffer {
  if (Buffer.isBuffer(data)) return data;
  if (Array.isArray(data)) return Buffer.concat(data);
  return Buffer.from(data as ArrayBuffer);
}

function validHeaders(value: unknown): value is HeaderRecord {
  if (!isRecord(value)) return false;
  let bytes = 0;
  for (const [name, item] of Object.entries(value)) {
    if (typeof item !== "string") return false;
    bytes += Buffer.byteLength(name) + Buffer.byteLength(item) + 4;
  }
  return bytes <= MAX_HTTP_HEADER_BYTES;
}

/**
 * One connected host. The tunnel owns every request and player WebSocket waiting on that host; when it closes, all of
 * them fail rather than hanging forever. Frames are JSON text; WebSocket payloads are carried as base64.
 */
export class HostTunnel {
  readonly hostId: string;
  private readonly ws: WebSocket;
  private readonly options: HostTunnelOptions;
  private readonly pending = new Map<string, PendingHttp>();
  private readonly clients = new Map<string, ClientState>();
  private readonly heartbeat: NodeJS.Timeout;
  private closed = false;
  private alive = true;

  constructor(ws: WebSocket, options: HostTunnelOptions) {
    this.ws = ws;
    this.options = options;
    this.hostId = options.hostId;
    ws.on("message", (data, isBinary) => this.onHostMessage(data, isBinary));
    ws.on("close", () => this.shutdown());
    ws.on("error", () => this.shutdown());
    ws.on("pong", () => {
      this.alive = true;
    });
    this.heartbeat = setInterval(() => {
      if (this.closed) return;
      if (!this.alive) {
        // The TCP connection may be half-open (a home router that went away); drop everything rather than keep a
        // zombie host in the directory. Pending requests are failed by shutdown().
        try {
          this.ws.terminate();
        } catch {
          // Already gone.
        }
        this.shutdown();
        return;
      }
      this.alive = false;
      try {
        this.ws.ping();
      } catch {
        this.shutdown();
      }
    }, this.options.heartbeatIntervalMs);
    this.heartbeat.unref?.();
  }

  get clientCount(): number {
    return this.clients.size;
  }

  get isClosed(): boolean {
    return this.closed;
  }

  /** Ask the host for one local HTTP response. */
  requestHttp(request: {
    method: string;
    path: string;
    headers: HeaderRecord;
    body: string;
  }): Promise<TunnelHttpResponse> {
    if (this.closed)
      return Promise.reject(new TunnelError(502, "host_offline"));
    if (this.pending.size >= this.options.maxPendingHttp) {
      return Promise.reject(new TunnelError(503, "too_many_pending_requests"));
    }
    const id = randomUUID();
    return new Promise<TunnelHttpResponse>((resolve, reject) => {
      const timer = setTimeout(() => {
        const current = this.pending.get(id);
        if (!current) return;
        this.pending.delete(id);
        current.reject(new TunnelError(504, "host_timeout"));
      }, this.options.requestTimeoutMs);
      timer.unref?.();
      this.pending.set(id, { resolve, reject, timer });
      const message: GatewayTunnelMessage = {
        type: "http",
        id,
        method: request.method,
        path: request.path,
        headers: request.headers,
        body: request.body,
      };
      if (!this.send(message)) {
        const current = this.pending.get(id);
        if (current) {
          clearTimeout(current.timer);
          this.pending.delete(id);
          current.reject(new TunnelError(502, "host_offline"));
        }
      }
    });
  }

  /** Accept a player WebSocket and tell the host to open its local side. */
  addClient(
    id: string,
    ws: WebSocket,
    path: string,
    headers: HeaderRecord,
  ): void {
    if (this.closed) throw new TunnelError(502, "host_offline");
    if (this.clients.size >= this.options.maxWsClients) {
      throw new TunnelError(503, "too_many_ws_clients");
    }
    const client: ClientState = { id, ws, closed: false };
    this.clients.set(id, client);
    ws.on("message", (data, isBinary) =>
      this.onClientMessage(client, data, isBinary),
    );
    ws.on("close", () => this.removeClient(client, true));
    ws.on("error", () => this.removeClient(client, true));
    if (!this.send({ type: "wsOpen", id, path, headers })) {
      this.removeClient(client, false);
      try {
        ws.close(1011, "host offline");
      } catch {
        // The socket may already be closing.
      }
      return;
    }
  }

  /** Close the tunnel (caller is replacing it or shutting the gateway down). */
  close(code = 1000, reason = ""): void {
    if (this.closed) return;
    try {
      this.ws.close(code, reason);
    } catch {
      // It may already be closing.
    }
    this.shutdown();
  }

  // ── host → gateway ────────────────────────────────────────────────────────

  private onHostMessage(raw: RawData, isBinary: boolean): void {
    if (this.closed) return;
    if (isBinary) {
      this.protocolError("binary tunnel messages are not supported");
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(asBuffer(raw).toString("utf8"));
    } catch {
      this.protocolError("malformed JSON");
      return;
    }
    if (!isRecord(parsed) || typeof parsed.type !== "string") {
      this.protocolError("malformed tunnel message");
      return;
    }
    const message = parsed as unknown as HostTunnelMessage;
    switch (message.type) {
      case "httpResponse":
        this.onHttpResponse(parsed);
        break;
      case "wsData":
        this.onWsData(parsed);
        break;
      case "wsClose":
        this.onWsClose(parsed);
        break;
      default:
        // Future message types may be sent by a newer host; ignore unknown types for forward compatibility.
        break;
    }
  }

  private onHttpResponse(message: Record<string, unknown>): void {
    if (typeof message.id !== "string") return;
    const pending = this.pending.get(message.id);
    if (!pending) return; // Already timed out or the request was aborted.
    this.pending.delete(message.id);
    clearTimeout(pending.timer);

    const status = message.status;
    const headers = message.headers;
    const bodyResult = decodeBase64(
      message.body ?? "",
      this.options.maxResponseBodyBytes,
    );
    if (
      typeof status !== "number" ||
      !Number.isInteger(status) ||
      status < 200 ||
      status > 599 ||
      !validHeaders(headers) ||
      !bodyResult.ok
    ) {
      pending.reject(new TunnelError(502, "bad_host_response"));
      return;
    }
    pending.resolve({
      type: "httpResponse",
      id: message.id,
      status,
      headers,
      body: bodyResult.bytes.toString("base64"),
    });
  }

  private onWsData(message: Record<string, unknown>): void {
    if (typeof message.id !== "string") return;
    const client = this.clients.get(message.id);
    if (!client || client.closed) return;
    const body = decodeBase64(message.data, this.options.maxWsFrameBytes);
    if (!body.ok) {
      this.closeClient(client, 1011, "bad data from host", true);
      return;
    }
    try {
      client.ws.send(body.bytes, { binary: true });
    } catch {
      this.closeClient(client, 1011, "could not deliver data", true);
    }
  }

  private onWsClose(message: Record<string, unknown>): void {
    if (typeof message.id !== "string") return;
    const client = this.clients.get(message.id);
    if (!client) return;
    this.clients.delete(client.id);
    client.closed = true;
    try {
      client.ws.close(1000);
    } catch {
      // Already closing.
    }
  }

  // ── player WebSocket → host ───────────────────────────────────────────────

  private onClientMessage(
    client: ClientState,
    raw: RawData,
    _isBinary: boolean,
  ): void {
    if (client.closed) return;
    const bytes = asBuffer(raw);
    if (bytes.byteLength > this.options.maxWsFrameBytes) {
      this.closeClient(client, 1009, "message too big", true);
      return;
    }
    if (
      !this.send({ type: "wsData", id: client.id, data: encodeBase64(bytes) })
    ) {
      this.closeClient(client, 1011, "host offline", false);
    }
  }

  /** Remove a client locally and optionally tell the host to close its side. */
  private removeClient(client: ClientState, notifyHost: boolean): void {
    if (client.closed) return;
    client.closed = true;
    this.clients.delete(client.id);
    if (notifyHost) this.send({ type: "wsClose", id: client.id });
  }

  private closeClient(
    client: ClientState,
    code: number,
    reason: string,
    notifyHost: boolean,
  ): void {
    if (client.closed) return;
    this.removeClient(client, notifyHost);
    try {
      client.ws.close(code, reason);
    } catch {
      // Already closing.
    }
  }

  // ── tunnel lifecycle ──────────────────────────────────────────────────────

  private send(message: GatewayTunnelMessage): boolean {
    if (this.closed || this.ws.readyState !== WebSocket.OPEN) return false;
    try {
      this.ws.send(JSON.stringify(message));
      return true;
    } catch {
      return false;
    }
  }

  private protocolError(reason: string): void {
    if (this.closed) return;
    try {
      this.ws.close(1008, reason);
    } catch {
      // Ignore.
    }
    this.shutdown();
  }

  private shutdown(): void {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.heartbeat);
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(new TunnelError(502, "host_disconnected"));
    }
    this.pending.clear();
    for (const client of this.clients.values()) {
      if (!client.closed) {
        client.closed = true;
        try {
          client.ws.close(1011, "host disconnected");
        } catch {
          // Ignore.
        }
      }
    }
    this.clients.clear();
    this.options.onClosed?.(this);
  }
}
