import assert from "node:assert/strict";
import { test } from "node:test";

import {
  allowedTabs,
  cardUse,
  founderSettings,
  ideaShowsTeamSurfaces,
  pageTabs,
  setUpCardShown,
  tabAlias,
  tabShown,
  updatesLabel,
  updatesUse,
} from "./launch-tabs.ts";
import { buildLaunches } from "../models.ts";
import { isContributorProject } from "./funding.ts";
import { isIdea } from "./idea.ts";
import { projectMoney, saleButtonShown } from "./money-kit.ts";
import { resolveDaoBinding } from "./org-money.ts";

test("an idea in a build without raises has no helpers tab, and keeps the rest", () => {
  const without = allowedTabs("idea", false);
  assert.equal(without?.has("agents"), false);
  for (const tab of ["overview", "discussion", "updates", "manage"]) {
    assert.equal(without?.has(tab), true, tab);
  }
  // A raise build keeps the helpers tab on an idea, as before.
  assert.equal(allowedTabs("idea", true)?.has("agents"), true);
});

test("an idea never shows money, decisions or proposals", () => {
  for (const raises of [true, false]) {
    const tabs = allowedTabs("idea", raises);
    for (const tab of [
      "treasury",
      "decisions",
      "work",
      "proposals",
      "mybids",
    ]) {
      assert.equal(tabs?.has(tab), false, `${tab} raises=${raises}`);
    }
  }
});

test("a contributor project shows the same tabs in every build, and no proposals", () => {
  assert.deepEqual(
    allowedTabs("contributor", true),
    allowedTabs("contributor", false),
  );
  assert.equal(allowedTabs("contributor", false)?.has("proposals"), false);
  assert.equal(allowedTabs("raise", true), null);
});

test("a link to the old proposals tab opens the decisions, for every kind of page", () => {
  for (const kind of ["idea", "contributor", "raise"]) {
    assert.equal(tabAlias("proposals", kind), "decisions");
  }
  assert.equal(tabAlias("record", "contributor"), "contributions");
  assert.equal(tabAlias("agents", "contributor"), "overview");
  assert.equal(tabAlias("record", "raise"), "record");
});

test("an idea's founder gets the small settings in every build, never the sale's manage panel", () => {
  // An idea has no sale: the panel with fields for people who run sales by hand is never shown for one.
  for (const oldActions of [true, false]) {
    assert.equal(founderSettings("idea", oldActions), "settings");
    assert.equal(founderSettings("contributor", oldActions), "settings");
  }
  assert.equal(founderSettings("raise", true), "sale");
});

test("an idea's overview leaves out the community work board where raises are not offered", () => {
  assert.equal(ideaShowsTeamSurfaces(false), false);
  assert.equal(ideaShowsTeamSurfaces(true), true);
});

test("every kind of project page keeps a Boards tab, in every build", () => {
  for (const kind of ["idea", "contributor"]) {
    for (const raises of [true, false]) {
      assert.equal(
        allowedTabs(kind, raises)?.has("boards"),
        true,
        `${kind} raises=${raises}`,
      );
    }
  }
  // A raise shows every tab the page has, Boards among them.
  assert.equal(allowedTabs("raise", true), null);
});

test("a visitor gets the updates, boards and helpers tabs only once the project uses them", () => {
  const visitor = (uses) => (tab) => tabShown(tab, { isFounder: false, uses });
  const unused = visitor({ updates: "no", boards: "no", agents: "no" });
  for (const tab of ["updates", "boards", "agents"])
    assert.equal(unused(tab), false, tab);
  const used = visitor({ updates: "yes", boards: "yes", agents: "yes" });
  for (const tab of ["updates", "boards", "agents"])
    assert.equal(used(tab), true, tab);
  // Everything else is not hidden by use: the overview, the talk, and what a project with Shares runs on.
  for (const tab of ["overview", "discussion", "work", "decisions", "treasury"])
    assert.equal(unused(tab), true, tab);
});

test("a read that failed, or has not answered, never takes a tab away", () => {
  for (const tab of ["updates", "boards", "agents"]) {
    assert.equal(
      tabShown(tab, { isFounder: false, uses: { [tab]: "unknown" } }),
      true,
      tab,
    );
    assert.equal(tabShown(tab, { isFounder: false, uses: {} }), true, tab);
  }
});

test("the founder always has every tab: an empty one is where they set it up", () => {
  const uses = { updates: "no", boards: "no", agents: "no" };
  for (const tab of ["updates", "boards", "agents", "manage"])
    assert.equal(tabShown(tab, { isFounder: true, uses }), true, tab);
});

test("the Updates tab follows the project's own read: hidden while reading, kept when the read failed or was cut", () => {
  // Not read yet: not shown for the moment (it appears when the answer comes).
  assert.equal(
    updatesUse({ count: null, failed: false, complete: false }),
    "no",
  );
  // The read failed: not known, so the tab stays.
  assert.equal(
    updatesUse({ count: null, failed: true, complete: false }),
    "unknown",
  );
  assert.equal(updatesUse({ count: 2, failed: false, complete: false }), "yes");
  assert.equal(updatesUse({ count: 0, failed: false, complete: true }), "no");
  // None found in a read that was cut short is not "none".
  assert.equal(
    updatesUse({ count: 0, failed: false, complete: false }),
    "unknown",
  );
});

test("the Updates tab states a number only when the updates were read to the end", () => {
  assert.equal(updatesLabel(3, true), "Updates (3)");
  assert.equal(updatesLabel(0, true), "Updates (0)");
  // Cut short: three were found, more may exist. No number is stated.
  assert.equal(updatesLabel(3, false), "Updates");
  assert.equal(updatesLabel(null, true), "Updates");
});

test("Tasks and Team are on the page from the start for the team; Record waits for something to hold", () => {
  assert.equal(setUpCardShown("tasks", "no", true), true);
  assert.equal(setUpCardShown("team", "no", true), true);
  assert.equal(setUpCardShown("record", "no", true), false);
  // Someone not on the team sees a card only once it has something.
  assert.equal(setUpCardShown("tasks", "no", false), false);
  assert.equal(setUpCardShown("tasks", "yes", false), true);
  // A read that failed or was cut short keeps the card: its "Try again" is the way back.
  assert.equal(setUpCardShown("record", "unknown", false), true);
  assert.equal(setUpCardShown("record", "unknown", true), true);
});

test("a count of none is 'no' only when the read reached its end; none found in a failed or cut read is unknown", () => {
  assert.equal(cardUse({ count: null, failed: false, complete: false }), "no");
  assert.equal(
    cardUse({ count: null, failed: true, complete: false }),
    "unknown",
  );
  assert.equal(cardUse({ count: 0, failed: false, complete: true }), "no");
  assert.equal(
    cardUse({ count: 0, failed: false, complete: false }),
    "unknown",
  );
  assert.equal(cardUse({ count: 2, failed: false, complete: false }), "yes");
});

test("the page's tabs: a project with no DAO lists no decisions, work or record, and a sandbox no discussion or boards", () => {
  const base = {
    workDao: false,
    contributor: false,
    milestones: false,
    auction: false,
    sandbox: false,
    oldMoney: true,
    updatesLabel: "Updates",
  };
  const ids = (input) => pageTabs(input).map((tab) => tab.id);
  assert.deepEqual(ids(base), [
    "overview",
    "agents",
    "treasury",
    "discussion",
    "boards",
    "updates",
    "manage",
  ]);
  assert.deepEqual(ids({ ...base, sandbox: true }), [
    "overview",
    "agents",
    "treasury",
    "updates",
    "manage",
  ]);
  assert.ok(ids({ ...base, auction: true }).includes("mybids"));
  // A contributor project leads with who earned what, a raise puts it after the work.
  assert.deepEqual(
    ids({ ...base, workDao: true, contributor: true }).slice(0, 4),
    ["overview", "contributions", "decisions", "work"],
  );
  assert.ok(
    ids({ ...base, workDao: true }).indexOf("contributions") >
      ids({ ...base, workDao: true }).indexOf("work"),
  );
  assert.equal(
    pageTabs({ ...base, updatesLabel: "Updates (3)" }).find(
      (t) => t.id === "updates",
    ).label,
    "Updates (3)",
  );
  assert.equal(pageTabs(base).find((t) => t.id === "manage").founderOnly, true);
  assert.equal(
    pageTabs({ ...base, contributor: true }).find((t) => t.id === "treasury")
      .label,
    "Funds",
  );
});

// The old kit steps aside on a project whose money is its pot, and on one with no money where a pot can be opened.

const FOUNDER = "a".repeat(64);
const DAO = `0x${"da".repeat(20)}`;
const AUCTION = `0x${"a1".repeat(20)}`;
const CHAIN_KEY = `0x${"c4".repeat(32)}`;
const DAO_PLAN = {
  mode: "dao",
  name: "Nebula Shares",
  symbol: "NEB",
  supply: "1000000",
};

/** A project record as the page holds it, past its first draft unless it says otherwise. */
function recordOf({ tags = [], content = {} } = {}) {
  const [launch] = buildLaunches([
    {
      id: "e1",
      pubkey: FOUNDER,
      created_at: 100,
      kind: 37001,
      tags: [["d", "nebula"], ["name", "Nebula"], ...tags],
      content: JSON.stringify({ pitch: "pitch", stage: "live", ...content }),
      sig: "sig",
    },
  ]);
  return launch.record;
}

/** What the page decides for a record, as `LaunchDetailPage` asks it: its kind, its tabs and the founder's settings. */
function pageFor(record, { potBuild, receipts = [], community = "none" }) {
  const binding = resolveDaoBinding({ receipts, orgBindings: [] });
  const { old } = projectMoney({ record, receipts, community, potBuild });
  const contributor = isContributorProject(record);
  const kind = isIdea(record) ? "idea" : contributor ? "contributor" : "raise";
  const workDao =
    (record.tokenPlan?.mode === "dao" && record.treasury) || binding?.dao;
  const tabs = pageTabs({
    workDao: Boolean(workDao),
    contributor,
    milestones: false,
    auction: Boolean(record.auction),
    sandbox: false,
    oldMoney: old.treasury,
    updatesLabel: "Updates",
  });
  const allowed = allowedTabs(kind, true);
  return {
    old,
    kind,
    tabs: tabs
      .filter((tab) => !allowed || allowed.has(tab.id))
      .map((tab) => tab.id),
    settings: founderSettings(kind, old.actions),
  };
}

const SUMMON = [
  { table: "summon", payload: { dao: DAO }, tx: "0xabc", createdAt: 5 },
];

test("a pot project past its draft has no Treasury tab, no old kit, and its founder gets the small settings", () => {
  for (const potBuild of [true, false]) {
    const page = pageFor(recordOf({ tags: [["chain-key", CHAIN_KEY]] }), {
      potBuild,
    });
    assert.equal(page.kind, "raise");
    assert.deepEqual(page.old, {
      readable: false,
      actions: false,
      treasury: false,
    });
    assert.equal(page.tabs.includes("treasury"), false, `potBuild=${potBuild}`);
    assert.equal(page.settings, "settings");
  }
});

test("a project with no money has no Treasury tab where a pot can be opened, and keeps the old set-up elsewhere", () => {
  const record = recordOf({ content: { floorPrice: "1000" } });
  const pot = pageFor(record, { potBuild: true });
  assert.deepEqual(pot.old, {
    readable: false,
    actions: false,
    treasury: false,
  });
  assert.equal(pot.tabs.includes("treasury"), false);
  assert.equal(pot.settings, "settings");
  // A build that names no pot network has nothing new to open it with: the page is as it was.
  const plain = pageFor(record, { potBuild: false });
  assert.deepEqual(plain.old, {
    readable: true,
    actions: true,
    treasury: true,
  });
  assert.equal(plain.tabs.includes("treasury"), true);
  assert.equal(plain.settings, "sale");
});

test("an old raise and an old contributor project keep their tabs as today, in every build", () => {
  for (const potBuild of [true, false]) {
    const raise = pageFor(recordOf({ tags: [["auction", AUCTION]] }), {
      potBuild,
    });
    assert.deepEqual(raise.old, {
      readable: true,
      actions: true,
      treasury: true,
    });
    assert.deepEqual(raise.tabs, [
      "overview",
      "agents",
      "treasury",
      "mybids",
      "discussion",
      "boards",
      "updates",
      "manage",
    ]);
    assert.equal(raise.settings, "sale");
    const contributor = pageFor(
      recordOf({
        tags: [["treasury", DAO]],
        content: {
          funding: { stance: "not-raising", path: "contributors" },
          tokenPlan: DAO_PLAN,
        },
      }),
      { potBuild },
    );
    assert.equal(contributor.kind, "contributor");
    assert.ok(contributor.tabs.includes("treasury"));
    assert.equal(contributor.settings, "settings");
  }
});

test("a holder's way out stays: every project with a DAO to leave has its Treasury tab, a pot project too", () => {
  for (const potBuild of [true, false]) {
    // A DAO known only from a receipt, with or without a pot named beside it.
    for (const tags of [[], [["chain-key", CHAIN_KEY]]]) {
      const page = pageFor(recordOf({ tags }), { potBuild, receipts: SUMMON });
      assert.equal(page.old.readable, true, `${tags.length} ${potBuild}`);
      assert.ok(page.tabs.includes("treasury"));
    }
  }
});

test("a record with both: the old cards for reading, no old actions, and only the sale buttons that lead out", () => {
  const page = pageFor(
    recordOf({
      tags: [
        ["chain-key", CHAIN_KEY],
        ["auction", AUCTION],
      ],
    }),
    { potBuild: true },
  );
  assert.deepEqual(page.old, {
    readable: true,
    actions: false,
    treasury: true,
  });
  assert.ok(page.tabs.includes("treasury"));
  assert.ok(page.tabs.includes("mybids"));
  assert.equal(page.settings, "settings");
  assert.equal(saleButtonShown("bid", page.old), false);
  assert.equal(saleButtonShown("closed", page.old), false);
  assert.equal(saleButtonShown("claim", page.old), true);
  assert.equal(saleButtonShown("refund", page.old), true);
  // On the old kit every button is drawn; with nothing of it to read, none is.
  for (const action of ["bid", "closed", "claim", "refund"]) {
    assert.equal(
      saleButtonShown(action, {
        readable: true,
        actions: true,
        treasury: true,
      }),
      true,
    );
    assert.equal(
      saleButtonShown(action, {
        readable: false,
        actions: false,
        treasury: false,
      }),
      false,
    );
  }
});

test("a project with no money keeps its Treasury tab, and nothing else of the old kit, while its community's DAO may hold it", () => {
  const record = recordOf();
  for (const community of ["bound", "failed"]) {
    const page = pageFor(record, { potBuild: true, community });
    assert.ok(page.tabs.includes("treasury"), community);
    assert.equal(page.old.actions, false);
    assert.equal(page.settings, "settings");
  }
  // Known to be none, or still being read: no tab, so it never shows for a moment and then goes.
  for (const community of ["none", "loading"])
    assert.equal(
      pageFor(record, { potBuild: true, community }).tabs.includes("treasury"),
      false,
      community,
    );
});

test("a pot project in a community bound to a DAO keeps the Treasury tab, the way out of that DAO, and no old kit", () => {
  const record = recordOf({ tags: [["chain-key", CHAIN_KEY]] });
  for (const community of ["bound", "failed"]) {
    const page = pageFor(record, { potBuild: true, community });
    assert.ok(page.tabs.includes("treasury"), community);
    assert.equal(page.old.readable, false);
    assert.equal(page.old.actions, false);
    assert.equal(page.settings, "settings");
  }
  for (const community of ["none", "loading"])
    assert.equal(
      pageFor(record, { potBuild: true, community }).tabs.includes("treasury"),
      false,
      community,
    );
});
