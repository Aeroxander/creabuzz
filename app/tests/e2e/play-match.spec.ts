import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ColyseusSDK, type Room as SdkRoom } from "@colyseus/sdk";
import { startPlayStack, type PlayStack } from "./helpers/play-stack";
import { install, profile } from "./helpers/world";
import { READER, READER_KEY } from "./helpers/social-world";
import { createMockRelay } from "./mock-relay";

let directStack: PlayStack;
const arenaZip = resolve(
  process.cwd(),
  "../games/arena-fps/dist/arena-fps.zip",
);
const starterZip = resolve(
  process.cwd(),
  "../starters/babylon-multiplayer/dist/babylon-starter.zip",
);

test.beforeAll(async () => {
  if (!existsSync(arenaZip)) {
    execFileSync("pnpm", ["--filter", "@creaton/arena-fps", "build"], {
      cwd: resolve(process.cwd(), ".."),
      stdio: "pipe",
    });
  }
  if (!existsSync(starterZip)) {
    execFileSync("pnpm", ["--filter", "@creaton/babylon-starter", "build"], {
      cwd: resolve(process.cwd(), ".."),
      stdio: "pipe",
    });
  }
  directStack = await startPlayStack({ token: "e2e-secret" });
});

test.afterAll(async () => {
  await directStack?.stop();
});

function roomIdOf(url: string): string {
  const id = new URL(url).pathname.split("/").pop() ?? "";
  expect(id).toMatch(/^[A-Za-z0-9_-]+$/);
  return id;
}

async function waitForState(room: SdkRoom): Promise<void> {
  await new Promise<void>((resolveState) =>
    room.onStateChange.once(() => resolveState()),
  );
}

interface GameFlow {
  zipPath: string;
  manifestName: string;
  madeName: string;
  slug: string;
  uploadFile: string;
  /** The frame text that means the game has joined its match. */
  joinedText: string;
  /** Where the roster of joined players is rendered. */
  roster: string;
}

const ARENA_FLOW: GameFlow = {
  zipPath: arenaZip,
  manifestName: "Arena",
  madeName: "Arena E2E",
  slug: "arena-e2e",
  uploadFile: "arena-fps.zip",
  joinedText: "Click to enter the arena",
  roster: "#roster",
};

const STARTER_FLOW: GameFlow = {
  zipPath: starterZip,
  manifestName: "Orb Collect",
  madeName: "Orb Starter E2E",
  slug: "orb-starter-e2e",
  uploadFile: "babylon-starter.zip",
  joinedText: "Connected — move with WASD",
  roster: "#leaderboard",
};

async function runArenaFlow(
  page: Page,
  stack: PlayStack,
  tunnel: boolean,
  flow: GameFlow = ARENA_FLOW,
): Promise<void> {
  test.setTimeout(90_000);
  const relay = createMockRelay();
  relay.seed(profile(READER, "Rae Reader"));
  await install(page, relay, READER_KEY, {
    gameRooms: stack.rooms.base,
    gameContent: stack.content.base,
  });

  const zip = readFileSync(flow.zipPath);
  const digest = createHash("sha256").update(zip).digest("hex");

  await page.goto("/make");
  await page.getByLabel("Name").fill(flow.madeName);
  await page.getByLabel("What is it?").fill("A test game.");
  await page.getByLabel("Topics").fill("multiplayer");
  await page.getByTestId("game-upload").setInputFiles({
    name: flow.uploadFile,
    mimeType: "application/zip",
    buffer: zip,
  });
  await expect(page.getByTestId("game-upload-done")).toContainText(
    flow.manifestName,
    {
      timeout: 15_000,
    },
  );
  await expect(page.getByLabel("Play link")).toHaveValue(
    new RegExp(`/g/${digest}/client/index\\.html$`),
  );
  await page.getByTestId("game-save").click();
  await expect(page).toHaveURL(new RegExp(`/g/${flow.slug}-`));

  const made = relay.events.find(
    (published) => published.kind === 37001 && published.pubkey === READER,
  );
  const game = (
    JSON.parse(made?.content ?? "{}") as {
      game?: { package?: string; url?: string; mode?: string };
    }
  ).game;
  expect(game?.package).toBe(digest);
  expect(game?.mode).toBe("multi");

  await page.getByTestId("game-room-open").click();
  await expect(page).toHaveURL(/\/room\/[A-Za-z0-9_-]+/);
  const lobbyId = roomIdOf(page.url());

  const frame = page.frameLocator('[data-testid="room-game-frame"]');
  await expect(page.getByTestId("room-game-frame")).toBeVisible({
    timeout: 30_000,
  });
  if (tunnel) {
    await expect(page.getByTestId("room-game-frame")).toHaveAttribute(
      "src",
      /creatonMatchEndpoint=.*%2Fh%2Ffirst-party-e2e/,
    );
  }
  await expect(frame.locator("#status")).toContainText(flow.joinedText, {
    timeout: 30_000,
  });

  // A second player joins the same authoritative room with a signed ticket for the same lobby.
  const matchReply = await fetch(`${stack.rooms.base}/matches`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      matchKey: lobbyId,
      packageId: digest,
      name: "Fay",
      player: "b".repeat(64),
    }),
  });
  expect(matchReply.status).toBe(200);
  const match = (await matchReply.json()) as {
    endpoint: string;
    roomId: string;
    ticket: string;
  };
  expect(match.endpoint.includes("/h/first-party-e2e")).toBe(tunnel);
  const sdk = new ColyseusSDK(match.endpoint);
  sdk.http.authToken = match.ticket;
  const fay = await sdk.joinById(match.roomId);
  try {
    await waitForState(fay);
    await expect(frame.locator(flow.roster)).toContainText("Fay", {
      timeout: 15_000,
    });
    await expect(frame.locator(flow.roster)).toContainText("Rae Reader");
    await expect
      .poll(() => {
        const state = fay.state as unknown as {
          players?: { size?: number };
        };
        return state.players?.size ?? 0;
      })
      .toBe(2);
  } finally {
    await fay.leave();
  }
}

test("Arena runs end to end on the direct regional host", async ({ page }) => {
  await runArenaFlow(page, directStack, false);
});

test("the Babylon starter runs end to end with the Play SDK", async ({
  page,
}) => {
  await runArenaFlow(page, directStack, false, STARTER_FLOW);
});

test("the hosting page lists the online first-party host from game-rooms", async ({
  page,
}) => {
  test.setTimeout(30_000);
  const relay = createMockRelay();
  relay.seed(profile(READER, "Rae Reader"));
  await install(page, relay, READER_KEY, {
    gameRooms: directStack.rooms.base,
    gameContent: directStack.content.base,
  });
  await page.goto("/hosting");
  await expect(page.getByTestId("hosting-page")).toBeVisible();
  await expect(page.getByTestId("hosting-hosts")).toContainText(
    "First-party e2e",
    { timeout: 15_000 },
  );
  await expect(page.getByTestId("hosting-hosts")).toContainText("First-party");
  await expect(page.getByTestId("hosting-opportunities")).toContainText(
    "No game is waiting for a host right now.",
  );
});

test("Arena runs end to end through the creator host tunnel", async ({
  page,
}) => {
  const tunnelStack = await startPlayStack({
    tunnel: true,
    token: "e2e-secret",
  });
  try {
    await runArenaFlow(page, tunnelStack, true);
  } finally {
    await tunnelStack.stop();
  }
});
