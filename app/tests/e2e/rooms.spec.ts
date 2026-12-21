import { expect, test, type WebSocketRoute } from "@playwright/test";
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

test("Play with a friend opens a room, invites, and talks", async ({
  page,
}) => {
  const relay = createMockRelay();
  relay.seed(profile(READER, "Rae Reader"));
  relay.seed(raft());
  const sent: Array<Record<string, unknown>> = [];
  const roomsRequested: string[] = [];
  await install(page, relay, READER_KEY, { gameRooms: ROOM_BASE });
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

  speak({ type: "msg", from: "p2", data: { text: "ready?" } });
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
