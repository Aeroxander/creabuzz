import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ForgeClient,
  FORGE_DEFAULT_URL,
  FORGE_GAMES_KEY,
  FORGE_RECENT_KEY,
  FORGE_SESSION_KEY,
  addRecentPrompt,
  clearForgeSession,
  forgeErrorMessage,
  keepGame,
  loadForgeSession,
  loadMyGames,
  loadRecentPrompts,
  normalizeForgeBaseUrl,
  normalizeForgeError,
  playUrlWithName,
  removeKeptGame,
  safePlayUrl,
  saveForgeSession,
  validateForgeSpec,
  type ForgeFetch,
  type ForgeSpec,
  type KeptGame,
  type StorageLike,
} from "../src/forge.ts";

const VALID_SPEC: ForgeSpec = {
  version: 1,
  archetype: "collect",
  name: "Orb Rush",
  goal: "Collect the glowing orbs and finish with the highest score before time runs out.",
  arenaSize: 24,
  objectCount: 12,
  speed: 6.5,
  colors: {
    background: "#0a0f1e",
    accent: "#ffd166",
    objects: ["#22d3ee", "#f472b6"],
  },
  maxPlayers: 8,
  tickRate: 20,
  duration: 90,
};

function cloneSpec(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    ...VALID_SPEC,
    colors: { ...VALID_SPEC.colors, objects: [...VALID_SPEC.colors.objects] },
    ...overrides,
  };
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function fakeFetch(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>,
): ForgeFetch {
  return async (url, init) => handler(url, init);
}

class MemoryStorage implements StorageLike {
  private readonly map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  keys(): string[] {
    return [...this.map.keys()];
  }
}

function makeKeptGame(index: number): KeptGame {
  return {
    packageId: `package-${String(index).padStart(3, "0")}`,
    name: `Game ${index}`,
    archetype: "collect",
    playUrl: `http://127.0.0.1:3140/games/package-${index}/client/index.html`,
    spec: { ...VALID_SPEC, name: `Game ${index}` },
    prompt: `prompt ${index}`,
    createdAt: 1_700_000_000 + index,
  };
}

/* ---------- spec validation mirror ---------- */

test("validateForgeSpec accepts and normalises a valid spec", () => {
  const result = validateForgeSpec(
    cloneSpec({
      name: "  Orb   Rush  ",
      colors: {
        background: "#0A0F1E",
        accent: "#FFD166",
        objects: ["#22D3EE"],
      },
      speed: 6.789,
    }),
  );
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.spec.name, "Orb Rush");
  assert.equal(result.spec.colors.background, "#0a0f1e");
  assert.equal(result.spec.colors.accent, "#ffd166");
  assert.deepEqual(result.spec.colors.objects, ["#22d3ee"]);
  assert.equal(result.spec.speed, 6.79);
});

test("validateForgeSpec enforces every spec cap", () => {
  const cases: Array<[Record<string, unknown>, string, string]> = [
    [{ arenaSize: 100 }, "arenaSize", "must be between 12 and 48"],
    [{ arenaSize: 11 }, "arenaSize", "must be between 12 and 48"],
    [{ arenaSize: 12.5 }, "arenaSize", "must be an integer"],
    [{ objectCount: 0 }, "objectCount", "must be between 1 and 24"],
    [{ objectCount: 25 }, "objectCount", "must be between 1 and 24"],
    [{ speed: 1.9 }, "speed", "must be between 2 and 12"],
    [{ speed: 12.1 }, "speed", "must be between 2 and 12"],
    [{ speed: Number.NaN }, "speed", "must be a finite number"],
    [{ maxPlayers: 1 }, "maxPlayers", "must be between 2 and 16"],
    [{ maxPlayers: 17 }, "maxPlayers", "must be between 2 and 16"],
    [{ tickRate: 5 }, "tickRate", "must be between 10 and 60"],
    [{ tickRate: 61 }, "tickRate", "must be between 10 and 60"],
    [{ duration: 29 }, "duration", "must be between 30 and 300"],
    [{ duration: 301 }, "duration", "must be between 30 and 300"],
    [{ name: "" }, "name", "must be 1–48 characters"],
    [{ name: "x".repeat(49) }, "name", "must be 1–48 characters"],
    [{ goal: "" }, "goal", "must be 1–120 characters"],
    [{ goal: "x".repeat(121) }, "goal", "must be 1–120 characters"],
    [{ archetype: "race" }, "archetype", "must be one of: collect, tag"],
    [{ version: 2 }, "version", "must be 1"],
    [{ extra: true }, "extra", "unknown field"],
    [
      { colors: { background: "red", accent: "#fff", objects: [] } },
      "colors.background",
      "must be a #rrggbb colour",
    ],
    [
      { colors: { background: "#000000", accent: "#000000", objects: [] } },
      "colors.objects",
      "must hold 1–8 colours",
    ],
    [
      {
        colors: {
          background: "#000000",
          accent: "#000000",
          objects: Array.from({ length: 9 }, () => "#000000"),
        },
      },
      "colors.objects",
      "must hold 1–8 colours",
    ],
    [
      {
        colors: {
          background: "#000000",
          accent: "#000000",
          objects: ["#000000", "nope"],
        },
      },
      "colors.objects[1]",
      "must be a #rrggbb colour",
    ],
  ];
  for (const [override, path, message] of cases) {
    const result = validateForgeSpec(cloneSpec(override));
    assert.equal(result.ok, false, `expected ${path} to fail`);
    if (result.ok) continue;
    const issue = result.issues.find((entry) => entry.path === path);
    assert.ok(
      issue,
      `missing issue for ${path}: ${JSON.stringify(result.issues)}`,
    );
    assert.equal(issue.message, message);
  }
});

test("validateForgeSpec accepts boundary values and rejects non-objects", () => {
  const ok = validateForgeSpec(
    cloneSpec({
      arenaSize: 48,
      objectCount: 24,
      speed: 12,
      maxPlayers: 16,
      tickRate: 60,
      duration: 300,
    }),
  );
  assert.equal(ok.ok, true);
  const low = validateForgeSpec(
    cloneSpec({
      arenaSize: 12,
      objectCount: 1,
      speed: 2,
      maxPlayers: 2,
      tickRate: 10,
      duration: 30,
    }),
  );
  assert.equal(low.ok, true);
  const notObject = validateForgeSpec("nope");
  assert.equal(notObject.ok, false);
  if (!notObject.ok) {
    assert.deepEqual(notObject.issues, [
      { path: "", message: "spec must be an object" },
    ]);
  }
});

/* ---------- error normalising ---------- */

test("normalizeForgeError maps the forge error shape to { code, message, issues }", () => {
  const failure = normalizeForgeError(400, {
    ok: false,
    error: "invalid_spec",
    message: "spec is not valid",
    issues: [{ path: "arenaSize", message: "must be between 12 and 48" }],
  });
  assert.deepEqual(failure, {
    ok: false,
    code: "invalid_spec",
    message: "spec is not valid",
    issues: [{ path: "arenaSize", message: "must be between 12 and 48" }],
  });
});

test("normalizeForgeError falls back for empty bodies and server errors", () => {
  const noBody = normalizeForgeError(500, null);
  assert.equal(noBody.ok, false);
  assert.equal(noBody.code, "server_error");
  assert.equal(noBody.message, forgeErrorMessage("server_error"));

  const noCode = normalizeForgeError(404, {});
  assert.equal(noCode.code, "http_404");
  assert.equal(noCode.message, forgeErrorMessage("http_404"));

  const promptRequired = normalizeForgeError(400, {
    ok: false,
    error: "prompt_required",
    message: "prompt must be a non-empty string",
  });
  assert.equal(promptRequired.code, "prompt_required");
  assert.equal(promptRequired.message, "prompt must be a non-empty string");

  const fallback = normalizeForgeError(503, null, "custom fallback");
  assert.equal(fallback.code, "server_error");
  assert.equal(fallback.message, "custom fallback");
});

test("forgeErrorMessage includes the start command for a missing forge", () => {
  assert.match(
    forgeErrorMessage("network"),
    /pnpm --filter @creaton\/game-forge start/,
  );
  assert.match(forgeErrorMessage("network"), /isn't running/);
  assert.equal(
    forgeErrorMessage("something_new"),
    forgeErrorMessage("unknown_error"),
  );
});

/* ---------- play URL safety ---------- */

test("safePlayUrl accepts only http and https links", () => {
  assert.equal(
    safePlayUrl("http://127.0.0.1:3140/games/abc/client/index.html"),
    "http://127.0.0.1:3140/games/abc/client/index.html",
  );
  assert.equal(
    safePlayUrl("https://play.example/game"),
    "https://play.example/game",
  );
  for (const bad of [
    "javascript:alert(1)",
    "JAVASCRIPT:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "file:///etc/passwd",
    "ftp://example.com/game",
    "//example.com/game",
    "/games/abc/index.html",
    "",
    "   ",
    "not a url",
    "http://example.com/\u0000game",
    null,
    42,
  ]) {
    assert.equal(
      safePlayUrl(bad),
      null,
      `expected ${String(bad)} to be rejected`,
    );
  }
});

test("playUrlWithName appends the encoded player name and preserves queries", () => {
  assert.equal(
    playUrlWithName(
      "http://127.0.0.1:3140/games/abc/client/index.html",
      "Alice",
    ),
    "http://127.0.0.1:3140/games/abc/client/index.html?name=Alice",
  );
  assert.equal(
    playUrlWithName("http://127.0.0.1:3140/game?x=1", "Ada Lovelace & Co"),
    "http://127.0.0.1:3140/game?x=1&name=Ada%20Lovelace%20%26%20Co",
  );
  assert.equal(playUrlWithName("javascript:alert(1)", "Alice"), null);
});

test("normalizeForgeBaseUrl reads ?forge= and falls back to the loopback default", () => {
  assert.equal(normalizeForgeBaseUrl(null), FORGE_DEFAULT_URL);
  assert.equal(normalizeForgeBaseUrl(""), FORGE_DEFAULT_URL);
  assert.equal(
    normalizeForgeBaseUrl("http://127.0.0.1:3140/"),
    "http://127.0.0.1:3140",
  );
  assert.equal(
    normalizeForgeBaseUrl("127.0.0.1:3140"),
    "http://127.0.0.1:3140",
  );
  assert.equal(
    normalizeForgeBaseUrl("https://forge.example/api/"),
    "https://forge.example/api",
  );
  assert.equal(normalizeForgeBaseUrl("javascript:alert(1)"), FORGE_DEFAULT_URL);
  assert.equal(normalizeForgeBaseUrl("ftp://forge.example"), FORGE_DEFAULT_URL);
});

/* ---------- ForgeClient ---------- */

test("ForgeClient.health reports ok and down states", async () => {
  const ok = new ForgeClient("http://127.0.0.1:3140", {
    fetchImpl: fakeFetch(() => jsonResponse(200, { ok: true })),
  });
  assert.deepEqual(await ok.health(), { ok: true });

  const refused = new ForgeClient("http://127.0.0.1:3140", {
    fetchImpl: fakeFetch(() => {
      throw new TypeError("fetch failed");
    }),
  });
  const down = await refused.health();
  assert.equal(down.ok, false);
  if (!down.ok) {
    assert.equal(down.code, "network");
    assert.match(down.message, /isn't running/);
  }
});

test("ForgeClient.plan returns spec, notes and planner and normalises forge errors", async () => {
  let seenBody: unknown = null;
  const client = new ForgeClient("http://127.0.0.1:3140", {
    fetchImpl: fakeFetch((url, init) => {
      assert.equal(url, "http://127.0.0.1:3140/plan");
      assert.equal(init?.method, "POST");
      seenBody = init?.body ? JSON.parse(String(init.body)) : null;
      return jsonResponse(200, {
        ok: true,
        spec: VALID_SPEC,
        notes: ["archetype: collect", 42],
        planner: "llm",
      });
    }),
  });
  const result = await client.plan("collect orbs");
  assert.deepEqual(seenBody, { prompt: "collect orbs" });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.planner, "llm");
  assert.deepEqual(result.notes, ["archetype: collect"]);
  assert.equal(result.spec.name, "Orb Rush");

  const rejecting = new ForgeClient("http://127.0.0.1:3140", {
    fetchImpl: fakeFetch(() =>
      jsonResponse(400, {
        ok: false,
        error: "prompt_required",
        message: "prompt must be a non-empty string",
      }),
    ),
  });
  const failed = await rejecting.plan(" ");
  assert.equal(failed.ok, false);
  if (!failed.ok) {
    assert.equal(failed.code, "prompt_required");
    assert.equal(failed.message, "prompt must be a non-empty string");
  }
});

test("ForgeClient.plan rejects a malformed spec from the forge", async () => {
  const client = new ForgeClient("http://127.0.0.1:3140", {
    fetchImpl: fakeFetch(() =>
      jsonResponse(200, {
        ok: true,
        spec: { ...VALID_SPEC, arenaSize: 999 },
        notes: [],
        planner: "deterministic",
      }),
    ),
  });
  const result = await client.plan("anything");
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.code, "invalid_spec");
  assert.equal(result.issues?.[0]?.path, "arenaSize");
});

test("ForgeClient.build returns the package and rejects unsafe play links", async () => {
  const client = new ForgeClient("http://127.0.0.1:3140", {
    fetchImpl: fakeFetch(() =>
      jsonResponse(200, {
        ok: true,
        packageId: "fb895971",
        manifest: { format: 1, name: "Orb Rush" },
        playUrl: "http://127.0.0.1:3140/games/fb895971/client/index.html",
      }),
    ),
  });
  const built = await client.build(VALID_SPEC);
  assert.equal(built.ok, true);
  if (!built.ok) return;
  assert.equal(built.packageId, "fb895971");
  assert.equal(
    built.playUrl,
    "http://127.0.0.1:3140/games/fb895971/client/index.html",
  );

  for (const playUrl of [
    "javascript:alert(1)",
    "data:text/html,hi",
    "ftp://example.com/game",
    "/games/fb895971/client/index.html",
    "",
  ]) {
    const bad = new ForgeClient("http://127.0.0.1:3140", {
      fetchImpl: fakeFetch(() =>
        jsonResponse(200, {
          ok: true,
          packageId: "fb895971",
          manifest: {},
          playUrl,
        }),
      ),
    });
    const rejected = await bad.build(VALID_SPEC);
    assert.equal(rejected.ok, false, `expected ${playUrl} to be rejected`);
    if (!rejected.ok) assert.equal(rejected.code, "bad_play_url");
  }
});

test("ForgeClient.build normalises invalid_spec issues", async () => {
  const client = new ForgeClient("http://127.0.0.1:3140", {
    fetchImpl: fakeFetch(() =>
      jsonResponse(400, {
        ok: false,
        error: "invalid_spec",
        message: "spec is not valid",
        issues: [
          { path: "arenaSize", message: "must be between 12 and 48" },
          { path: "colors.objects[1]", message: "must be a #rrggbb colour" },
        ],
      }),
    ),
  });
  const result = await client.build(VALID_SPEC);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.code, "invalid_spec");
  assert.deepEqual(result.issues, [
    { path: "arenaSize", message: "must be between 12 and 48" },
    { path: "colors.objects[1]", message: "must be a #rrggbb colour" },
  ]);
});

test("ForgeClient times out a hanging forge and honours cancellation", async () => {
  const hangingFetch: ForgeFetch = (_url, init) =>
    new Promise((_resolve, reject) => {
      if (init?.signal?.aborted) {
        reject(new DOMException("Aborted", "AbortError"));
        return;
      }
      init?.signal?.addEventListener("abort", () =>
        reject(new DOMException("Aborted", "AbortError")),
      );
    });
  const timed = new ForgeClient("http://127.0.0.1:3140", {
    fetchImpl: hangingFetch,
    planTimeoutMs: 20,
  });
  const timeout = await timed.plan("slow prompt");
  assert.equal(timeout.ok, false);
  if (!timeout.ok) assert.equal(timeout.code, "timeout");

  const cancelled = new ForgeClient("http://127.0.0.1:3140", {
    fetchImpl: hangingFetch,
    planTimeoutMs: 5000,
  });
  const controller = new AbortController();
  const pending = cancelled.plan("cancel me", { signal: controller.signal });
  controller.abort();
  const result = await pending;
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.code, "cancelled");
});

/* ---------- storage helpers ---------- */

test("keepGame caps My games at 20, newest first, and replaces duplicates", () => {
  const storage = new MemoryStorage();
  for (let index = 0; index < 25; index += 1) {
    keepGame(storage, makeKeptGame(index));
  }
  const games = loadMyGames(storage);
  assert.equal(games.length, 20);
  assert.equal(games[0]?.packageId, "package-024");
  assert.equal(games[19]?.packageId, "package-005");
  const stored = JSON.parse(storage.getItem(FORGE_GAMES_KEY) ?? "[]");
  assert.equal(stored.length, 20);

  const replaced = keepGame(storage, {
    ...makeKeptGame(10),
    name: "Renamed",
    createdAt: 1_800_000_000,
  });
  assert.equal(replaced.length, 20);
  assert.equal(replaced[0]?.packageId, "package-010");
  assert.equal(replaced[0]?.name, "Renamed");
  assert.equal(
    replaced.filter((game) => game.packageId === "package-010").length,
    1,
  );

  const remaining = removeKeptGame(storage, "package-010");
  assert.equal(remaining.length, 19);
  assert.equal(
    remaining.some((game) => game.packageId === "package-010"),
    false,
  );
});

test("loadMyGames drops entries with unsafe play links or invalid specs", () => {
  const storage = new MemoryStorage();
  storage.setItem(
    FORGE_GAMES_KEY,
    JSON.stringify([
      makeKeptGame(1),
      { ...makeKeptGame(2), playUrl: "javascript:alert(1)" },
      { ...makeKeptGame(3), playUrl: "data:text/html,hi" },
      { ...makeKeptGame(4), spec: { ...VALID_SPEC, arenaSize: 999 } },
      { ...makeKeptGame(5), packageId: "" },
      { ...makeKeptGame(1), name: "Duplicate" },
      "not an object",
    ]),
  );
  const games = loadMyGames(storage);
  assert.deepEqual(
    games.map((game) => game.packageId),
    ["package-001"],
  );
  assert.equal(games[0]?.name, "Game 1");

  storage.setItem(FORGE_GAMES_KEY, "{not json");
  assert.deepEqual(loadMyGames(storage), []);
  assert.deepEqual(loadMyGames(null), []);
});

test("recent prompts keep the last 5 unique prompts", () => {
  const storage = new MemoryStorage();
  for (const prompt of ["one", "two", "three", "four", "five", "six"]) {
    addRecentPrompt(storage, prompt);
  }
  assert.deepEqual(loadRecentPrompts(storage), [
    "six",
    "five",
    "four",
    "three",
    "two",
  ]);
  addRecentPrompt(storage, "three");
  assert.deepEqual(loadRecentPrompts(storage), [
    "three",
    "six",
    "five",
    "four",
    "two",
  ]);
  const stored = JSON.parse(storage.getItem(FORGE_RECENT_KEY) ?? "[]");
  assert.equal(stored.length, 5);
  assert.deepEqual(loadRecentPrompts(null), []);
});

test("forge session round-trips prompt, spec and package and rejects unsafe links", () => {
  const storage = new MemoryStorage();
  saveForgeSession(storage, {
    prompt: "Fast tag game",
    spec: VALID_SPEC,
    packageId: "fb895971",
    playUrl: "http://127.0.0.1:3140/games/fb895971/client/index.html",
    planner: "llm",
    notes: ["archetype: collect"],
    step: "built",
  });
  const loaded = loadForgeSession(storage);
  assert.ok(loaded);
  assert.equal(loaded?.prompt, "Fast tag game");
  assert.equal(loaded?.spec?.name, "Orb Rush");
  assert.equal(loaded?.packageId, "fb895971");
  assert.equal(loaded?.planner, "llm");
  assert.deepEqual(loaded?.notes, ["archetype: collect"]);
  assert.equal(loaded?.step, "built");

  storage.setItem(
    FORGE_SESSION_KEY,
    JSON.stringify({
      prompt: "unsafe",
      spec: VALID_SPEC,
      packageId: "fb895971",
      playUrl: "javascript:alert(1)",
      planner: "deterministic",
      notes: [],
    }),
  );
  const unsafe = loadForgeSession(storage);
  assert.ok(unsafe);
  assert.equal(unsafe?.packageId, null);
  assert.equal(unsafe?.playUrl, null);
  assert.equal(unsafe?.step, null);

  storage.setItem(
    FORGE_SESSION_KEY,
    JSON.stringify({ prompt: "bad spec", spec: { arenaSize: 999 }, notes: [] }),
  );
  const badSpec = loadForgeSession(storage);
  assert.ok(badSpec);
  assert.equal(badSpec?.spec, null);
  assert.equal(badSpec?.prompt, "bad spec");

  clearForgeSession(storage);
  assert.equal(storage.getItem(FORGE_SESSION_KEY), null);
  assert.deepEqual(storage.keys(), []);
});
