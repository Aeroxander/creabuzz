import assert from "node:assert/strict";
import { test } from "node:test";

import { encrypt, getConversationKey } from "nostr-tools/nip44";

import {
  addressOfKey,
  keySigner,
  openShare,
  personalSignDigest,
  replyKey,
  shareSigningMessage,
} from "./seal-request.ts";
import { signerOf, vectors } from "./seal-testing.mjs";

const bytes = (hex) => Uint8Array.from(Buffer.from(hex, "hex"));

test("the text a person signs is the text Rust builds, word for word", () => {
  const { request, signing_message } = vectors.share_request;
  const { signature, ...unsigned } = request;
  assert.equal(shareSigningMessage(unsigned), signing_message);
  // Upper case in the address and reply key, spaces round the header: the signed text is the lower-cased, trimmed one.
  const loud = {
    ...unsigned,
    paywall: unsigned.paywall.toUpperCase().replace("0X", "0x"),
    buyer: unsigned.buyer.toUpperCase().replace("0X", "0x"),
    reply_key: unsigned.reply_key.toUpperCase(),
    header: ` ${unsigned.header}\n`,
  };
  assert.equal(shareSigningMessage(loud), signing_message);
  // Any field changed changes the text.
  for (const [field, value] of [
    ["chain_id", 1],
    ["content_id", "00".repeat(36)],
    ["issued_at", 1],
    ["reply_key", "cd".repeat(32)],
    ["header", `${unsigned.header.slice(0, -2)}AA`],
  ]) {
    assert.notEqual(
      shareSigningMessage({ ...unsigned, [field]: value }),
      signing_message,
      field,
    );
  }
});

test("a person's key gives the address and the signatures Rust gives (personal_sign, 27 or 28 last)", async () => {
  const { private_key, address, signatures } = vectors.personal_sign;
  const key = bytes(private_key);
  assert.equal(addressOfKey(key), address);
  const signer = keySigner(key);
  assert.equal(signer.address, address);
  for (const { message, signature } of signatures) {
    assert.equal(await signer.signMessage(message), signature);
    assert.equal(signerOf(message, signature), address);
  }
  const { request, signing_message } = vectors.share_request;
  assert.equal(await signer.signMessage(signing_message), request.signature);
  // The digest is Ethereum's: a prefix, the length, the text.
  assert.equal(personalSignDigest("hello").length, 32);
  assert.notDeepEqual(personalSignDigest("hello"), personalSignDigest("hellp"));
});

test("a share Rust locked to a reply key opens with that key's secret, and with no other", () => {
  const { reply_secret, server_ephemeral_key, share, share_plain } =
    vectors.reply;
  const mine = replyKey(bytes(reply_secret));
  const got = openShare(mine, { ephemeral_key: server_ephemeral_key, share });
  assert.equal(Buffer.from(got).toString("hex"), share_plain);
  const other = replyKey(bytes("33".repeat(32)));
  assert.equal(
    openShare(other, { ephemeral_key: server_ephemeral_key, share }),
    null,
  );
  assert.equal(openShare(mine, { ephemeral_key: "zz", share }), null);
  assert.equal(
    openShare(mine, { ephemeral_key: server_ephemeral_key, share: "AAAA" }),
    null,
  );
  assert.equal(
    openShare(mine, {
      ephemeral_key: server_ephemeral_key,
      share: share.slice(0, -4),
    }),
    null,
  );
});

test("an answer that opens to something that is not 32 bytes of hex is not a share", () => {
  const mine = replyKey();
  const server = replyKey();
  const lock = (text) =>
    encrypt(text, getConversationKey(server.secret, mine.publicHex));
  const reply = (text) => ({
    ephemeral_key: server.publicHex,
    share: lock(text),
  });
  assert.ok(openShare(mine, reply("ab".repeat(32))));
  assert.equal(openShare(mine, reply("ab".repeat(31))), null);
  assert.equal(openShare(mine, reply("AB".repeat(32))), null);
  assert.equal(openShare(mine, reply("zz".repeat(32))), null);
  assert.equal(
    openShare(mine, { ephemeral_key: server.publicHex, share: 7 }),
    null,
  );
});
