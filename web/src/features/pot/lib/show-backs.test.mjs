// A person's backs on their profile, and whether they are shown. Run with:
// node --experimental-strip-types --test src/features/pot/lib/show-backs.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { parseNumbers } from "@creaton/core/pot/record/numbers.ts";

import {
  BACKS_FAILED,
  BACKS_NONE,
  BACKS_NONE_FOUND,
  BACKS_PARTIAL,
  backsSaid,
  backsShowing,
  backsSwitch,
  offerText,
  personLinksFilter,
  profileBacks,
  SHOWN_NOW,
  HIDDEN_NOW,
  showOffer,
  shortWallet,
  showProblem,
  hideProblem,
  OTHER_ACCOUNT,
} from "./show-backs.ts";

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
/** Not listed. */
const NOBODY = "0x9965507d1a55bcc2695c58ba16fb37d819b0a4dc";

const JO = "a1".repeat(32);
const STRANGER = "a9".repeat(32);
const TIDE = `37001:${"e1".repeat(32)}:tide`;
const REEF = `37001:${"e1".repeat(32)}:reef`;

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

/** A wallet link (kind 37017) by `pubkey`, as the app publishes it. */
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

test("one person's own links are asked for", () => {
  const filter = personLinksFilter(JO);
  assert.deepEqual(filter.kinds, [37017]);
  assert.deepEqual(filter.authors, [JO]);
  assert.ok(filter.limit > 1);
});

test("a person's newest link says whether their backs show; anyone else's link is never theirs", () => {
  assert.deepEqual(backsShowing([], JO), { kind: "none" });
  // A stranger's record naming a wallet adds nothing to Jo.
  assert.deepEqual(backsShowing([link(STRANGER, BIG, 100)], JO), {
    kind: "none",
  });
  const live = link(JO, BIG, 100);
  assert.deepEqual(backsShowing([live, link(STRANGER, SMALL, 300)], JO), {
    kind: "shown",
    wallet: BIG,
    eventId: live.id,
    createdAt: 100,
  });
  // Hidden: a newer withdrawal, and the older live link never comes back behind it.
  assert.deepEqual(
    backsShowing([link(JO, SMALL, 100), link(JO, BIG, 200, true)], JO),
    { kind: "hidden", createdAt: 200 },
  );
});

test("after a Back, showing it is offered when the backing account is not linked, and not when it is", () => {
  // Never linked: offered, replacing nothing.
  assert.deepEqual(showOffer({ kind: "none" }, BIG), {
    offered: true,
    replaces: null,
  });
  // Linked to the account that backed (whatever letter case the wallet gave): nothing to offer.
  const shown = backsShowing([link(JO, BIG, 100)], JO);
  assert.deepEqual(showOffer(shown, BIG.toUpperCase().replace("0X", "0x")), {
    offered: false,
  });
  // Linked to another wallet: offered, and it says which wallet it replaces.
  const other = showOffer(shown, SMALL);
  assert.deepEqual(other, { offered: true, replaces: BIG });
  assert.match(offerText(other) ?? "", new RegExp(shortWallet(BIG)));
  assert.equal(offerText({ offered: false }), null);
  // Showing backs is the same link as where the person is paid: the offer says so, and which wallet it replaces.
  assert.equal(
    offerText(other),
    `Want people to see that you back this? Your profile can list the projects this wallet backs. This also makes it the wallet your profile shows as where you are paid, in place of ${shortWallet(BIG)}.`,
  );
  assert.match(
    offerText({ offered: true, replaces: null }) ?? "",
    /the wallet your profile shows as where you are paid\.$/,
  );
  // Hidden on purpose: not offered after every Back.
  const hidden = backsShowing([link(JO, BIG, 200, true)], JO);
  assert.deepEqual(showOffer(hidden, BIG), { offered: false });
});

test("the switch on a person's own profile: on when shown, one press hides; off when hidden, one press shows where a wallet is here", () => {
  const shown = backsSwitch(backsShowing([link(JO, BIG, 100)], JO), true);
  assert.equal(shown.checked, true);
  assert.equal(shown.press, "hide");
  const hidden = backsShowing([link(JO, BIG, 200, true)], JO);
  assert.deepEqual(
    [backsSwitch(hidden, true).checked, backsSwitch(hidden, true).press],
    [false, "show"],
  );
  // No wallet in this browser: nothing to press, and it says where to go.
  assert.equal(backsSwitch(hidden, false).press, null);
  assert.equal(backsSwitch({ kind: "none" }, false).press, null);
  assert.ok(SHOWN_NOW && HIDDEN_NOW);
  // Both directions say the switch is also the wallet where the person is paid.
  assert.match(shown.text, /where you are paid/);
  assert.match(backsSwitch(hidden, true).text, /where you are paid/);
});

test("a profile lists the projects the person's wallet backs now, the biggest holding first", () => {
  const records = new Map([
    // Tide Maps: BIG holds the most.
    [TIDE, record()],
    // Reef: BIG holds less than SMALL does in Tide Maps; ordered by the person's own holding.
    [
      REEF,
      record((c) => {
        c.key = `0x${"11".repeat(32)}`;
        c.holders[0].shares = "1000000000000000000";
      }),
    ],
  ]);
  const out = profileBacks(records, JO, BIG, NOW);
  assert.deepEqual(
    out.backs.map((b) => b.coordinate),
    [TIDE, REEF],
  );
  assert.equal(out.unsure, false);
  // A wallet that holds nothing backs nothing.
  assert.deepEqual(profileBacks(records, JO, NOBODY, NOW).backs, []);
});

test("a record older than a day says nothing; a cut holder list without the person makes the list unsure", () => {
  const old = new Map([[TIDE, record()]]);
  const stale = profileBacks(old, JO, BIG, NOW + 2 * DAY);
  assert.deepEqual(stale.backs, []);
  // The record left out may hold the wallet: the list is not whole.
  assert.equal(stale.unsure, true);
  const cut = new Map([
    [
      TIDE,
      record((c) => {
        c.truncated = true;
      }),
    ],
  ]);
  // Listed even in a cut list: certain.
  const listed = profileBacks(cut, JO, BIG, NOW);
  assert.equal(listed.backs.length, 1);
  assert.equal(listed.unsure, false);
  // Not listed in a cut list: may be missing.
  assert.equal(profileBacks(cut, JO, NOBODY, NOW).unsure, true);
  assert.ok(BACKS_PARTIAL.length > 0);
});

test("under a profile's backs: 'none' only for a whole read; a failed read is said with Try again, never as none", () => {
  const whole = { failed: false, partial: false, isSelf: true };
  assert.deepEqual(backsSaid({ ...whole, listed: 0 }), {
    say: BACKS_NONE,
    kind: "none",
  });
  assert.equal(backsSaid({ ...whole, listed: 2 }), null);
  // Another person's empty profile never says "none".
  assert.equal(backsSaid({ ...whole, listed: 0, isSelf: false }), null);
  // A failed read: said with Try again, and never "backs no project", whatever else holds.
  for (const partial of [false, true]) {
    assert.deepEqual(
      backsSaid({ ...whole, partial, failed: true, listed: 0 }),
      {
        say: BACKS_FAILED,
        kind: "failed",
      },
    );
    assert.deepEqual(
      backsSaid({ ...whole, partial, failed: true, listed: 1 }),
      {
        say: BACKS_PARTIAL,
        kind: "failed",
      },
    );
  }
  // A list that may be missing one (a cut list, a record left out, projects past the first page).
  assert.deepEqual(backsSaid({ ...whole, partial: true, listed: 0 }), {
    say: BACKS_NONE_FOUND,
    kind: "partial",
  });
  assert.deepEqual(
    backsSaid({ ...whole, partial: true, listed: 1, isSelf: false }),
    { say: BACKS_PARTIAL, kind: "partial" },
  );
  assert.doesNotMatch(BACKS_FAILED, /backs no project/);
  assert.doesNotMatch(BACKS_NONE_FOUND, /backs no project/);
});

test("a problem says what happened and what to do next; saying no in the wallet is not a failure", () => {
  // The wallet shows another account than the one that backed: nothing linked, and how to put it right.
  assert.equal(
    showProblem(Object.assign(new Error("x"), { code: OTHER_ACCOUNT })),
    "Your wallet now shows another account than the one you backed with, so nothing was published. Switch back to that account, then press again.",
  );
  assert.match(
    showProblem({ code: 4001, message: "User rejected the request." }),
    /^You said no in your wallet, so nothing was published\./,
  );
  assert.equal(
    showProblem(
      new Error("Switch your wallet to network 31337, then connect it again."),
    ),
    "Your backs could not be shown, and nothing was published. Switch your wallet to network 31337, then connect it again. Try again.",
  );
  assert.equal(
    showProblem(new Error("register failed (503)")),
    "Your backs could not be shown, and nothing was published. register failed (503). Try again.",
  );
  assert.equal(
    hideProblem(new Error("")),
    "Your backs are still showing: the change did not reach the server. Try again.",
  );
});
