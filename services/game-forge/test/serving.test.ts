import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import { request as httpRequest } from "node:http";
import { after, before, test } from "node:test";
import { parseGameManifest } from "@creaton/core/project/game-package.ts";
import { compilePrompt } from "../src/planner.js";
import { startForgeServer } from "../src/server.js";
import { PROMPT_MAX_LENGTH, validateGameSpec } from "../src/spec.js";
import {
  type TestForge,
  getJson,
  makeTempDir,
  postJson,
  postRaw,
  startTestForge,
} from "./helpers.js";

let forge: TestForge;

before(async () => {
  forge = await startTestForge();
});

after(async () => {
  await forge?.close();
});

function rawGet(
  base: string,
  rawPath: string,
): Promise<{ status: number; text: string }> {
  const url = new URL(base);
  return new Promise((resolve, reject) => {
    const request = httpRequest(
      {
        hostname: url.hostname,
        port: Number(url.port),
        path: rawPath,
        method: "GET",
      },
      (response) => {
        let text = "";
        response.setEncoding("utf8");
        response.on("data", (chunk: string) => {
          text += chunk;
        });
        response.on("end", () =>
          resolve({ status: response.statusCode ?? 0, text }),
        );
      },
    );
    request.on("error", reject);
    request.end();
  });
}

async function buildFromPrompt(
  base: string,
  prompt: string,
): Promise<{
  packageId: string;
  playUrl: string;
  spec: Record<string, unknown>;
}> {
  const plan = await postJson(base, "/plan", { prompt });
  assert.equal(plan.status, 200);
  assert.ok(plan.json);
  const built = await postJson(base, "/build", { spec: plan.json.spec });
  assert.equal(built.status, 200);
  assert.ok(built.json);
  return {
    packageId: String(built.json.packageId),
    playUrl: String(built.json.playUrl),
    spec: plan.json.spec as Record<string, unknown>,
  };
}

test("GET /health reports ok with CORS", async () => {
  const response = await getJson(forge.base, "/health");
  assert.equal(response.status, 200);
  assert.deepEqual(response.json, { ok: true });
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
});

test("POST /plan returns a valid spec and notes, deterministically", async () => {
  const prompt =
    'make a tag game called "Glow Chase" with 4 players, 8 orbs, a 30 meter arena, speed 9, red and cyan, 2 minutes, 30 hz';
  const first = await postJson(forge.base, "/plan", { prompt });
  const second = await postJson(forge.base, "/plan", { prompt });
  assert.equal(first.status, 200);
  assert.equal(first.json?.ok, true);
  assert.equal(first.json?.planner, "deterministic");
  assert.deepEqual(first.json?.spec, second.json?.spec);
  assert.deepEqual(first.json?.notes, second.json?.notes);
  const validation = validateGameSpec(first.json?.spec);
  assert.equal(validation.ok, true);
  assert.ok(Array.isArray(first.json?.notes));
});

test("POST /plan rejects bad prompts with clear error codes", async () => {
  const empty = await postJson(forge.base, "/plan", {});
  assert.equal(empty.status, 400);
  assert.equal(empty.json?.ok, false);
  assert.equal(empty.json?.error, "prompt_required");

  const blank = await postJson(forge.base, "/plan", { prompt: "   " });
  assert.equal(blank.status, 400);
  assert.equal(blank.json?.error, "prompt_required");

  const wrongType = await postJson(forge.base, "/plan", { prompt: 42 });
  assert.equal(wrongType.status, 400);
  assert.equal(wrongType.json?.error, "prompt_required");

  const tooLong = await postJson(forge.base, "/plan", {
    prompt: "a".repeat(PROMPT_MAX_LENGTH + 1),
  });
  assert.equal(tooLong.status, 400);
  assert.equal(tooLong.json?.error, "prompt_too_long");

  const atLimit = await postJson(forge.base, "/plan", {
    prompt: "a".repeat(PROMPT_MAX_LENGTH),
  });
  assert.equal(atLimit.status, 200);
  assert.equal(atLimit.json?.ok, true);

  const arrayBody = await postJson(forge.base, "/plan", ["make a game"]);
  assert.equal(arrayBody.status, 400);
  assert.equal(arrayBody.json?.error, "invalid_request");

  const badJson = await postRaw(forge.base, "/plan", "{not json");
  assert.equal(badJson.status, 400);
  assert.equal(badJson.json?.error, "invalid_json");

  const huge = await postRaw(
    forge.base,
    "/plan",
    JSON.stringify({ prompt: "x".repeat(40_000) }),
  );
  assert.equal(huge.status, 413);
  assert.equal(huge.json?.error, "payload_too_large");
});

test("POST /build returns a deterministic package, manifest and playUrl", async () => {
  const spec = compilePrompt(
    "collect 8 coins in a 28 meter arena with 6 players, speed 7, 45 seconds, 25 hz",
  ).spec;
  const first = await postJson(forge.base, "/build", { spec });
  const second = await postJson(forge.base, "/build", { spec });
  assert.equal(first.status, 200);
  assert.equal(first.json?.ok, true);
  assert.match(String(first.json?.packageId), /^[0-9a-f]{64}$/);
  assert.equal(first.json?.packageId, second.json?.packageId);
  assert.equal(
    first.json?.playUrl,
    `${forge.base}/games/${String(first.json?.packageId)}/client/index.html`,
  );
  const manifest = parseGameManifest(first.json?.manifest);
  assert.ok(manifest);
  assert.equal(manifest.name, spec.name);
  assert.equal(manifest.server?.room, "forge");
  assert.equal(manifest.server?.tickRate, 25);
  assert.equal(manifest.server?.maxPlayers, 6);
});

test("POST /build rejects invalid specs with issue paths", async () => {
  const spec = compilePrompt("collect orbs").spec;
  const invalid = await postJson(forge.base, "/build", {
    spec: { ...spec, arenaSize: 1000, extra: true },
  });
  assert.equal(invalid.status, 400);
  assert.equal(invalid.json?.ok, false);
  assert.equal(invalid.json?.error, "invalid_spec");
  const issues = invalid.json?.issues as Array<{ path: string }>;
  assert.ok(issues.some((issue) => issue.path === "arenaSize"));
  assert.ok(issues.some((issue) => issue.path === "extra"));

  const missing = await postJson(forge.base, "/build", {});
  assert.equal(missing.status, 400);
  assert.equal(missing.json?.error, "spec_required");

  const notObject = await postJson(forge.base, "/build", { spec: "nope" });
  assert.equal(notObject.status, 400);
  assert.equal(notObject.json?.error, "invalid_spec");
});

test("built games are served statically and listed by GET /games", async () => {
  const built = await buildFromPrompt(
    forge.base,
    "make a tag game called Serve Check with 2 players, 5 orbs, 30 seconds",
  );
  const html = await fetch(built.playUrl);
  assert.equal(html.status, 200);
  assert.match(html.headers.get("content-type") ?? "", /text\/html/);
  const body = await html.text();
  assert.ok(body.includes("./config.js"));
  assert.ok(body.includes("./main.js"));

  const short = await fetch(`${forge.base}/games/${built.packageId}`);
  assert.equal(short.status, 200);
  assert.match(short.headers.get("content-type") ?? "", /text\/html/);
  const slash = await fetch(`${forge.base}/games/${built.packageId}/`);
  assert.equal(slash.status, 200);

  const configResponse = await fetch(
    `${forge.base}/games/${built.packageId}/client/config.js`,
  );
  assert.equal(configResponse.status, 200);
  assert.match(configResponse.headers.get("content-type") ?? "", /javascript/);
  const configText = await configResponse.text();
  const configJson = /^window\.__FORGE_GAME__ = ([\s\S]*);\n$/.exec(configText);
  assert.ok(configJson?.[1]);
  const parsedConfig = JSON.parse(configJson[1]) as {
    spec: Record<string, unknown>;
    gameKey: string;
  };
  assert.equal(parsedConfig.spec.name, "Serve Check");
  assert.match(parsedConfig.gameKey, /^[0-9a-f]{32}$/);

  const manifestResponse = await fetch(
    `${forge.base}/games/${built.packageId}/game.json`,
  );
  assert.equal(manifestResponse.status, 200);
  const manifest = parseGameManifest(await manifestResponse.json());
  assert.ok(manifest);
  assert.equal(manifest.name, "Serve Check");

  const main = await fetch(
    `${forge.base}/games/${built.packageId}/client/main.js`,
  );
  assert.equal(main.status, 200);
  assert.match(main.headers.get("content-type") ?? "", /javascript/);
  assert.ok((await main.text()).length > 50_000);

  const list = await getJson(forge.base, "/games");
  assert.equal(list.status, 200);
  assert.equal(list.json?.ok, true);
  const games = list.json?.games as Array<Record<string, unknown>>;
  const entry = games.find((game) => game.packageId === built.packageId);
  assert.ok(entry, "built game must be listed");
  assert.equal(entry.name, "Serve Check");
  assert.equal(entry.archetype, "tag");
  assert.equal(entry.playUrl, built.playUrl);
  assert.ok(entry.manifest);
  // Rebuilding the same spec does not duplicate the listing.
  const before = games.length;
  await postJson(forge.base, "/build", { spec: built.spec });
  const after = await getJson(forge.base, "/games");
  assert.equal((after.json?.games as unknown[]).length, before);
});

test("unknown games, missing files and traversal attempts return 404", async () => {
  const unknown = await getJson(
    forge.base,
    `/games/${"0".repeat(64)}/client/index.html`,
  );
  assert.equal(unknown.status, 404);
  assert.equal(unknown.json?.error, "game_not_found");

  const badId = await getJson(
    forge.base,
    "/games/not-a-package/client/index.html",
  );
  assert.equal(badId.status, 404);
  assert.equal(badId.json?.error, "game_not_found");

  const built = await buildFromPrompt(forge.base, "collect orbs");
  const missingFile = await getJson(
    forge.base,
    `/games/${built.packageId}/client/missing.js`,
  );
  assert.equal(missingFile.status, 404);
  assert.equal(missingFile.json?.error, "not_found");

  const traversal = await rawGet(
    forge.base,
    `/games/${built.packageId}/%2e%2e/${built.packageId}/game.json`,
  );
  assert.equal(traversal.status, 404);

  const backslash = await rawGet(
    forge.base,
    `/games/${built.packageId}/client%5c..%5c..%5cgame.json`,
  );
  assert.equal(backslash.status, 404);

  const dotfile = await rawGet(forge.base, `/games/${built.packageId}/.env`);
  assert.equal(dotfile.status, 404);

  const unknownRoute = await getJson(forge.base, "/nope");
  assert.equal(unknownRoute.status, 404);
  assert.equal(unknownRoute.json?.error, "not_found");
});

test("a relative FORGE_DATA_DIR still serves its packages", async () => {
  const dataDir = await makeTempDir("relative");
  const relative = path.relative(process.cwd(), dataDir);
  const server = await startForgeServer({ port: 0, dataDir: relative });
  try {
    const plan = await postJson(server.base, "/plan", {
      prompt: "collect 4 orbs with 2 players called Relative Path",
    });
    const built = await postJson(server.base, "/build", {
      spec: plan.json?.spec,
    });
    const packageId = String(built.json?.packageId);
    const html = await fetch(
      `${server.base}/games/${packageId}/client/index.html`,
    );
    assert.equal(html.status, 200);
    assert.match(await html.text(), /<canvas id="scene"/);
  } finally {
    await server.close();
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});

test("built games persist across a server restart", async () => {
  const dataDir = await makeTempDir("restart");
  try {
    const first = await startForgeServer({ port: 0, dataDir });
    let packageId = "";
    let playUrl = "";
    try {
      const plan = await postJson(first.base, "/plan", {
        prompt: "collect 6 orbs with 3 players called Restart Game",
      });
      const built = await postJson(first.base, "/build", {
        spec: plan.json?.spec,
      });
      packageId = String(built.json?.packageId);
      playUrl = String(built.json?.playUrl);
    } finally {
      await first.close();
    }
    const second = await startForgeServer({ port: 0, dataDir });
    try {
      const list = await getJson(second.base, "/games");
      const games = list.json?.games as Array<Record<string, unknown>>;
      const entry = games.find((game) => game.packageId === packageId);
      assert.ok(entry, "restarted server must list the built game");
      assert.equal(
        entry.playUrl,
        `${second.base}/games/${packageId}/client/index.html`,
      );
      const html = await fetch(
        `${second.base}/games/${packageId}/client/index.html`,
      );
      assert.equal(html.status, 200);
      assert.ok(playUrl.endsWith(`/games/${packageId}/client/index.html`));
      assert.ok(second.store.get(packageId));
    } finally {
      await second.close();
    }
  } finally {
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});
