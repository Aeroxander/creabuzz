import assert from "node:assert/strict";
import test from "node:test";

import { hexOf } from "@creaton/core/storage/seal-lock.ts";
import { finalizeEvent, getPublicKey } from "nostr-tools/pure";
import {
  deriveReadingSecret,
  isUsableReadingKey,
  READING_RECORD_KIND,
  READING_RECORD_NAME,
  readingKeyFrom,
  readingKeyHex,
  readingRecordTemplate,
} from "./reading-key.ts";

const secretOf = (byte) => new Uint8Array(32).fill(byte);
const NSEC = secretOf(7);
const PERSON = getPublicKey(NSEC);

function record(secret, content, extra = {}) {
  return finalizeEvent(
    {
      kind: READING_RECORD_KIND,
      created_at: extra.created_at ?? 1_000,
      tags: extra.tags ?? [["d", READING_RECORD_NAME]],
      content,
    },
    secret,
  );
}

test("the reading secret is made from the account's secret: the same account always gives the same one, no other does, and it is not the account's secret", () => {
  const a = deriveReadingSecret(secretOf(1));
  assert.equal(a.length, 32);
  assert.deepEqual(a, deriveReadingSecret(secretOf(1)));
  assert.notDeepEqual(a, deriveReadingSecret(secretOf(2)));
  assert.notDeepEqual(a, secretOf(1));
  assert.throws(() => deriveReadingSecret(new Uint8Array(31)), /32 bytes/);
});

test("the reading secret has its own label: it is not the key the backup is locked under", async () => {
  const { deriveBackupKey } = await import("./backup-key.ts");
  assert.notDeepEqual(
    deriveReadingSecret(secretOf(1)),
    await deriveBackupKey(secretOf(1)),
  );
});

test("the record publishes only the public half, under one name", () => {
  const secret = deriveReadingSecret(secretOf(1));
  const key = readingKeyHex(secret);
  assert.match(key, /^[0-9a-f]{64}$/);
  assert.notEqual(key, hexOf(secret));
  const template = readingRecordTemplate(key);
  assert.equal(template.kind, 30078);
  assert.deepEqual(template.tags, [["d", "creaton-reading-key"]]);
  assert.equal(template.content, key);
});

test("a person's own record gives their key", async () => {
  const key = readingKeyHex(deriveReadingSecret(secretOf(1)));
  const found = await readingKeyFrom(PERSON, [record(NSEC, key)]);
  assert.equal(hexOf(found), key);
});

test("a record signed by someone else is not the person's, and a bad signature is refused", async () => {
  const key = readingKeyHex(deriveReadingSecret(secretOf(1)));
  const stranger = record(secretOf(9), key);
  assert.equal(await readingKeyFrom(PERSON, [stranger]), null);
  // As read from the server: plain data, with nothing remembered about having been checked.
  const forged = {
    ...JSON.parse(JSON.stringify(record(NSEC, key))),
    content: `${"0".repeat(63)}1`,
  };
  assert.equal(await readingKeyFrom(PERSON, [forged]), null);
});

test("a record of another name, with a key that is not 32 bytes of hex, or with a key a box cannot use, is not used", async () => {
  const good = readingKeyHex(deriveReadingSecret(secretOf(1)));
  assert.equal(
    await readingKeyFrom(PERSON, [
      record(NSEC, good, { tags: [["d", "other"]] }),
    ]),
    null,
  );
  assert.equal(await readingKeyFrom(PERSON, [record(NSEC, "abcd")]), null);
  assert.equal(
    await readingKeyFrom(PERSON, [record(NSEC, "Z".repeat(64))]),
    null,
  );
  // The all-zero point is not a key anyone can lock to.
  assert.equal(await isUsableReadingKey(new Uint8Array(32)), false);
  assert.equal(
    await readingKeyFrom(PERSON, [record(NSEC, "00".repeat(32))]),
    null,
  );
  assert.equal(await isUsableReadingKey(new Uint8Array(31)), false);
  assert.equal(
    await isUsableReadingKey(deriveReadingSecret(secretOf(3))),
    true,
  );
});

test("the newest good record wins; a newer bad one does not hide it", async () => {
  const older = readingKeyHex(deriveReadingSecret(secretOf(1)));
  const newer = readingKeyHex(deriveReadingSecret(secretOf(2)));
  const records = [
    record(NSEC, older, { created_at: 1_000 }),
    record(NSEC, newer, { created_at: 2_000 }),
  ];
  assert.equal(hexOf(await readingKeyFrom(PERSON, records)), newer);
  const broken = [
    record(NSEC, older, { created_at: 1_000 }),
    record(NSEC, "00".repeat(32), { created_at: 3_000 }),
  ];
  assert.equal(hexOf(await readingKeyFrom(PERSON, broken)), older);
});
