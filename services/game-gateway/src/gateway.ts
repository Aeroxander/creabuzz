import { randomUUID } from "node:crypto";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import type { Duplex } from "node:stream";
import express from "express";
import { WebSocketServer } from "ws";
import { HostTunnel, TunnelError } from "./host-tunnel.js";
import {
  addForwardedHeaders,
  forwardRequestHeaders,
  forwardWsHeaders,
  isHostId,
  MAX_TUNNEL_MESSAGE_BYTES,
  parseHostPath,
  responseHeadersFromHost,
  tokenFromRequest,
  tokenMatches,
} from "./protocol.js";

export interface GatewayOptions {
  /** Per-host tunnel tokens. Empty/undefined means an open tunnel (local/dev only). */
  tunnelTokens?: Record<string, string>;
  /** Optional token for the ops-only host listing; undefined leaves it open. */
  adminToken?: string;
  /** Public base URL without a trailing slash; used only for the advertised host base URL. */
  publicUrl?: string;
  requestTimeoutMs?: number;
  maxRequestBodyBytes?: number;
  maxResponseBodyBytes?: number;
  maxWsFrameBytes?: number;
  maxPendingHttpPerHost?: number;
  maxWsClientsPerHost?: number;
  /** Host tunnel ping interval; a host that misses a ping is dropped. Default 20 s. */
  heartbeatIntervalMs?: number;
}

export interface GameGateway {
  server: http.Server;
  /** Host ids that are connected right now. */
  hosted(): string[];
  /** `${publicUrl}/h/<hostId>`: what a host registers as its base URL. */
  hostBaseUrl(hostId: string): string;
  close(): Promise<void>;
}

interface ResolvedOptions {
  tunnelTokens: Record<string, string>;
  adminToken?: string;
  publicUrl: string;
  requestTimeoutMs: number;
  maxRequestBodyBytes: number;
  maxResponseBodyBytes: number;
  maxWsFrameBytes: number;
  maxPendingHttpPerHost: number;
  maxWsClientsPerHost: number;
  heartbeatIntervalMs: number;
}

function resolveOptions(options: GatewayOptions): ResolvedOptions {
  return {
    tunnelTokens: { ...(options.tunnelTokens ?? {}) },
    ...(options.adminToken ? { adminToken: options.adminToken } : {}),
    publicUrl: (options.publicUrl ?? "http://127.0.0.1:3120").replace(
      /\/+$/,
      "",
    ),
    requestTimeoutMs: options.requestTimeoutMs ?? 30_000,
    maxRequestBodyBytes: options.maxRequestBodyBytes ?? 4 * 1024 * 1024,
    maxResponseBodyBytes: options.maxResponseBodyBytes ?? 4 * 1024 * 1024,
    maxWsFrameBytes: options.maxWsFrameBytes ?? 1024 * 1024,
    maxPendingHttpPerHost: options.maxPendingHttpPerHost ?? 256,
    maxWsClientsPerHost: options.maxWsClientsPerHost ?? 128,
    heartbeatIntervalMs: options.heartbeatIntervalMs ?? 20_000,
  };
}

function statusText(status: number): string {
  return (
    (
      {
        400: "Bad Request",
        401: "Unauthorized",
        404: "Not Found",
        413: "Payload Too Large",
        502: "Bad Gateway",
        503: "Service Unavailable",
      } as Record<number, string>
    )[status] ?? "Error"
  );
}

/** Reject an HTTP upgrade with a small plain-text response before the WebSocket handshake. */
function rejectUpgrade(socket: Duplex, status: number, message: string): void {
  if (socket.destroyed) return;
  const body = Buffer.from(message, "utf8");
  socket.write(
    `HTTP/1.1 ${status} ${statusText(status)}\r\n` +
      "Connection: close\r\n" +
      "Content-Type: text/plain; charset=utf-8\r\n" +
      `Content-Length: ${body.length}\r\n\r\n`,
  );
  socket.write(body);
  socket.destroy();
}

/** Read a request body up to a cap. The gateway never buffers an unbounded upload. */
function readBody(request: IncomingMessage, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let done = false;
    const fail = (error: TunnelError) => {
      if (done) return;
      done = true;
      chunks.length = 0;
      // Drain the rest so the client can read the error response instead of getting a reset.
      request.resume();
      reject(error);
    };
    request.on("data", (chunk: Buffer | string) => {
      if (done) return;
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buffer.length;
      if (total > maxBytes) {
        fail(new TunnelError(413, "payload_too_large"));
        return;
      }
      chunks.push(buffer);
    });
    request.on("end", () => {
      if (done) return;
      done = true;
      resolve(Buffer.concat(chunks));
    });
    request.on("error", () => {
      if (done) return;
      done = true;
      reject(new TunnelError(400, "request_aborted"));
    });
    request.on("aborted", () => {
      if (done) return;
      done = true;
      reject(new TunnelError(400, "request_aborted"));
    });
  });
}

function writeHostResponse(
  request: IncomingMessage,
  response: ServerResponse,
  status: number,
  hostHeaders: Record<string, string>,
  body: Buffer,
): void {
  const headers = responseHeadersFromHost(hostHeaders);
  const headOnly = request.method === "HEAD";
  const noBody = headOnly || status === 204 || status === 304;
  if (!noBody) headers["content-length"] = String(body.length);
  try {
    response.writeHead(status, headers);
    response.end(noBody ? undefined : body);
  } catch {
    if (!response.headersSent) {
      response.writeHead(502, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: "bad_host_response" }));
    } else {
      response.destroy();
    }
  }
}

/**
 * Build one public gateway. It does not listen; callers call `server.listen(...)`. Tests use that to bind an
 * ephemeral port; `index.ts` binds the configured one.
 */
export function createGateway(options: GatewayOptions = {}): GameGateway {
  const config = resolveOptions(options);
  const tunnels = new Map<string, HostTunnel>();

  const tunnelWss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_TUNNEL_MESSAGE_BYTES,
    perMessageDeflate: false,
  });
  const clientWss = new WebSocketServer({
    noServer: true,
    maxPayload: config.maxWsFrameBytes,
    perMessageDeflate: false,
  });
  tunnelWss.on("error", () => undefined);
  clientWss.on("error", () => undefined);

  const app = express();
  app.disable("x-powered-by");

  app.get("/health", (_request, response) => {
    response.setHeader("access-control-allow-origin", "*");
    response.json({ ok: true, hosts: tunnels.size });
  });

  // Ops view. An admin token gates this list when configured.
  app.get("/__hosts", (request, response) => {
    const url = new URL(request.url ?? "/", "http://gateway.local");
    if (
      config.adminToken &&
      !tokenMatches(config.adminToken, tokenFromRequest(request, url))
    ) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }
    response.json({ hosts: [...tunnels.keys()].sort() });
  });

  app.use((request, response) => {
    void (async () => {
      const parsed = parseHostPath(request.url ?? "");
      if (!parsed) {
        response.status(404).json({ error: "not_found" });
        return;
      }
      const tunnel = tunnels.get(parsed.hostId);
      if (!tunnel || tunnel.isClosed) {
        request.resume();
        response.status(502).json({ error: "host_offline" });
        return;
      }
      let body: Buffer;
      try {
        body = await readBody(request, config.maxRequestBodyBytes);
      } catch (error) {
        const status = error instanceof TunnelError ? error.status : 400;
        const code = error instanceof TunnelError ? error.code : "bad_request";
        response.status(status).json({ error: code });
        return;
      }
      const headers = addForwardedHeaders(
        forwardRequestHeaders(request.headers),
        request,
      );
      try {
        const reply = await tunnel.requestHttp({
          method: request.method ?? "GET",
          path: parsed.path,
          headers,
          body: body.toString("base64"),
        });
        writeHostResponse(
          request,
          response,
          reply.status,
          reply.headers,
          Buffer.from(reply.body, "base64"),
        );
      } catch (error) {
        if (response.headersSent) {
          response.destroy();
          return;
        }
        if (error instanceof TunnelError) {
          response.status(error.status).json({ error: error.code });
        } else {
          response.status(502).json({ error: "bad_gateway" });
        }
      }
    })();
  });

  const server = http.createServer(app);

  server.on("upgrade", (request, socket, head) => {
    let url: URL;
    try {
      url = new URL(request.url ?? "/", "http://gateway.local");
    } catch {
      rejectUpgrade(socket, 400, "bad request");
      return;
    }

    if (url.pathname === "/__tunnel") {
      const hostId = url.searchParams.get("hostId") ?? "";
      if (!isHostId(hostId)) {
        rejectUpgrade(socket, 400, "invalid hostId");
        return;
      }
      const configuredHosts = Object.keys(config.tunnelTokens);
      if (configuredHosts.length > 0) {
        const expected = config.tunnelTokens[hostId];
        if (
          expected === undefined ||
          !tokenMatches(expected, tokenFromRequest(request, url))
        ) {
          rejectUpgrade(socket, 401, "invalid tunnel token");
          return;
        }
      }
      const previous = tunnels.get(hostId);
      if (previous) previous.close(4001, "replaced by a newer connection");
      try {
        tunnelWss.handleUpgrade(request, socket, head, (ws) => {
          const tunnel = new HostTunnel(ws, {
            hostId,
            requestTimeoutMs: config.requestTimeoutMs,
            maxResponseBodyBytes: config.maxResponseBodyBytes,
            maxWsFrameBytes: config.maxWsFrameBytes,
            maxPendingHttp: config.maxPendingHttpPerHost,
            maxWsClients: config.maxWsClientsPerHost,
            heartbeatIntervalMs: config.heartbeatIntervalMs,
            onClosed: (closed) => {
              if (tunnels.get(closed.hostId) === closed)
                tunnels.delete(closed.hostId);
            },
          });
          tunnels.set(hostId, tunnel);
        });
      } catch {
        socket.destroy();
      }
      return;
    }

    const parsed = parseHostPath(request.url ?? "");
    if (!parsed) {
      rejectUpgrade(socket, 404, "not found");
      return;
    }
    const tunnel = tunnels.get(parsed.hostId);
    if (!tunnel || tunnel.isClosed) {
      rejectUpgrade(socket, 502, "host offline");
      return;
    }
    if (tunnel.clientCount >= config.maxWsClientsPerHost) {
      rejectUpgrade(socket, 503, "too many WebSocket clients for this host");
      return;
    }
    const headers = addForwardedHeaders(
      forwardWsHeaders(request.headers),
      request,
    );
    const id = randomUUID();
    try {
      clientWss.handleUpgrade(request, socket, head, (ws) => {
        try {
          tunnel.addClient(id, ws, parsed.path, headers);
        } catch {
          ws.close(1011, "could not open host connection");
        }
      });
    } catch {
      socket.destroy();
    }
  });

  async function close(): Promise<void> {
    for (const tunnel of [...tunnels.values()]) {
      tunnel.close(1001, "gateway shutting down");
    }
    for (const client of clientWss.clients) {
      try {
        client.terminate();
      } catch {
        // Ignore.
      }
    }
    for (const client of tunnelWss.clients) {
      try {
        client.terminate();
      } catch {
        // Ignore.
      }
    }
    await Promise.all([
      new Promise<void>((resolveClose) => {
        tunnelWss.close(() => resolveClose());
      }),
      new Promise<void>((resolveClose) => {
        clientWss.close(() => resolveClose());
      }),
    ]);
    await new Promise<void>((resolveClose) => {
      server.close(() => resolveClose());
      server.closeAllConnections?.();
    });
  }

  return {
    server,
    hosted: () => [...tunnels.keys()].sort(),
    hostBaseUrl: (hostId) =>
      `${config.publicUrl}/h/${encodeURIComponent(hostId)}`,
    close,
  };
}
