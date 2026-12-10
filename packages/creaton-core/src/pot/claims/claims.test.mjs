// "Money you can claim", shared by the phone app and the web app: which tasks are looked at, what the network says each
// pays, the serials a landed Take out wrote (that transaction's only), and the bounds on every look.
import assert from "node:assert/strict";
import { test } from "node:test";

import { topicOf } from "../../launchpad/work.ts";
import { signatureOf } from "../abi-codec.ts";
import { TASK_BOOK_ABI } from "../abis.generated.ts";
import { fakeChain } from "../fake-chain.mjs";
import {
  notesUnsure,
  ownNoteSerials,
  rememberStep,
  settleNotes,
} from "../holding/own-history.ts";
import { NOTE_SCAN_MAX_PAGES, scanNotes } from "../pot-reads.ts";
import { claimFigure, readClaim } from "./claim-read.ts";
import { MOST_CANDIDATES, noteCandidates, readNotes } from "./notes-read.ts";
import {
  CLAIM_BLOCK,
  CLAIMS_NONE,
  CLAIMS_NONE_CUT,
  CLAIMS_MORE_CUT,
  CLAIMS_MORE_UNSURE,
  CLAIMS_NONE_UNSURE,
  claimHeadline,
  claimsMoreWords,
  claimsNoneWords,
} from "./notes-words.ts";
import { claimableNow, phaseOf } from "./task-phase.ts";
import { TRACK_MAX_PIECES, TRACK_PIECE, trackNotes } from "./take-out-notes.ts";

const TREASURY = `0x${"7e".repeat(20)}`;
const BOOK = `0x${"b0".repeat(20)}`;
const ME = `0x${"aa".repeat(20)}`;
const YOU = `0x${"bb".repeat(20)}`;
const ZERO = `0x${"0".repeat(40)}`;
const NOW = 1_800_000_000;

const FIELDS = TASK_BOOK_ABI.find(
  (i) => i.name === "taskOf",
).outputs[0].components.map((c) => c.name);

/** `taskOf`'s tuple: a task that ended (returned, state 5) with 100 dollars set aside and 40 back, unless `over` says else. */
function taskTuple(over = {}) {
  const base = {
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
    maxDollars: 200_000_000n,
    locked: 100_000_000n,
    stayer: 0n,
    noteFace: 10_000_000n,
    returned: 40_000_000n,
    notesLeft: 4_000_000n,
  };
  const task = { ...base, ...over };
  return [FIELDS.map((name) => task[name])];
}

/** The reader both apps hand in: the account, a read, and the network's clock. */
const reader = (read, address = ME) => ({
  address,
  read,
  wallet: { blockTime: async () => NOW },
});

test("a claim already paid, or a task paid in full, shows nothing to claim", async () => {
  const ended = { serial: 1n, ...endedTask() };
  // The claim was paid out: the network says zero for it, so there is no press.
  assert.deepEqual(claimFigure({ task: ended, face: 0n, view: 0n }, NOW), {
    claimable: 0n,
    overdue: false,
    block: CLAIM_BLOCK.nothing,
  });
  // Paid in full: nothing came back, so nothing is owed, whatever the claim's face.
  const paid = { ...ended, state: "paid", returned: 0n };
  assert.equal(
    claimFigure({ task: paid, face: 5n, view: 0n }, NOW).block,
    CLAIM_BLOCK.nothing,
  );
  // Ended with money back: the network's figure is the press, and it must match the contract's own rounding.
  assert.deepEqual(
    claimFigure({ task: ended, face: 10_000_000n, view: 4_000_000n }, NOW),
    { claimable: 4_000_000n, overdue: false, block: null },
  );
  assert.equal(
    claimFigure({ task: ended, face: 10_000_000n, view: 4_000_001n }, NOW)
      .block,
    CLAIM_BLOCK.inconsistent,
  );

  // The list leaves out a task the account holds nothing on (claimed already), and keeps one it does.
  const chain = fakeChain({
    tasks: [BOOK],
    noteOf: (serial) => [serial === 2n ? 10_000_000n : 0n],
    taskOf: () => taskTuple(),
  });
  const read = await readNotes(reader(chain.read), TREASURY, [3n, 2n], NOW - 5);
  assert.equal(read.book, BOOK);
  assert.equal(read.time, NOW);
  assert.deepEqual(
    read.notes.map((n) => [n.serial, n.face]),
    [[2n, 10_000_000n]],
  );
  // The claim reads the account's own note, never another's.
  const claim = await readClaim(
    reader(
      fakeChain({
        tasks: [BOOK],
        taskOf: () => taskTuple(),
        noteOf: (_serial, holder) => [holder === ME ? 0n : 10_000_000n],
        claimableNote: () => [0n],
      }).read,
    ),
    TREASURY,
    2n,
    NOW,
  );
  assert.equal(claim.face, 0n);
  assert.equal(claimFigure(claim, NOW).block, CLAIM_BLOCK.nothing);
});

function endedTask() {
  return {
    what: `0x${"ab".repeat(32)}`,
    payee: null,
    state: "returned",
    shareBps: 100,
    takenBy: YOU,
    announcedAt: NOW - 900,
    noticeEnd: NOW - 800,
    expiresAt: NOW - 100,
    takenAt: NOW - 700,
    deadline: NOW - 100,
    maxDollars: 200_000_000n,
    setAside: 100_000_000n,
    stayerClaim: 0n,
    noteFace: 10_000_000n,
    returned: 40_000_000n,
    notesLeft: 4_000_000n,
  };
}

test("a running task pays nothing yet; one that ran out and nobody settled pays the whole claim", () => {
  const running = {
    ...endedTask(),
    state: "taken",
    deadline: NOW + 100,
    expiresAt: NOW + 100,
  };
  assert.equal(phaseOf(running, NOW), "working");
  assert.equal(claimableNow(running, 7n, NOW), 0n);
  const figure = claimFigure({ task: running, face: 7n, view: 0n }, NOW);
  assert.equal(figure.claimable, 0n);
  assert.match(figure.block ?? "", /has not ended yet/);
  assert.equal(phaseOf(running, NOW + 100), "overdue");
  assert.deepEqual(
    claimFigure({ task: running, face: 7n, view: 0n }, NOW + 100),
    { claimable: 7n, overdue: true, block: null },
  );
});

test("the serials a landed Take out wrote are that transaction's only, and the holder's only", async () => {
  const minted = topicOf(
    signatureOf(
      TASK_BOOK_ABI.find((i) => i.type === "event" && i.name === "NoteMinted"),
    ),
  );
  const TX = `0x${"1".repeat(64)}`;
  const OTHER_TX = `0x${"2".repeat(64)}`;
  const word = (hex) => `0x${hex.replace(/^0x/, "").padStart(64, "0")}`;
  const log = (serial, holder, tx, address = BOOK) => ({
    address,
    topics: [minted, word(serial.toString(16)), word(holder.slice(2))],
    data: "0x",
    blockNumber: "0x3e8",
    transactionHash: tx,
  });
  const asked = [];
  const wallet = {
    blockNumber: async () => 1_000,
    getLogs: async (filter) => {
      asked.push(filter);
      return [
        log(4n, ME, TX),
        log(5n, ME, TX),
        log(6n, ME, OTHER_TX), // another transaction of the same holder
        log(7n, YOU, TX), // another holder (a node that ignores the topic)
        log(8n, ME, TX, `0x${"cc".repeat(20)}`), // another contract
      ];
    },
  };
  rememberStep(ME, {
    kind: "take-out",
    project: "harbor",
    at: NOW,
    dollars: "1",
    shares: "1",
    txHash: TX,
  });
  await trackNotes(
    { address: ME, read: fakeChain({ tasks: [BOOK] }).read, wallet },
    TREASURY,
    TX,
  );
  assert.deepEqual(ownNoteSerials(ME, "harbor"), [4n, 5n]);
  // One bounded ask of the recent blocks, for this book's claims of this holder.
  assert.equal(asked.length, 1);
  assert.equal(asked[0].from, 501);
  assert.equal(asked[0].to, 1_000);
  assert.equal(asked[0].topics[2], word(ME.slice(2)));

  // A read that fails loses nothing and never throws: the look-back finds the same claims.
  await trackNotes(
    {
      address: ME,
      read: async () => {
        throw new Error("node down");
      },
      wallet,
    },
    TREASURY,
    OTHER_TX,
  );
  assert.deepEqual(ownNoteSerials(ME, "harbor"), [4n, 5n]);
});

test("a Take out that landed long before the look is still found, a piece at a time, and the look stops there", async () => {
  const minted = topicOf(
    signatureOf(
      TASK_BOOK_ABI.find((i) => i.type === "event" && i.name === "NoteMinted"),
    ),
  );
  const TX = `0x${"3".repeat(64)}`;
  const word = (hex) => `0x${hex.replace(/^0x/, "").padStart(64, "0")}`;
  const LANDED = 6_000; // 4,000 blocks before the newest: eight pieces back
  const asked = [];
  const wallet = {
    blockNumber: async () => 10_000,
    getLogs: async (filter) => {
      asked.push(filter);
      if (filter.from > LANDED || filter.to < LANDED) return [];
      return [
        {
          address: BOOK,
          topics: [minted, word("9"), word(ME.slice(2))],
          data: "0x",
          blockNumber: `0x${LANDED.toString(16)}`,
          transactionHash: TX,
        },
      ];
    },
  };
  rememberStep(ME, {
    kind: "take-out",
    project: "quay",
    at: NOW,
    dollars: "1",
    shares: "1",
    txHash: TX,
  });
  const found = await trackNotes(
    { address: ME, read: fakeChain({ tasks: [BOOK] }).read, wallet },
    TREASURY,
    TX,
  );
  assert.deepEqual(found, { serials: [9n], complete: true });
  assert.deepEqual(ownNoteSerials(ME, "quay"), [9n]);
  assert.equal(notesUnsure(ME, "quay"), false);
  // Newest piece first, each one `TRACK_PIECE` blocks, no gap and no overlap, and none after the piece that held it.
  assert.equal(asked.length, Math.ceil((10_000 - LANDED + 1) / TRACK_PIECE));
  for (const [i, f] of asked.entries()) {
    assert.equal(f.to, 10_000 - i * TRACK_PIECE);
    assert.equal(f.from, f.to - TRACK_PIECE + 1);
  }
});

test("a look that stops at its bound, or cannot ask, is never taken as whole: the list says one may be missing", async () => {
  const TX = `0x${"4".repeat(64)}`;
  let asks = 0;
  const silent = {
    blockNumber: async () => 50_000_000,
    getLogs: async () => {
      asks += 1;
      return [];
    },
  };
  rememberStep(ME, {
    kind: "take-out",
    project: "dock",
    at: NOW,
    dollars: "1",
    shares: "1",
    txHash: TX,
  });
  const read = fakeChain({ tasks: [BOOK] }).read;
  const cut = await trackNotes(
    { address: ME, read, wallet: silent },
    TREASURY,
    TX,
  );
  assert.deepEqual(cut, { serials: [], complete: false });
  assert.equal(asks, TRACK_MAX_PIECES);
  assert.equal(notesUnsure(ME, "dock"), true);
  assert.equal(
    claimsNoneWords(false, notesUnsure(ME, "dock")),
    CLAIMS_NONE_UNSURE,
  );
  assert.match(CLAIMS_NONE_UNSURE, /Look for money I can claim/);
  // A list that has rows is never read as whole while one is unsure: a line under it says so.
  assert.equal(
    claimsMoreWords(false, notesUnsure(ME, "dock")),
    CLAIMS_MORE_UNSURE,
  );
  assert.match(CLAIMS_MORE_UNSURE, /Look for money I can claim/);
  assert.equal(claimsMoreWords(true, false), CLAIMS_MORE_CUT);
  assert.equal(claimsMoreWords(false, false), null);

  // A look back that began before the Take out landed does not settle it; one that began after, and reached the start, does.
  settleNotes(ME, "dock", NOW);
  assert.equal(notesUnsure(ME, "dock"), true);
  settleNotes(ME, "dock", NOW + 1);
  assert.equal(notesUnsure(ME, "dock"), false);
  assert.equal(claimsNoneWords(false, false), CLAIMS_NONE);
  assert.equal(claimsNoneWords(true, false), CLAIMS_NONE_CUT);

  // The network could not be asked at all: unsure too, never thrown.
  const TX2 = `0x${"5".repeat(64)}`;
  rememberStep(ME, {
    kind: "take-out",
    project: "pier",
    at: NOW,
    dollars: "1",
    shares: "1",
    txHash: TX2,
  });
  const down = {
    blockNumber: async () => {
      throw new Error("node down");
    },
    getLogs: async () => [],
  };
  assert.deepEqual(
    await trackNotes({ address: ME, read, wallet: down }, TREASURY, TX2),
    { serials: [], complete: false },
  );
  assert.equal(notesUnsure(ME, "pier"), true);

  // A project with no place for tasks owes nothing: not unsure.
  const TX3 = `0x${"6".repeat(64)}`;
  rememberStep(ME, {
    kind: "take-out",
    project: "mole",
    at: NOW,
    dollars: "1",
    shares: "1",
    txHash: TX3,
  });
  await trackNotes(
    { address: ME, read: fakeChain({ tasks: [ZERO] }).read, wallet: silent },
    TREASURY,
    TX3,
  );
  assert.equal(notesUnsure(ME, "mole"), false);
});

test("every look is bounded: the candidates, the reads at once, and the pages one press reads", async () => {
  // Candidates: what this browser remembers, what a look found and the record's rows, newest first, never more than the most.
  const own = Array.from({ length: 30 }, (_, i) => BigInt(i));
  const found = Array.from({ length: 30 }, (_, i) => BigInt(100 + i));
  const candidates = noteCandidates({ queue: null, account: ME, own, found });
  assert.equal(candidates.length, MOST_CANDIDATES);
  assert.equal(candidates[0], 129n);
  assert.equal(candidates.at(-1), 20n);
  // The record's rows add the ones that list the account, the taken ones, and ended ones with money still held.
  const row = (serial, state, extra = {}) => ({
    serial,
    state,
    notesLeft: 0n,
    notes: null,
    ...extra,
  });
  const queue = {
    list: [
      row(1n, "taken"),
      row(2n, "returned", { notesLeft: 5n }),
      row(3n, "returned"),
      row(4n, "announced", {
        notes: { holders: [{ account: ME, face: 1n, claimable: 0n }] },
      }),
      row(5n, "paid", {
        notes: { holders: [{ account: YOU, face: 1n, claimable: 0n }] },
      }),
    ],
  };
  assert.deepEqual(
    noteCandidates({
      queue,
      account: ME.toUpperCase().replace("0X", "0x"),
      own: [],
      found: [],
    }),
    [4n, 2n, 1n],
  );

  // The reads go ten at a time, never all at once.
  let open = 0;
  let most = 0;
  const slow = async (to, data) => {
    open += 1;
    most = Math.max(most, open);
    await new Promise((resolve) => setTimeout(resolve, 2));
    open -= 1;
    return chain.read(to, data);
  };
  const chain = fakeChain({
    tasks: [BOOK],
    noteOf: () => [1n],
    taskOf: () => taskTuple(),
  });
  const read = await readNotes(reader(slow), TREASURY, candidates, NOW);
  assert.equal(read.notes.length, MOST_CANDIDATES);
  assert.ok(
    most > 1 && most <= 20,
    `at most ten tasks (two reads each) at once, saw ${most}`,
  );

  // The look back reads at most its pages per press, and a look that stopped short is never "done".
  let pages = 0;
  const endless = {
    blockNumber: async () => 10_000_000,
    getLogs: async () => {
      pages += 1;
      return [];
    },
  };
  const scan = await scanNotes(endless, BOOK, 0, ME);
  assert.equal(pages, NOTE_SCAN_MAX_PAGES);
  assert.equal(scan.done, false);
  assert.deepEqual(scan.serials, []);
});

test("a row's sentence starts with a capital: the team's words quoted, a page's own label, or 'A task'", () => {
  const rest = { setAside: 10_000_000n, running: false };
  assert.equal(
    claimHeadline({ what: null, ...rest }),
    "A task: you took out while 10 dollars were set aside for it. The task is ended.",
  );
  assert.match(
    claimHeadline({ what: "fix the roof", ...rest }),
    /^“fix the roof”: you took out/,
  );
  assert.match(
    claimHeadline({ what: null, label: "The task taken on 3 Dec", ...rest }),
    /^The task taken on 3 Dec: you took out/,
  );
});
