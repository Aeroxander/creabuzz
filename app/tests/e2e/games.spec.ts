import { expect, test } from "@playwright/test";
import { expectAccessible } from "../helpers/a11y";
import { expectNoSidewaysScroll } from "../helpers/layout";
import {
  coordOf,
  event,
  install,
  now,
  profile,
  pubkeyOf,
} from "./helpers/world";
import { FAY, MAX, READER, READER_KEY } from "./helpers/social-world";
import { createMockRelay } from "./mock-relay";

/** A project whose record's content carries a playable game. */
function gameRecord(
  founder: string,
  id: string,
  name: string,
  pitch: string,
  url: string,
  at: number,
  options: { mode?: "solo" | "multi"; topics?: string[] } = {},
) {
  return event(
    37001,
    founder,
    {
      pitch,
      stage: "draft",
      started: at,
      game: {
        url,
        mode: options.mode ?? "solo",
        color: "lime",
        mark: "🛟",
        controls: "Drag to paddle.",
      },
    },
    [
      ["d", id],
      ["name", name],
      ["t", "dao-launchpad"],
      ["admission", "curated"],
      ...(options.topics ?? ["puzzle"]).map((topic) => ["t", topic]),
    ],
    at,
  );
}

const gameRef = (founder: string, id: string) =>
  `/g/${id}-${founder.slice(0, 16)}`;

function seedGames() {
  const relay = createMockRelay();
  relay.seed(profile(FAY, "Fay Founder", "Makes games."));
  relay.seed(profile(MAX, "Max Mate", "Plays everything."));
  const raft = gameRecord(
    FAY,
    "raft",
    "Raft",
    "Two players keep one raft afloat.",
    "https://games.test/raft",
    now() - 86_400,
    { mode: "multi" },
  );
  const maze = gameRecord(
    FAY,
    "maze",
    "Maze Night",
    "A small maze after dark.",
    "https://games.test/maze",
    now() - 7_200,
  );
  relay.seed(raft);
  relay.seed(maze);
  const raftCoord = coordOf(FAY, "raft");
  const one = pubkeyOf("d1".repeat(32));
  const two = pubkeyOf("d2".repeat(32));
  // One sitting with a heartbeat, and a second player playing now. The old play is not "now".
  relay.seed(
    event(
      47011,
      one,
      "",
      [
        ["a", raftCoord],
        ["p", FAY],
        ["session", "s1"],
      ],
      now() - 60,
    ),
  );
  relay.seed(
    event(
      47011,
      one,
      "",
      [
        ["a", raftCoord],
        ["p", FAY],
        ["session", "s1"],
      ],
      now() - 30,
    ),
  );
  relay.seed(
    event(
      47011,
      two,
      "",
      [
        ["a", raftCoord],
        ["p", FAY],
        ["session", "s2"],
      ],
      now() - 20,
    ),
  );
  relay.seed(
    event(
      47011,
      two,
      "",
      [
        ["a", raftCoord],
        ["p", FAY],
        ["session", "s3"],
      ],
      now() - 3_600,
    ),
  );
  relay.seed(
    event(
      7,
      two,
      "+",
      [
        ["a", raftCoord],
        ["e", raft.id],
        ["p", FAY],
        ["k", "37001"],
      ],
      now() - 40,
    ),
  );
  relay.seed(
    event(
      1,
      MAX,
      "This raft is chaos.",
      [
        ["a", raftCoord],
        ["t", "puzzle"],
      ],
      now() - 300,
    ),
  );
  return { relay, raft, maze, raftCoord };
}

test("Play shows the game, the counts and the way in", async ({ page }) => {
  const { relay } = seedGames();
  await install(page, relay, READER_KEY);
  await page.goto("/play");

  await expect(page.getByTestId("play-page")).toBeVisible();
  const hero = page.getByTestId("play-hero");
  await expect(hero).toContainText("Raft");
  await expect(hero).toContainText("Two players keep one raft afloat.");
  await expect(hero.getByText("2 playing", { exact: true })).toBeVisible();
  await expect(hero.getByText("3 plays", { exact: true })).toBeVisible();
  await expect(page.getByTestId("play-sort-hot")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.getByTestId("play-sort-following")).toBeVisible();
  await expect(page.getByTestId("game-card")).toContainText("Maze Night");
  await expectNoSidewaysScroll(page, "Play");
  await expectAccessible(page, "Play");

  await page.getByTestId("play-sort-new").click();
  await expect(page.getByTestId("play-hero")).toContainText("Maze Night");

  await page.getByTestId("play-sort-top").click();
  await expect(page.getByTestId("play-hero")).toContainText("Raft");
  await page.getByTestId("play-hero").click();
  await expect(page).toHaveURL(/\/g\/raft-/);
  await expect(page.getByTestId("game-name")).toHaveText("Raft");
  await expect(page.getByTestId("game-talk")).toContainText(
    "This raft is chaos.",
  );
  await expectNoSidewaysScroll(page, "a game page");
  await expectAccessible(page, "a game page");
});

test("Play loads the game, counts one play, and hearts and follows", async ({
  page,
}) => {
  const { relay, raftCoord } = seedGames();
  await page.route("https://games.test/**", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<!doctype html><title>Fake game</title><main><h1>Raft game</h1></main>",
    }),
  );
  await install(page, relay, READER_KEY);
  await page.goto(gameRef(FAY, "raft"));
  await page.getByTestId("game-play").click();
  await expect(page.getByTestId("game-frame")).toBeVisible();
  await expect(
    page.frameLocator('[data-testid="game-frame"]').getByText("Raft game"),
  ).toBeVisible();
  await expect
    .poll(
      () =>
        relay.events.filter(
          (published) =>
            published.kind === 47011 && published.pubkey === READER,
        ).length,
    )
    .toBe(1);
  const played = relay.events.find(
    (published) => published.kind === 47011 && published.pubkey === READER,
  );
  expect(played?.tags).toContainEqual(["a", raftCoord]);
  expect(played?.tags.find((tag) => tag[0] === "session")?.[1]).toBeTruthy();

  await page.getByTestId("game-heart").click();
  await expect
    .poll(() =>
      relay.events.some(
        (published) =>
          published.kind === 7 &&
          published.pubkey === READER &&
          published.content === "+" &&
          published.tags.some((tag) => tag[0] === "a" && tag[1] === raftCoord),
      ),
    )
    .toBe(true);
  await expect(page.getByTestId("game-heart")).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  await page.getByTestId("game-follow").click();
  await expect
    .poll(() =>
      relay.events.some(
        (published) =>
          published.kind === 3 &&
          published.pubkey === READER &&
          published.tags.some((tag) => tag[0] === "p" && tag[1] === FAY),
      ),
    )
    .toBe(true);
  await expect(page.getByTestId("game-follow")).toHaveText("Following");
});

test("a maker publishes a game from Make a game", async ({ page }) => {
  const relay = createMockRelay();
  relay.seed(profile(READER, "Rae Reader"));
  await install(page, relay, READER_KEY);
  await page.goto("/make");
  await page.getByLabel("Name").fill("Tiny Wings");
  await page.getByLabel("What is it?").fill("A small flying game.");
  await page.getByLabel("Play link").fill("https://games.test/wings");
  await page.getByLabel("Topics").fill("arcade, flying");
  await page.getByLabel("How to play").fill("Tap to flap.");
  await page.getByRole("button", { name: "Multiplayer" }).click();
  await page.getByRole("button", { name: "Lime" }).click();
  await page.getByTestId("game-save").click();

  await expect(page).toHaveURL(/\/g\/tiny-wings-/);
  await expect(page.getByTestId("game-name")).toHaveText("Tiny Wings");
  const made = relay.events.find(
    (published) => published.kind === 37001 && published.pubkey === READER,
  );
  const content = JSON.parse(made?.content ?? "{}") as {
    game?: { url?: string; mode?: string; color?: string };
  };
  expect(content.game?.url).toBe("https://games.test/wings");
  expect(content.game?.mode).toBe("multi");
  expect(content.game?.color).toBe("lime");
  expect(made?.tags).toContainEqual(["name", "Tiny Wings"]);
  expect(made?.tags).toContainEqual(["t", "arcade"]);

  await page.goto("/play");
  await expect(page.getByTestId("play-hero")).toContainText("Tiny Wings");
});

test("a reader is told a game is not reviewed and can report its link", async ({
  page,
}) => {
  const { relay, raft } = seedGames();
  await install(page, relay, READER_KEY);
  await page.goto(gameRef(FAY, "raft"));
  await expect(
    page.getByText(
      "Linked by its maker. It is not reviewed before it is shown.",
    ),
  ).toBeVisible();
  await page.getByTestId("game-report").click();
  const sheet = page.getByTestId("report-sheet");
  await expect(sheet).toContainText("Report this game");
  await sheet.getByLabel("Spam").check();
  await sheet.getByTestId("report-send").click();
  await expect(sheet.getByTestId("report-done")).toBeVisible();
  const report = relay.events.find((event) => event.kind === 1984);
  expect(report?.tags).toContainEqual(["e", raft.id, "spam"]);
});

test("a signed-out reader sees Play's empty screen and is asked to sign in to make one", async ({
  page,
}) => {
  const relay = createMockRelay();
  await install(page, relay, null);
  await page.goto("/play");
  await expect(page.getByTestId("play-empty")).toContainText("No games yet");
  await page.getByTestId("play-empty-make").click();
  await expect(page).toHaveURL(/\/make$/);
  await page.getByLabel("Name").fill("First Light");
  await page.getByLabel("What is it?").fill("A game for the first evening.");
  await page.getByLabel("Play link").fill("https://games.test/first-light");
  await page.getByTestId("game-save").click();
  await expect(page).toHaveURL(/\/welcome/);
});
