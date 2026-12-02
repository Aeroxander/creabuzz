import assert from "node:assert/strict";
import test from "node:test";

import { offersOnRequests } from "../../launchpad/lib/help-request.ts";
import {
  parseTaskRecord,
  projectTasks,
  taskEvent,
  taskStepEvent,
  taskStateLabel,
} from "../../launchpad/lib/tasks.ts";
import {
  buildWorkBoard,
  defaultLane,
  LANES,
  projectsOnBoard,
} from "./work-board.ts";

const FOUNDER = "f".repeat(64);
const ME = "a".repeat(64);
const OTHER = "b".repeat(64);
const COORD = `37001:${FOUNDER}:demo`;
const DAY = 86_400;
const NOW = 1_794_312_000;
const TEAM = new Set([FOUNDER]);
const PROJECT = {
  id: "demo",
  author: FOUNDER,
  name: "Demo",
  team: [],
};
const OTHER_PROJECT = {
  id: "other",
  author: OTHER,
  name: "Aardvark",
  team: [],
};

let n = 0;
function signed(pubkey, built, at) {
  n += 1;
  return {
    id: n.toString(16).padStart(64, "0"),
    pubkey,
    created_at: at,
    kind: 47003,
    tags: [["a", COORD], ...built.tags],
    content: JSON.stringify(built.content),
    sig: "sig",
  };
}
const make = (helper, what, at, over = {}) =>
  signed(
    FOUNDER,
    taskEvent({ helper, what, done: "It works.", size: "small", ...over }),
    at,
  );
const step = (who, task, part, at, over = {}) =>
  signed(who, taskStepEvent({ part, taskId: task.id, tell: [], ...over }), at);

/** One task per state, all mine, in the order of the states. */
function world() {
  const offered = make(ME, "Offered one", NOW - 9 * DAY);
  const doing = make(ME, "In progress one", NOW - 9 * DAY, {
    due: "2026-01-01",
  });
  const sentBackTask = make(ME, "Sent back one", NOW - 9 * DAY);
  const review = make(ME, "In review one", NOW - 9 * DAY, { size: "large" });
  const done = make(ME, "Done one", NOW - 9 * DAY);
  const gaveUp = make(ME, "Given up one", NOW - 9 * DAY);
  const cancelled = make(ME, "Cancelled one", NOW - 9 * DAY);
  const proofSent = step(ME, sentBackTask, "evidence", NOW - 5 * DAY, {
    links: ["https://example.org/a"],
  });
  const proofReview = step(ME, review, "evidence", NOW - 5 * DAY, {
    links: ["https://example.org/b"],
  });
  const proofDone = step(ME, done, "evidence", NOW - 5 * DAY, {
    links: ["https://example.org/c"],
  });
  const records = [
    offered,
    doing,
    step(ME, doing, "accept", NOW - 8 * DAY),
    sentBackTask,
    step(ME, sentBackTask, "accept", NOW - 8 * DAY),
    proofSent,
    step(FOUNDER, sentBackTask, "send-back", NOW - 4 * DAY, {
      evidenceId: proofSent.id,
      note: "Needs the second page too.",
    }),
    review,
    step(ME, review, "accept", NOW - 8 * DAY),
    proofReview,
    done,
    step(ME, done, "accept", NOW - 8 * DAY),
    proofDone,
    step(FOUNDER, done, "confirm", NOW - 2 * DAY, { evidenceId: proofDone.id }),
    gaveUp,
    step(ME, gaveUp, "accept", NOW - 8 * DAY),
    step(ME, gaveUp, "give-up", NOW - 3 * DAY),
    cancelled,
    step(FOUNDER, cancelled, "cancel", NOW - DAY, {
      note: "No longer needed.",
    }),
  ].flatMap((e) => parseTaskRecord(e) ?? []);
  return projectTasks({ records, coordinate: COORD, team: TEAM, now: NOW });
}

const request = (project, updateId, text, size, at) => ({
  project,
  updateId,
  updateAuthor: project.author,
  ask: { text, size, time: "" },
  at,
});

const base = (over = {}) => ({
  requests: [],
  offers: null,
  mine: [],
  ofProjects: [],
  scope: "mine",
  size: "all",
  projectKey: null,
  agentsOnly: false,
  categoryOf: () => null,
  me: ME,
  now: NOW,
  checkable: new Set(),
  needsTask: new Set(),
  ...over,
});

const ids = (lane) => lane.cards.map((card) => card.title);
const lanesOf = (board) =>
  Object.fromEntries(board.lanes.map((l) => [l.id, l]));

test("every task state lands in its lane, and given up and cancelled sit after accepted work in Done", () => {
  const tasks = world();
  assert.deepEqual(tasks.map((t) => t.state).sort(), [
    "cancelled",
    "confirmed",
    "given-up",
    "in-progress",
    "offered",
    "sent-back",
    "submitted",
  ]);
  const board = buildWorkBoard(base({ mine: [{ project: PROJECT, tasks }] }));
  assert.deepEqual(
    board.lanes.map((l) => l.id),
    LANES.map((l) => l.id),
  );
  const lanes = lanesOf(board);
  assert.deepEqual(ids(lanes.accept), ["Offered one"]);
  assert.deepEqual(ids(lanes.doing).sort(), [
    "In progress one",
    "Sent back one",
  ]);
  assert.deepEqual(ids(lanes.review), ["In review one"]);
  // Accepted work first, then the two that closed without it, newest first.
  assert.deepEqual(ids(lanes.done), [
    "Done one",
    "Cancelled one",
    "Given up one",
  ]);
  assert.equal(lanes.open.total, 0);
  assert.equal(board.hidden, 0);
});

test("a card says only what its lane does not: sent back, late, and how it closed", () => {
  const board = buildWorkBoard(
    base({ mine: [{ project: PROJECT, tasks: world() }] }),
  );
  const card = (title) =>
    board.lanes.flatMap((l) => l.cards).find((c) => c.title === title);
  assert.deepEqual(card("Sent back one").flags, ["sent-back"]);
  assert.deepEqual(card("In progress one").flags, ["late"]);
  assert.ok(card("In progress one").lateDays > 0);
  assert.deepEqual(card("Given up one").flags, ["given-up"]);
  assert.deepEqual(card("Cancelled one").flags, ["cancelled"]);
  assert.deepEqual(card("Done one").flags, []);
  assert.equal(card("Done one").closedAt, NOW - 2 * DAY);
  assert.equal(card("Offered one").hash, `task-${card("Offered one").taskId}`);
});

test("late tasks come first in a lane, then the soonest due, as the project page orders them", () => {
  const a = make(ME, "No date", NOW - DAY);
  const b = make(ME, "Due later", NOW - DAY, { due: "2099-01-02" });
  const c = make(ME, "Due sooner", NOW - DAY, { due: "2099-01-01" });
  const late = make(ME, "Already late", NOW - DAY, { due: "2020-01-01" });
  const records = [a, b, c, late].flatMap((e) => [
    parseTaskRecord(e),
    parseTaskRecord(step(ME, e, "accept", NOW - 1000)),
  ]);
  const tasks = projectTasks({
    records: records.filter(Boolean),
    coordinate: COORD,
    team: TEAM,
    now: NOW,
  });
  const board = buildWorkBoard(base({ mine: [{ project: PROJECT, tasks }] }));
  assert.deepEqual(ids(lanesOf(board).doing), [
    "Already late",
    "Due sooner",
    "Due later",
    "No date",
  ]);
});

test("the button on a card is the one the person may use: yes, hand in, hand in again, check", () => {
  const tasks = world();
  const byTitle = (title) => tasks.find((t) => t.what === title);
  const board = buildWorkBoard(
    base({
      mine: [{ project: PROJECT, tasks }],
      checkable: new Set([byTitle("In review one").id]),
    }),
  );
  const action = (title) =>
    board.lanes.flatMap((l) => l.cards).find((c) => c.title === title).action;
  assert.equal(action("Offered one"), "accept");
  assert.equal(action("In progress one"), "hand-in");
  assert.equal(action("Sent back one"), "hand-in-again");
  // My own work is never mine to check, even when the id is on the list.
  assert.equal(action("In review one"), null);
  assert.equal(action("Done one"), null);
  // Someone else's handed-in work, in a project I act for, may be mine to check.
  const theirs = world().map((t) => ({ ...t, helper: OTHER }));
  const ofProjects = [{ project: PROJECT, tasks: theirs }];
  const review = theirs.find((t) => t.state === "submitted");
  const projects = buildWorkBoard(
    base({ scope: "projects", ofProjects, checkable: new Set([review.id]) }),
  );
  const cards = projects.lanes.flatMap((l) => l.cards);
  assert.equal(cards.find((c) => c.taskId === review.id).action, "check");
  assert.equal(
    cards.filter((c) => c.action === "check").length,
    1,
    "only the task on the list",
  );
  assert.ok(
    cards
      .filter((c) => c.lane === "accept")
      .every((c) => c.flags.includes("waiting-helper") && c.action === null),
  );
});

test("the scope picks which tasks fill the lanes; the Open lane is the same in both", () => {
  const mineTasks = world().filter((t) => t.state === "in-progress");
  const projectTasksList = world().filter((t) => t.state === "submitted");
  const requests = [
    request(OTHER_PROJECT, "u1", "Help me", "small", NOW - DAY),
  ];
  const input = {
    requests,
    mine: [{ project: PROJECT, tasks: mineTasks }],
    ofProjects: [{ project: PROJECT, tasks: projectTasksList }],
  };
  const mine = lanesOf(buildWorkBoard(base({ ...input, scope: "mine" })));
  const projects = lanesOf(
    buildWorkBoard(base({ ...input, scope: "projects" })),
  );
  assert.equal(mine.doing.total, 1);
  assert.equal(mine.review.total, 0);
  assert.equal(projects.doing.total, 0);
  assert.equal(projects.review.total, 1);
  assert.equal(mine.open.total, 1);
  assert.equal(projects.open.total, 1);
});

test("a request card names its offers only when they were read, and a team gets no offer button on its own request", () => {
  const own = { ...PROJECT, team: [{ pubkey: ME }] };
  const requests = [
    request(OTHER_PROJECT, "u1", "Their ask", "small", NOW - DAY),
    request(own, "u2", "My ask", "medium", NOW - 2 * DAY),
  ];
  const offers = new Map([["u1", { count: 2, mine: true }]]);
  const known = lanesOf(buildWorkBoard(base({ requests, offers }))).open.cards;
  assert.deepEqual(known[0].offers, { count: 2, mine: true });
  assert.equal(known[0].action, "offer");
  assert.equal(known[0].hash, "update-u1");
  assert.equal(known[0].updateAuthor, OTHER);
  assert.equal(known[1].offers, null, "no entry: nothing is said, never 0");
  assert.equal(known[1].action, "open");
  const unknown = lanesOf(buildWorkBoard(base({ requests, offers: null }))).open
    .cards;
  assert.deepEqual(
    unknown.map((c) => c.offers),
    [null, null],
  );
  // Signed out there is still the one tap, as a link to the project.
  const out = lanesOf(buildWorkBoard(base({ requests, me: null }))).open.cards;
  assert.deepEqual(
    out.map((c) => c.action),
    ["offer", "offer"],
  );
});

test("the size, project and agent filters narrow every lane and count what they hid, per lane", () => {
  const tasks = world();
  const requests = [
    request(OTHER_PROJECT, "u1", "Small ask", "small", NOW - DAY),
    request(PROJECT, "u2", "Large ask", "large", NOW - 2 * DAY),
  ];
  const input = {
    requests,
    mine: [{ project: PROJECT, tasks }],
    categoryOf: (p) => (p.id === "other" ? "AI agents" : "Games"),
  };
  const large = buildWorkBoard(base({ ...input, size: "large" }));
  assert.deepEqual(ids(lanesOf(large).open), ["Large ask"]);
  assert.deepEqual(ids(lanesOf(large).review), ["In review one"]);
  assert.equal(lanesOf(large).open.hidden, 1);
  assert.equal(lanesOf(large).accept.total, 0);
  assert.equal(
    lanesOf(large).accept.hidden,
    1,
    "filtered to nothing, not empty",
  );
  const project = buildWorkBoard(
    base({ ...input, projectKey: `${OTHER}:other` }),
  );
  assert.deepEqual(ids(lanesOf(project).open), ["Small ask"]);
  assert.equal(lanesOf(project).doing.total, 0);
  const agents = buildWorkBoard(base({ ...input, agentsOnly: true }));
  assert.deepEqual(ids(lanesOf(agents).open), ["Small ask"]);
  assert.equal(lanesOf(agents).done.total, 0, "tasks of a non-AI project");
  assert.equal(agents.hidden, 1 + tasks.length);
  // A project with no known category is not an AI project.
  const unknown = buildWorkBoard(
    base({ ...input, agentsOnly: true, categoryOf: () => null }),
  );
  assert.equal(lanesOf(unknown).open.total, 0);
});

test("a task something in the Needs you strip is about carries the mark", () => {
  const tasks = world();
  const wanted = tasks.find((t) => t.state === "offered");
  const board = buildWorkBoard(
    base({
      mine: [{ project: PROJECT, tasks }],
      needsTask: new Set([wanted.id]),
    }),
  );
  const marked = board.lanes.flatMap((l) => l.cards).filter((c) => c.needsYou);
  assert.deepEqual(
    marked.map((c) => c.taskId),
    [wanted.id],
  );
});

test("a self-checked task reads as it does on every other page", () => {
  const tasks = world();
  const done = tasks.find((t) => t.state === "confirmed");
  const board = buildWorkBoard(
    base({
      mine: [{ project: PROJECT, tasks: [{ ...done, selfChecked: true }] }],
    }),
  );
  const card = board.lanes.flatMap((l) => l.cards)[0];
  assert.equal(card.stateLabel, taskStateLabel({ ...done, selfChecked: true }));
  assert.ok(card.flags.includes("self-checked"));
});

test("the project filter lists every project with a card, by name", () => {
  const list = projectsOnBoard({
    requests: [request(OTHER_PROJECT, "u1", "x", "small", NOW)],
    mine: [{ project: PROJECT, tasks: world() }],
    ofProjects: [
      { project: { ...PROJECT, id: "empty", name: "Empty" }, tasks: [] },
    ],
  });
  assert.deepEqual(
    list.map((p) => p.name),
    ["Aardvark", "Demo"],
  );
});

test("a person lands on the first lane that is theirs to move, else on Open", () => {
  const lane = (id, total) => ({ id, total });
  assert.equal(defaultLane([lane("open", 3), lane("doing", 1)], true), "doing");
  assert.equal(
    defaultLane([lane("accept", 1), lane("doing", 4), lane("review", 2)], true),
    "accept",
  );
  assert.equal(defaultLane([lane("open", 3), lane("done", 2)], true), "open");
  assert.equal(defaultLane([lane("doing", 3)], false), "open");
});

test("offers on a request are counted as the project's card counts them", () => {
  const ask = request(OTHER_PROJECT, "c".repeat(64), "Help", "small", NOW);
  const offer = (by, at) => ({
    id: by + at,
    kind: "offer",
    target: ask.updateId,
    author: by,
    at,
    note: "",
    agent: null,
  });
  const counted = offersOnRequests(
    [ask],
    [offer(ME, 1), offer(ME, 2), offer(FOUNDER, 3), offer(OTHER, 4)],
    ME,
  );
  // One per person, and the project's own team is not an offer: OTHER owns this project, so only ME and FOUNDER count.
  assert.deepEqual(counted.get(ask.updateId), { count: 2, mine: true });
  assert.deepEqual(offersOnRequests([ask], [], null).get(ask.updateId), {
    count: 0,
    mine: false,
  });
});
