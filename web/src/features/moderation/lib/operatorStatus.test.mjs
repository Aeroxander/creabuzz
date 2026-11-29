import assert from "node:assert/strict";
import { test } from "node:test";

import {
  answerForRefusal,
  operatorStatus,
  whatIsMissing,
} from "./operatorStatus.ts";

const ME = "a".repeat(64);

test("nobody signed in is signed out, whatever an earlier check found", () => {
  assert.deepEqual(operatorStatus(null, null), { kind: "signed-out" });
  assert.deepEqual(operatorStatus(null, { kind: "operator", origin: "x" }), {
    kind: "signed-out",
  });
});

test("a check still running is checking, not a refusal", () => {
  assert.deepEqual(operatorStatus(ME, null), { kind: "checking" });
});

test("each answer maps to its own status", () => {
  assert.deepEqual(operatorStatus(ME, { kind: "no-admin" }), {
    kind: "no-admin",
  });
  assert.deepEqual(operatorStatus(ME, { kind: "not-operator" }), {
    kind: "not-operator",
  });
  assert.deepEqual(
    operatorStatus(ME, { kind: "operator", origin: "https://admin.example" }),
    { kind: "operator", origin: "https://admin.example" },
  );
});

test("a check that failed is locked when the passkey must be unlocked, else unreachable", () => {
  assert.deepEqual(operatorStatus(ME, { kind: "failed", locked: true }), {
    kind: "locked",
  });
  assert.deepEqual(operatorStatus(ME, { kind: "failed", locked: false }), {
    kind: "unreachable",
  });
});

test("every way of not being an operator has words, and none is a dead end except the ones with nothing to do", () => {
  const nexts = {
    "signed-out": "sign-in",
    locked: "unlock",
    unreachable: "retry",
    checking: null,
    "no-admin": null,
    "not-operator": null,
  };
  for (const [kind, next] of Object.entries(nexts)) {
    const said = whatIsMissing({ kind });
    assert.equal(said.next, next, kind);
    assert.ok(said.title.length > 0 && said.body.length > 0, kind);
  }
  assert.equal(
    whatIsMissing({ kind: "not-operator" }).title,
    "This account is not set up to run the server.",
  );
});

test("the words stay plain: no protocol or internal names", () => {
  for (const kind of [
    "signed-out",
    "locked",
    "unreachable",
    "checking",
    "no-admin",
    "not-operator",
  ]) {
    const said = whatIsMissing({ kind });
    assert.doesNotMatch(`${said.title} ${said.body}`, /relay|nip|nsec|npub/i);
  }
});

test("only a 401 or 403 says this person is not an operator; any other refusal is a check that did not finish", () => {
  for (const status of [401, 403])
    assert.deepEqual(
      answerForRefusal(status),
      { kind: "not-operator" },
      String(status),
    );
  for (const status of [408, 429, 500, 502, 503, 504])
    assert.deepEqual(
      answerForRefusal(status),
      { kind: "failed", locked: false },
      String(status),
    );
  // ...and it reads as "unreachable" with a way to try again, never as the dead end.
  assert.equal(
    whatIsMissing(operatorStatus(ME, answerForRefusal(503))).next,
    "retry",
  );
});
