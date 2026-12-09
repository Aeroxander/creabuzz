// The next steps a just-started project's page offers its founder: "Let people back this" exactly when the page's Open
// to backers card is there. Run with: node --experimental-strip-types --test src/features/launchpad/lib/started-steps.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { backOffered, potSwitches } from "../../pot/lib/pot-offered.ts";
import { buildLaunches } from "../models.ts";
import { projectMoney } from "./money-kit.ts";
import {
  COPIED,
  COPY_MANUAL,
  OPEN_CARD_SLOW,
  openCardOnPage,
  openCardWait,
  startedSaid,
  startedStatus,
  startedSteps,
} from "./started-steps.ts";

const ALICE = "a".repeat(64);
const POT_BUILD = {
  VITE_CREATON_CHAIN_ID: "11155111",
  VITE_CREATON_LAUNCHER: `0x${"c1".repeat(20)}`,
};

/** A project record as the page holds it: a signed event read by the same parser the page uses. */
function recordOf(tags = []) {
  const [launch] = buildLaunches([
    {
      id: "e1",
      pubkey: ALICE,
      created_at: 100,
      kind: 37001,
      tags: [["d", "nebula"], ["name", "Nebula"], ...tags],
      content: JSON.stringify({
        pitch: "A free map of the night sky",
        stage: "draft",
        phase: "building",
      }),
      sig: "sig",
    },
  ]);
  return launch.record;
}

const DAO = `0x${"da".repeat(20)}`;

/**
 * What the page passes: the founder, the project's money kit as the page works it out (`projectMoney`, from the record
 * and the project's own receipts), and the build's and the server's switches. `bound` gives the project its own DAO
 * receipt; `community` is what the page knows of the community's DAO.
 */
const page = ({
  record = recordOf(),
  bound = false,
  community = "none",
  env = POT_BUILD,
  server = null,
  isFounder = true,
} = {}) => ({
  isFounder,
  kit: projectMoney({
    record,
    receipts: bound
      ? [{ table: "summon", payload: { dao: DAO }, tx: "0xabc", createdAt: 5 }]
      : [],
    community,
    potBuild: true,
  }).money.kit,
  backOffered: backOffered(potSwitches(env, server)),
});

test("a project just made from Start, on a build that names a pot network, offers Let people back this", () => {
  assert.deepEqual(startedSteps(page()), ["open-to-backers"]);
  // A server that says investing is on, or says nothing, leaves it offered.
  assert.deepEqual(startedSteps(page({ server: true })), ["open-to-backers"]);
});

test("no pot network named: no step", () => {
  assert.deepEqual(startedSteps(page({ env: {} })), []);
  // The old investing switch alone names no pot network.
  assert.deepEqual(startedSteps(page({ env: { VITE_INVESTING: "1" } })), []);
  // A network the play dollar cannot live on is no pot network.
  assert.deepEqual(
    startedSteps(
      page({ env: { ...POT_BUILD, VITE_CREATON_CHAIN_ID: "8453" } }),
    ),
    [],
  );
});

test("the server says new money is off: no step", () => {
  assert.deepEqual(startedSteps(page({ server: false })), []);
});

test("a project that already has money, of either kit, has no step", () => {
  // Named a pot already (opened, and the page tied to it).
  assert.deepEqual(
    startedSteps(
      page({ record: recordOf([["chain-key", `0x${"c4".repeat(32)}`]]) }),
    ),
    [],
  );
  // On the old kit by its record, or by a DAO its own receipt names.
  assert.deepEqual(
    startedSteps(
      page({ record: recordOf([["auction", `0x${"ab".repeat(20)}`]]) }),
    ),
    [],
  );
  assert.deepEqual(startedSteps(page({ bound: true })), []);
});

test("a DAO the whole community is bound to is not the project's: the step stays, read or not", () => {
  for (const community of ["bound", "loading", "failed", "none"])
    assert.deepEqual(startedSteps(page({ community })), ["open-to-backers"]);
});

test("only the founder is offered it", () => {
  assert.deepEqual(startedSteps(page({ isFounder: false })), []);
});

test("the step is offered exactly when the page draws the Open to backers card", () => {
  const cases = [
    page(),
    page({ env: {} }),
    page({ server: false }),
    page({ bound: true }),
    page({ community: "bound" }),
    page({ isFounder: false }),
    page({ record: recordOf([["chain-key", `0x${"c4".repeat(32)}`]]) }),
  ];
  for (const input of cases)
    assert.equal(startedSteps(input).length > 0, openCardOnPage(input));
});

test("Let people back this waits for the card, never takes the keyboard from someone who moved on, and says when it gave up", () => {
  const at = {
    drawn: false,
    focusHere: true,
    newest: true,
    now: 10,
    until: 100,
  };
  assert.equal(openCardWait(at), "wait");
  assert.equal(openCardWait({ ...at, drawn: true }), "go");
  // The person went on to something else meanwhile: their place is kept, even once the card is drawn.
  assert.equal(openCardWait({ ...at, drawn: true, focusHere: false }), "stop");
  // A newer press took over this wait.
  assert.equal(openCardWait({ ...at, drawn: true, newest: false }), "stop");
  // Out of time: said, never a press that does nothing without a word.
  assert.equal(openCardWait({ ...at, now: 100 }), "give-up");
  assert.equal(openCardWait({ ...at, now: 100, drawn: true }), "go");
  assert.match(OPEN_CARD_SLOW, /again in a moment\.$/);
});

test("the line's one status says the newest thing: a copy after the slow card is said, and the slow sentence goes when the card comes", () => {
  const after = (events) => events.reduce(startedSaid, "none");
  assert.equal(startedStatus(after([])), "");
  assert.equal(startedStatus(after(["press", "gave-up"])), OPEN_CARD_SLOW);
  // Copy after the wait gave up: "Copied." (or how to copy by hand) is said, not the older sentence.
  assert.equal(startedStatus(after(["press", "gave-up", "copied"])), COPIED);
  assert.equal(
    startedStatus(after(["press", "gave-up", "copy-failed"])),
    COPY_MANUAL,
  );
  // The card came after the wait gave up: the sentence that it has not loaded is taken back.
  assert.equal(startedStatus(after(["press", "gave-up", "card-came"])), "");
  // A new press takes it back too, but never a copy's word.
  assert.equal(startedStatus(after(["press", "gave-up", "press"])), "");
  assert.equal(startedStatus(after(["copied", "press"])), COPIED);
  assert.equal(startedStatus(after(["copied", "card-came"])), COPIED);
  // The slow card after a copy: the newest is said.
  assert.equal(
    startedStatus(after(["copied", "press", "gave-up"])),
    OPEN_CARD_SLOW,
  );
});
