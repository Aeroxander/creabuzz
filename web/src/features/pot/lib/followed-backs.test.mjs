// What people you follow back: the wallet each links now, the lines on Home and on a project's row. Run with:
// node --experimental-strip-types --test src/features/pot/lib/followed-backs.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { parseNumbers } from "@creaton/core/pot/record/numbers.ts";

import {
  backedByLine,
  backsLead,
  FOLLOWED_PARTIAL,
  followedBacks,
  followedNote,
  followedToAsk,
  homeOrder,
  MOST_FOLLOWED,
  walletsFilter,
  walletsOf,
} from "./followed-backs.ts";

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
const NOW = EXAMPLE.builtAt + 60;
const DAY = 24 * 60 * 60;

/** In the example's holders with backer Shares: the most, then the second most. */
const BIG = "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc";
const SMALL = "0x90f79bf6eb2c4f870365e785982e1f101e93b906";
/** In the holders with backer Shares, and one of the project's own (a Team grant). */
const TEAM = "0x15d34aaf54267db7d7c367839aaf71a00a2c6a65";
/** Not listed. */
const NOBODY = "0x9965507d1a55bcc2695c58ba16fb37d819b0a4dc";

const JO = "a1".repeat(32);
const SAM = "a2".repeat(32);
const KIM = "a3".repeat(32);
const FOUNDER_KEY = "e1".repeat(32);
const COORD = `37001:${FOUNDER_KEY}:tide`;

let seq = 0;
/** A signed record read by the production parser: the example, changed by `patch`. */
const record = (patch = () => {}) => {
  const content = structuredClone(EXAMPLE);
  patch(content);
  seq += 1;
  const numbers = parseNumbers(
    {
      id: seq.toString(16).padStart(64, "0"),
      pubkey: SERVER,
      kind: 39009,
      created_at: 1_000,
      tags: [["d", content.key]],
      content: JSON.stringify(content),
    },
    SERVER,
  );
  assert.ok(numbers && !numbers.removed, "the fixture record reads");
  return numbers;
};

/** A person's wallet link (kind 37017), as the app publishes it. */
const link = (pubkey, address, at, revoked = false) => {
  seq += 1;
  return {
    id: seq.toString(16).padStart(64, "0"),
    kind: 37017,
    pubkey,
    created_at: at,
    tags: [
      ["d", address],
      ["address", address],
    ],
    content: JSON.stringify({ v: 1, address, ...(revoked ? { revoked } : {}) }),
  };
};

test("only the people you follow are asked about, never you, and at most MOST_FOLLOWED of them", () => {
  assert.deepEqual(followedToAsk([JO, SAM, JO, "me"], "me"), {
    people: [JO, SAM],
    cut: false,
  });
  const many = Array.from({ length: MOST_FOLLOWED + 1 }, (_, i) =>
    i.toString(16).padStart(64, "0"),
  );
  const asked = followedToAsk(many, null);
  assert.equal(asked.people.length, MOST_FOLLOWED);
  assert.equal(asked.cut, true);
  const filter = walletsFilter([JO, SAM]);
  assert.deepEqual(filter.kinds, [37017]);
  assert.deepEqual(filter.authors, [JO, SAM]);
});

test("a person's newest link is their wallet; a withdrawn link drops them, and an older live one never comes back", () => {
  const events = [
    link(JO, BIG, 100),
    // Sam linked a wallet, then withdrew a newer one: Sam is nobody's backer now.
    link(SAM, SMALL, 100),
    link(SAM, NOBODY, 200, true),
    // Kim is not asked about: whatever Kim links is ignored.
    link(KIM, TEAM, 100),
  ];
  const wallets = walletsOf(events, [JO, SAM]);
  assert.deepEqual([...wallets.walletByPerson], [[JO, BIG]]);
  assert.equal(wallets.whole, true);
  // The person-to-wallet map feeds the lines: the withdrawn person is never named.
  const { byProject } = followedBacks(
    new Map([[COORD, record()]]),
    wallets.walletByPerson,
    NOW,
  );
  assert.deepEqual(byProject.get(COORD), [JO]);
});

test("an answer that fills its limit is not taken as whole", () => {
  const people = [JO];
  const full = Array.from({ length: walletsFilter(people).limit }, (_, i) =>
    link(JO, BIG, 100 + i),
  );
  assert.equal(walletsOf(full, people).whole, false);
});

test("the people you follow who hold backer Shares, the biggest holding first; the project's own people and its founder are not news", () => {
  const walletByPerson = new Map([
    [SAM, SMALL],
    [JO, BIG],
    [KIM, TEAM],
    [FOUNDER_KEY, NOBODY],
  ]);
  const out = followedBacks(new Map([[COORD, record()]]), walletByPerson, NOW);
  assert.deepEqual(out.byProject.get(COORD), [JO, SAM]);
  assert.equal(out.cut, false);
  // The founder by key, even with a wallet the record lists with backer Shares.
  const founder = followedBacks(
    new Map([[COORD, record()]]),
    new Map([[FOUNDER_KEY, BIG]]),
    NOW,
  );
  assert.equal(founder.byProject.has(COORD), false);
});

test("an uncertain record gives no line: a cut holder list says so, a record older than a day says nothing", () => {
  const walletByPerson = new Map([[JO, BIG]]);
  const cut = followedBacks(
    new Map([
      [
        COORD,
        record((c) => {
          c.truncated = true;
        }),
      ],
    ]),
    walletByPerson,
    NOW,
  );
  assert.equal(cut.byProject.size, 0);
  assert.equal(cut.cut, true);
  const stale = followedBacks(
    new Map([[COORD, record()]]),
    walletByPerson,
    NOW + 2 * DAY,
  );
  assert.equal(stale.byProject.size, 0);
  // Someone holding no Shares is not a backer.
  const none = followedBacks(
    new Map([[COORD, record()]]),
    new Map([[JO, NOBODY]]),
    NOW,
  );
  assert.equal(none.byProject.size, 0);
});

test("a row's line names two, then says how many others", () => {
  assert.equal(backedByLine([], 0), null);
  assert.equal(backedByLine(["Jo"], 1), "Backed by Jo, who you follow");
  assert.equal(
    backedByLine(["Jo", "Sam"], 2),
    "Backed by Jo and Sam, who you follow",
  );
  assert.equal(
    backedByLine(["Jo", "Sam"], 3),
    "Backed by Jo and 2 others you follow",
  );
  assert.equal(backedByLine(["Jo"], 2), "Backed by Jo and 1 other you follow");
  // Nobody with a name to show: a count, never a key.
  assert.equal(backedByLine([], 1), "Backed by 1 person you follow");
  assert.equal(backedByLine([], 4), "Backed by 4 people you follow");
});

test("Home's words before the project's name, in the present", () => {
  assert.equal(backsLead([], 0), null);
  assert.equal(backsLead(["Jo"], 1), "Jo backs");
  assert.equal(backsLead(["Jo", "Sam"], 2), "Jo and Sam back");
  assert.equal(backsLead(["Jo", "Sam"], 3), "Jo and 2 others you follow back");
  assert.equal(backsLead([], 1), "1 person you follow backs");
  assert.equal(backsLead([], 3), "3 people you follow back");
});

test("Home lists the projects most people you follow back first, and never flickers", () => {
  const order = homeOrder(
    new Map([
      ["b", [JO]],
      ["a", [SAM]],
      ["c", [JO, SAM]],
    ]),
  );
  assert.deepEqual(order, ["c", "a", "b"]);
});

test("a line that may be missing is said once, for each reason; nothing when every read was whole", () => {
  const whole = {
    followedCut: false,
    walletsWhole: true,
    recordsCut: false,
    recordsFailed: 0,
    recordsUnsure: 0,
    holdersCut: false,
  };
  assert.equal(followedNote(whole), null);
  for (const change of [
    { followedCut: true },
    { walletsWhole: false },
    { recordsCut: true },
    { recordsFailed: 1 },
    { recordsUnsure: 1 },
    { holdersCut: true },
  ])
    assert.equal(followedNote({ ...whole, ...change }), FOLLOWED_PARTIAL);
});
