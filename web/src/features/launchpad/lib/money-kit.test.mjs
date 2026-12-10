import assert from "node:assert/strict";
import test from "node:test";

import { buildLaunches } from "../models.ts";
import { isContributorProject } from "./funding.ts";
import { isIdea } from "./idea.ts";
import {
  communityDaoOf,
  LEAVE_UNREAD,
  leaveWithoutDao,
  moneyKitOf,
  oldKitOnPage,
  oldStepsOut,
  projectMoney,
} from "./money-kit.ts";
import { resolveDaoBinding } from "./org-money.ts";

const ALICE = "a".repeat(64);
const ADDRESS = (byte) => `0x${byte.repeat(20)}`;
const DAO = ADDRESS("da");
const CHAIN_KEY = `0x${"c4".repeat(32)}`;

const NONE = { kit: "none", oldReadable: false };
const OLD = { kit: "old", oldReadable: true };

/** A project record as the page holds it: a signed event read by the same parser the pages use. */
function recordOf({ tags = [], content = {} } = {}) {
  const [launch] = buildLaunches([
    {
      id: "e1",
      pubkey: ALICE,
      created_at: 100,
      kind: 37001,
      tags: [["d", "nebula"], ["name", "Nebula"], ...tags],
      content: JSON.stringify({ pitch: "pitch", stage: "draft", ...content }),
      sig: "sig",
    },
  ]);
  return launch.record;
}

const MINT_PLAN = {
  mode: "mint",
  name: "Nebula Token",
  symbol: "NEB",
  supply: "1000000",
};
const DAO_PLAN = { ...MINT_PLAN, mode: "dao", name: "Nebula Shares" };

test("a project that was only just started has no money kit, whatever it plans", () => {
  const idea = recordOf();
  assert.equal(isIdea(idea), true);
  assert.deepEqual(moneyKitOf(idea, false), NONE);
  // The quick start fills in a network, sale terms and a plan for Shares; none of that is money on the chain.
  const quickStart = recordOf({
    tags: [["chain", "11155111"]],
    content: {
      floorPrice: "1000",
      tickSpacing: "10",
      requiredRaised: "5000",
      tokenPlan: MINT_PLAN,
    },
  });
  assert.deepEqual(moneyKitOf(quickStart, false), NONE);
  // A wallet named for the money is not a DAO until the project has its own Shares with it.
  assert.deepEqual(
    moneyKitOf(
      recordOf({
        tags: [["treasury", DAO]],
        content: { tokenPlan: MINT_PLAN },
      }),
      false,
    ),
    NONE,
  );
  // A plan for the project's own Shares with no DAO made yet is still only a plan.
  assert.deepEqual(
    moneyKitOf(recordOf({ content: { tokenPlan: DAO_PLAN } }), false),
    NONE,
  );
});

test("a record that names a pot is on the pot", () => {
  const record = recordOf({ tags: [["chain-key", CHAIN_KEY]] });
  assert.equal(record.chainKey, CHAIN_KEY);
  assert.deepEqual(moneyKitOf(record, false), {
    kit: "pot",
    oldReadable: false,
  });
  // A link that is not a real key was never read as one, so it opens nothing.
  assert.deepEqual(
    moneyKitOf(recordOf({ tags: [["chain-key", "0x12"]] }), false),
    NONE,
  );
});

test("a contributor project with its DAO is on the old kit", () => {
  const record = recordOf({
    tags: [["treasury", DAO]],
    content: {
      stage: "live",
      funding: { stance: "not-raising", path: "contributors" },
      tokenPlan: DAO_PLAN,
    },
  });
  assert.equal(isContributorProject(record), true);
  assert.deepEqual(moneyKitOf(record, false), OLD);
});

test("each old-kit part on the record puts the project on the old kit by itself", () => {
  for (const tag of [
    ["auction", ADDRESS("a1")],
    ["token", ADDRESS("a2")],
    ["claim-stake", ADDRESS("a3")],
    ["distributor", ADDRESS("a4")],
    ["hook", ADDRESS("a5"), "public"],
  ]) {
    assert.deepEqual(moneyKitOf(recordOf({ tags: [tag] }), false), OLD, tag[0]);
  }
  // A part named with nothing in it is not there.
  assert.deepEqual(
    moneyKitOf({ ...recordOf(), auction: "  ", token: "" }, false),
    NONE,
  );
});

test("a DAO known only from the project's own receipt puts it on the old kit", () => {
  const record = recordOf();
  const binding = resolveDaoBinding({
    receipts: [
      { table: "summon", payload: { dao: DAO }, tx: "0xabc", createdAt: 5 },
    ],
    orgBindings: [],
  });
  assert.deepEqual(moneyKitOf(record, binding !== null), OLD);
  // The same record with no DAO found for it has no kit.
  const nothing = resolveDaoBinding({ receipts: [], orgBindings: [] });
  assert.deepEqual(moneyKitOf(record, nothing !== null), NONE);
});

test("a project with both is on the pot, and its old-kit cards stay readable", () => {
  const both = { kit: "pot", oldReadable: true };
  assert.deepEqual(
    moneyKitOf(
      recordOf({
        tags: [
          ["chain-key", CHAIN_KEY],
          ["treasury", DAO],
        ],
        content: { tokenPlan: DAO_PLAN },
      }),
      false,
    ),
    both,
  );
  assert.deepEqual(
    moneyKitOf(
      recordOf({
        tags: [
          ["chain-key", CHAIN_KEY],
          ["auction", ADDRESS("a1")],
        ],
      }),
      false,
    ),
    both,
  );
  assert.deepEqual(
    moneyKitOf(recordOf({ tags: [["chain-key", CHAIN_KEY]] }), true),
    both,
  );
});

const SUMMON = [
  { table: "summon", payload: { dao: DAO }, tx: "0xabc", createdAt: 5 },
];
const ORG_ROOT = {
  rootEventId: "e".repeat(64),
  dao: DAO,
  chain: "31337",
  boundAt: 1,
};

test("the page's money: a DAO the whole community is bound to is no project's own", () => {
  const blank = recordOf();
  // The page's own call: the record and the project's receipts. The community's bound root is not among them.
  for (const community of ["bound", "loading", "failed", "none"]) {
    const { money, old } = projectMoney({
      record: blank,
      receipts: [],
      community,
      potBuild: true,
    });
    assert.deepEqual(money, NONE, community);
    assert.equal(old.actions, false, community);
    assert.equal(old.readable, false, community);
  }
  // Where the community's bound root used to be counted, every project came out on the old kit: never again.
  assert.equal(
    resolveDaoBinding({ receipts: [], orgBindings: [ORG_ROOT] })?.source,
    "org-root",
  );
  // The project's own receipt does put it on the old kit.
  assert.deepEqual(
    projectMoney({
      record: blank,
      receipts: SUMMON,
      community: "none",
      potBuild: true,
    }).money,
    OLD,
  );
});

test("the Treasury tab of a project with no money: drawn once its community's DAO is known bound, or could not be read; never while it is read", () => {
  // Nothing read yet is "loading", a failed read "failed"; bindings already read win over a later failure.
  assert.equal(communityDaoOf(undefined, false), "loading");
  assert.equal(communityDaoOf(undefined, true), "failed");
  assert.equal(communityDaoOf([], false), "none");
  assert.equal(communityDaoOf([], true), "none");
  assert.equal(communityDaoOf([ORG_ROOT], false), "bound");
  assert.equal(communityDaoOf([ORG_ROOT], true), "bound");
  const none = moneyKitOf(recordOf(), false);
  // Bound: the community's DAO can be left from the tab. Failed: kept, never hidden on a guess (the tab says so, with
  // Try again). Still read: not drawn, so it never shows for a moment and then goes. Known to be none: no tab.
  assert.deepEqual(oldKitOnPage(none, true, "bound"), {
    readable: false,
    actions: false,
    treasury: true,
  });
  assert.deepEqual(oldKitOnPage(none, true, "failed"), {
    readable: false,
    actions: false,
    treasury: true,
  });
  assert.deepEqual(oldKitOnPage(none, true, "loading"), {
    readable: false,
    actions: false,
    treasury: false,
  });
  assert.deepEqual(oldKitOnPage(none, true, "none"), {
    readable: false,
    actions: false,
    treasury: false,
  });
  // No pot network: the page is as it always was, whatever is known.
  for (const community of ["bound", "loading", "failed", "none"])
    assert.deepEqual(oldKitOnPage(none, false, community), {
      readable: true,
      actions: true,
      treasury: true,
    });
  // A kit decided by the record, or by the project's own receipts, does not wait on the community's DAO.
  for (const community of ["bound", "loading", "failed", "none"]) {
    assert.deepEqual(oldKitOnPage(OLD, true, community), {
      readable: true,
      actions: true,
      treasury: true,
    });
    assert.deepEqual(
      projectMoney({
        record: recordOf(),
        receipts: SUMMON,
        community,
        potBuild: true,
      }).old.treasury,
      true,
      community,
    );
    // A pot project keeps the way out of its community's DAO, as a project with no money does.
    assert.deepEqual(
      oldKitOnPage({ kit: "pot", oldReadable: false }, true, community),
      {
        readable: false,
        actions: false,
        treasury: community === "bound" || community === "failed",
      },
    );
  }
});

test("the panel to leave, with no DAO known for the project: reading, could not be read, or nothing to leave", () => {
  assert.equal(leaveWithoutDao("loading"), "reading");
  assert.equal(leaveWithoutDao("failed"), "failed");
  assert.equal(leaveWithoutDao("none"), "none");
  assert.equal(leaveWithoutDao("bound"), "none");
  // The failure says what happened and what to do next.
  assert.match(LEAVE_UNREAD, /couldn't read/);
  assert.match(LEAVE_UNREAD, /Try again\.$/);
});

test("a pot project that ran an old sale still ends it and settles its milestones; nothing else of the old kit is offered", () => {
  const both = recordOf({
    tags: [
      ["chain-key", CHAIN_KEY],
      ["auction", ADDRESS("a1")],
      ["claim-stake", ADDRESS("a3")],
    ],
  });
  const page = projectMoney({
    record: both,
    receipts: [],
    community: "none",
    potBuild: true,
  });
  assert.equal(page.old.actions, false);
  assert.deepEqual(oldStepsOut(page.old, both), {
    graduation: true,
    milestones: true,
  });
  // A pot project with no old sale has nothing to end.
  const pot = recordOf({ tags: [["chain-key", CHAIN_KEY]] });
  assert.deepEqual(
    oldStepsOut(
      projectMoney({
        record: pot,
        receipts: [],
        community: "none",
        potBuild: true,
      }).old,
      pot,
    ),
    { graduation: false, milestones: false },
  );
  // On the old kit the sale's own settings hold these steps: they are not drawn a second time.
  const old = recordOf({ tags: [["auction", ADDRESS("a1")]] });
  assert.deepEqual(
    oldStepsOut(
      projectMoney({
        record: old,
        receipts: [],
        community: "none",
        potBuild: true,
      }).old,
      old,
    ),
    { graduation: false, milestones: false },
  );
});
