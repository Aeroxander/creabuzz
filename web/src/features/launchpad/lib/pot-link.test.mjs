import assert from "node:assert/strict";
import { test } from "node:test";

import { potLinkToWrite } from "./pot-link.ts";

const KEY = `0x${"ab".repeat(32)}`;
const OTHER = `0x${"cd".repeat(32)}`;

test("a link the save names is the one written", () => {
  assert.equal(
    potLinkToWrite(KEY, { signedAt: 9, chainKey: OTHER }, [
      { signedAt: 5, chainKey: OTHER },
    ]),
    KEY,
  );
});

test("a save that names none keeps the link on the server's copy, whatever this browser holds", () => {
  // A form that builds the record from its own fields; the list copy is from before the pot was linked.
  assert.equal(
    potLinkToWrite(undefined, { signedAt: 9, chainKey: KEY }, [
      { signedAt: 5, chainKey: null },
    ]),
    KEY,
  );
  assert.equal(potLinkToWrite("", { signedAt: 9, chainKey: KEY }, []), KEY);
});

test("when the server could not be read, the newest copy held here decides", () => {
  assert.equal(
    potLinkToWrite(undefined, undefined, [
      { signedAt: 3, chainKey: null },
      { signedAt: 7, chainKey: KEY },
    ]),
    KEY,
  );
  assert.equal(
    potLinkToWrite(undefined, undefined, [
      { signedAt: 3, chainKey: KEY },
      { signedAt: 7, chainKey: null },
    ]),
    undefined,
  );
  assert.equal(potLinkToWrite(undefined, undefined, []), undefined);
});

test("a project with no link gets none: not from an older copy, and not when it is new", () => {
  assert.equal(potLinkToWrite(undefined, null, []), undefined);
  assert.equal(
    potLinkToWrite(undefined, { signedAt: 9, chainKey: null }, [
      { signedAt: 5, chainKey: KEY },
    ]),
    undefined,
  );
  // A copy held here that is newer than the one the server showed is this browser's own later save: it counts.
  assert.equal(
    potLinkToWrite(undefined, { signedAt: 9, chainKey: null }, [
      { signedAt: 12, chainKey: KEY },
    ]),
    KEY,
  );
});
