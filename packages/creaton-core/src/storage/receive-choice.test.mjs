// Which operators a file is pushed to, and how their answers are read.
// Run with: node --experimental-strip-types --test src/storage/receive-choice.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { signAnnouncement, parseAnnouncement } from "./receive-announcement.ts";
import {
  chooseReceivers,
  classifyReceiveStatus,
  MAX_RETRY_AFTER_MS,
  parseReceivePath,
  receiveAddress,
  receivePath,
  retryAfterMs,
  SPARE_TARGETS,
} from "./receive-choice.ts";

const ZERO = `0x${"0".repeat(40)}`;
const NETWORK = `0x${"ab".repeat(20)}`;
const NOW = 1_800_000_000;
const FILE = `0x${"11".repeat(32)}`;
const keyOf = (n) =>
  Uint8Array.from({ length: 32 }, (_, i) => (i === 31 ? n : 0));
const announce = (n, patch = {}) =>
  parseAnnouncement(
    signAnnouncement(
      {
        network: NETWORK,
        chain: 31337,
        url: `https://op${n}.example.org`,
        maxBytes: 1_000_000,
        issued: NOW - 10,
        expires: NOW + 1000,
        ...patch,
      },
      keyOf(n),
    ),
  ).value;
const ops = (n) => Array.from({ length: n }, (_, i) => announce(i + 1));
const stakedAll = (list) => new Set(list.map((a) => a.operator));
/** A deal with `seats` seats of which `held` (operator addresses) are taken. */
function deal({
  held = [],
  seats = 3,
  size = 5000,
  closed = false,
  stopped = false,
  first = 10,
  periods = 30,
  id = 4n,
} = {}) {
  return {
    id,
    stopped,
    deal: { file: FILE, size, closed, first, periods, replicas: seats },
    seats: Array.from({ length: seats }, (_, i) => ({
      operator: held[i] ?? ZERO,
      next: 0,
      needs: 0n,
    })),
  };
}
const choose = (over = {}) => {
  const announcements = over.announcements ?? ops(6);
  return chooseReceivers({
    announcements,
    staked: over.staked ?? stakedAll(announcements),
    deal: over.deal ?? deal(),
    periodNow: over.periodNow ?? 12,
  });
};

test("a deal with free seats is pushed to the free seats plus a spare, from the operators that announced", () => {
  const choice = choose();
  assert.equal(choice.wanted, 3);
  assert.equal(choice.targets.length, 3 + SPARE_TARGETS);
  assert.equal(choice.note, null);
  for (const t of choice.targets)
    assert.match(t.url, /^https:\/\/op\d\.example\.org$/);
  assert.equal(
    new Set(choice.targets.map((t) => t.operator)).size,
    choice.targets.length,
  );
});

test("an operator that already holds a seat on the deal is not sent the file", () => {
  const list = ops(3);
  const held = deal({ held: [list[0].operator, list[1].operator] });
  const chosen = choose({ announcements: list, deal: held }).targets.map(
    (t) => t.operator,
  );
  // two of three seats are taken, so only the third operator is left to send to
  assert.deepEqual(chosen, [list[2].operator]);
  // capital letters do not hide a held seat
  const upper = deal({
    held: [
      list[0].operator.toUpperCase().replace("0X", "0x"),
      list[1].operator,
    ],
  });
  assert.deepEqual(
    choose({ announcements: list, deal: upper }).targets.map((t) => t.operator),
    [list[2].operator],
  );
});

test("with no free seat nothing is pushed", () => {
  const list = ops(6);
  const choice = choose({
    announcements: list,
    deal: deal({ seats: 2, held: [list[0].operator, list[1].operator] }),
  });
  assert.deepEqual(choice.targets, []);
  assert.equal(choice.wanted, 0);
  assert.match(choice.note, /already taken/);
});

test("a deal that is over, closed or stopped gets nothing", () => {
  assert.match(choose({ deal: deal({ closed: true }) }).note, /over/);
  assert.match(choose({ deal: deal({ stopped: true }) }).note, /over/);
  assert.match(
    choose({ deal: deal({ first: 10, periods: 30 }), periodNow: 40 }).note,
    /over/,
  );
  assert.equal(
    choose({ deal: deal({ first: 10, periods: 30 }), periodNow: 39 }).targets
      .length > 0,
    true,
  );
  assert.deepEqual(choose({ deal: deal({ closed: true }) }).targets, []);
});

test("an operator the chain does not show with stake is never chosen, and no chain read means no push", () => {
  const list = ops(6);
  const some = new Set([list[2].operator, list[4].operator]);
  const choice = choose({ announcements: list, staked: some });
  assert.deepEqual(
    choice.targets.map((t) => t.operator).sort(),
    [...some].sort(),
  );
  assert.match(choice.note, /fewer servers/);
  const none = choose({ announcements: list, staked: new Set() });
  assert.deepEqual(none.targets, []);
  assert.match(none.note, /no server/);
});

test("a server too small for the file is left out, one exactly big enough is kept", () => {
  const list = [
    announce(1, { maxBytes: 4999 }),
    announce(2, { maxBytes: 5000 }),
    announce(3, { maxBytes: 9_000_000 }),
  ];
  const choice = choose({
    announcements: list,
    deal: deal({ size: 5000, seats: 1 }),
  });
  assert.deepEqual(
    choice.targets.map((t) => t.operator).sort(),
    [list[1].operator, list[2].operator].sort(),
  );
});

test("the order depends on the file: the same on every screen, different for different files", () => {
  const list = ops(8);
  const a = choose({ announcements: list, deal: deal({ seats: 1 }) });
  const b = choose({
    announcements: [...list].reverse(),
    deal: deal({ seats: 1 }),
  });
  assert.deepEqual(a.targets, b.targets);
  const other = {
    ...deal({ seats: 1 }),
    deal: { ...deal().deal, file: `0x${"22".repeat(32)}`, replicas: 1 },
  };
  const orders = new Set();
  for (let n = 1; n <= 12; n += 1) {
    const file = `0x${n.toString(16).padStart(2, "0").repeat(32)}`;
    orders.add(
      choose({
        announcements: list,
        deal: { ...other, deal: { ...other.deal, file } },
      }).targets[0].operator,
    );
  }
  assert.ok(
    orders.size > 1,
    "different files should start with different operators",
  );
});

test("never more targets than the seats of the biggest deal plus the spare, whatever the list", () => {
  const list = ops(30);
  const choice = choose({ announcements: list, deal: deal({ seats: 8 }) });
  assert.equal(choice.wanted, 8);
  assert.equal(choice.targets.length, 8 + SPARE_TARGETS);
  assert.equal(
    choose({ announcements: list, deal: deal({ seats: 1 }) }).targets.length,
    1 + SPARE_TARGETS,
  );
});

test("two operators announcing one address are one server: the best ranked keeps it, and the spare is another server", () => {
  const same = [
    announce(1, { url: "https://shared.example.org" }),
    announce(2, { url: "https://shared.example.org" }),
    announce(3),
    announce(4),
  ];
  const choice = choose({
    announcements: same,
    deal: deal({ seats: 2 }),
  });
  const urls = choice.targets.map((t) => t.url);
  assert.equal(new Set(urls).size, urls.length, "no address twice");
  assert.equal(
    urls.filter((u) => u === "https://shared.example.org").length,
    1,
  );
  // 3 distinct servers exist for 2 seats plus the spare
  assert.equal(urls.length, 3);
  // only the one address: one target, and a note that copies are short
  const only = choose({
    announcements: [
      announce(1, { url: "https://shared.example.org" }),
      announce(2, { url: "https://shared.example.org" }),
    ],
    deal: deal({ seats: 2 }),
  });
  assert.equal(only.targets.length, 1);
  assert.match(only.note, /fewer servers/);
});

test("fewer servers than free seats says so", () => {
  const choice = choose({ announcements: ops(2) });
  assert.equal(choice.targets.length, 2);
  assert.match(choice.note, /fewer servers/);
});

test("the address of a file on a server names the deal and the file", () => {
  assert.equal(receivePath(7n, FILE), `/deals/7/${"11".repeat(32)}`);
  assert.equal(
    receivePath(0n, FILE.toUpperCase().replace("0X", "0x")),
    `/deals/0/${"11".repeat(32)}`,
  );
  assert.equal(
    receiveAddress(
      { operator: ZERO, url: "https://a.example.org/r" },
      12n,
      FILE,
    ),
    `https://a.example.org/r/deals/12/${"11".repeat(32)}`,
  );
  assert.throws(() => receivePath(-1n, FILE), /names a deal/);
  assert.throws(() => receivePath(1n, "0x12"), /names a deal/);
  assert.throws(() => receivePath(1n, `${"g".repeat(64)}`), /names a deal/);
});

test("a path is read back only in exactly that form", () => {
  assert.deepEqual(parseReceivePath(receivePath(15n, FILE)), {
    dealId: 15n,
    file: "11".repeat(32),
  });
  for (const bad of [
    "",
    "/",
    `/deals/01/${"11".repeat(32)}`,
    `/deals/-1/${"11".repeat(32)}`,
    `/deals/1/${"1".repeat(63)}`,
    `/deals/1/${"11".repeat(32)}/`,
    `/deals/1/${"11".repeat(32)}?x=1`,
    `/deals/1/${"AA".repeat(32)}`,
    `/x/deals/1/${"11".repeat(32)}`,
    `/deals/${"9".repeat(40)}/${"11".repeat(32)}`,
    `/deals/1//${"11".repeat(32)}`,
  ])
    assert.equal(parseReceivePath(bad), null, bad);
});

test("answers: 2xx is kept, busy and passing trouble are tried again, the rest are final", () => {
  for (const s of [200, 201, 204])
    assert.deepEqual(classifyReceiveStatus(s), { kind: "stored" });
  for (const s of [408, 425, 429, 500, 502, 503, 504])
    assert.equal(classifyReceiveStatus(s).kind, "retry", String(s));
  for (const s of [301, 400, 401, 403, 404, 409, 411, 413, 415, 501, 505])
    assert.equal(classifyReceiveStatus(s).kind, "refused", String(s));
  assert.match(classifyReceiveStatus(409).reason, /no seat/);
  assert.match(classifyReceiveStatus(404).reason, /does not know the deal/);
  assert.match(classifyReceiveStatus(413).reason, /too big/);
  assert.match(classifyReceiveStatus(418).reason, /418/);
});

test("an operator's try-again time is believed in seconds, up to a minute", () => {
  assert.equal(classifyReceiveStatus(429, "3").afterMs, 3000);
  assert.equal(classifyReceiveStatus(503, " 10 ").afterMs, 10_000);
  assert.equal(retryAfterMs("100000"), MAX_RETRY_AFTER_MS);
  for (const odd of [
    "Wed, 21 Oct 2026 07:28:00 GMT",
    "-5",
    "1.5",
    "",
    "1e3",
    "9999999",
    null,
    undefined,
  ])
    assert.equal(retryAfterMs(odd), undefined, String(odd));
  assert.equal(classifyReceiveStatus(429).afterMs, undefined);
  // a server with no room says so, and is not asked again
  const full = classifyReceiveStatus(507);
  assert.equal(full.kind, "refused");
  assert.match(full.reason, /no room/);
});
