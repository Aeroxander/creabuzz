#!/usr/bin/env node
/**
 * Start both reference Play games locally behind the hub portals:
 * Arena FPS on http://127.0.0.1:4175/play and Orb Collect on http://127.0.0.1:4185/play.
 *
 * Builds a game's dist when it is missing, starts both dev hosts (each binds
 * 127.0.0.1 only), prints the two stable portal URLs, and stops both cleanly
 * on SIGINT/SIGTERM. Usage: just play-games-local
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const pnpm = existsSync(join(root, "bin/pnpm")) ? join(root, "bin/pnpm") : "pnpm";
const hermitNode = join(root, "bin/node");
const nodeMajor = Number(process.versions.node.split(".")[0] ?? 0);
const node = nodeMajor >= 22 || !existsSync(hermitNode) ? process.execPath : hermitNode;

const arenaClientPort = Number(process.env.ARENA_CLIENT_PORT || 4175);
const arenaGamePort = Number(process.env.ARENA_GAME_PORT || 3110);
const orbsClientPort = Number(process.env.ORBS_CLIENT_PORT || 4185);
const orbsGamePort = Number(process.env.ORBS_GAME_PORT || 3130);

const games = [
  {
    name: "Arena FPS",
    packageName: "@creaton/arena-fps",
    dir: join(root, "games/arena-fps"),
    clientPort: arenaClientPort,
    env: {
      ARENA_CLIENT_PORT: String(arenaClientPort),
      ARENA_GAME_PORT: String(arenaGamePort),
    },
  },
  {
    name: "Orb Collect",
    packageName: "@creaton/babylon-starter",
    dir: join(root, "starters/babylon-multiplayer"),
    clientPort: orbsClientPort,
    env: {
      ORBS_CLIENT_PORT: String(orbsClientPort),
      ORBS_GAME_PORT: String(orbsGamePort),
    },
  },
];

const children = [];
let shuttingDown = false;

async function shutdown(code) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
  }
  const deadline = Date.now() + 5000;
  while (
    children.some((child) => child.exitCode === null && child.signalCode === null) &&
    Date.now() < deadline
  ) {
    await new Promise((done) => setTimeout(done, 50));
  }
  for (const child of children) {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  }
  process.exit(code);
}

process.once("SIGINT", () => void shutdown(0));
process.once("SIGTERM", () => void shutdown(0));

function hasBuild(game) {
  return (
    existsSync(join(game.dir, "dist/client/index.html")) &&
    existsSync(join(game.dir, "dist/server/index.js"))
  );
}

function buildEnv(game) {
  const env = { ...process.env };
  // games/arena-fps's build script calls `esbuild` without declaring it; borrow
  // the starter's bin (same esbuild version) when the game's own bin lacks it.
  if (!existsSync(join(game.dir, "node_modules/.bin/esbuild"))) {
    const donor = join(root, "starters/babylon-multiplayer/node_modules/.bin");
    if (existsSync(join(donor, "esbuild"))) {
      env.PATH = `${donor}:${env.PATH ?? ""}`;
    }
  }
  return env;
}

function runBuild(game) {
  return new Promise((resolveBuild) => {
    const child = spawn(pnpm, ["--filter", game.packageName, "build"], {
      cwd: root,
      env: buildEnv(game),
      stdio: "inherit",
    });
    child.once("error", (error) => {
      console.error(`[play-games-local] could not run the ${game.name} build: ${error.message}`);
      resolveBuild(false);
    });
    child.once("exit", (code) => resolveBuild(code === 0));
  });
}

async function waitFor(game, child) {
  const url = `http://127.0.0.1:${game.clientPort}/play`;
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(`${game.name} dev host exited before it answered ${url}`);
    }
    try {
      const response = await fetch(url, { redirect: "manual" });
      await response.text();
      if (response.status === 302) return;
    } catch {
      // not listening yet
    }
    await new Promise((done) => setTimeout(done, 150));
  }
  throw new Error(`${game.name} did not answer ${url} within 30s`);
}

for (const game of games) {
  if (hasBuild(game)) continue;
  console.log(`[play-games-local] building ${game.name} (dist missing)…`);
  const ok = await runBuild(game);
  if (!ok) {
    console.error(`[play-games-local] ${game.name} build failed.`);
    process.exit(1);
  }
}

const started = [];
for (const game of games) {
  const child = spawn(node, [join(game.dir, "scripts/dev-host.mjs")], {
    cwd: game.dir,
    env: { ...process.env, ...game.env },
    stdio: "inherit",
  });
  children.push(child);
  child.once("exit", (code, signal) => {
    if (shuttingDown) return;
    console.error(
      `[play-games-local] ${game.name} dev host exited unexpectedly (${signal ?? code}); stopping.`,
    );
    void shutdown(typeof code === "number" ? code : 1);
  });
  started.push({ game, child });
}

try {
  await Promise.all(started.map(({ game, child }) => waitFor(game, child)));
} catch (error) {
  console.error(`[play-games-local] ${error instanceof Error ? error.message : error}`);
  await shutdown(1);
}

console.log(
  [
    "",
    "Both Play games are running on 127.0.0.1:",
    ...games.map(
      (game) =>
        `  ${game.name}: http://127.0.0.1:${game.clientPort}/play  (second player: ?name=Alice)`,
    ),
    "Press Ctrl+C to stop.",
    "",
  ].join("\n"),
);
