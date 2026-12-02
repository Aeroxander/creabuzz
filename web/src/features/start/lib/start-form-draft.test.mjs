import assert from "node:assert/strict";
import test from "node:test";

import {
  adoptAnonymousForm,
  anonymousFormKey,
  clearFormDraft,
  formDraftKey,
  isAnonymousFormKey,
  keptFormFor,
  loadFormDraft,
  saveFormDraft,
} from "./start-form-draft.ts";

const BLANK = {
  name: "",
  pitch: "",
  symbol: "",
  founderShares: "100000",
  budgetShares: "300000",
  projectCap: "25000",
  reviewers: "",
  quorum: "",
  reviewerTies: "",
  projects: [{ name: "", check: "", shares: "25000" }],
};
const typed = {
  ...BLANK,
  name: "Docs Commons",
  reviewers: "0x70997970c51812dc3a010c7d01b50e0d17dc79c8",
  reviewerTies: "Ann worked with me at Acme.",
  projects: [{ name: "docs", check: "docs merged", shares: "25000" }],
  remixInvited: true,
};

function memory() {
  const map = new Map();
  return {
    map,
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
  };
}

test("the form is kept per server, account and board project", () => {
  const key = formDraftKey({ server: "wss://one.example", account: "AB" });
  assert.equal(
    key,
    formDraftKey({ server: "wss://one.example", account: "ab", fromBoard: "" }),
  );
  for (const other of [
    { server: "wss://two.example", account: "ab" },
    { server: "wss://one.example", account: "cd" },
    { server: "wss://one.example", account: "ab", fromBoard: "garden" },
  ])
    assert.notEqual(formDraftKey(other), key, JSON.stringify(other));
});

test("what was typed comes back after a reload; an untouched form is not kept", () => {
  const storage = memory();
  const key = formDraftKey({ server: "wss://one.example", account: "ab" });
  assert.equal(saveFormDraft(key, typed, BLANK, storage), true);
  assert.deepEqual(loadFormDraft(key, storage), typed);
  // Back to how it started: nothing to bring back.
  assert.equal(saveFormDraft(key, BLANK, BLANK, storage), true);
  assert.equal(loadFormDraft(key, storage), null);
  saveFormDraft(key, typed, BLANK, storage);
  clearFormDraft(key, storage);
  assert.equal(loadFormDraft(key, storage), null);
});

test("storage that refuses says so; a malformed copy is not filled in", () => {
  const throwing = {
    setItem: () => {
      throw new Error("blocked");
    },
    removeItem: () => {},
  };
  assert.equal(saveFormDraft("k", typed, BLANK, throwing), false);
  assert.equal(saveFormDraft("k", typed, BLANK, null), false);
  const storage = memory();
  for (const bad of [
    "{nope",
    JSON.stringify({ ...typed, reviewers: 3 }),
    JSON.stringify({ ...typed, projects: [] }),
    JSON.stringify({ ...typed, projects: [{ name: "docs" }] }),
    JSON.stringify({ ...typed, remixInvited: "yes" }),
  ]) {
    storage.setItem("k", bad);
    assert.equal(loadFormDraft("k", storage), null, bad);
  }
});

test("signing in on the page brings that account's form back, never over typing", () => {
  const storage = memory();
  const key = formDraftKey({ server: "wss://one.example", account: "ab" });
  saveFormDraft(key, typed, BLANK, storage);
  assert.deepEqual(keptFormFor(key, BLANK, BLANK, storage), typed);
  // Something typed before signing in is not replaced by the older copy.
  assert.equal(
    keptFormFor(key, { ...BLANK, name: "Fresh" }, BLANK, storage),
    null,
  );
  assert.equal(
    keptFormFor(
      formDraftKey({ server: "wss://one.example", account: "cd" }),
      BLANK,
      BLANK,
      storage,
    ),
    null,
  );
});

test("the weekly-sale fields are kept with the form, and a malformed one is not trusted", () => {
  const storage = memory();
  const key = formDraftKey({
    server: "ws://x",
    account: "aa",
    fromBoard: null,
  });
  const sale = { ...typed, saleLot: "50", saleCliffDays: "7", saleDays: "90" };
  assert.equal(saveFormDraft(key, sale, BLANK, storage), true);
  assert.deepEqual(loadFormDraft(key, storage), sale);
  storage.setItem(key, JSON.stringify({ ...sale, saleDays: 90 }));
  assert.equal(loadFormDraft(key, storage), null);
});

test("what was typed while setting up Shares for one project is never brought back under another", () => {
  const scope = { server: "wss://one.example", account: "a".repeat(64) };
  const foo = formDraftKey({ ...scope, fromIdea: "foo" });
  const bar = formDraftKey({ ...scope, fromIdea: "bar" });
  const fresh = formDraftKey(scope);
  assert.notEqual(foo, bar);
  assert.notEqual(foo, fresh);
  assert.notEqual(bar, fresh);
  // The same project gets its own form back.
  assert.equal(foo, formDraftKey({ ...scope, fromIdea: "foo" }));
  // A Projects-board project keeps the key it always had.
  assert.equal(
    formDraftKey({ ...scope, fromBoard: "board-1" }),
    formDraftKey({ ...scope, fromBoard: "board-1", fromIdea: "foo" }),
  );
});

test("a form typed before anyone signed in has its own key, for the same server and project", () => {
  const out = formDraftKey({ server: "wss://one.example", account: null });
  assert.equal(isAnonymousFormKey(out), true);
  assert.equal(
    formDraftKey({ server: "wss://one.example", account: null }),
    out,
  );
  const account = formDraftKey({
    server: "wss://one.example",
    account: "AB",
    fromBoard: "garden",
  });
  assert.equal(isAnonymousFormKey(account), false);
  // The visit's copy of that account's form: same server, same project, no account.
  assert.equal(
    anonymousFormKey(account),
    formDraftKey({
      server: "wss://one.example",
      account: null,
      fromBoard: "garden",
    }),
  );
  assert.notEqual(
    anonymousFormKey(account),
    formDraftKey({ server: "wss://one.example", account: null }),
  );
});

test("what was typed before signing in round-trips through the visit's storage and moves to the account", () => {
  const visit = memory();
  const own = memory();
  const scope = { server: "wss://one.example" };
  const before = formDraftKey({ ...scope, account: null });
  const after = formDraftKey({ ...scope, account: "ab" });
  assert.equal(saveFormDraft(before, typed, BLANK, visit), true);
  assert.deepEqual(loadFormDraft(before, visit), typed);
  // Signed in with nothing of its own kept: the account's form starts from what was typed.
  assert.deepEqual(adoptAnonymousForm(after, own, visit), typed);
  // Never over a form the account already kept.
  saveFormDraft(after, { ...typed, name: "Mine" }, BLANK, own);
  assert.equal(adoptAnonymousForm(after, own, visit), null);
  // Nothing typed, nothing to adopt; an anonymous key adopts nothing.
  clearFormDraft(before, visit);
  clearFormDraft(after, own);
  assert.equal(adoptAnonymousForm(after, own, visit), null);
  assert.equal(adoptAnonymousForm(before, own, visit), null);
});
