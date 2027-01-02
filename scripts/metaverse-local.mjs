#!/usr/bin/env node
/**
 * Start the whole local creation-hub stack in one command:
 *   hub host   http://127.0.0.1:4200  (pnpm --filter @creaton/world-rooms dev:hub)
 *   game forge http://127.0.0.1:3140  (pnpm --filter @creaton/game-forge start)
 *   Play games http://127.0.0.1:4175/play (Arena FPS) and :4185/play (Orb Collect)
 *   hubweb     http://localhost:3200  (pnpm --filter @creaton/hubweb dev)
 *
 * Starts the services in order, waits for each one to answer, prints the URLs
 * to open, and stops every child (and its process group) on Ctrl-C/SIGTERM.
 * Usage: just metaverse-local
 */
import { spawn, execFileSync } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync } from "node:fs";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const pnpm = existsSync(join(root, "bin/pnpm"))
  ? join(root, "bin/pnpm")
  : "pnpm";
const hermitNode = join(root, "bin/node");
const nodeMajor = Number(process.versions.node.split(".")[0] ?? 0);
const node =
  nodeMajor >= 22 || !existsSync(hermitNode) ? process.execPath : hermitNode;
const logDir =
  process.env.METAVERSE_LOCAL_LOG_DIR || join(tmpdir(), "metaverse-local");

function portEnv(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > 65535) {
    throw new Error(
      `${name} must be a port number between 1 and 65535 (got "${raw}")`,
    );
  }
  return value;
}

const ports = {
  hub: portEnv("METAVERSE_HUB_PORT", 4200),
  forge: portEnv("METAVERSE_FORGE_PORT", 3140),
  arena: portEnv("METAVERSE_ARENA_PORT", 4175),
  arenaGame: portEnv("METAVERSE_ARENA_GAME_PORT", 3110),
  orbs: portEnv("METAVERSE_ORBS_PORT", 4185),
  orbsGame: portEnv("METAVERSE_ORBS_GAME_PORT", 3130),
  hubweb: portEnv("METAVERSE_HUBWEB_PORT", 3200),
};

const baseEnv = {
  ...process.env,
  PATH: `${join(root, "bin")}:${process.env.PATH ?? ""}`,
};

mkdirSync(logDir, { recursive: true });

const services = [];
const children = [];
let shuttingDown = false;
let shutdownPromise = null;

function sleep(ms) {
  return new Promise((done) => setTimeout(done, ms));
}

function describeListener(port) {
  try {
    const output = execFileSync(
      "lsof",
      ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN"],
      {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      },
    );
    const line = output
      .split("\n")
      .find((row) => row.trim() !== "" && !row.startsWith("COMMAND"));
    if (!line) return "";
    const [command, pid] = line.trim().split(/\s+/);
    return ` (${command} pid ${pid})`;
  } catch {
    return "";
  }
}

function portInUse(port) {
  return new Promise((done) => {
    const socket = createConnection({ host: "127.0.0.1", port });
    const finish = (inUse) => {
      socket.destroy();
      done(inUse);
    };
    socket.setTimeout(500, () => finish(false));
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
  });
}

async function preflight() {
  const checks = [
    [ports.hub, "hub host"],
    [ports.forge, "game forge"],
    [ports.arena, "Arena FPS"],
    [ports.arenaGame, "Arena FPS room"],
    [ports.orbs, "Orb Collect"],
    [ports.orbsGame, "Orb Collect room"],
    [ports.hubweb, "hubweb"],
  ];
  const conflicts = [];
  for (const [port, label] of checks) {
    if (await portInUse(port)) {
      conflicts.push(
        `port ${port} (${label}) is already in use${describeListener(port)}`,
      );
    }
  }
  if (conflicts.length > 0) {
    for (const conflict of conflicts)
      console.error(`[metaverse-local] ${conflict}`);
    console.error(
      "[metaverse-local] stop the process(es) above and re-run; nothing was started.",
    );
    process.exit(1);
  }
}

function signalGroup(child, signal) {
  if (!child?.pid) return;
  try {
    process.kill(-child.pid, signal);
  } catch (error) {
    if (error?.code !== "ESRCH") {
      try {
        child.kill(signal);
      } catch {
        // already gone
      }
    }
  }
}

function groupAlive(child) {
  if (!child?.pid) return false;
  try {
    process.kill(-child.pid, 0);
    return true;
  } catch {
    return false;
  }
}

function writeLine(stream, line) {
  try {
    stream.write(`${line}\n`);
  } catch {
    // stream closed during shutdown
  }
}

function spawnService(service) {
  const logPath = join(logDir, `${service.id}.log`);
  const logStream = createWriteStream(logPath, { flags: "w" });
  const child = spawn(service.command, service.args, {
    cwd: service.cwd,
    env: { ...baseEnv, ...service.env },
    stdio: ["ignore", "pipe", "pipe"],
    detached: true,
  });
  service.child = child;
  service.logPath = logPath;
  service.logStream = logStream;
  children.push(child);

  const prefix = `[${service.id}] `;
  const forward = (input, output) => {
    let buffered = "";
    input.setEncoding("utf8");
    input.on("data", (chunk) => {
      buffered += chunk;
      const lines = buffered.split("\n");
      buffered = lines.pop() ?? "";
      for (const line of lines) {
        writeLine(logStream, `${prefix}${line}`);
        writeLine(output, `${prefix}${line}`);
      }
    });
    input.on("end", () => {
      if (buffered !== "") {
        writeLine(logStream, `${prefix}${buffered}`);
        writeLine(output, `${prefix}${buffered}`);
      }
    });
  };
  forward(child.stdout, process.stdout);
  forward(child.stderr, process.stderr);

  child.once("error", (error) => {
    if (shuttingDown) return;
    void shutdown(
      1,
      `${service.name} could not start (${error.message}); see ${logPath}`,
    );
  });
  child.once("exit", (code, signal) => {
    if (shuttingDown) return;
    const detail = signal ? `signal ${signal}` : `code ${code}`;
    void shutdown(
      1,
      `${service.name} exited unexpectedly (${detail}); see ${logPath}`,
    );
  });
  services.push(service);
  return service;
}

async function shutdown(code, message, signal = "SIGTERM") {
  if (shutdownPromise) return shutdownPromise;
  shutdownPromise = (async () => {
    shuttingDown = true;
    if (message) console.error(`[metaverse-local] ${message}`);
    else console.error("[metaverse-local] stopping all services…");
    for (const child of children) signalGroup(child, signal);
    const deadline = Date.now() + 6000;
    while (Date.now() < deadline && children.some(groupAlive)) await sleep(50);
    for (const child of children) {
      if (groupAlive(child)) signalGroup(child, "SIGKILL");
    }
    const killDeadline = Date.now() + 1000;
    while (Date.now() < killDeadline && children.some(groupAlive))
      await sleep(25);
    for (const service of services) service.logStream?.end();
    process.exit(code);
  })();
  return shutdownPromise;
}

process.once("SIGINT", () => void shutdown(0, undefined, "SIGINT"));
process.once("SIGTERM", () => void shutdown(0, undefined, "SIGTERM"));
process.on("exit", () => {
  for (const child of children) {
    if (groupAlive(child)) signalGroup(child, "SIGKILL");
  }
});

async function probeJson(url, accept) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(2000),
    headers: { accept: "application/json" },
  });
  if (response.status !== 200) {
    await response.text().catch(() => "");
    return `GET ${url} returned ${response.status}`;
  }
  const body = await response.json().catch(() => null);
  if (!accept(body)) return `GET ${url} returned an unexpected body`;
  return null;
}

async function probeRedirect(url) {
  const response = await fetch(url, {
    redirect: "manual",
    signal: AbortSignal.timeout(2000),
  });
  await response.text().catch(() => "");
  if (response.status !== 302)
    return `GET ${url} returned ${response.status}, expected 302`;
  return null;
}

async function probeHtml(url) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(2000),
    headers: { accept: "text/html" },
  });
  const body = await response.text().catch(() => "");
  if (response.status !== 200) return `GET ${url} returned ${response.status}`;
  if (!body.includes('id="hud"'))
    return `GET ${url} did not return the hubweb page`;
  return null;
}

async function waitForReady(service, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let lastProblem = "no response yet";
  while (Date.now() < deadline) {
    if (service.child.exitCode !== null || service.child.signalCode !== null) {
      const detail = service.child.signalCode
        ? `signal ${service.child.signalCode}`
        : `code ${service.child.exitCode}`;
      throw new Error(
        `${service.name} exited before it became ready (${detail}); see ${service.logPath}`,
      );
    }
    try {
      const problem = await service.check();
      if (problem === null) return;
      lastProblem = problem;
    } catch (error) {
      lastProblem = error instanceof Error ? error.message : String(error);
    }
    await sleep(200);
  }
  throw new Error(
    `${service.name} did not answer ${service.probeLabel} within ${Math.round(timeoutMs / 1000)}s (${lastProblem}); see ${service.logPath}`,
  );
}

const hubHostArgs = ["--filter", "@creaton/world-rooms", "dev:hub"];
if (ports.hub !== 4200) hubHostArgs.push("--port", String(ports.hub));
const hubwebArgs = ["--filter", "@creaton/hubweb", "dev"];
if (ports.hubweb !== 3200) hubwebArgs.push("--port", String(ports.hubweb));

const hubHost = {
  id: "hub-host",
  name: "hub host",
  command: pnpm,
  args: hubHostArgs,
  cwd: root,
  env: {},
  probeLabel: `http://127.0.0.1:${ports.hub}/health`,
  timeoutMs: 60_000,
  check: () =>
    probeJson(
      `http://127.0.0.1:${ports.hub}/health`,
      (body) =>
        body?.ok === true &&
        Array.isArray(body.worlds) &&
        body.worlds.length > 0,
    ),
};

const gameForge = {
  id: "game-forge",
  name: "game forge",
  command: pnpm,
  args: ["--filter", "@creaton/game-forge", "start"],
  cwd: root,
  env: { FORGE_LISTEN: `127.0.0.1:${ports.forge}` },
  probeLabel: `http://127.0.0.1:${ports.forge}/health`,
  timeoutMs: 60_000,
  check: () =>
    probeJson(
      `http://127.0.0.1:${ports.forge}/health`,
      (body) => body?.ok === true,
    ),
};

const playGames = {
  id: "play-games",
  name: "Play games",
  command: node,
  args: [join(root, "scripts/play-games-local.mjs")],
  cwd: root,
  env: {
    ARENA_CLIENT_PORT: String(ports.arena),
    ARENA_GAME_PORT: String(ports.arenaGame),
    ORBS_CLIENT_PORT: String(ports.orbs),
    ORBS_GAME_PORT: String(ports.orbsGame),
  },
  probeLabel: `http://127.0.0.1:${ports.arena}/play and http://127.0.0.1:${ports.orbs}/play`,
  timeoutMs: 180_000,
  check: async () => {
    const arena = await probeRedirect(`http://127.0.0.1:${ports.arena}/play`);
    if (arena !== null) return `Arena FPS: ${arena}`;
    const orbs = await probeRedirect(`http://127.0.0.1:${ports.orbs}/play`);
    if (orbs !== null) return `Orb Collect: ${orbs}`;
    return null;
  },
};

const hubweb = {
  id: "hubweb",
  name: "hubweb",
  command: pnpm,
  args: hubwebArgs,
  cwd: root,
  env: {},
  probeLabel: `http://127.0.0.1:${ports.hubweb}/`,
  timeoutMs: 60_000,
  check: () => probeHtml(`http://127.0.0.1:${ports.hubweb}/`),
};

async function hubwebUrl() {
  const localhost = `http://localhost:${ports.hubweb}/`;
  try {
    if ((await probeHtml(localhost)) === null)
      return `http://localhost:${ports.hubweb}`;
  } catch {
    // fall back to the IPv4 address the dev server binds
  }
  return `http://127.0.0.1:${ports.hubweb}`;
}

try {
  await preflight();
  for (const service of [hubHost, gameForge, playGames, hubweb]) {
    console.error(`[metaverse-local] starting ${service.name}…`);
    spawnService(service);
    await waitForReady(service, service.timeoutMs);
  }
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  await shutdown(1, message);
}

const browserUrl = await hubwebUrl();
console.log(
  [
    "",
    `[metaverse-local] all services ready (logs in ${logDir})`,
    `  Open the hub:  ${browserUrl}`,
    `  Hub host:      http://localhost:${ports.hub}`,
    `  Game forge:    http://127.0.0.1:${ports.forge}`,
    `  Arena FPS:     http://127.0.0.1:${ports.arena}/play  (?name=Alice for a second player)`,
    `  Orb Collect:   http://127.0.0.1:${ports.orbs}/play  (?name=Alice for a second player)`,
    "  Ctrl-C stops everything.",
    "",
  ].join("\n"),
);
