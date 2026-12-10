// What the dialog says about sending files straight to servers: plain words, silent when there is nothing to say.
import assert from "node:assert/strict";
import test from "node:test";

import {
  deliveryLine,
  deliveryText,
  SEND_LOOKUP_FAILED,
  sendingProgress,
} from "./keep-send-copy.ts";

const file = (wanted, stored, extra = {}) => ({
  part: { hash: "aa".repeat(32), bytes: 10 },
  dealId: 1n,
  wanted,
  stored,
  note: null,
  unreadable: false,
  summary: { wanted, stored, cancelled: false, results: [] },
  ...extra,
});
const none = (wanted = 2) =>
  file(wanted, 0, {
    summary: null,
    note: "no server is known that could take this file",
  });
const say = (files, cancelled = false) => deliveryText({ files, cancelled });

test("nothing is said when no server takes files directly, or nothing needed sending", () => {
  assert.equal(say([none(), none()]), null);
  assert.equal(say([]), null);
  assert.equal(
    say([file(0, 0, { summary: null, dealId: null, wanted: 0 })]),
    null,
  );
});

test("every copy sent, some sent, none sent", () => {
  assert.equal(
    say([file(2, 2), file(2, 2)]),
    "Sent all 4 copies straight to servers.",
  );
  assert.equal(say([file(1, 1)]), "Sent the 1 copy straight to servers.");
  assert.equal(
    say([file(2, 2), file(2, 1)]),
    "Sent 3 of 4 copies straight to servers. The rest will be fetched by the servers themselves.",
  );
  assert.equal(
    say([file(2, 0)]),
    "Couldn't send the files to a server. They will fetch them themselves.",
  );
  assert.equal(
    say([file(2, 1)]),
    "Sent 1 of 2 copies straight to servers. The rest will be fetched by the servers themselves.",
  );
});

test("a file with no server known counts among the copies not sent, when others went", () => {
  assert.equal(
    say([file(2, 2), none(2)]),
    "Sent 2 of 4 copies straight to servers. The rest will be fetched by the servers themselves.",
  );
});

test("a file that could not be read back is said, not silent", () => {
  assert.equal(
    say([file(2, 0, { summary: null, unreadable: true })]),
    "Couldn't send the files to a server. They will fetch them themselves.",
  );
});

test("a stop is said once, with what had gone", () => {
  assert.equal(
    say([file(2, 1)], true),
    "Sending was stopped after 1 copy. The rest will be fetched by the servers themselves.",
  );
  assert.equal(
    say([], true),
    "Sending was stopped. The servers will fetch the files themselves.",
  );
});

test("the status line: one file, many files, what it came to, nothing", () => {
  assert.equal(sendingProgress(1, 1), "Sending the file to servers");
  assert.equal(sendingProgress(2, 5), "Sending file 2 of 5 to servers");
  assert.equal(
    deliveryLine({ kind: "sending", index: 2, total: 5 }),
    "Sending file 2 of 5 to servers",
  );
  assert.equal(
    deliveryLine({ kind: "text", text: SEND_LOOKUP_FAILED }),
    SEND_LOOKUP_FAILED,
  );
  assert.equal(deliveryLine(null), null);
});

test("no word of the protocol is used", () => {
  const all = [
    SEND_LOOKUP_FAILED,
    say([file(2, 1)]),
    say([file(2, 0)]),
    sendingProgress(1, 3),
  ].join(" ");
  assert.doesNotMatch(all, /relay|nostr|hash|PUT|kind|NIP|nsec|operator|seat/i);
});
