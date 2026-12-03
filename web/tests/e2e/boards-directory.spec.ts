import { expect, type Page, test } from "@playwright/test";
import { getPublicKey } from "nostr-tools/pure";

import { expectAccessible } from "../helpers/a11y";
import { expectNoSidewaysScroll, PHONE } from "../helpers/layout";
import { createOwningRelay } from "./board-owners";

/**
 * Boards as a place, not a tab: /boards is a list people already know how to read (search, All and Joined, one row per
 * board with its size and activity, Join at the right), a board's own page is a calm header with Join in the bar and a
 * "Create a post" row, and nothing on either page explains what a board is in a paragraph.
 *
 * The server is a mock that keeps what it is sent; what is checked is what the pages show and what they write.
 */

const NSEC = "7".repeat(64);
const ME = getPublicKey(Uint8Array.from(Buffer.from(NSEC, "hex")));
const ANN = "a1".repeat(32);
const BOB = "b2".repeat(32);
const CAL = "c3".repeat(32);
const id = (n: number) =>
  `0b0a0000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const FILM = id(1);
const MUSIC = id(2);
const SECRET = id(3);
const IDEAS = id(4);
const now = () => Math.floor(Date.now() / 1000);

let counter = 0;
const eid = () => (++counter).toString(16).padStart(64, "d");

function board(
  boardId: string,
  name: string,
  options: { about?: string; secret?: boolean; at?: number } = {},
) {
  return {
    id: eid(),
    pubkey: "b".repeat(64),
    created_at: options.at ?? 100,
    kind: 39000,
    tags: [
      ["d", boardId],
      ["name", name],
      [options.secret ? "private" : "public"],
      ["t", "forum"],
      ...(options.about ? [["about", options.about]] : []),
    ],
    content: "",
    sig: "sig",
  };
}

/** The server's member list for a board: the people on it, the first as its owner. */
function members(boardId: string, people: string[]) {
  return {
    id: eid(),
    pubkey: "b".repeat(64),
    created_at: 200,
    kind: 39002,
    tags: [
      ["d", boardId],
      ...people.map((p, i) => ["p", p, "", i === 0 ? "owner" : "member"]),
    ],
    content: "",
    sig: "sig",
  };
}

function post(boardId: string, author: string, at: number, title: string) {
  return {
    id: eid(),
    pubkey: author,
    created_at: at,
    kind: 45001,
    tags: [["h", boardId]],
    content: `# ${title}\n\nSome details about ${title.toLowerCase()}, enough to read as a preview.`,
    sig: "sig",
  };
}

type Relay = ReturnType<typeof createOwningRelay>;

/** A server with a few boards: film-making (3 people, busy), music (2 people), ideas (nobody read), and a private one. */
function seeded() {
  const relay = createOwningRelay();
  relay.seed(
    board(FILM, "film-making", {
      about: "Everything about making films, from the first idea to the cut",
    }),
  );
  relay.seed(board(MUSIC, "music"));
  relay.seed(board(IDEAS, "ideas", { about: "Anything worth a thread" }));
  relay.seed(board(SECRET, "founders", { secret: true }));
  relay.seed(members(FILM, [ANN, BOB, CAL]));
  relay.seed(members(MUSIC, [ANN, BOB]));
  relay.seed(members(SECRET, [ANN]));
  relay.seed(post(FILM, ANN, now() - 3600, "Keeping a character steady"));
  relay.seed(post(FILM, BOB, now() - 7200, "Which editor do you use"));
  relay.seed(post(MUSIC, ANN, now() - 10 * 24 * 3600, "Splitting royalties"));
  return relay;
}

async function openAs(page: Page, relay: Relay, url: string, signedIn = true) {
  await relay.install(page);
  if (signedIn)
    await page.addInitScript((nsec) => {
      window.localStorage.setItem("buzz.identity.nsec", nsec);
      window.localStorage.setItem("buzz.identity.backedUp", "1");
    }, NSEC);
  await page.goto(url);
}

const row = (page: Page, boardId: string) =>
  page.getByTestId(`board-directory-${boardId}`);

/** A read of the member lists by board id, which is what the numbers on the rows come from. */
const memberRead = (
  f: { kinds?: number[]; [tag: string]: unknown } | undefined,
) => Boolean(f?.kinds?.includes(39002)) && Array.isArray(f?.["#d"]);

test("the Boards page lists each board as a row with its size and activity, and says nothing about what a board is", async ({
  page,
}) => {
  const relay = seeded();
  await openAs(page, relay, "/boards");

  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Boards");
  const film = row(page, FILM);
  await expect(film.getByTestId("board-directory-name")).toHaveText(
    "film-making",
  );
  await expect(film).toContainText("Everything about making films");
  await expect(film.getByTestId("board-row-facts")).toContainText("3 members");
  await expect(film.getByTestId("board-row-facts")).toContainText("Active");
  await expect(film.getByTestId("board-row-facts")).toContainText(
    "2 posts this week",
  );
  // A mark with the first letter, not a picture; decoration, so the row is named by the board alone.
  await expect(film.getByTestId("board-mark")).toHaveText("F");
  await expect(film.getByTestId("board-mark")).toHaveAttribute(
    "aria-hidden",
    "true",
  );
  await expect(row(page, MUSIC).getByTestId("board-row-facts")).toContainText(
    "2 members",
  );
  // A private board says it is invite only instead of offering Join.
  await expect(row(page, SECRET)).toContainText("Invite only");
  await expect(row(page, SECRET).getByTestId("board-join")).toHaveCount(0);
  // The old explanation is gone: the list explains itself.
  await expect(page.getByTestId("board-directory")).not.toContainText(
    "A board is where people post",
  );
  await expect(page.getByTestId("board-directory")).not.toContainText(
    "join the boards you care about",
  );
});

test("a board's row opens it from anywhere on the row and from the keyboard, and Join never opens it", async ({
  page,
}) => {
  const relay = seeded();
  await openAs(page, relay, "/boards");

  // Join stays on the list.
  await row(page, MUSIC).getByTestId("board-join").click();
  await expect(row(page, MUSIC).getByTestId("board-join")).toContainText(
    "Joined",
  );
  await expect(page).toHaveURL(/\/boards$/);

  // A click on the row's empty space opens the board: the name is stretched over the row.
  const box = await row(page, FILM).boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.click(
    (box?.x ?? 0) + (box?.width ?? 0) - 170,
    (box?.y ?? 0) + (box?.height ?? 0) / 2,
  );
  await expect(page).toHaveURL(new RegExp(`/b/${FILM}$`));

  // The keyboard: the name is the one stop that opens it.
  await page.goBack();
  await expect(row(page, IDEAS)).toBeVisible();
  await row(page, IDEAS).getByTestId("board-directory-name").focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`/b/${IDEAS}$`));
});

test("search narrows the list, and Joined shows only the boards you joined", async ({
  page,
}) => {
  const relay = seeded();
  relay.seed(members(IDEAS, [ANN, ME]));
  await openAs(page, relay, "/boards");

  const names = page.getByTestId("board-directory-name");
  await expect(names).toHaveCount(4);
  const search = page.getByLabel("Find a board");
  await search.fill("mus");
  await expect(names).toHaveText(["music"]);
  // The words under a name are searched too.
  await search.fill("worth a thread");
  await expect(names).toHaveText(["ideas"]);
  await search.fill("zzz");
  await expect(page.getByTestId("boards-no-match")).toHaveText(
    'No board matches "zzz".',
  );
  // Escape in a search box clears it, and the list is whole again.
  await search.press("Escape");
  await expect(names).toHaveCount(4);

  await page.getByTestId("boards-filter-joined").click();
  await expect(page.getByTestId("boards-filter-joined")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(names).toHaveText(["ideas"]);
  await page.getByTestId("boards-filter-all").click();
  await expect(names).toHaveCount(4);
});

test("Joined with nothing joined says so and offers all boards", async ({
  page,
}) => {
  const relay = seeded();
  await openAs(page, relay, "/boards");
  await expect(page.getByTestId("board-directory-name")).toHaveCount(4);
  await page.getByTestId("boards-filter-joined").click();
  const none = page.getByTestId("boards-no-match");
  await expect(none).toContainText("You haven't joined a board yet.");
  await none.getByRole("button", { name: "See all boards" }).click();
  await expect(page.getByTestId("board-directory-name")).toHaveCount(4);
  await expect(page.getByTestId("boards-filter-all")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

test("Joined says it is still reading your boards, never that you have none, while the list of what you joined is on its way", async ({
  page,
}) => {
  const relay = seeded();
  relay.seed(members(IDEAS, [ANN, ME]));
  // The server is slow to say which boards the reader is on (a read of member lists by person, not by board).
  relay.holdReads(
    (filter) =>
      Boolean(filter.kinds?.includes(39002)) && Array.isArray(filter["#p"]),
  );
  await openAs(page, relay, "/boards");

  await expect(page.getByTestId("board-directory-name")).toHaveCount(4);
  await page.getByTestId("boards-filter-joined").click();
  await expect(page.getByTestId("boards-joined-loading")).toHaveText(
    "Loading your boards…",
  );
  await expect(page.getByText("You haven't joined")).toHaveCount(0);
  await expect(page.getByTestId("boards-no-match")).toHaveCount(0);

  relay.releaseReads();
  await expect(page.getByTestId("board-directory-name")).toHaveText(["ideas"]);
  await expect(page.getByTestId("boards-joined-loading")).toHaveCount(0);
});

test("a search that finds nothing over a partial list offers the older boards, and they can be searched once read", async ({
  page,
}) => {
  const relay = createOwningRelay();
  relay.seed({ ...board(FILM, "new-talk"), created_at: 50_000 });
  relay.seed(board(MUSIC, "old-talk"));
  // The newest channel records are chat rooms: the first stretch reads only the newest board.
  for (let n = 0; n < 1100; n++)
    relay.seed({
      id: eid(),
      pubkey: "b".repeat(64),
      created_at: 10_000 + n,
      kind: 39000,
      tags: [
        ["d", id(20_000 + n)],
        ["name", `room-${n}`],
        ["public"],
        ["t", "stream"],
      ],
      content: "",
      sig: "sig",
    });
  await openAs(page, relay, "/boards");

  const names = page.getByTestId("board-directory-name");
  await expect(names).toHaveText(["new-talk"]);
  await page.getByLabel("Find a board").fill("old");
  // Nothing matches what is listed so far: not "no such board", and the way to the rest is right there.
  await expect(page.getByTestId("boards-no-match")).toContainText(
    'No board matches "old".',
  );
  const more = page.getByTestId("board-directory-more");
  await expect(more).toContainText("older boards that may not be listed yet");
  await more.getByRole("button", { name: "Show more boards" }).click();
  await expect(names).toHaveText(["old-talk"]);
});

test("Start a board stays in the bar while its form is open, and closing the form puts the keyboard back on it", async ({
  page,
}) => {
  const relay = seeded();
  await openAs(page, relay, "/boards");

  const start = page.getByTestId("board-directory-start");
  await expect(start).toHaveAttribute("aria-expanded", "false");
  await start.focus();
  await page.keyboard.press("Enter");
  const form = page.getByTestId("start-board-form");
  await expect(form).toBeVisible();
  await expect(start).toBeVisible();
  await expect(start).toHaveAttribute("aria-expanded", "true");
  // The form carries no explanation of who can read and post.
  await expect(form).not.toContainText("Anyone here can read it");
  await form.getByRole("button", { name: "Cancel" }).click();
  await expect(form).toHaveCount(0);
  await expect(start).toBeFocused();
  await expect(start).toHaveAttribute("aria-expanded", "false");
});

test("the number of members is left off, never shown as zero, when the server's member lists cannot be read", async ({
  page,
}) => {
  const relay = seeded();
  // Every read of the member lists is hung up on (and counted: a hung-up read is not recorded as received).
  let tried = 0;
  relay.setClosingSockets((filter) => {
    if (!memberRead(filter)) return false;
    tried += 1;
    return true;
  });
  await openAs(page, relay, "/boards");

  await expect(page.getByTestId("board-directory-name")).toHaveCount(4);
  // The read was tried, and tried again, and failed: the rows still say what they know.
  await expect.poll(() => tried, { timeout: 15_000 }).toBeGreaterThanOrEqual(2);
  await expect(row(page, FILM).getByTestId("board-row-facts")).toContainText(
    "Active",
  );
  await expect(page.getByTestId("board-directory")).not.toContainText(
    /\d+ members?/,
  );
  await expect(page.getByTestId("board-directory")).not.toContainText(
    "0 members",
  );
});

test("a visitor can look at the boards; Join and Start a board ask for an account, and there is no Joined filter", async ({
  page,
}) => {
  const relay = seeded();
  await openAs(page, relay, "/boards", false);

  await expect(page.getByTestId("board-directory-name")).toHaveCount(4);
  await expect(page.getByTestId("boards-filter-joined")).toHaveCount(0);
  // Home's welcome for visitors is Home's; the list of boards starts at the list.
  await expect(page.getByTestId("home-welcome")).toHaveCount(0);
  await expect(
    page.getByTestId("side-menu").getByTestId("social-nav-boards"),
  ).toHaveAttribute("aria-current", "page");
  await page.getByTestId("board-directory-start").click();
  await expect(
    page.getByText("Create your account to start a board."),
  ).toBeVisible();
  await expect(page.getByTestId("start-board-form")).toHaveCount(0);
  await row(page, MUSIC).getByTestId("board-join").click();
  await expect(
    page.getByText("Create your account to join boards."),
  ).toBeVisible();
  // The welcome is real, and on Home.
  await page.goto("/");
  await expect(page.getByTestId("home-welcome")).toBeVisible();
});

test("a server with no boards says so in one line and offers to start one", async ({
  page,
}) => {
  const relay = createOwningRelay();
  await openAs(page, relay, "/boards");
  const empty = page.getByTestId("board-directory-empty");
  await expect(empty).toContainText("No boards yet.");
  await empty.getByTestId("board-directory-empty-start").click();
  await expect(page.getByTestId("start-board-form")).toBeVisible();
});

test("Home keeps Everyone, Following and Updates, and the old Boards tab address opens the Boards page", async ({
  page,
}) => {
  const relay = seeded();
  await openAs(page, relay, "/");
  const tabs = page.getByRole("tablist", { name: "Timeline" }).getByRole("tab");
  await expect(tabs).toHaveText(["Everyone", "Following", "Updates"]);

  await page.goto("/?tab=boards");
  await expect(page).toHaveURL(/\/boards$/);
  await expect(page.getByTestId("board-directory")).toBeVisible();
});

test("a board's page has Join in the bar, who is on it, and a Create a post row that opens the composer", async ({
  page,
}) => {
  const relay = seeded();
  await openAs(page, relay, `/b/${FILM}`);

  await expect(page.getByTestId("board-name")).toHaveText("film-making");
  await expect(page.getByTestId("board-members")).toHaveText("3 members");
  // Join is in the bar at the top, not in the head that scrolls away, and the page has one green button at most.
  await expect(page.getByTestId("board-join")).toHaveCount(1);
  await expect(page.getByTestId("board").getByTestId("board-join")).toHaveCount(
    0,
  );
  await expect(
    page.getByRole("link", { name: "Back to all boards" }),
  ).toHaveAttribute("href", "/boards");
  await expect(
    page.getByTestId("side-menu").getByTestId("social-nav-boards"),
  ).toHaveAttribute("aria-current", "page");

  const create = page.getByTestId("board-new-post");
  await expect(create).toHaveText("Create a post");
  await expect(create).toHaveAttribute("aria-expanded", "false");
  await create.focus();
  await page.keyboard.press("Enter");
  const composer = page.getByTestId("board-composer");
  await expect(composer).toBeVisible();
  await expect(composer.getByLabel("Title")).toBeFocused();
  await expect(composer).not.toContainText("paste a link");
  // Closing the composer returns the keyboard to the row that opened it.
  await composer.getByRole("button", { name: "Cancel" }).click();
  await expect(composer).toHaveCount(0);
  await expect(create).toBeFocused();

  // Posts are rows in the one list, sorted with the same pills as Everyone.
  const posts = page.getByTestId("board-posts").locator("> li");
  await expect(posts).toHaveCount(2);
  await expect(page.getByTestId("board-sort-active")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.getByTestId("board-sort-new").click();
  await expect(page.getByTestId("board-sort-new")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

test("a post row opens from anywhere on it; its author link and votes do not", async ({
  page,
}) => {
  const relay = seeded();
  await openAs(page, relay, `/b/${FILM}`);

  const first = page.getByTestId("board-posts").locator("> li").first();
  await expect(first.getByTestId("board-post-title")).toHaveText(
    "Keeping a character steady",
  );
  // Voting stays on the list.
  await first.getByTestId("board-vote-up").click();
  await expect(page).toHaveURL(new RegExp(`/b/${FILM}$`));
  // A click on the preview, away from the title, opens the post.
  // (The title is stretched over the row, so the click is sent at the preview's place by force.)
  await first.getByTestId("board-post-preview").click({ force: true });
  await expect(page).toHaveURL(new RegExp(`/b/${FILM}\\?post=`));
});

test("a private board's page says it is invite only, and a board that is not there offers the list of boards", async ({
  page,
}) => {
  const relay = seeded();
  relay.seed(members(SECRET, [ME]));
  await openAs(page, relay, `/b/${SECRET}`);
  await expect(page.getByTestId("board-name")).toHaveText("founders");
  await expect(
    page.getByTestId("board").getByText("Invite only"),
  ).toBeVisible();
  // No Join on a board that is invite only.
  await expect(page.getByTestId("board-join")).toHaveCount(0);

  await page.goto(`/b/${id(99)}`);
  await expect(page.getByTestId("board-page-missing")).toBeVisible();
  await page.getByTestId("board-page-all-boards").click();
  await expect(page).toHaveURL(/\/boards$/);
});

test("a board in Everyone is a tag with the board's mark, read as 'Posted in'", async ({
  page,
}) => {
  const relay = seeded();
  await openAs(page, relay, "/?tab=everyone");
  const chip = page.getByTestId("social-board-post-board").first();
  await expect(chip).toContainText("Posted in film-making");
  await expect(chip.getByTestId("board-mark")).toHaveText("F");
  await expect(
    page.getByRole("link", { name: "Posted in film-making" }).first(),
  ).toHaveAttribute("href", `/b/${FILM}`);
});

test.describe("on a phone", () => {
  test.use({ viewport: PHONE });

  test("the list and a board's page fit the screen, and every control is a full-size tap target", async ({
    page,
  }) => {
    const relay = seeded();
    await openAs(page, relay, "/boards");
    await expect(page.getByTestId("board-directory-name")).toHaveCount(4);
    await expectNoSidewaysScroll(page, "the Boards page");

    const tall = async (
      testId: string,
      what: string,
      scope = page.locator("body"),
    ) => {
      const box = await scope.getByTestId(testId).first().boundingBox();
      expect(box, `${what} is on screen`).not.toBeNull();
      expect(
        box?.height ?? 0,
        `${what} is at least 44px tall`,
      ).toBeGreaterThanOrEqual(43.5);
    };
    await tall("board-directory-start", "Start a board");
    await tall("boards-filter", "the search box");
    await tall("boards-filter-joined", "the Joined pill");
    await tall("board-join", "Join", row(page, MUSIC));
    // The longer facts are left for a wider screen; the row keeps its members and activity.
    await expect(row(page, FILM).getByText("2 posts this week")).toBeHidden();

    await page.goto(`/b/${FILM}`);
    await expect(page.getByTestId("board-posts")).toBeVisible();
    await expectNoSidewaysScroll(page, "a board's page");
    await tall("board-new-post", "Create a post");
    await tall("board-sort-new", "the New pill");
    await tall("board-join", "Join");
    const back = await page
      .getByRole("link", { name: "Back to all boards" })
      .boundingBox();
    expect(
      back?.height ?? 0,
      "the back arrow is at least 44px",
    ).toBeGreaterThanOrEqual(43.5);
    expect(
      back?.width ?? 0,
      "the back arrow is at least 44px wide",
    ).toBeGreaterThanOrEqual(43.5);
  });
});

for (const scheme of ["light", "dark"] as const) {
  for (const [where, viewport] of [
    ["wide", { width: 1280, height: 900 }],
    ["on a phone", PHONE],
  ] as const) {
    test(`the Boards page, its start form and a board's page pass the accessibility check (${where}, ${scheme})`, async ({
      page,
    }) => {
      test.setTimeout(90_000);
      const relay = seeded();
      relay.seed(members(IDEAS, [ANN, ME]));
      await page.emulateMedia({ colorScheme: scheme });
      await page.addInitScript((theme) => {
        window.localStorage.setItem("buzz.theme", theme);
      }, scheme);
      await page.setViewportSize(viewport);
      await openAs(page, relay, "/boards");
      await expect(page.getByTestId("board-directory-name")).toHaveCount(4);
      await expect(
        row(page, FILM).getByTestId("board-row-facts"),
      ).toContainText("3 members");
      await expectAccessible(page, `Boards, ${where}, ${scheme}`);

      await page.getByTestId("board-directory-start").click();
      await expect(page.getByTestId("start-board-form")).toBeVisible();
      await expectAccessible(page, `Start a board, ${where}, ${scheme}`);

      await page.goto(`/b/${FILM}`);
      await expect(page.getByTestId("board-posts")).toBeVisible();
      await expectAccessible(page, `a board, ${where}, ${scheme}`);

      await page.getByTestId("board-new-post").click();
      await expect(page.getByTestId("board-composer")).toBeVisible();
      await expectAccessible(
        page,
        `a board with the composer open, ${where}, ${scheme}`,
      );
    });
  }
}
