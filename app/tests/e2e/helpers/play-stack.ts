import { type ChildProcess, spawn } from "node:child_process";
import { createServer } from "node:net";
import { resolve } from "node:path";

/** One started Play service: its health URL and a way to stop it without leaking processes. */
export interface StartedService {
  base: string;
  stop: () => Promise<void>;
}

async function freePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      const port = typeof address === "object" && address ? address.port : 0;
      probe.close(() => resolvePort(port));
    });
  });
}

async function waitForHealth(
  base: string,
  label: string,
  log: () => string,
): Promise<void> {
  const deadline = Date.now() + 25_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${base}/health`);
      if (response.ok) return;
    } catch {
      // Still starting.
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 100));
  }
  throw new Error(`${label} did not start:\n${log()}`);
}

async function start(
  label: string,
  serviceDir: string,
  env: Record<string, string | undefined>,
  base: string,
): Promise<StartedService> {
  const dir = resolve(process.cwd(), serviceDir);
  let output = "";
  const child: ChildProcess = spawn(
    resolve(dir, "node_modules/.bin/tsx"),
    ["src/index.ts"],
    {
      cwd: dir,
      env: { ...process.env, ...env, NODE_ENV: "test", NO_COLOR: "1" },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  child.stdout?.on("data", (chunk) => {
    output += String(chunk);
  });
  child.stderr?.on("data", (chunk) => {
    output += String(chunk);
  });
  try {
    await waitForHealth(base, label, () => output);
  } catch (error) {
    child.kill("SIGKILL");
    throw error;
  }
  return {
    base,
    stop: async () => {
      if (child.exitCode !== null) return;
      child.kill("SIGTERM");
      await new Promise<void>((resolveStop) => {
        const timer = setTimeout(() => {
          child.kill("SIGKILL");
          resolveStop();
        }, 3_000);
        child.once("exit", () => {
          clearTimeout(timer);
          resolveStop();
        });
      });
    },
  };
}

/** Start only the game content host, for upload/publish tests that do not need a match host. */
export async function startContentOnly(): Promise<StartedService> {
  const port = await freePort();
  return start(
    "game content",
    "../services/game-content",
    {
      BUZZ_GAME_CONTENT_LISTEN: `127.0.0.1:${port}`,
      BUZZ_GAME_CONTENT_PUBLIC_URL: `http://127.0.0.1:${port}`,
      BUZZ_GAME_CONTENT_ORIGINS: "*",
    },
    `http://127.0.0.1:${port}`,
  );
}

export interface PlayStack {
  content: StartedService;
  rooms: StartedService;
  host: StartedService;
  gateway?: StartedService;
  stop: () => Promise<void>;
}

/**
 * Start the real Play services for an e2e test: content host, lobby/matchmaker, and a first-party host with lazy
 * package loading (`*`). With `tunnel: true` the host is reachable only through the gateway, as a creator host would
 * be. Every port is free; nothing is shared with a developer's running stack.
 */
export async function startPlayStack(
  options: { tunnel?: boolean; token?: string } = {},
): Promise<PlayStack> {
  const [contentPort, roomsPort, hostPort, gatewayPort] = await Promise.all([
    freePort(),
    freePort(),
    freePort(),
    freePort(),
  ]);
  const content = await start(
    "game content",
    "../services/game-content",
    {
      BUZZ_GAME_CONTENT_LISTEN: `127.0.0.1:${contentPort}`,
      BUZZ_GAME_CONTENT_PUBLIC_URL: `http://127.0.0.1:${contentPort}`,
      BUZZ_GAME_CONTENT_ORIGINS: "*",
    },
    `http://127.0.0.1:${contentPort}`,
  );
  const token = options.token;
  const rooms = await start(
    "game rooms",
    "../services/game-rooms",
    {
      BUZZ_GAME_ROOMS_LISTEN: `127.0.0.1:${roomsPort}`,
      BUZZ_GAME_ROOMS_ORIGINS: "*",
      BUZZ_GAME_HOST_ALLOWLIST: "*",
      BUZZ_GAME_CONTENT_URL: content.base,
      ...(token ? { BUZZ_GAME_HOST_TOKEN: token } : {}),
    },
    `http://127.0.0.1:${roomsPort}`,
  );
  let gateway: StartedService | undefined;
  if (options.tunnel) {
    gateway = await start(
      "game gateway",
      "../services/game-gateway",
      {
        BUZZ_GAME_GATEWAY_LISTEN: `127.0.0.1:${gatewayPort}`,
        BUZZ_GAME_GATEWAY_PUBLIC_URL: `http://127.0.0.1:${gatewayPort}`,
        ...(token
          ? { BUZZ_GAME_TUNNEL_TOKENS: `first-party-e2e:${token}` }
          : {}),
      },
      `http://127.0.0.1:${gatewayPort}`,
    );
  }
  const hostEnv: Record<string, string | undefined> = {
    BUZZ_GAME_HOST_ID: "first-party-e2e",
    BUZZ_GAME_HOST_NAME: "First-party e2e",
    BUZZ_GAME_HOST_KIND: "first-party",
    BUZZ_GAME_HOST_REGION: "local",
    BUZZ_GAME_HOST_LISTEN: `127.0.0.1:${hostPort}`,
    BUZZ_GAME_HOST_PACKAGES: "*",
    BUZZ_GAME_HOST_CAPACITY: "8",
    BUZZ_GAME_HOST_DATA_DIR: `.data/e2e-${hostPort}`,
    BUZZ_GAME_CONTENT_URL: content.base,
    BUZZ_GAME_ROOMS_URL: rooms.base,
    ...(token ? { BUZZ_GAME_HOST_TOKEN: token } : {}),
  };
  if (token) {
    hostEnv.BUZZ_GAME_TUNNEL_TOKEN = token;
  }
  if (gateway) {
    hostEnv.BUZZ_GAME_GATEWAY_URL = gateway.base.replace(/^http/, "ws");
    hostEnv.BUZZ_GAME_GATEWAY_PUBLIC_URL = gateway.base;
  } else {
    hostEnv.BUZZ_GAME_HOST_PUBLIC_URL = `http://127.0.0.1:${hostPort}`;
  }
  const host = await start(
    "game host",
    "../services/game-host",
    hostEnv,
    `http://127.0.0.1:${hostPort}`,
  );

  // The host registers asynchronously after its own health check passes; wait until the matchmaker can see it.
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${rooms.base}/hosts`);
      if (response.ok) {
        const body = (await response.json()) as {
          hosts?: Array<{ id: string; online: boolean }>;
        };
        if (
          body.hosts?.some(
            (entry) => entry.id === "first-party-e2e" && entry.online,
          )
        ) {
          break;
        }
      }
    } catch {
      // keep waiting
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 150));
  }

  const services = [host, gateway, rooms, content].filter(
    (service): service is StartedService => service !== undefined,
  );
  return {
    content,
    rooms,
    host,
    ...(gateway ? { gateway } : {}),
    stop: async () => {
      await Promise.all(services.map((service) => service.stop()));
    },
  };
}
