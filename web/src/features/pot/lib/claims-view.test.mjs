// What "Money you can claim" shows and sends, from real `readNotes` / `readClaim` / `scanNotes` reads against a stand-in
// node. Run with: node --experimental-strip-types --test src/features/pot/lib/claims-view.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { topicOf } from "@creaton/core/launchpad/work.ts";
import { decodeCall, signatureOf } from "@creaton/core/pot/abi-codec.ts";
import {
  TASK_BOOK_ABI,
  TREASURY_ABI,
} from "@creaton/core/pot/abis.generated.ts";
import { readClaim } from "@creaton/core/pot/claims/claim-read.ts";
import { readNotes } from "@creaton/core/pot/claims/notes-read.ts";
import {
  CLAIMS_MORE_CUT,
  CLAIMS_MORE_UNSURE,
  CLAIMS_NONE,
  CLAIMS_NONE_CUT,
  CLAIMS_NONE_UNSURE,
  CLAIMS_READ_FAILED,
  LOOK_FIRST,
  LOOK_FURTHER,
  LOOK_REFUSED,
  LOOKED_ALL_FOUND,
  LOOKED_ALL_NONE,
  LOOKING,
} from "@creaton/core/pot/claims/notes-words.ts";
import { fakeChain } from "@creaton/core/pot/fake-chain.mjs";

import {
  claimed,
  claimAction,
  claimDialogView,
  claimLandedBy,
  claimRecheck,
  claimsListView,
  claimsQueryKey,
  lookBack,
  lookLabel,
  lookWords,
  NO_LOOK,
  takenLabel,
} from "./claims-view.ts";

const TREASURY = `0x${"7e".repeat(20)}`;
const BOOK = `0x${"b0".repeat(20)}`;
const ME = `0x${"aa".repeat(20)}`;
const YOU = `0x${"bb".repeat(20)}`;
const ZERO = `0x${"0".repeat(40)}`;
const NOW = 1_800_000_000;
const DOLLAR = 1_000_000n;

const FIELDS = TASK_BOOK_ABI.find(
  (i) => i.name === "taskOf",
).outputs[0].components.map((c) => c.name);

/** `taskOf`'s tuple for a task that ended (returned) with 10 dollars set aside and 4 back, unless `over` says else. */
const tuple = (over = {}) => {
  const task = {
    what: `0x${"ab".repeat(32)}`,
    payee: ZERO,
    state: 5n,
    shareBps: 100n,
    ringIdx: 0n,
    takenBy: YOU,
    announcedAt: BigInt(NOW - 900),
    noticeEnd: BigInt(NOW - 800),
    expiresAt: BigInt(NOW - 100),
    takenAt: BigInt(NOW - 700),
    deadline: BigInt(NOW - 100),
    maxDollars: 20n * DOLLAR,
    locked: 10n * DOLLAR,
    stayer: 0n,
    noteFace: 2n * DOLLAR,
    returned: 4n * DOLLAR,
    notesLeft: 1n * DOLLAR,
    ...over,
  };
  return [FIELDS.map((name) => task[name])];
};

/** The tasks of the stand-in, by serial: ended with money back, running, ran out unsettled, paid in full. */
const TASKS = {
  1: tuple(),
  2: tuple({
    state: 2n,
    deadline: BigInt(NOW + 3_600),
    expiresAt: BigInt(NOW + 3_600),
    takenAt: BigInt(NOW - 86_400),
  }),
  3: tuple({ state: 2n, takenAt: BigInt(NOW - 2 * 86_400) }),
  4: tuple({ state: 3n, returned: 0n, takenAt: BigInt(NOW - 3 * 86_400) }),
};

/** A node where the account is owed `faces[serial]` on each task (zero: claimed already, or never held). */
function node(faces, claimable = {}) {
  return fakeChain({
    tasks: [BOOK],
    taskOf: (serial) => TASKS[Number(serial)] ?? tuple({ state: 0n }),
    noteOf: (serial, holder) =>
      holder.toLowerCase() === ME ? [faces[Number(serial)] ?? 0n] : [0n],
    claimableNote: (serial) => [claimable[Number(serial)] ?? 0n],
  });
}

const reader = (read) => ({
  address: ME,
  read,
  wallet: { blockTime: async () => NOW },
});

test("the list: nothing to ask, a cut list, a failed read, and one row for each task the account holds a claim on", async () => {
  const base = { read: undefined, error: null, clock: NOW, windDownAt: null };
  // No candidates: nothing is read, and the list says what an empty read would say.
  assert.deepEqual(claimsListView({ ...base, candidates: 0, cut: false }), {
    kind: "none",
    text: CLAIMS_NONE,
  });
  assert.equal(
    claimsListView({ ...base, candidates: 0, cut: true }).text,
    CLAIMS_NONE_CUT,
  );
  // A Take out from here left money owed that was not found after it landed: never "nothing", whatever the server's list.
  for (const cut of [false, true])
    assert.equal(
      claimsListView({ ...base, candidates: 0, cut, unsure: true }).text,
      CLAIMS_NONE_UNSURE,
    );
  assert.equal(
    claimsListView({ ...base, candidates: 2, cut: false }).kind,
    "reading",
  );
  assert.deepEqual(
    claimsListView({
      ...base,
      error: new Error("down"),
      candidates: 2,
      cut: false,
    }),
    { kind: "failed", text: CLAIMS_READ_FAILED },
  );

  const chain = node({
    1: 2n * DOLLAR,
    2: 3n * DOLLAR,
    3: 5n * DOLLAR,
    4: DOLLAR,
    5: 0n,
  });
  const read = await readNotes(
    reader(chain.read),
    TREASURY,
    [5n, 4n, 3n, 2n, 1n],
    NOW,
  );
  const view = claimsListView({ ...base, read, candidates: 5, cut: false });
  assert.equal(view.kind, "list");
  assert.deepEqual(
    view.rows.map((row) => [row.serial, row.press]),
    [
      [4n, null], // paid in full: nothing to claim
      [3n, "Claim 5 dollars"], // ran out and nobody settled: the whole claim
      [2n, null], // still running
      [1n, "Claim 0.80 dollars"], // ended: 2 x 4 / 10
    ],
  );
  assert.equal(
    view.rows[0].line,
    "It was paid in full, so there is nothing to claim.",
  );
  assert.equal(
    view.rows[1].line,
    "This task ran out. You can claim 5 dollars now; claiming returns the money first.",
  );
  assert.equal(
    view.rows[2].line,
    "You will be able to claim up to 3 dollars if it is not paid.",
  );
  assert.equal(
    view.rows[2].headline,
    `${takenLabel(NOW - 86_400)}: you took out while 10 dollars were set aside for it. The task is still running.`,
  );
  // Each row names its task by when it was taken, with a capital: no two rows (nor their presses) read the same.
  assert.equal(new Set(view.rows.map((row) => row.headline)).size, 4);
  for (const row of view.rows)
    assert.match(row.headline, /^The task taken on /);
  assert.equal(view.rows[3].line, "You can claim 0.80 dollars now.");
  // A whole list says nothing under its rows; a list known to be short says so under them, so it is never read as whole.
  assert.equal(view.more, null);
  assert.equal(
    claimsListView({ ...base, read, candidates: 5, cut: false, unsure: true })
      .more,
    CLAIMS_MORE_UNSURE,
  );
  assert.equal(
    claimsListView({ ...base, read, candidates: 5, cut: true }).more,
    CLAIMS_MORE_CUT,
  );
  // A read that holds nothing for the account says none.
  const empty = await readNotes(reader(node({}).read), TREASURY, [1n], NOW);
  assert.equal(
    claimsListView({ ...base, read: empty, candidates: 1, cut: true }).text,
    CLAIMS_NONE_CUT,
  );
});

const minted = topicOf(
  signatureOf(
    TASK_BOOK_ABI.find((i) => i.type === "event" && i.name === "NoteMinted"),
  ),
);
const word = (hex) => `0x${hex.replace(/^0x/, "").padStart(64, "0")}`;
const noteLog = (serial, holder, block) => ({
  address: BOOK,
  topics: [minted, word(serial.toString(16)), word(holder.slice(2))],
  data: "0x",
  blockNumber: `0x${block.toString(16)}`,
});

test("the look back: found, nothing found, part of the way and on from there, and a node that refuses", async () => {
  const queue = { book: BOOK, bookBlock: 10 };
  const logs = [noteLog(7n, ME, 900), noteLog(8n, YOU, 950)];
  const source = (head, refuse = false) => ({
    blockNumber: async () => head,
    getLogs: async (f) => {
      if (refuse) throw new Error("too many");
      return logs.filter(
        (l) =>
          Number(BigInt(l.blockNumber)) >= f.from &&
          Number(BigInt(l.blockNumber)) <= f.to &&
          f.topics.every((t, i) => t === null || l.topics[i] === t),
      );
    },
    blockTime: async (block) => NOW - (head - block) * 12,
  });

  assert.equal(lookWords(NO_LOOK), null);
  assert.equal(lookLabel(NO_LOOK, false), LOOK_FIRST);
  assert.equal(lookLabel(NO_LOOK, true), LOOKING);

  const all = await lookBack(source(1_000), queue, ME, NO_LOOK, NOW);
  assert.deepEqual(all.found, [7n]);
  assert.equal(all.status, "all");
  // When it read the newest block: a look that reached the start covers every Take out before then.
  assert.equal(all.from, NOW);
  assert.equal(lookWords(all), LOOKED_ALL_FOUND);
  const none = await lookBack(
    source(1_000),
    queue,
    YOU.replace("bb", "cc"),
    NO_LOOK,
  );
  assert.equal(lookWords(none), LOOKED_ALL_NONE);

  // A chain far longer than one press reads: part of the way, with the date it got to, and the next press goes on from there.
  const long = source(10_000_000);
  const part = await lookBack(long, queue, ME, NO_LOOK);
  assert.equal(part.status, "partial");
  assert.equal(part.done, false);
  assert.equal(part.at, NOW - (10_000_000 - part.reached) * 12);
  assert.match(lookWords(part), /^Looked back to .+\. Look further back\.$/);
  assert.equal(lookLabel(part, false), LOOK_FURTHER);
  let from = null;
  const watched = {
    ...long,
    getLogs: async (f) => {
      from ??= f.to;
      return [];
    },
  };
  const on = await lookBack(watched, queue, ME, part, NOW + 600);
  assert.equal(from, part.reached - 1);
  // Going on from where the last press stopped keeps when the look began, not when this press was made.
  assert.equal(on.from, part.from);

  // A node that refuses even a small range: could not look, and what an earlier press found is kept.
  const refused = await lookBack(source(1_000, true), queue, ME, all);
  assert.equal(refused.status, "refused");
  assert.deepEqual(refused.found, [7n]);
  assert.equal(lookWords(refused), LOOK_REFUSED);
  // A node that answers the first page and then refuses: what that page found is kept with the earlier finds.
  let asks = 0;
  const flaky = {
    blockNumber: async () => 1_000_000,
    getLogs: async (f) => {
      asks += 1;
      if (asks > 1) throw new Error("gone");
      return [noteLog(11n, ME, f.to)];
    },
  };
  const halfway = await lookBack(flaky, queue, ME, all);
  assert.equal(halfway.status, "refused");
  assert.deepEqual(halfway.found, [7n, 11n]);
});

test("the Claim dialog: the figures, the one call to the connected account, and when nothing can be sent", async () => {
  const at = { treasury: TREASURY, account: ME, clock: NOW };
  const open = (chain, serial, waiting = false) =>
    readClaim(reader(chain.read), TREASURY, serial, NOW).then((read) =>
      claimDialogView({ ...at, read, error: null, waiting, serial }),
    );
  const ended = await open(node({ 1: 2n * DOLLAR }, { 1: 800_000n }), 1n);
  assert.equal(ended.kind, "ready");
  assert.equal(ended.title, "Claim 0.80 dollars for a task");
  assert.equal(ended.confirm, "Claim 0.80 dollars");
  assert.deepEqual(
    ended.lines.map((l) => [l.key, l.value]),
    [
      ["set-aside", "10 dollars"],
      ["returned", "4 dollars"],
      ["owed", "0.80 dollars"],
    ],
  );
  assert.match(ended.words, /The money goes to your account\.$/);
  assert.equal(ended.blocked, null);
  assert.equal(ended.detail, `1:${2n * DOLLAR}`);
  assert.equal(ended.calls.length, 1);
  assert.equal(ended.calls[0].to, TREASURY);
  const call = decodeCall(TREASURY_ABI, ended.calls[0].data);
  assert.equal(call.name, "claimNote");
  assert.deepEqual([call.args[0], call.args[1].toLowerCase()], [1n, ME]);

  // Ran out and nobody settled: no "came back" line, the whole claim is owed.
  const overdue = await open(node({ 3: 5n * DOLLAR }), 3n);
  assert.deepEqual(
    overdue.lines.map((l) => l.key),
    ["set-aside", "owed"],
  );
  assert.equal(overdue.confirm, "Claim 5 dollars");

  // Claimed already: nothing to claim, no call. A claim of it that is still out reads the same as having landed: no stop.
  const gone = await open(node({}), 1n);
  assert.equal(gone.calls, null);
  assert.match(gone.blocked, /nothing to claim here/);
  assert.equal(gone.confirm, "Claim");
  assert.equal(gone.title, "Claim the money you are owed for a task");
  const landing = await open(node({}), 1n, true);
  assert.equal(landing.blocked, null);
  assert.equal(landing.calls.length, 1);

  // Still running: stopped with when it ends.
  const running = await open(node({ 2: 3n * DOLLAR }), 2n);
  assert.equal(running.calls, null);
  assert.match(running.blocked, /has not ended yet/);

  const failed = claimDialogView({
    ...at,
    read: undefined,
    error: new Error("down"),
    waiting: false,
    serial: 1n,
  });
  assert.equal(failed.kind, "failed");
  assert.match(failed.text, /could not be read from the network/);
  assert.equal(claimed("your wallet"), "Claimed. The money is in your wallet.");
  assert.equal(
    claimed("your account"),
    "Claimed. The money is in your account.",
  );
});

test("the check before sending, the look for an earlier claim, and the step's names", async () => {
  const faces = { 1: 2n * DOLLAR };
  const chain = node(faces, { 1: 800_000n });
  const shown = await readClaim(reader(chain.read), TREASURY, 1n, NOW);
  let waiting = false;
  const recheck = claimRecheck({
    reader: reader(chain.read),
    treasury: TREASURY,
    serial: 1n,
    clock: NOW,
    windDownAt: null,
    shown,
    waiting: () => waiting,
  });
  assert.equal(await recheck(), null);
  // The task moved while the claim's face stayed the same: what came back, what was set aside, its date or its state.
  // Each stops the press, with what the task is now, and the press goes on once it is back as shown.
  for (const [what, over] of [
    ["returned", { returned: 5n * DOLLAR }],
    ["set aside", { locked: 11n * DOLLAR }],
    ["deadline", { deadline: BigInt(NOW - 50) }],
    ["state", { state: 3n }],
  ]) {
    TASKS[1] = tuple(over);
    assert.match(
      await recheck(),
      /^This task changed while you were looking: it is now .+\. Nothing was sent\. Close this and open it again\.$/,
      what,
    );
    TASKS[1] = tuple();
    assert.equal(await recheck(), null, what);
  }
  // The claim moved (someone settled, or it was claimed from elsewhere): stopped, with what the task is now.
  faces[1] = 0n;
  assert.equal(
    await recheck(),
    "This task changed while you were looking: it is now ended past its deadline, with nothing paid. Nothing was sent. Close this and open it again.",
  );
  // ...unless a claim of this very task is out: then it is that claim having landed, and the press looks for it.
  waiting = true;
  assert.equal(await recheck(), null);

  const landed = claimLandedBy(chain.read, BOOK, 1n);
  assert.equal(await landed(null, ME), true);
  faces[1] = DOLLAR;
  assert.equal(await landed(null, ME), false);

  assert.equal(
    claimAction(31337, TREASURY, 4n, ME.toUpperCase().replace("0X", "0x")),
    `claim-note:31337:${TREASURY}:4:${ME}`,
  );
  const all = claimsQueryKey(TREASURY.toUpperCase().replace("0X", "0x"), ME);
  const some = claimsQueryKey(TREASURY, ME, [3n, 1n]);
  assert.deepEqual(some.slice(0, all.length), all);
  assert.equal(some.at(-1), "3,1");
});
