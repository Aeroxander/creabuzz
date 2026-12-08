// The never-send-twice memory as a page that has just been loaded reads it: from the browser's storage, written by an
// earlier page or by another one open now, never from anything this page did. Each test loads its own copy of the module,
// which is what a reload or a second tab is. Run with:
// node --experimental-strip-types --test src/pot/send/pending-sends.test.mjs
import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";

const STORAGE_KEY = "creaton.money.pending";
const stored = new Map();
/** Set to make storage refuse writes, as a private window or blocked site data does. */
let blocked = false;
globalThis.localStorage = {
  getItem: (key) => (stored.has(key) ? stored.get(key) : null),
  setItem: (key, value) => {
    if (blocked) throw new Error("storage is off");
    stored.set(key, String(value));
  },
  removeItem: (key) => {
    if (blocked) throw new Error("storage is off");
    stored.delete(key);
  },
};

let pages = 0;
/** A page of the site: its own copy of the module, over the one storage. */
const page = () => import(`./pending-sends.ts?page=${++pages}`);

const KEY = "back:31337:0xpot:0xbacker";
const waiting = (change = {}) => ({
  hash: `0x${"7".repeat(64)}`,
  index: 1,
  total: 2,
  chainId: 31337,
  at: 1_700_000_000,
  from: "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc",
  nonce: 4,
  detail: "25000000",
  ...change,
});
const write = (entries) => stored.set(STORAGE_KEY, JSON.stringify(entries));
const inStorage = () => JSON.parse(stored.get(STORAGE_KEY) ?? "{}");

beforeEach(() => {
  stored.clear();
  blocked = false;
});

test("a waiting call an earlier page wrote is found by a page that never saw it sent", async () => {
  write({ [KEY]: waiting() });
  const { pendingSend } = await page();
  assert.deepEqual(pendingSend(KEY), waiting());
  assert.equal(pendingSend("back:31337:0xpot:0xsomeone-else"), null);
});

test("an entry that is not a waiting call is dropped, and the good one beside it is kept", async () => {
  const bad = {
    "not a hash": waiting({ hash: "7777" }),
    "half a place": waiting({ index: 1.5 }),
    "a long note": waiting({ detail: "9".repeat(81) }),
    "a nonce in words": waiting({ nonce: "four" }),
    "no sender": waiting({ from: undefined }),
    "not a record": "0xabc",
    nothing: null,
  };
  write({ ...bad, [KEY]: waiting() });
  const { pendingSend } = await page();
  for (const name of Object.keys(bad))
    assert.equal(pendingSend(name), null, name);
  assert.deepEqual(pendingSend(KEY), waiting());
  // A note of exactly the longest length is still a waiting call, and so is one whose nonce the network did not give.
  write({ [KEY]: waiting({ detail: "9".repeat(80), nonce: null }) });
  assert.equal(pendingSend(KEY)?.nonce, null);
});

test("storage that holds something else entirely reads as nothing waiting, and does not throw", async () => {
  const { pendingSend } = await page();
  for (const raw of ["{not json", "[]", "null", '"text"', "7"]) {
    stored.set(STORAGE_KEY, raw);
    assert.equal(pendingSend(KEY), null, raw);
  }
});

test("at most 50 steps are remembered: the oldest goes first", async () => {
  const { rememberPending, pendingSend } = await page();
  for (let n = 0; n < 51; n += 1)
    rememberPending(`step-${n}`, waiting({ at: 1_700_000_000 + n }));
  assert.equal(Object.keys(inStorage()).length, 50);
  assert.equal(pendingSend("step-0"), null);
  assert.equal(pendingSend("step-1")?.at, 1_700_000_001);
  assert.equal(pendingSend("step-50")?.at, 1_700_000_050);
});

test("two pages of the site share one list: what one forgets is gone in the other, and what one remembers the other sees", async () => {
  const a = await page();
  const b = await page();
  const first = waiting();
  const second = waiting({ hash: `0x${"8".repeat(64)}`, at: 1_700_000_900 });

  // Page A's Back timed out and is remembered. Page B looks it up, finds it landed and forgets it.
  a.rememberPending(KEY, first);
  assert.deepEqual(b.pendingSend(KEY), first);
  b.forgetPending(KEY);
  assert.equal(a.pendingSend(KEY), null);

  // The person backs again in page B and that call is waiting: page A sees that one, not its own old one.
  b.rememberPending(KEY, second);
  assert.deepEqual(a.pendingSend(KEY), second);

  // Page A still holds the old hash from before. Forgetting "the call I looked up" does not erase page B's newer one.
  a.forgetPending(KEY, first.hash);
  assert.deepEqual(b.pendingSend(KEY), second);
  assert.deepEqual(inStorage()[KEY], second);
  a.forgetPending(KEY, second.hash);
  assert.equal(b.pendingSend(KEY), null);
  assert.equal(stored.has(STORAGE_KEY), false);
});

test("with storage off the page still remembers the step, and writes it down once storage takes a write again", async () => {
  write({ before: waiting({ at: 1 }) });
  const { rememberPending, pendingSend, forgetPending } = await page();
  blocked = true;
  rememberPending(KEY, waiting());
  assert.deepEqual(pendingSend(KEY), waiting());
  // What storage held before is still known to the page.
  assert.equal(pendingSend("before")?.at, 1);
  assert.equal(inStorage()[KEY], undefined);
  forgetPending("before");
  assert.equal(pendingSend("before"), null);

  blocked = false;
  rememberPending("later", waiting({ at: 2 }));
  assert.deepEqual(Object.keys(inStorage()).sort(), [KEY, "later"].sort());
  // Storage is the truth again: another page's change is seen here.
  write({});
  assert.equal(pendingSend(KEY), null);
});
