// Your Shares across projects: which records are asked for, and which projects list the account. Run with:
// node --experimental-strip-types --test src/features/pot/lib/held-projects.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  chainKeyOf,
  projectIdOf,
} from "@creaton/core/launchpad/project-chain.ts";

import {
  CHECK_MORE,
  CHECKING_MORE,
  checkMore,
  combineAsks,
  coverageView,
  failedWords,
  HOLD_NO_SHARES,
  heldListOf,
  heldProjects,
  KEYS_PER_ASK,
  LIST_UNSURE,
  listNote,
  MORE_PROJECTS_FAILED,
  MOST_PROJECTS,
  RECORDS_FAILED,
  recordsFilter,
  recordsToAsk,
  recordsWhole,
} from "./held-projects.ts";

// The one example record the server and the phone app test against.
const EXAMPLE = JSON.parse(
  readFileSync(
    new URL(
      "../../../../../docs/next-version/record-v2-example.json",
      import.meta.url,
    ),
    "utf8",
  ),
);
const SERVER = "e2".repeat(32);
const FOUNDER_KEY = "e1".repeat(32);
const FOUNDER_EVM = EXAMPLE.founder;
/** Listed in the example's holders. */
const BACKER = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC";
/** Not listed. */
const STRANGER = "0x9965507d1a55bcc2695c58ba16fb37d819b0a4dc";

const project = (id, name = id) => {
  const coordinate = `37001:${FOUNDER_KEY}:${id}`;
  return {
    id,
    author: FOUNDER_KEY,
    name,
    coordinate,
    chainKey: chainKeyOf(FOUNDER_EVM, projectIdOf(coordinate)),
  };
};

let seq = 0;
/** The server's record of `p`'s pot: the example, moved to that project, then changed by `patch`. */
const record = (p, patch = () => {}, at = 1_000) => {
  const content = structuredClone(EXAMPLE);
  content.projectId = projectIdOf(p.coordinate);
  content.key = p.chainKey;
  patch(content);
  seq += 1;
  return {
    id: seq.toString(16).padStart(64, "0"),
    pubkey: SERVER,
    kind: 39009,
    created_at: at,
    tags: [["d", p.chainKey]],
    content: JSON.stringify(content),
  };
};

const read = (events, over = {}) => ({
  events,
  failed: [],
  unsure: [],
  ...over,
});

const list = (projects, events, over = {}, account = BACKER) =>
  heldProjects({
    projects,
    read: read(events, over.read),
    signer: SERVER,
    account,
    chainId: 31337,
    listCut: false,
    ...over.input,
  });

test("a record that lists the account: the project is held, and nothing else is said", () => {
  const harbor = project("harbor", "Harbor");
  const mill = project("mill", "Mill");
  const out = list(
    [harbor, mill],
    [
      record(harbor),
      // The mill's record lists only other people.
      record(mill, (c) => {
        c.holders = c.holders.filter((h) => h.account !== BACKER.toLowerCase());
      }),
    ],
  );
  assert.deepEqual(
    out.held.map((h) => h.project.name),
    ["Harbor"],
  );
  assert.equal(out.certain, true);
  assert.deepEqual(out.failed, []);
  assert.equal(listNote(out), null);
});

test("no record lists the account and every one was read: none is said", () => {
  const harbor = project("harbor");
  const out = list([harbor], [record(harbor)], {}, STRANGER);
  assert.deepEqual(out.held, []);
  assert.equal(out.certain, true);
  assert.equal(listNote(out), HOLD_NO_SHARES);
});

test("a record whose holders list was cut is not certain, never 'none'", () => {
  const harbor = project("harbor");
  const out = list(
    [harbor],
    [
      record(harbor, (c) => {
        c.truncated = true;
      }),
    ],
    {},
    STRANGER,
  );
  assert.deepEqual(out.held, []);
  assert.equal(out.certain, false);
  assert.equal(listNote(out), LIST_UNSURE);
  assert.notEqual(listNote(out), HOLD_NO_SHARES);
  // A cut list that does list the account still lists it.
  const listed = list([harbor], [record(harbor, (c) => (c.truncated = true))]);
  assert.equal(listed.held.length, 1);
  assert.equal(listed.certain, true);
});

test("a failed request, a cut project list, a full answer or a record on another network: never 'none'", () => {
  const harbor = project("harbor", "Harbor");
  const failed = list([harbor], [], { read: { failed: [harbor.chainKey] } });
  assert.deepEqual(
    failed.failed.map((p) => p.name),
    ["Harbor"],
  );
  assert.equal(failed.certain, false);
  assert.equal(listNote(failed), LIST_UNSURE);

  const cut = list(
    [harbor],
    [record(harbor)],
    { input: { listCut: true } },
    STRANGER,
  );
  assert.equal(cut.certain, false);

  const full = list([harbor], [], { read: { unsure: [harbor.chainKey] } });
  assert.equal(full.certain, false);
  // No record at all, from an answer that was whole: the project has none yet, and that is certain.
  assert.equal(list([harbor], []).certain, true);

  const elsewhere = list(
    [harbor],
    [record(harbor, (c) => (c.chainId = 84532))],
  );
  assert.deepEqual(elsewhere.held, []);
  assert.equal(elsewhere.certain, false);
});

test("only the newest record the server signed for that very project counts", () => {
  const harbor = project("harbor");
  const mill = project("mill");
  const older = record(harbor, () => {}, 500);
  const newer = record(
    harbor,
    (c) => {
      c.holders = [];
    },
    900,
  );
  assert.equal(list([harbor], [older, newer]).held.length, 0);
  // Signed by someone else: not believed.
  const forged = { ...record(harbor), pubkey: "ab".repeat(32) };
  assert.equal(list([harbor], [forged]).held.length, 0);
  // The harbor's record does not make the mill held.
  assert.equal(list([mill], [record(harbor)]).held.length, 0);
  // A launch that left the network is not held.
  const gone = {
    ...record(harbor, () => {}, 2_000),
    content: JSON.stringify({
      version: 2,
      removed: true,
      key: harbor.chainKey,
      asOf: { block: 1, time: 1 },
    }),
  };
  assert.equal(list([harbor], [record(harbor), gone]).held.length, 0);
});

test("the records asked for: projects that name a pot, at most 200, 50 keys a request", () => {
  const many = Array.from({ length: 230 }, (_, i) => project(`p${i}`));
  const plain = { ...project("plain"), chainKey: null };
  const plan = recordsToAsk([plain, ...many]);
  assert.equal(MOST_PROJECTS, 200);
  assert.equal(KEYS_PER_ASK, 50);
  assert.equal(plan.projects.length, 200);
  assert.equal(plan.cut, true);
  assert.deepEqual(
    plan.asks.map((a) => a.length),
    [50, 50, 50, 50],
  );
  assert.equal(plan.projects.includes(plain), false);
  const few = recordsToAsk(many.slice(0, 3));
  assert.equal(few.cut, false);
  assert.deepEqual(few.asks, [many.slice(0, 3).map((p) => p.chainKey)]);

  const filter = recordsFilter(few.asks[0], SERVER);
  assert.deepEqual(filter.kinds, [39009]);
  assert.deepEqual(filter.authors, [SERVER]);
  assert.deepEqual(filter["#d"], few.asks[0]);
  assert.equal(recordsWhole(few.asks[0], filter.limit - 1), true);
  assert.equal(recordsWhole(few.asks[0], filter.limit), false);
});

test("the sentences say what happened and that the money is not affected", () => {
  assert.match(failedWords(["Harbor"]), /^What you hold in Harbor could not/);
  assert.match(
    failedWords(["A", "B", "C", "D", "E"]),
    /in A, B, C and 2 more could not/,
  );
  assert.match(RECORDS_FAILED, /Your money is not affected/);
});

test("while the server's project list is still read, nothing is said: an empty list not yet read is never 'none'", () => {
  const input = {
    signer: SERVER,
    account: BACKER,
    chainId: 31337,
    listCut: false,
  };
  // No projects yet, so their records "read" at once as nothing: the section keeps looking.
  const empty = recordsToAsk([]);
  assert.equal(empty.cut, false);
  assert.equal(
    heldListOf({
      ...input,
      projects: empty.projects,
      read: read([]),
      projectsRead: false,
    }),
    null,
  );
  // The records not read yet: looking too.
  const harbor = project("harbor");
  assert.equal(
    heldListOf({
      ...input,
      projects: [harbor],
      read: undefined,
      projectsRead: true,
    }),
    null,
  );
  // Both read: the list, and "none" when that is certain.
  const none = heldListOf({
    ...input,
    account: STRANGER,
    projects: [harbor],
    read: read([record(harbor)]),
    projectsRead: true,
  });
  assert.equal(listNote(none), HOLD_NO_SHARES);
});

test("checking more: the next 200 projects a press, keys already read keep their requests, and no project is ever left unsaid", () => {
  const many = Array.from({ length: 450 }, (_, i) => project(`q${i}`));
  const first = recordsToAsk(many);
  assert.equal(first.named, 450);
  assert.equal(first.projects.length, 200);
  // A press checks the next 200 of the projects already read.
  const press = checkMore({ limit: 200, checked: 200, named: 450 });
  assert.deepEqual(press, { limit: 400, readMoreProjects: false });
  const second = recordsToAsk(many, press.limit);
  assert.equal(second.projects.length, 400);
  assert.equal(second.cut, true);
  // The first requests are the same keys, so their records are not asked for again.
  assert.deepEqual(second.asks.slice(0, 4), first.asks);
  assert.equal(second.asks.length, 8);
  // Every project read was checked: the press reads the server's next projects and checks them too.
  const all = recordsToAsk(many, 1_000);
  assert.equal(all.cut, false);
  assert.deepEqual(checkMore({ limit: 600, checked: 450, named: 450 }), {
    limit: 650,
    readMoreProjects: true,
  });

  // What the list says: how many of how many, that the server has more, that it is checking, or that the next read failed.
  const c = {
    checked: 200,
    named: 450,
    moreOnServer: false,
    checking: false,
    moreFailed: false,
  };
  assert.deepEqual(coverageView(c), {
    words: "Checked 200 of 450 projects for your Shares.",
    press: true,
  });
  assert.deepEqual(coverageView({ ...c, checked: 450, moreOnServer: true }), {
    words: "Checked 450 projects for your Shares. The server lists more.",
    press: true,
  });
  assert.deepEqual(coverageView({ ...c, checking: true }), {
    words: CHECKING_MORE,
    press: true,
  });
  assert.deepEqual(coverageView({ ...c, checked: 450, moreFailed: true }), {
    words: MORE_PROJECTS_FAILED,
    press: true,
  });
  assert.match(MORE_PROJECTS_FAILED, new RegExp(CHECK_MORE));
  // Every project checked and nothing more on the server: nothing to say, no press.
  assert.deepEqual(coverageView({ ...c, checked: 450 }), {
    words: null,
    press: false,
  });

  // A list cut by the bound is never certain, so "none" is never said from it.
  const held = (plan) =>
    heldProjects({
      projects: plan.projects,
      read: read([]),
      signer: SERVER,
      account: STRANGER,
      chainId: 31337,
      listCut: plan.cut,
    });
  assert.equal(held(first).certain, false);
  assert.notEqual(listNote(held(first)), HOLD_NO_SHARES);
  assert.equal(held(all).certain, true);
});

test("the requests read as one only once each has answered; a failed or full one is kept apart", () => {
  const asks = [["k1", "k2"], ["k3"]];
  const ev = (key) => ({ tags: [["d", key]] });
  assert.equal(
    combineAsks(asks, [
      { state: "answered", events: [ev("k1")] },
      { state: "pending" },
    ]),
    undefined,
  );
  assert.equal(
    combineAsks(asks, [{ state: "answered", events: [] }]),
    undefined,
  );
  assert.deepEqual(
    combineAsks(asks, [
      { state: "failed" },
      { state: "answered", events: [ev("k3"), ev("k3")] },
    ]),
    { events: [ev("k3"), ev("k3")], failed: ["k1", "k2"], unsure: ["k3"] },
  );
});
