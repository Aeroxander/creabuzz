import { expect, test } from "@playwright/test";
import { createHash } from "node:crypto";
import { strToU8, zipSync } from "fflate";
import { startContentOnly, type StartedService } from "./helpers/play-stack";
import { install, profile } from "./helpers/world";
import { READER, READER_KEY } from "./helpers/social-world";
import { createMockRelay } from "./mock-relay";

let content: StartedService;

test.beforeAll(async () => {
  content = await startContentOnly();
});

test.afterAll(async () => {
  await content?.stop();
});

function tinyPackage(): { zip: Uint8Array; sha: string } {
  const zip = zipSync({
    "game.json": strToU8(
      JSON.stringify({
        format: 1,
        name: "Tiny Arena",
        entry: "client/index.html",
        server: {
          entry: "server/index.js",
          room: "tiny",
          tickRate: 30,
          maxPlayers: 4,
        },
      }),
    ),
    "client/index.html": strToU8(
      "<!doctype html><meta charset='utf-8'><title>Tiny Arena</title><p id='tiny'>Tiny Arena client</p>",
    ),
    "server/index.js": strToU8(
      "export class TinyRoom {}\nexport const room = TinyRoom;\n",
    ),
  });
  const sha = createHash("sha256").update(zip).digest("hex");
  return { zip, sha };
}

test("a maker uploads a game package and publishes the hosted link", async ({
  page,
}) => {
  const relay = createMockRelay();
  relay.seed(profile(READER, "Rae Reader"));
  await install(page, relay, READER_KEY, { gameContent: content.base });
  await page.goto("/make");
  await page.getByLabel("Name").fill("Tiny Arena");
  await page.getByLabel("What is it?").fill("A tiny test arena.");
  await page.getByLabel("Topics").fill("arena, test");

  const { zip, sha } = tinyPackage();
  await page.getByTestId("game-upload").setInputFiles({
    name: "tiny-arena.zip",
    mimeType: "application/zip",
    buffer: Buffer.from(zip),
  });
  await expect(page.getByTestId("game-upload-done")).toContainText(
    "Tiny Arena",
  );
  await expect(page.getByLabel("Play link")).toHaveValue(
    new RegExp(`/g/${sha}/client/index\\.html$`),
  );
  await expect(
    page.getByRole("button", { name: "Multiplayer" }),
  ).toHaveAttribute("aria-pressed", "true");

  await page.getByTestId("game-save").click();
  await expect(page).toHaveURL(/\/g\/tiny-arena-/);
  const made = relay.events.find(
    (published) => published.kind === 37001 && published.pubkey === READER,
  );
  const parsed = JSON.parse(made?.content ?? "{}") as {
    game?: { url?: string; package?: string; mode?: string };
  };
  expect(parsed.game?.package).toBe(sha);
  expect(parsed.game?.url).toBe(`${content.base}/g/${sha}/client/index.html`);
  expect(parsed.game?.mode).toBe("multi");
  // The uploaded client is actually served from the content host.
  const client = await fetch(parsed.game?.url ?? "");
  expect(client.status).toBe(200);
  expect(await client.text()).toContain("Tiny Arena client");
});
