import { expect, test, type Page, type WebSocketRoute } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expectAccessible } from "../helpers/a11y";
import { expectNoSidewaysScroll } from "../helpers/layout";
import { coordOf, event, install, now, profile } from "./helpers/world";
import { READER, READER_KEY } from "./helpers/social-world";
import { createMockRelay } from "./mock-relay";

const ROOM = "a".repeat(32);
const ROOM_BASE = "https://rooms.test";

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
        "    CreatonGame.send({ hello: 'from game' });",
        "  }).catch(function (error) { document.getElementById('status').textContent = 'error:' + error.message; });",
        "}",
        "</script>",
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
  const sent: Array<Record<string, unknown>> = [];
  const roomsRequested: string[] = [];
  await install(page, relay, READER_KEY, { gameRooms: ROOM_BASE });
  await serveGame(page);
  await page.route("https://rooms.test/rooms", async (route) => {
    const request = route.request();
    const cors = {
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "POST, OPTIONS",
      "access-control-allow-headers": "content-type",
    };
    if (request.method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers: cors });
      return;
    }
    roomsRequested.push(request.postData() ?? "");
    await route.fulfill({
      status: 201,
      headers: { ...cors, "content-type": "application/json" },
      body: JSON.stringify({ id: ROOM }),
    });
  });
  let roomSocket: WebSocketRoute | null = null;
  await page.routeWebSocket(/rooms\.test\/rooms\//, (ws) => {
    roomSocket = ws;
    ws.send(
      JSON.stringify({
        type: "welcome",
        room: ROOM,
        you: "p1",
        host: "p1",
        players: [{ id: "p1", name: "Rae Reader" }],
        seq: 0,
        doc: {},
      }),
    );
    ws.send(
      JSON.stringify({
        type: "presence",
        players: [{ id: "p1", name: "Rae Reader" }],
        host: "p1",
      }),
    );
    ws.onMessage((raw) => {
      sent.push(JSON.parse(String(raw)) as Record<string, unknown>);
    });
  });
  const speak = (message: unknown) => {
    if (!roomSocket) throw new Error("the room socket is not connected yet");
    roomSocket.send(JSON.stringify(message));
  };

  await page.goto(raftRef);
  await expect(page.getByTestId("game-room-open")).toBeVisible();
  await page.getByTestId("game-room-open").click();
  await expect(page).toHaveURL(new RegExp(`/room/${ROOM}`));
  expect(roomsRequested[0]).toContain(coordOf(READER, "raft"));
  await expect(page.getByTestId("room-page")).toBeVisible();
  await expect(page.getByTestId("room-here")).toContainText("Rae Reader");
  await expect(page.getByTestId("room-player")).toHaveCount(1);

  // Another player arrives (the fake server's half of a presence update).
  speak({
    type: "presence",
    players: [
      { id: "p1", name: "Rae Reader" },
      { id: "p2", name: "Fay" },
    ],
    host: "p1",
  });
  await expect(page.getByTestId("room-player")).toHaveCount(2);
  await expect(page.getByTestId("room-here")).toContainText("Fay");

  speak({ type: "msg", from: "p2", data: { channel: "chat", text: "ready?" } });
  await expect(page.getByTestId("room-chat-log")).toContainText("ready?");
  await page.getByLabel("Message").fill("coming");
  await page.getByTestId("room-send").click();
  await expect
    .poll(() => sent.some((message) => message.type === "msg"))
    .toBe(true);
  await expect(page.getByTestId("room-chat-log")).toContainText("coming");

  await expect(page.getByTestId("room-invite")).toContainText(
    "Anyone with this link",
  );
  const invite = await page.getByLabel("Invite link").inputValue();
  expect(invite).toContain(`/room/${ROOM}`);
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
  await install(page, relay, READER_KEY, { gameRooms: ROOM_BASE });
  await serveGame(page, true);
  await page.route("https://rooms.test/rooms", async (route) => {
    const request = route.request();
    const cors = {
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "POST, OPTIONS",
      "access-control-allow-headers": "content-type",
    };
    if (request.method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers: cors });
      return;
    }
    await route.fulfill({
      status: 201,
      headers: { ...cors, "content-type": "application/json" },
      body: JSON.stringify({ id: ROOM }),
    });
  });
  let doc: Record<string, unknown> = {};
  let seq = 0;
  const fromApp: Array<Record<string, unknown>> = [];
  const control: { socket: WebSocketRoute | null } = { socket: null };
  await page.routeWebSocket(/rooms\.test\/rooms\//, (ws) => {
    control.socket = ws;
    ws.send(
      JSON.stringify({
        type: "welcome",
        room: ROOM,
        you: "p1",
        host: "p1",
        players: [{ id: "p1", name: "Rae Reader" }],
        seq: 0,
        doc: {},
      }),
    );
    ws.onMessage((raw) => {
      const message = JSON.parse(String(raw)) as Record<string, unknown>;
      fromApp.push(message);
      if (
        message.type === "set" &&
        message.values &&
        typeof message.values === "object"
      ) {
        doc = { ...doc, ...(message.values as Record<string, unknown>) };
        seq += 1;
        ws.send(
          JSON.stringify({
            type: "doc",
            seq,
            values: message.values,
            deleted: Array.isArray(message.delete) ? message.delete : [],
          }),
        );
      }
    });
  });

  await page.goto(`/g/beacon-${READER.slice(0, 16)}`);
  await page.getByTestId("game-room-open").click();
  const frame = page.frameLocator('[data-testid="room-game-frame"]');
  await expect(frame.locator("#status")).toContainText("connected:");
  await expect(frame.locator("#charge")).toHaveText("1");
  expect(
    fromApp.some(
      (message) =>
        message.type === "set" &&
        (message.values as Record<string, unknown> | undefined)?.charge === 1,
    ),
  ).toBe(true);
  expect(
    fromApp.some(
      (message) =>
        message.type === "msg" &&
        (message.data as Record<string, unknown> | undefined)?.hello ===
          "from game",
    ),
  ).toBe(true);

  control.socket?.send(
    JSON.stringify({ type: "msg", from: "p2", data: { ping: 42 } }),
  );
  await expect(frame.locator("#from-game")).toContainText('"ping":42');
});
