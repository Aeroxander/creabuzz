// The money a project row shows, from the server's signed record of its pot. Run with:
// node --experimental-strip-types --test src/features/pot/lib/money-facts-view.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { timeText } from "@creaton/core/pot/record/numbers.ts";
import {
  chainKeyOf,
  projectIdOf,
} from "@creaton/core/launchpad/project-chain.ts";

import {
  BACKED_FAILED,
  BACKED_PARTIAL,
  backedGap,
  listMoney,
  moneyFactsLine,
  recordsByProject,
} from "./money-facts-view.ts";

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
const STRANGER = "e3".repeat(32);
const FOUNDER_KEY = "e1".repeat(32);
const NOW = EXAMPLE.builtAt + 60;
const DAY = 24 * 60 * 60;

const project = (id, name = id) => {
  const coordinate = `37001:${FOUNDER_KEY}:${id}`;
  return {
    id,
    author: FOUNDER_KEY,
    name,
    coordinate,
    chainKey: chainKeyOf(EXAMPLE.founder, projectIdOf(coordinate)),
  };
};

let seq = 0;
/** A record of `p`'s pot signed by `by`: the example, moved to that project, then changed by `patch`. */
const record = (p, patch = () => {}, by = SERVER) => {
  const content = structuredClone(EXAMPLE);
  content.projectId = projectIdOf(p.coordinate);
  content.key = p.chainKey;
  patch(content);
  seq += 1;
  return {
    id: seq.toString(16).padStart(64, "0"),
    pubkey: by,
    kind: 39009,
    created_at: 1_000 + seq,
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

test("three facts on a row from the server's record, words from the example", () => {
  const harbor = project("harbor");
  const records = recordsByProject([harbor], read([record(harbor)]), SERVER);
  const out = listMoney(records, [harbor.coordinate], NOW);
  assert.equal(
    out.lines.get(harbor.coordinate),
    "6,382.99 dollars in the project · 2 backers · one Share gives 0.010121 dollars",
  );
  assert.equal(out.playMoney, true);
  assert.equal(out.notReturn, true);
});

test("a record older than three refresh periods says when it is from; a fresh one does not", () => {
  const harbor = project("harbor");
  const records = recordsByProject([harbor], read([record(harbor)]), SERVER);
  const line =
    "6,382.99 dollars in the project · 2 backers · one Share gives 0.010121 dollars";
  const limit = 3 * EXAMPLE.refreshEverySecs + 60;
  // Right at the limit: still fresh, no time on the line.
  assert.equal(
    listMoney(records, [harbor.coordinate], EXAMPLE.builtAt + limit).lines.get(
      harbor.coordinate,
    ),
    line,
  );
  // One second past it, and six hours on: the time the record is from, as the project's page says "Numbers as of".
  for (const at of [EXAMPLE.builtAt + limit + 1, EXAMPLE.builtAt + 6 * 3600]) {
    const out = listMoney(records, [harbor.coordinate], at);
    assert.equal(
      out.lines.get(harbor.coordinate),
      `${line} · as of ${timeText(EXAMPLE.asOf.time)}`,
    );
    assert.equal(out.notReturn, true);
  }
});

test("'not a return' is said above a list only when a drawn row says what one Share gives", () => {
  const harbor = project("harbor");
  const empty = project("empty");
  const records = recordsByProject(
    [harbor, empty],
    read([
      record(harbor),
      // Nobody holds a Share yet: the row has money and backers, but no Share value.
      record(empty, (c) => {
        c.shares.backers = "0";
      }),
    ]),
    SERVER,
  );
  const alone = listMoney(records, [empty.coordinate], NOW);
  assert.equal(alone.lines.size, 1);
  assert.doesNotMatch(alone.lines.get(empty.coordinate), /one Share gives/);
  assert.equal(alone.notReturn, false);
  assert.equal(listMoney(records, [], NOW).notReturn, false);
  assert.equal(
    listMoney(records, [empty.coordinate, harbor.coordinate], NOW).notReturn,
    true,
  );
});

test("a record signed by a stranger, or naming another project, shows nothing", () => {
  const harbor = project("harbor");
  const mill = project("mill");
  // The stranger signs a record for the harbor's own pot; the server signs the mill's record under the harbor's key.
  const forged = record(harbor, () => {}, STRANGER);
  const elsewhere = record(mill);
  elsewhere.tags = [["d", harbor.chainKey]];
  const records = recordsByProject([harbor], read([forged, elsewhere]), SERVER);
  assert.equal(records.size, 0);
  const out = listMoney(records, [harbor.coordinate], NOW);
  assert.equal(out.lines.size, 0);
  assert.equal(out.playMoney, false);
});

test("a record older than a day or a launch that left shows no figures, and no Play money for them", () => {
  const harbor = project("harbor");
  const gone = project("gone");
  const records = recordsByProject(
    [harbor, gone],
    read([
      record(harbor),
      record(gone, (c) => {
        for (const k of Object.keys(c))
          if (!["version", "key", "asOf"].includes(k)) delete c[k];
        c.removed = true;
      }),
    ]),
    SERVER,
  );
  assert.equal(records.has(gone.coordinate), false);
  const out = listMoney(records, [harbor.coordinate], NOW + 2 * DAY);
  assert.equal(out.lines.size, 0);
  assert.equal(out.playMoney, false);
});

test("Play money is said once for the list, only when a row shows figures", () => {
  const a = project("a");
  const b = project("b");
  const records = recordsByProject(
    [a, b],
    read([record(a), record(b)]),
    SERVER,
  );
  // Only the rows drawn count: a list drawing neither says nothing.
  assert.equal(listMoney(records, [], NOW).playMoney, false);
  const out = listMoney(records, [a.coordinate, b.coordinate], NOW);
  assert.equal(out.lines.size, 2);
  assert.equal(out.playMoney, true);
});

test("the line's words: no backers yet, one backer, and no Share yet", () => {
  assert.equal(
    moneyFactsLine({ inProject: 0n, backers: 0, oneShareGives: null }),
    "0.00 dollars in the project · no backers yet",
  );
  assert.equal(
    moneyFactsLine({ inProject: null, backers: 1, oneShareGives: 1_500_000n }),
    "1 backer · one Share gives 1.50 dollars",
  );
  assert.equal(
    moneyFactsLine({ inProject: null, backers: null, oneShareGives: null }),
    null,
  );
});

test("Most backed's gap: a failed request, a full answer or a cut list is said; others' failures are not", () => {
  const a = project("a");
  const b = project("b");
  assert.equal(backedGap([a], read([]), false), null);
  assert.equal(
    backedGap([a], read([], { failed: [a.chainKey] }), false),
    "failed",
  );
  assert.equal(
    backedGap([a], read([], { unsure: [a.chainKey] }), false),
    "partial",
  );
  assert.equal(backedGap([a], read([]), true), "partial");
  // A request about a project not in these rows says nothing about them.
  assert.equal(backedGap([a], read([], { failed: [b.chainKey] }), false), null);
  assert.match(BACKED_FAILED, /could not be read/);
  assert.match(BACKED_PARTIAL, /may be missing/);
});
