// The announcement of a server that receives files: signed by the operator, short-lived, read fail-closed.
// Run with: node --experimental-strip-types --test src/storage/receive-announcement.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { KIND_BLOSSOM_SERVER_LIST } from "../kinds.ts";
import { addressOfKey } from "./node-tx.ts";
import {
  ANNOUNCEMENT_VERSION,
  announcementMessage,
  announcementTextsFromEvents,
  announcementUsable,
  checkReceiveUrl,
  CLOCK_SKEW,
  MAX_ANNOUNCE_LIFETIME,
  MAX_ANNOUNCEMENT_BYTES,
  MAX_ANNOUNCEMENTS,
  needsRenewal,
  parseAnnouncement,
  RECEIVER_EVENT_KIND,
  RECEIVER_TAG,
  RECEIVER_TOPIC,
  readAnnouncements,
  receiverEventFilter,
  receiverEventTemplate,
  signAnnouncement,
} from "./receive-announcement.ts";

const keyOf = (n) =>
  Uint8Array.from({ length: 32 }, (_, i) => (i === 31 ? n : 0));
const KEY = keyOf(7);
const OPERATOR = addressOfKey(KEY);
const NETWORK = `0x${"ab".repeat(20)}`;
const NOW = 1_800_000_000;
const FIELDS = {
  network: NETWORK,
  chain: 31337,
  url: "https://ops.example.org/receive",
  maxBytes: 500_000_000,
  issued: NOW - 100,
  expires: NOW + 86_400,
};
const READER = { network: NETWORK, chain: 31337, now: NOW };
const signed = (patch = {}, key = KEY, rules) =>
  signAnnouncement({ ...FIELDS, ...patch }, key, rules);
/** A document with some parts changed after signing. */
const tampered = (patch) =>
  JSON.stringify({ ...JSON.parse(signed()), ...patch });
const refusal = (text, rules) => {
  const result = parseAnnouncement(text, rules);
  assert.equal(result.ok, false, `expected a refusal of ${text}`);
  return result.reason;
};

test("a signed announcement is read back as it was made, for the operator that signed it", () => {
  const result = parseAnnouncement(signed());
  assert.equal(result.ok, true);
  assert.deepEqual(
    { ...result.value, signature: undefined },
    { ...FIELDS, operator: OPERATOR, signature: undefined },
  );
  assert.match(result.value.signature, /^0x[0-9a-f]{130}$/);
  assert.equal(JSON.parse(signed()).v, ANNOUNCEMENT_VERSION);
});

test("a signature by another key is refused, whatever operator the document names", () => {
  const other = JSON.parse(signed({}, keyOf(8)));
  assert.match(
    refusal(JSON.stringify({ ...other, operator: OPERATOR })),
    /not the operator's/,
  );
});

test("changing any signed part after signing is refused", () => {
  for (const patch of [
    { url: "https://elsewhere.example.org/receive" },
    { maxBytes: 1 },
    { issued: NOW - 200 },
    { expires: NOW + 86_000 },
    { chain: 1 },
    { network: `0x${"cd".repeat(20)}` },
  ])
    assert.match(
      refusal(tampered(patch)),
      /not the operator's/,
      JSON.stringify(patch),
    );
});

test("an address's capital letters change nothing, and the result is lowercase", () => {
  const doc = JSON.parse(signed());
  const mixed = {
    ...doc,
    operator: doc.operator
      .replace(/[a-f]/g, (c) => c.toUpperCase())
      .replace("0X", "0x"),
  };
  const result = parseAnnouncement(JSON.stringify(mixed));
  assert.equal(result.ok, true);
  assert.equal(result.value.operator, OPERATOR);
});

test("a document that is not exactly the format is refused", () => {
  const doc = JSON.parse(signed());
  const withoutKey = (k) =>
    Object.fromEntries(Object.entries(doc).filter(([name]) => name !== k));
  assert.match(refusal(JSON.stringify({ ...doc, extra: 1 })), /exactly/);
  assert.match(refusal(JSON.stringify(withoutKey("url"))), /exactly/);
  assert.match(refusal(JSON.stringify({ ...doc, v: 2 })), /another version/);
  assert.match(refusal(JSON.stringify({ ...doc, v: "1" })), /another version/);
  assert.match(refusal("not json"), /not readable/);
  assert.match(refusal("[]"), /not a document/);
  assert.match(refusal("null"), /not a document/);
  assert.match(refusal(42), /not text/);
  assert.match(refusal(undefined), /not text/);
  assert.match(
    refusal(JSON.stringify({ ...doc, operator: "0x12" })),
    /not an address/,
  );
  assert.match(
    refusal(JSON.stringify({ ...doc, network: 5 })),
    /not an address/,
  );
  assert.match(
    refusal(JSON.stringify({ ...doc, signature: "0x12" })),
    /not a signature/,
  );
  assert.match(
    refusal(JSON.stringify({ ...doc, signature: `0x${"0".repeat(130)}` })),
    /cannot be read|not the operator's/,
  );
});

test("numbers must be whole and in range", () => {
  const doc = JSON.parse(signed());
  for (const [k, v, why] of [
    ["chain", 0, /chain/],
    ["chain", 1.5, /chain/],
    ["chain", "1", /chain/],
    ["maxBytes", 0, /largest file/],
    ["maxBytes", 2 ** 40 + 1, /largest file/],
    ["maxBytes", -1, /largest file/],
    ["issued", "now", /time/],
    ["expires", "never", /time/],
    ["issued", 0.5, /time/],
  ])
    assert.match(refusal(JSON.stringify({ ...doc, [k]: v })), why, `${k}=${v}`);
});

test("a document longer than the limit is not even parsed", () => {
  const big = JSON.stringify({
    ...JSON.parse(signed()),
    pad: "x".repeat(MAX_ANNOUNCEMENT_BYTES),
  });
  assert.match(refusal(big), /too long/);
  // multi-byte text counts in bytes, not letters
  assert.match(
    refusal(`"${"é".repeat(MAX_ANNOUNCEMENT_BYTES / 2 + 1)}"`),
    /too long/,
  );
});

test("an announcement must end after it starts and last no more than a week", () => {
  assert.throws(() => signed({ expires: FIELDS.issued }), /ends before/);
  assert.throws(() => signed({ expires: FIELDS.issued - 1 }), /ends before/);
  const week = signed({ expires: FIELDS.issued + MAX_ANNOUNCE_LIFETIME });
  assert.equal(parseAnnouncement(week).ok, true);
  assert.throws(
    () => signed({ expires: FIELDS.issued + MAX_ANNOUNCE_LIFETIME + 1 }),
    /longer than a week/,
  );
});

test("which addresses a server may be announced at", () => {
  const bad = [
    ["http://ops.example.org/receive", /not https/],
    ["ftp://ops.example.org/receive", /not https/],
    ["https://user:pw@ops.example.org/receive", /login/],
    ["https://ops.example.org/receive?x=1", /query/],
    ["https://ops.example.org/receive#a", /query or a fragment/],
    ["https://192.168.1.5/receive", /number/],
    ["https://10.0.0.1", /number/],
    ["https://2130706433/receive", /this machine/],
    ["https://0x7f000001/receive", /this machine|number/],
    ["https://[2001:db8::1]/receive", /number/],
    ["https://[::1]/receive", /this machine/],
    ["https://localhost/receive", /this machine/],
    ["http://127.0.0.1:8080/receive", /this machine/],
    ["https://printer.local/receive", /somewhere local/],
    ["https://intranet/receive", /somewhere local/],
    ["https://box.internal/receive", /somewhere local/],
    ["https://box.intranet/receive", /somewhere local/],
    ["https://nas.home.arpa/receive", /somewhere local/],
    ["https://box.test/receive", /somewhere local/],
    // a trailing dot is the same name, so it gets no way round the checks above
    ["https://localhost./receive", /ends in a dot/],
    ["https://foo.localhost./receive", /ends in a dot/],
    ["https://printer.local./receive", /ends in a dot/],
    ["https://metadata.google.internal./receive", /ends in a dot/],
    ["https://router.lan./receive", /ends in a dot/],
    ["https://intranet./receive", /ends in a dot/],
    ["https://ops.example.org./receive", /ends in a dot/],
    ["https://10.0.0.1./receive", /number|this machine/],
    ["https://ops.example.org//x", /odd path/],
    ["not an address", /not an address/],
    ["", /missing/],
    [`https://ops.example.org/${"a".repeat(200)}`, /too long/],
    [5, /missing/],
  ];
  for (const [url, why] of bad) {
    const result = checkReceiveUrl(url);
    assert.equal(result.ok, false, String(url));
    assert.match(result.reason, why, String(url));
  }
  assert.deepEqual(checkReceiveUrl("https://ops.example.org:8443/receive/"), {
    ok: true,
    value: "https://ops.example.org:8443/receive",
  });
  // dot segments are resolved by the address parser, so a signed one would not be in its plain form
  assert.deepEqual(checkReceiveUrl("https://ops.example.org/a/../b"), {
    ok: true,
    value: "https://ops.example.org/b",
  });
  assert.deepEqual(checkReceiveUrl("https://OPS.example.org"), {
    ok: true,
    value: "https://ops.example.org",
  });
});

test("this machine is an address only when the build says so", () => {
  const rules = { allowLoopback: true };
  assert.deepEqual(checkReceiveUrl("http://127.0.0.1:4100", rules), {
    ok: true,
    value: "http://127.0.0.1:4100",
  });
  assert.deepEqual(checkReceiveUrl("http://localhost:4100/r", rules), {
    ok: true,
    value: "http://localhost:4100/r",
  });
  assert.equal(checkReceiveUrl("https://localhost:4100", rules).ok, true);
  // allowing this machine does not allow its other spelling
  assert.equal(checkReceiveUrl("http://localhost.:4100", rules).ok, false);
  // still not a network address
  assert.equal(checkReceiveUrl("http://192.168.1.5", rules).ok, false);
  assert.equal(checkReceiveUrl("http://ops.example.org", rules).ok, false);
  const text = signed({ url: "http://127.0.0.1:4100" }, KEY, rules);
  assert.equal(parseAnnouncement(text, rules).ok, true);
  assert.match(refusal(text), /this machine/);
});

test("an address that is not in its plain form is refused even when its signature is right", () => {
  // signed by hand with a trailing slash the maker would have removed
  const doc = JSON.parse(signed());
  assert.match(
    refusal(JSON.stringify({ ...doc, url: `${doc.url}/` })),
    /plain form/,
  );
});

test("the signed text names every part and is the same however the document is spaced", () => {
  const lines = announcementMessage(OPERATOR, FIELDS).split("\n");
  assert.equal(lines.length, 8);
  assert.match(lines[0], /^Creaton storage server announcement 1$/);
  assert.match(announcementMessage(OPERATOR, FIELDS), new RegExp(FIELDS.url));
  assert.equal(
    parseAnnouncement(JSON.stringify(JSON.parse(signed()), null, 4)).ok,
    true,
  );
});

test("an announcement counts only for its network and chain, inside its time", () => {
  const a = parseAnnouncement(signed()).value;
  assert.equal(announcementUsable(a, READER), null);
  assert.match(
    announcementUsable(a, { ...READER, network: `0x${"cd".repeat(20)}` }),
    /another network/,
  );
  assert.equal(
    announcementUsable(a, {
      ...READER,
      network: NETWORK.toUpperCase().replace("0X", "0x"),
    }),
    null,
  );
  assert.match(announcementUsable(a, { ...READER, chain: 1 }), /another chain/);
  assert.match(announcementUsable(a, { ...READER, now: a.expires }), /ended/);
  assert.match(
    announcementUsable(a, { ...READER, now: a.expires + 5000 }),
    /ended/,
  );
  assert.equal(announcementUsable(a, { ...READER, now: a.expires - 1 }), null);
  const later = parseAnnouncement(
    signed({ issued: NOW + CLOCK_SKEW + 1, expires: NOW + 5000 }),
  ).value;
  assert.match(announcementUsable(later, READER), /not started/);
  const soon = parseAnnouncement(
    signed({ issued: NOW + CLOCK_SKEW, expires: NOW + 5000 }),
  ).value;
  assert.equal(announcementUsable(soon, READER), null);
});

test("an operator renews when a quarter of the life or less is left", () => {
  const a = parseAnnouncement(
    signed({ issued: NOW, expires: NOW + 86_400 }),
  ).value;
  assert.equal(needsRenewal(a, NOW), false);
  assert.equal(needsRenewal(a, NOW + 86_400 - 21_600), false);
  assert.equal(needsRenewal(a, NOW + 86_400 - 21_599), true);
  assert.equal(needsRenewal(a, NOW + 90_000), true);
});

test("the event that carries an announcement, and the filter that finds it", () => {
  const text = signed();
  const template = receiverEventTemplate(text, NOW);
  assert.equal(template.kind, KIND_BLOSSOM_SERVER_LIST);
  assert.equal(RECEIVER_EVENT_KIND, 10063);
  assert.equal(template.created_at, NOW);
  assert.deepEqual(template.tags, [
    ["t", RECEIVER_TOPIC],
    [RECEIVER_TAG, text],
  ]);
  assert.deepEqual(announcementTextsFromEvents([template]), [text]);
  assert.deepEqual(receiverEventFilter(), {
    kinds: [10063],
    "#t": [RECEIVER_TOPIC],
    limit: MAX_ANNOUNCEMENTS,
  });
  assert.equal(receiverEventFilter(5).limit, 5);
  assert.equal(receiverEventFilter(10_000).limit, MAX_ANNOUNCEMENTS);
  assert.equal(receiverEventFilter(0).limit, 1);
});

test("events that are not announcements, or that are doubtful, give no text", () => {
  const text = signed();
  const good = receiverEventTemplate(text, NOW);
  const events = [
    null,
    "x",
    42,
    { kind: 1, tags: good.tags },
    { kind: 10063, tags: [[RECEIVER_TAG, text]] },
    {
      kind: 10063,
      tags: [
        ["t", "other"],
        [RECEIVER_TAG, text],
      ],
    },
    { kind: 10063, tags: [["t", RECEIVER_TOPIC]] },
    {
      kind: 10063,
      tags: [
        ["t", RECEIVER_TOPIC],
        [RECEIVER_TAG, text],
        [RECEIVER_TAG, text],
      ],
    },
    {
      kind: 10063,
      tags: [
        ["t", RECEIVER_TOPIC],
        [RECEIVER_TAG, 5],
      ],
    },
    { kind: 10063, tags: "no" },
    { kind: 10063 },
    good,
  ];
  assert.deepEqual(announcementTextsFromEvents(events), [text]);
});

test("a long list of events is cut at the limit", () => {
  const good = receiverEventTemplate(signed(), NOW);
  assert.equal(
    announcementTextsFromEvents(Array(MAX_ANNOUNCEMENTS + 50).fill(good))
      .length,
    MAX_ANNOUNCEMENTS,
  );
});

test("reading a list keeps what counts, one per operator with the newest start, and says why the rest were left out", () => {
  const older = signed({
    issued: NOW - 500,
    url: "https://old.example.org/receive",
  });
  const newer = signed({
    issued: NOW - 100,
    url: "https://new.example.org/receive",
  });
  const second = signed({}, keyOf(9));
  const expired = signed({ issued: NOW - 5000, expires: NOW - 10 }, keyOf(10));
  const elsewhere = signed({ network: `0x${"cd".repeat(20)}` }, keyOf(11));
  const read = readAnnouncements(
    [
      older,
      "junk",
      newer,
      second,
      expired,
      elsewhere,
      tampered({ maxBytes: 3 }),
      older,
    ],
    READER,
  );
  assert.deepEqual(
    read.usable.map((a) => a.operator),
    [OPERATOR, addressOfKey(keyOf(9))],
  );
  assert.equal(read.usable[0].url, "https://new.example.org/receive");
  assert.equal(read.dropped.length, 4);
  assert.ok(read.dropped.some((d) => /ended/.test(d)));
  assert.ok(read.dropped.some((d) => /another network/.test(d)));
  assert.ok(read.dropped.some((d) => /not readable/.test(d)));
  assert.ok(read.dropped.some((d) => /not the operator's/.test(d)));
});

test("a reader looks at no more than the limit", () => {
  const texts = Array(MAX_ANNOUNCEMENTS + 30).fill("junk");
  assert.equal(
    readAnnouncements(texts, READER).dropped.length,
    MAX_ANNOUNCEMENTS,
  );
});

test("an announcement cannot be made for an address a reader would refuse", () => {
  assert.throws(() => signed({ url: "http://ops.example.org" }), /not https/);
});
