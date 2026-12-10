import assert from "node:assert/strict";
import { test } from "node:test";

import { goalEvent } from "../../launchpad/lib/goals.ts";
import { growthTags } from "../../launchpad/lib/growth.ts";
import { ideaToInput } from "../../launchpad/lib/idea.ts";
import {
  BOARD_UNREAD,
  boardIdChoice,
  applySuggestion,
  byLine,
  clearStartAfterSignUp,
  EMPTY_QUICK_START,
  fillFromBoard,
  hasMilestone,
  loadMadeProject,
  loadStartAttempt,
  projectToStart,
  saveStartAttempt,
  loadQuickStart,
  quickStartGoal,
  quickStartNumbers,
  markStartAfterSignUp,
  quickStartIssue,
  quickStartPitch,
  quickStartProblem,
  readableSoon,
  savePitchToDraft,
  saveMadeProject,
  saveQuickStart,
  startAfterSignUpWaiting,
  takeStartAfterSignUp,
} from "./quick-start.ts";
import { freshLaunchId } from "./contributor-gate.ts";

const TODAY = "2026-12-07";

const draft = (over = {}) => ({
  ...EMPTY_QUICK_START,
  phase: "building",
  name: "Nebula",
  pitch: "A free map of the night sky",
  ...over,
});

test("being built or live comes first, then a name and one line; nothing else is needed", () => {
  assert.equal(quickStartProblem(draft(), TODAY), null);
  assert.equal(quickStartProblem(draft({ phase: "live" }), TODAY), null);
  assert.equal(
    quickStartIssue(draft({ phase: "" })),
    "Say whether you are building it or it is live.",
  );
  assert.equal(
    quickStartIssue(draft({ name: "" })),
    "Give your project a name.",
  );
  assert.equal(
    quickStartIssue(draft({ pitch: "" })),
    "Say what it is in a sentence.",
  );
});

test("a milestone needs a date from today on, and a date alone needs a milestone", () => {
  const milestone = { milestone: "10 people try it", by: "2026-12-20" };
  assert.equal(quickStartProblem(draft(milestone), TODAY), null);
  assert.equal(
    quickStartProblem(draft({ ...milestone, by: TODAY }), TODAY),
    null,
  );
  assert.equal(
    quickStartProblem(draft({ ...milestone, by: "" }), TODAY)?.field,
    "by",
  );
  assert.equal(
    quickStartProblem(draft({ ...milestone, by: "2026-12-06" }), TODAY)
      ?.message,
    "Pick a date from today on.",
  );
  assert.equal(
    quickStartProblem(draft({ ...milestone, by: "2026-02-30" }), TODAY)?.field,
    "by",
  );
  assert.equal(
    quickStartProblem(draft({ by: "2026-12-20" }), TODAY)?.field,
    "milestone",
  );
  // A live project has no milestone box: what was typed there before switching is not checked or sent.
  assert.equal(
    quickStartProblem(draft({ ...milestone, by: "", phase: "live" }), TODAY),
    null,
  );
  assert.equal(hasMilestone(draft({ ...milestone, phase: "live" })), false);
});

test("the milestone is the project's main goal, open, with its date as how we'll know", () => {
  const { tags } = goalEvent(
    quickStartGoal(
      draft({ milestone: " 10 people try it ", by: "2026-12-20" }),
      "g1",
    ),
  );
  assert.deepEqual(tags, [
    ["goal", "g1"],
    ["goal-level", "primary"],
    ["goal-text", "10 people try it"],
    ["goal-how", "By 20 December 2026"],
    ["goal-state", "open"],
  ]);
  assert.equal(byLine("not a date"), "");
});

test("a live project's numbers today are checked and become growth tags; a project being built sends none", () => {
  const live = draft({
    phase: "live",
    users: "310",
    revenue: "420",
    currency: "EUR",
  });
  assert.equal(quickStartProblem(live, TODAY), null);
  assert.deepEqual(growthTags(quickStartNumbers(live)), [
    ["growth", "users", "310"],
    ["growth", "revenue", "420", "EUR"],
  ]);
  assert.equal(
    quickStartProblem({ ...live, users: "lots" }, TODAY)?.field,
    "users",
  );
  assert.deepEqual(quickStartNumbers({ ...live, phase: "building" }), {});
  assert.deepEqual(quickStartNumbers(draft({ phase: "live" })), {});
});

test("the project made has no Shares, no money, no network and no rooms to wait for, and says where it is", () => {
  const input = ideaToInput({
    id: "nebula",
    ...draft(),
    pitch: quickStartPitch(draft()),
    phase: "live",
    longPitch: "  Who it is for.  ",
    chat: { team: null, supporters: null, backers: null, board: null },
  });
  assert.equal(input.stage, "draft");
  assert.equal(input.phase, "live");
  assert.equal(input.longPitch, "Who it is for.");
  for (const field of ["chainId", "token", "treasury", "auction", "currency"])
    assert.equal(input[field], "", field);
  assert.deepEqual(input.channels, []);
});

test("what was typed survives the visit, and is forgotten once the project is made", () => {
  const map = new Map();
  const store = {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
  assert.deepEqual(loadQuickStart(store), EMPTY_QUICK_START);
  const typed = draft({
    about: "Longer words",
    milestone: "10 people try it",
    by: "2026-12-20",
    users: "3",
    revenue: "4",
    currency: "GBP",
  });
  saveQuickStart(store, typed);
  assert.deepEqual(loadQuickStart(store), typed);
  saveQuickStart(store, null);
  assert.deepEqual(loadQuickStart(store), EMPTY_QUICK_START);
  // Storage that refuses, or holds something else, is an empty form.
  map.set("creaton.start.quick", "{not json");
  assert.deepEqual(loadQuickStart(store), EMPTY_QUICK_START);
  assert.deepEqual(loadQuickStart(null), EMPTY_QUICK_START);
});

test("what was typed on Home lands in Start's draft as its one line and nothing else in it changes", () => {
  const map = new Map();
  const store = {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
  savePitchToDraft(store, "  A sign-in app  ");
  assert.deepEqual(loadQuickStart(store), {
    ...EMPTY_QUICK_START,
    pitch: "A sign-in app",
  });
  // Answers already typed on Start stay; only the one line is replaced.
  saveQuickStart(store, draft({ name: "Lantern", category: "Software" }));
  savePitchToDraft(store, "A page three people open");
  assert.deepEqual(
    loadQuickStart(store),
    draft({
      name: "Lantern",
      category: "Software",
      pitch: "A page three people open",
    }),
  );
  // Cut at the one line's own limit, and storage that refuses is not a crash.
  savePitchToDraft(store, "x".repeat(500));
  assert.equal(loadQuickStart(store).pitch.length, 140);
  savePitchToDraft(null, "kept nowhere");
});

test("a project made whose goal is still to be saved is remembered for its founder only", () => {
  const map = new Map();
  const store = {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
  assert.equal(loadMadeProject(store, "me"), null);
  const made = { id: "nebula", author: "me", goalId: "g1" };
  saveMadeProject(store, made);
  // The goal's id comes back with it: a retry after a reload sends the same goal, not a second main goal.
  assert.deepEqual(loadMadeProject(store, "me"), made);
  // One kept before the goal's id was stored with it is still carried on (dropping it would make a second project):
  // it is given a goal id, and keeps that one from then on.
  map.set(
    "creaton.start.quick.made",
    JSON.stringify({ id: "x", author: "me" }),
  );
  let minted = 0;
  const mint = () => {
    minted += 1;
    return `minted${minted}`;
  };
  assert.deepEqual(loadMadeProject(store, "me", mint), {
    id: "x",
    author: "me",
    goalId: "minted1",
  });
  assert.equal(loadMadeProject(store, "me", mint).goalId, "minted1");
  saveMadeProject(store, made);
  // Another account in the same browser does not carry on someone else's project.
  assert.equal(loadMadeProject(store, "someone-else"), null);
  assert.equal(loadMadeProject(store, null), null);
  saveMadeProject(store, null);
  assert.equal(loadMadeProject(store, "me"), null);
});

test("each problem names the answer it is about, so the form can point at it", () => {
  assert.equal(quickStartProblem(draft({ phase: "" }), TODAY).field, "phase");
  assert.equal(quickStartProblem(draft({ name: "" }), TODAY).field, "name");
  assert.equal(
    quickStartProblem(draft({ pitch: "Short" }), TODAY).field,
    "pitch",
  );
  assert.equal(
    quickStartProblem(draft({ about: "x".repeat(2_001) }), TODAY).field,
    "about",
  );
  assert.equal(
    quickStartProblem(draft({ phase: "live", revenue: "4.505" }), TODAY).field,
    "revenue",
  );
  assert.equal(quickStartProblem(draft(), TODAY), null);
});

test("a new project is waited for a bounded number of times, and a read that fails is not yet", async () => {
  const pauses = [];
  const sleep = async (ms) => void pauses.push(ms);
  let calls = 0;
  const third = async () => {
    calls += 1;
    if (calls === 1) throw new Error("offline");
    return calls === 3;
  };
  assert.equal(
    await readableSoon(third, { tries: 5, waitMs: 10, sleep }),
    true,
  );
  assert.equal(calls, 3);
  assert.deepEqual(pauses, [10, 10]);
  // Never readable: it stops after the last try, without one more pause.
  let never = 0;
  const no = async () => {
    never += 1;
    return false;
  };
  pauses.length = 0;
  assert.equal(await readableSoon(no, { tries: 4, waitMs: 10, sleep }), false);
  assert.equal(never, 4);
  assert.equal(pauses.length, 3);
});

test("a press whose publish landed but whose answer was lost is carried on, not made again under another id", async () => {
  const fresh = (taken) =>
    taken.includes("nebula") ? "nebula-ab12" : "nebula";
  const attempt = { id: "nebula", author: "me" };
  // The earlier press landed: the record is there. Carry on with it; do not see its id as taken and suffix.
  assert.deepEqual(
    await projectToStart({
      attempt,
      hasOwn: async (id) => id === "nebula",
      fresh,
      mine: ["nebula"],
    }),
    { id: "nebula", adopt: true },
  );
  // The earlier press did not land: publish, under the same id again.
  assert.deepEqual(
    await projectToStart({
      attempt,
      hasOwn: async () => false,
      fresh,
      mine: [],
    }),
    { id: "nebula", adopt: false },
  );
  // No earlier press, and the person already has a project by that id (an older one of theirs): a new id.
  assert.deepEqual(
    await projectToStart({
      attempt: null,
      hasOwn: async () => false,
      fresh,
      mine: ["nebula"],
    }),
    { id: "nebula-ab12", adopt: false },
  );
  // No earlier press, the list did not hold it, but the server has it under that id: still never replaced.
  assert.deepEqual(
    await projectToStart({
      attempt: null,
      hasOwn: async (id) => id === "nebula",
      fresh,
      mine: [],
    }),
    { id: "nebula-ab12", adopt: false },
  );
  // If the server cannot be asked, nothing is decided: the press fails and nothing is made.
  await assert.rejects(
    projectToStart({
      attempt,
      hasOwn: async () => {
        throw new Error("offline");
      },
      fresh,
      mine: [],
    }),
    /offline/,
  );
});

test("the id a press is about to publish under is kept for its own account only", () => {
  const map = new Map();
  const store = {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
  assert.equal(loadStartAttempt(store, "me"), null);
  saveStartAttempt(store, { id: "nebula", author: "me" });
  assert.deepEqual(loadStartAttempt(store, "me"), {
    id: "nebula",
    author: "me",
  });
  assert.equal(loadStartAttempt(store, "someone-else"), null);
  saveStartAttempt(store, null);
  assert.equal(loadStartAttempt(store, "me"), null);
});

test("the one line is the founder's own words, trimmed", () => {
  assert.equal(
    quickStartPitch(draft({ pitch: "  A map of the night sky.  " })),
    "A map of the night sky.",
  );
  assert.equal(quickStartPitch(draft({ pitch: "   " })), "");
});

test("what was typed, its category and its kind survive the visit; an older form's draft loads with what still fits", () => {
  const map = new Map();
  const store = {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
  const chosen = draft({ category: "AI agent or tool", kind: "ai-media" });
  saveQuickStart(store, chosen);
  assert.deepEqual(loadQuickStart(store), chosen);
  // A draft from the form that asked for a goal and how we'd know: its name and one line are kept, the rest starts empty.
  map.set(
    "creaton.start.quick",
    JSON.stringify({ name: "Old", pitch: "p", goal: "g", how: "h" }),
  );
  assert.deepEqual(loadQuickStart(store), {
    ...EMPTY_QUICK_START,
    name: "Old",
    pitch: "p",
  });
  // A category outside the fixed set, and a currency outside the three, are dropped rather than published.
  map.set(
    "creaton.start.quick",
    JSON.stringify({ ...chosen, category: "Crypto", currency: "BTC" }),
  );
  assert.equal(loadQuickStart(store).category, "");
  assert.equal(loadQuickStart(store).currency, "USD");
});

test("tapping a suggestion fills an empty box, replaces another suggestion, and never throws away typed words", () => {
  const known = ["10 people try it", "A demo anyone can open"];
  const [first, second] = known;
  assert.equal(applySuggestion("", first, known, 200), first);
  assert.equal(applySuggestion("  ", first, known, 200), first);
  // A second tap on another chip swaps the example instead of stacking two.
  assert.equal(applySuggestion(first, second, known, 200), second);
  // The founder's own words are kept, with the example under them.
  assert.equal(
    applySuggestion("Ten people sign in", second, known, 200),
    `Ten people sign in\n${second}`,
  );
  // Never past the box's own limit.
  assert.equal(
    applySuggestion("x".repeat(190), second, known, 200).length,
    200,
  );
});

test("a press waiting for an account is used up once, goes stale, and is taken back when the form changes", () => {
  const map = new Map();
  const store = {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
  assert.equal(startAfterSignUpWaiting(store, 1_000), false);
  assert.equal(takeStartAfterSignUp(store, 1_000), false);
  markStartAfterSignUp(store, 1_000);
  assert.equal(startAfterSignUpWaiting(store, 2_000), true);
  // Asking is not using it up; taking is, and the second take (a re-render, a second announcement) is false.
  assert.equal(startAfterSignUpWaiting(store, 2_000), true);
  assert.equal(takeStartAfterSignUp(store, 2_000), true);
  assert.equal(takeStartAfterSignUp(store, 2_000), false);
  assert.equal(startAfterSignUpWaiting(store, 2_000), false);
  // A press made long ago, abandoned at the sign-up dialog, does not start a project on a later sign-up.
  markStartAfterSignUp(store, 1_000);
  assert.equal(takeStartAfterSignUp(store, 1_000 + 16 * 60_000), false);
  assert.equal(startAfterSignUpWaiting(store, 1_000 + 16 * 60_000), false);
  // Changing the form takes the press back.
  markStartAfterSignUp(store, 1_000);
  clearStartAfterSignUp(store);
  assert.equal(takeStartAfterSignUp(store, 2_000), false);
  // Storage that refuses means no automatic start, never a crash.
  const refusing = {
    getItem() {
      throw new Error("no");
    },
    setItem() {
      throw new Error("no");
    },
    removeItem() {
      throw new Error("no");
    },
  };
  markStartAfterSignUp(refusing);
  assert.equal(takeStartAfterSignUp(refusing), false);
  assert.equal(takeStartAfterSignUp(null), false);
});

test("started from a Projects-board project: its name and sentence fill the empty boxes, and it keeps its id", async () => {
  const board = { name: " Nebula ", pitch: " A social app for stargazers. " };
  const filled = fillFromBoard(EMPTY_QUICK_START, board);
  assert.equal(filled.name, "Nebula");
  assert.equal(filled.pitch, "A social app for stargazers.");
  assert.equal(filled.phase, "");
  // What the person typed (or kept from before a reload) is never replaced; a draft with nothing to fill is the same one.
  const typed = { ...EMPTY_QUICK_START, name: "Starlight" };
  assert.deepEqual(fillFromBoard(typed, board), {
    ...typed,
    pitch: "A social app for stargazers.",
  });
  const full = { ...EMPTY_QUICK_START, name: "Starlight", pitch: "Mine." };
  assert.equal(fillFromBoard(full, board), full);
  // The press publishes under the board project's id, so the board finds it; an id the person used is never reused.
  const plan = await projectToStart({
    attempt: null,
    hasOwn: async () => false,
    fresh: (taken) =>
      freshLaunchId({
        name: "Nebula",
        fromBoard: "nebula",
        mine: [...taken],
        removed: [],
      }),
    mine: [],
  });
  assert.deepEqual(plan, { id: "nebula", adopt: false });
  assert.notEqual(
    freshLaunchId({
      name: "Nebula",
      fromBoard: "nebula",
      mine: ["nebula"],
      removed: [],
    }),
    "nebula",
  );
});

test("a Projects-board project still read, or whose read failed, holds the press: no fresh id beside the board's", () => {
  // Nothing named: a fresh id, whatever else is so.
  assert.equal(
    boardIdChoice({
      named: false,
      isLoading: true,
      readFailed: true,
      filled: false,
    }),
    "fresh",
  );
  // Named and still read, or the read failed: nothing is made yet.
  assert.equal(
    boardIdChoice({
      named: true,
      isLoading: true,
      readFailed: false,
      filled: false,
    }),
    "hold",
  );
  assert.equal(
    boardIdChoice({
      named: true,
      isLoading: false,
      readFailed: true,
      filled: false,
    }),
    "hold",
  );
  // Read and filled in: the board's own id.
  assert.equal(
    boardIdChoice({
      named: true,
      isLoading: false,
      readFailed: false,
      filled: true,
    }),
    "board",
  );
  // Read and known to be gone, or someone else's: a project of the person's own, under a fresh id.
  assert.equal(
    boardIdChoice({
      named: true,
      isLoading: false,
      readFailed: false,
      filled: false,
    }),
    "fresh",
  );
  // The failure says what happened and what to do next, and never that the project is gone.
  assert.match(BOARD_UNREAD, /could not be read/);
  assert.match(BOARD_UNREAD, /Try again\.$/);
  assert.doesNotMatch(BOARD_UNREAD, /any more/);
});
