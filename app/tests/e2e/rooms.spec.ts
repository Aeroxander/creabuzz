import { expect, test, type Page } from "@playwright/test";
import { type ChildProcess, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { ColyseusSDK, type Room as GameRoom } from "@colyseus/sdk";
import { expectAccessible } from "../helpers/a11y";
import { expectNoSidewaysScroll } from "../helpers/layout";
import { event, install, now, profile } from "./helpers/world";
import { READER, READER_KEY } from "./helpers/social-world";
import { createMockRelay } from "./mock-relay";

/** The real Colyseus game server started for these tests, and the base URL the app is told to use. */
let gameServer: ChildProcess | null = null;
let gameRoomsBase = "";
let gameServerLog = "";

interface PlayState {
  game: string;
  host: string;
  players: ArrayLike<{ id: string; name: string }>;
  doc: string;
  seq: number;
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

async function waitForGameServer(base: string): Promise<void> {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (gameServer?.exitCode !== null) {
      throw new Error(`the game server exited early:\n${gameServerLog}`);
    }
    try {
      const response = await fetch(`${base}/health`);
      if (response.ok) return;
    } catch {
      // It is still starting.
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 100));
  }
  throw new Error(`the game server did not start:\n${gameServerLog}`);
}

test.beforeAll(async () => {
  const port = await freePort();
  gameRoomsBase = `http://127.0.0.1:${port}`;
  const serviceDir = resolve(process.cwd(), "../services/game-rooms");
  gameServer = spawn(
    resolve(serviceDir, "node_modules/.bin/tsx"),
    ["src/index.ts"],
    {
      cwd: serviceDir,
      env: {
        ...process.env,
        BUZZ_GAME_ROOMS_LISTEN: `127.0.0.1:${port}`,
        BUZZ_GAME_ROOMS_ORIGINS: "*",
        NODE_ENV: "test",
        NO_COLOR: "1",
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  gameServer.stdout?.on("data", (chunk) => {
    gameServerLog += String(chunk);
  });
  gameServer.stderr?.on("data", (chunk) => {
    gameServerLog += String(chunk);
  });
  await waitForGameServer(gameRoomsBase);
});

test.afterAll(async () => {
  const server = gameServer;
  gameServer = null;
  if (!server || server.exitCode !== null) return;
  server.kill("SIGTERM");
  await new Promise<void>((resolveStop) => {
    const timer = setTimeout(() => {
      server.kill("SIGKILL");
      resolveStop();
    }, 3_000);
    server.once("exit", () => {
      clearTimeout(timer);
      resolveStop();
    });
  });
});

async function joinAs(
  base: string,
  roomId: string,
  name: string,
): Promise<GameRoom<unknown, PlayState>> {
  const sdk = new ColyseusSDK(base);
  const room = (await sdk.joinById(roomId, { name })) as GameRoom<
    unknown,
    PlayState
  >;
  await new Promise<void>((resolveState) =>
    room.onStateChange.once(() => resolveState()),
  );
  return room;
}

function stateOf(room: GameRoom<unknown, PlayState>): PlayState {
  return room.state as unknown as PlayState;
}

function roomIdOf(page: Page): string {
  const id = new URL(page.url()).pathname.split("/").pop() ?? "";
  expect(id).toMatch(/^[A-Za-z0-9_-]+$/);
  return id;
}

function raft() {
  return event(
    37001,
    READER,
    {
      pitch: "Two players keep one raft afloat.",
      stage: "draft",
      started: now() - 1000,
      game: {
        url: "https://games.test/raft",
        mode: "multi",
        color: "lime",
        mark: "🛟",
        controls: "Drag to paddle.",
      },
    },
    [
      ["d", "raft"],
      ["name", "Raft"],
      ["t", "dao-launchpad"],
      ["t", "puzzle"],
    ],
    now() - 1000,
  );
}

const raftRef = `/g/raft-${READER.slice(0, 16)}`;

/** The game page used by the room tests. With `sdk` it is the little co-op sample that uses CreatonGame. */
async function serveGame(page: Page, sdk = false) {
  const sdkSource = readFileSync(
    resolve(process.cwd(), "public/assets/creaton-game-sdk.v1.js"),
    "utf8",
  );
  const html = sdk
    ? [
        "<!doctype html><meta charset='utf-8'>",
        "<p id='status'>waiting</p><p id='charge'>0</p><p id='from-game'>none</p>",
        `<script>${sdkSource}</script>`,
        "<script>",
        "if (CreatonGame.inRoom) {",
        "  CreatonGame.connect().then(function (state) {",
        "    document.getElementById('status').textContent = 'connected:' + state.you;",
        "    function draw(next) { document.getElementById('charge').textContent = String(next.doc.charge ?? 0); }",
        "    draw(state);",
        "    CreatonGame.onState(draw);",
        "    CreatonGame.onMessage(function (note) { document.getElementById('from-game').textContent = JSON.stringify(note.data); });",
        "    CreatonGame.set('charge', 1);",
        "    document.getElementById('send').onclick = function () { CreatonGame.send({ hello: 'from game' }); };",
        "  }).catch(function (error) { document.getElementById('status').textContent = 'error:' + error.message; });",
        "}",
        "</script>",
        "<button id='send' type='button'>send</button>",
      ].join("")
    : "<!doctype html><meta charset='utf-8'><p>game</p>";
  await page.route("https://games.test/**", (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: html }),
  );
}

/** A game project on Relay that opens `https://games.test/beacon`. */
function beacon() {
  return event(
    37001,
    READER,
    {
      pitch: "Two players light the beacon together.",
      stage: "draft",
      started: now() - 500,
      game: {
        url: "https://games.test/beacon",
        mode: "multi",
        color: "cyan",
        mark: "🔥",
      },
    },
    [
      ["d", "beacon"],
      ["name", "Beacon"],
      ["t", "dao-launchpad"],
      ["t", "co-op"],
    ],
    now() - 500,
  );
}

test("Play with a friend opens a room, invites, and talks", async ({
  page,
}) => {
  const relay = createMockRelay();
  relay.seed(profile(READER, "Rae Reader"));
  relay.seed(raft());
  await install(page, relay, READER_KEY, { gameRooms: gameRoomsBase });
  await serveGame(page);

  await page.goto(raftRef);
  await expect(page.getByTestId("game-room-open")).toBeVisible();
  await page.getByTestId("game-room-open").click();
  await expect(page).toHaveURL(/\/room\/[A-Za-z0-9_-]+/);
  const roomId = roomIdOf(page);
  await expect(page.getByTestId("room-page")).toBeVisible();
  await expect(page.getByTestId("room-here")).toContainText("Rae Reader");
  await expect(page.getByTestId("room-player")).toHaveCount(1);

  // Another player joins the real Colyseus room.
  const fay = await joinAs(gameRoomsBase, roomId, "Fay");
  try {
    await expect(page.getByTestId("room-player")).toHaveCount(2);
    await expect(page.getByTestId("room-here")).toContainText("Fay");

    fay.send("msg", { channel: "chat", text: "ready?" });
    await expect(page.getByTestId("room-chat-log")).toContainText("ready?");

    const receivedByFay = new Promise<unknown>((resolveMessage) =>
      fay.onMessage("msg", (payload: unknown) => resolveMessage(payload)),
    );
    await page.getByLabel("Message").fill("coming");
    await page.getByTestId("room-send").click();
    await expect(page.getByTestId("room-chat-log")).toContainText("coming");
    const fromPage = (await receivedByFay) as {
      from?: unknown;
      data?: { channel?: unknown; text?: unknown };
    };
    expect(fromPage.data).toEqual({ channel: "chat", text: "coming" });
    expect(typeof fromPage.from).toBe("string");
    expect(fromPage.from).not.toBe(fay.sessionId);
  } finally {
    await fay.leave();
  }

  await expect(page.getByTestId("room-invite")).toContainText(
    "Anyone with this link",
  );
  const invite = await page.getByLabel("Invite link").inputValue();
  expect(invite).toContain(`/room/${roomId}`);
  expect(invite).toContain("g=raft-");

  await expectNoSidewaysScroll(page, "the room");
  await expectAccessible(page, "the room");
});

test("a server without a room service offers no Play with a friend", async ({
  page,
}) => {
  const relay = createMockRelay();
  relay.seed(profile(READER, "Rae Reader"));
  relay.seed(raft());
  await install(page, relay, READER_KEY);
  await page.goto(raftRef);
  await expect(page.getByTestId("game-name")).toHaveText("Raft");
  await expect(page.getByTestId("game-room-open")).toHaveCount(0);
});

test("the game in the room shares its document and messages through the SDK bridge", async ({
  page,
}) => {
  const relay = createMockRelay();
  relay.seed(profile(READER, "Rae Reader"));
  relay.seed(beacon());
  await install(page, relay, READER_KEY, { gameRooms: gameRoomsBase });
  await serveGame(page, true);

  await page.goto(`/g/beacon-${READER.slice(0, 16)}`);
  await page.getByTestId("game-room-open").click();
  await expect(page).toHaveURL(/\/room\/[A-Za-z0-9_-]+/);
  const roomId = roomIdOf(page);
  const frame = page.frameLocator('[data-testid="room-game-frame"]');
  await expect(frame.locator("#status")).toContainText("connected:");

  // Join after opening so the second client sees the document the game writes.
  const fay = await joinAs(gameRoomsBase, roomId, "Fay");
  try {
    await expect.poll(() => JSON.parse(stateOf(fay).doc).charge).toBe(1);
    await expect(frame.locator("#charge")).toHaveText("1");

    const fromGame = new Promise<unknown>((resolveMessage) =>
      fay.onMessage("msg", (payload: unknown) => resolveMessage(payload)),
    );
    const browserSession = (
      (await frame.locator("#status").textContent()) ?? ""
    ).replace("connected:", "");
    await frame.locator("#send").click();
    expect(await fromGame).toEqual({
      from: browserSession,
      data: { hello: "from game" },
    });

    fay.send("msg", { ping: 42 });
    await expect(frame.locator("#from-game")).toContainText('"ping":42');
  } finally {
    await fay.leave();
  }
});
