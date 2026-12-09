// Opening a project to backers on web: when the card is there, which one step it offers, the change the tie makes to
// the founder's record, the note this browser keeps between the two writes, and the words only this screen says.
// Run with: node --experimental-strip-types --test src/features/pot/lib/open-state.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { moneyKitOf } from "../../launchpad/lib/money-kit.ts";
import { buildLaunches } from "../../launchpad/models.ts";
import {
  browserStore,
  clearOpenNote,
  readOpenNote,
  writeOpenNote,
} from "./open-note.ts";
import {
  linkChange,
  linkHolds,
  linkOutcome,
  noteBeside,
  openAction,
  openCardShown,
  openOffer,
} from "./open-state.ts";
import {
  afterOpenWords,
  fingerprintWords,
  FORGET_OTHER_LABEL,
  openTitle,
  otherOpeningWords,
  pauseWords,
  runnerWords,
} from "./open-words.ts";

const ALICE = "a".repeat(64);
const KEY = `0x${"c4".repeat(32)}`;
const OTHER_KEY = `0x${"d5".repeat(32)}`;
const ACCOUNT = `0x${"ab".repeat(20)}`;
const SERVER = "wss://server.example";
const LAUNCHER = `0x${"9f".repeat(20)}`;
/** Where a note is kept: the server, and the pot network (its chain and Launcher). */
const PLACE = { server: SERVER, chainId: 31337, launcher: LAUNCHER };
const COORD = `37001:${ALICE}:nebula`;

/** A project record as the page holds it: a signed event read by the same parser the pages use. */
function recordOf(tags = []) {
  const [launch] = buildLaunches([
    {
      id: "e1",
      pubkey: ALICE,
      created_at: 100,
      kind: 37001,
      tags: [["d", "nebula"], ["name", "Nebula"], ...tags],
      content: JSON.stringify({ pitch: "pitch", stage: "draft" }),
      sig: "sig",
    },
  ]);
  return launch.record;
}

const shown = (record, more = {}) =>
  openCardShown({
    isFounder: true,
    kit: moneyKitOf(record, false).kit,
    backOffered: true,
    ...more,
  });

test("the card is for the founder of a project with no money yet, on a build that can take backing", () => {
  const plain = recordOf();
  assert.equal(shown(plain), true);
  assert.equal(shown(plain, { isFounder: false }), false);
  assert.equal(shown(plain, { backOffered: false }), false);
  // A project already tied to a pot.
  assert.equal(shown(recordOf([["chain-key", KEY]])), false);
  // A project on the old kit (a sale) is not offered a pot.
  assert.equal(shown(recordOf([["auction", `0x${"aa".repeat(20)}`]])), false);
  // A DAO found outside the record is the old kit too.
  assert.equal(
    openCardShown({
      isFounder: true,
      kit: moneyKitOf(plain, true).kit,
      backOffered: true,
    }),
    false,
  );
});

test("not open yet: the launch, under the connected account's key", () => {
  assert.deepEqual(
    openOffer({
      note: null,
      read: { status: "success", launched: false },
      accountKey: KEY,
    }),
    { kind: "launch", key: KEY },
  );
});

test("open on the network already: only the tie, never a second launch", () => {
  assert.deepEqual(
    openOffer({
      note: null,
      read: { status: "success", launched: true },
      accountKey: KEY,
    }),
    { kind: "finish", key: KEY },
  );
});

test("a remembered launch with another account connected: only the tie, with the remembered key", () => {
  const note = { key: KEY, account: ACCOUNT };
  // Whatever the network says for the other account, and before any account is connected at all.
  for (const read of [
    null,
    { status: "pending" },
    { status: "error" },
    { status: "success", launched: false },
  ])
    assert.deepEqual(openOffer({ note, read, accountKey: OTHER_KEY }), {
      kind: "finish",
      key: KEY,
    });
});

test("a failed read offers neither step; a read still out offers nothing yet; no account is the gate's to say", () => {
  assert.deepEqual(
    openOffer({ note: null, read: { status: "error" }, accountKey: KEY }),
    { kind: "failed" },
  );
  assert.deepEqual(
    openOffer({ note: null, read: { status: "pending" }, accountKey: KEY }),
    { kind: "checking" },
  );
  assert.deepEqual(openOffer({ note: null, read: null, accountKey: null }), {
    kind: "gate",
  });
});

test("the tie names the key once, and never replaces a link the record already has", () => {
  assert.deepEqual(linkChange({ chainKey: null }, KEY.toUpperCase()), {
    chainKey: KEY,
  });
  assert.equal(linkChange({ chainKey: KEY }, KEY), null);
  assert.equal(linkChange({ chainKey: OTHER_KEY }, KEY), null);
  assert.equal(linkHolds({ chainKey: KEY }, KEY.toUpperCase()), true);
  assert.equal(linkHolds({ chainKey: OTHER_KEY }, KEY), false);
  assert.equal(linkHolds({ chainKey: null }, KEY), false);
});

test("what a tie did: named the key, found it named already, or found another pot named and tied nothing", () => {
  assert.equal(linkOutcome({ chainKey: null }, KEY), "tied");
  assert.equal(
    linkOutcome({ chainKey: KEY }, KEY.toUpperCase().replace("0X", "0x")),
    "already",
  );
  // The page names another opening: nothing was tied, and it must not be said that it was.
  assert.equal(linkOutcome({ chainKey: OTHER_KEY }, KEY), "elsewhere");
});

test("a launch is remembered while out under the network, Launcher and project", () => {
  assert.equal(openAction(31337, "0xABC", "0xDEF"), "open:31337:0xabc:0xdef");
});

/** A storage that keeps entries in a map, and can be made to refuse. */
function memoryStore() {
  const map = new Map();
  return {
    map,
    full: false,
    getItem: (name) => map.get(name) ?? null,
    setItem(name, value) {
      if (this.full) throw new Error("QuotaExceededError");
      map.set(name, value);
    },
    removeItem: (name) => map.delete(name),
  };
}

test("the note: one entry per server, pot network and record, read back, cleared, and a refusal to keep it said", () => {
  const store = memoryStore();
  assert.equal(readOpenNote(store, PLACE, COORD), null);
  assert.equal(
    writeOpenNote(store, PLACE, COORD, {
      key: KEY.toUpperCase().replace("0X", "0x"),
      account: ACCOUNT.toUpperCase().replace("0X", "0x"),
    }),
    true,
  );
  assert.deepEqual(readOpenNote(store, PLACE, COORD), {
    key: KEY,
    account: ACCOUNT,
  });
  // Another server, or another record, has its own entry.
  assert.equal(
    readOpenNote(store, { ...PLACE, server: "wss://other.example" }, COORD),
    null,
  );
  // A build pointed at another network, or another Launcher on it, never finishes this open: it was made on this one.
  assert.equal(readOpenNote(store, { ...PLACE, chainId: 84532 }, COORD), null);
  assert.equal(
    readOpenNote(store, { ...PLACE, launcher: `0x${"8e".repeat(20)}` }, COORD),
    null,
  );
  // The Launcher's address is the same one in any letter case.
  assert.deepEqual(
    readOpenNote(
      store,
      { ...PLACE, launcher: LAUNCHER.toUpperCase().replace("0X", "0x") },
      COORD,
    ),
    { key: KEY, account: ACCOUNT },
  );
  assert.equal(readOpenNote(store, PLACE, `37001:${ALICE}:other`), null);
  assert.equal(store.map.size, 1);
  clearOpenNote(store, PLACE, COORD);
  assert.equal(readOpenNote(store, PLACE, COORD), null);

  // Something that is not a note is no note.
  writeOpenNote(store, PLACE, COORD, { key: KEY, account: ACCOUNT });
  const [name] = [...store.map.keys()];
  for (const bad of [
    "{",
    "null",
    JSON.stringify({ key: "0x12", account: ACCOUNT }),
    JSON.stringify({ key: KEY }),
  ]) {
    store.map.set(name, bad);
    assert.equal(readOpenNote(store, PLACE, COORD), null, bad);
  }

  store.full = true;
  assert.equal(
    writeOpenNote(store, PLACE, COORD, { key: KEY, account: ACCOUNT }),
    false,
  );
  assert.equal(
    writeOpenNote(null, PLACE, COORD, { key: KEY, account: ACCOUNT }),
    false,
  );
  // Under node there is no browser storage.
  assert.equal(browserStore(), null);
});

const OFFER = {
  settingsHash: `0x${"22".repeat(32)}`,
  unit: 7 * 24 * 3600,
};

test("the dialog's own words: the title, the account that runs it, what never changes, the pause and the fingerprint", () => {
  assert.equal(openTitle("Nebula"), "Open Nebula to backers");
  assert.match(runnerWords(ACCOUNT), /\(0xabab…abab\)/);
  const after = afterOpenWords(OFFER, "Nébula Labs");
  assert.match(
    after.cannot,
    /the size of the Team pool, the Shares' name \(Nébula Labs\) or their ticker \(NEBULALABS\)/,
  );
  assert.match(after.can, /^You can still lower the daily allowance/);
  assert.match(pauseWords(3), /when a third of Shares are parked/);
  assert.match(pauseWords(5), /when 1 in 5 of Shares are parked/);
  assert.match(
    fingerprintWords(OFFER.settingsHash),
    /^Settings fingerprint 0x2222/,
  );
});

test("a note beside a page that names a pot: the same key is tied (forgotten quietly), another key is another opening", () => {
  const note = { key: KEY, account: ACCOUNT };
  assert.equal(noteBeside(null, KEY), "none");
  // No pot named yet: the Open to backers card holds the note, not the Money card.
  assert.equal(noteBeside(note, null), "none");
  assert.equal(noteBeside(note, KEY), "tied");
  assert.equal(noteBeside(note, KEY.toUpperCase().replace("0X", "0x")), "tied");
  // Finish linking found the page tied to an earlier opening: the note is the only memory of this one, said to the
  // founder with the one thing to do.
  assert.equal(noteBeside(note, OTHER_KEY), "other");
  const words = otherOpeningWords(ACCOUNT);
  assert.match(words, /another opening of this project/);
  assert.match(words, /0xabab…abab/);
  assert.match(words, /cannot be tied here instead/);
  assert.match(words, /Nothing more is needed: you can forget it\.$/);
  assert.equal(FORGET_OTHER_LABEL, "Forget the other opening");
});
