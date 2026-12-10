// The agent's public key line: written by the agent's program, read by the founder's page. Run with:
// node --experimental-strip-types --no-warnings --test src/pq/agent-key.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import {
  AGENT_KEY_PREFIX,
  agentPubkeyFile,
  checkOf,
  formatAgentKey,
  parseAgentKey,
} from "./agent-key.ts";
import { hex } from "./hex.ts";
import { keyHashOf, publicKeyOf } from "./mldsa.ts";
import { GRANT_WORDS } from "./pq-words.ts";
import { AGENT, AGENT2 } from "./pq-testing.mjs";

const key = publicKeyOf(AGENT);
const hash = keyHashOf(key);

test("a line is the prefix, the key as hex and 8 characters of the key's hash", () => {
  const line = formatAgentKey(key);
  const [name, version, body, check, ...rest] = line.split(":");
  assert.equal(`${name}:${version}:`, AGENT_KEY_PREFIX);
  assert.equal(body, hex(key).slice(2));
  assert.equal(check, hash.slice(2, 10));
  assert.equal(check, checkOf(hash));
  assert.deepEqual(rest, []);
  assert.equal(line.includes("\n"), false);
});

test("the reader takes back what the writer wrote, in every form the program saves", () => {
  const line = formatAgentKey(key);
  for (const text of [
    line,
    `  ${line}\n`,
    agentPubkeyFile(key),
    JSON.stringify({ publicKey: hex(key) }),
    JSON.stringify({ publicKey: hex(key), keyHash: hash }),
    hex(key),
    hex(key).slice(2),
  ]) {
    const read = parseAgentKey(text);
    assert.equal(read.ok, true, text.slice(0, 30));
    assert.equal(read.keyHash, hash);
    assert.deepEqual(read.publicKey, key);
  }
});

test("a line that was cut, changed or checked against another key is refused with its own sentence", () => {
  const line = formatAgentKey(key);
  const [name, version, body, check] = line.split(":");
  const flipped = `${body.slice(0, 100)}${body[100] === "a" ? "b" : "a"}${body.slice(101)}`;
  for (const [what, text] of [
    ["a character changed", [name, version, flipped, check].join(":")],
    ["cut short", [name, version, body.slice(0, -2), check].join(":")],
    ["no check part", `${name}:${version}:${body}:`],
    [
      "another key's check",
      [
        name,
        version,
        body,
        formatAgentKey(publicKeyOf(AGENT2)).split(":")[3],
      ].join(":"),
    ],
    ["a check that is not hex", [name, version, body, "zzzzzzzz"].join(":")],
  ]) {
    const read = parseAgentKey(text);
    assert.equal(read.ok, false, what);
    assert.equal(read.words, GRANT_WORDS.agentKeyChecksum, what);
  }
});

test("text that is not a key line at all is refused with the format sentence", () => {
  const line = formatAgentKey(key);
  const [name, , body, check] = line.split(":");
  for (const text of [
    "{",
    "{}",
    "[]",
    "null",
    '{"publicKey": 5}',
    '{"line": 5}',
    JSON.stringify({
      publicKey: hex(key),
      keyHash: keyHashOf(publicKeyOf(AGENT2)),
    }),
    JSON.stringify({ publicKey: hex(key), keyHash: 5 }),
    [name, "v2", body, check].join(":"),
    [name, "v1", body].join(":"),
    `${hex(key).slice(0, -2)}`,
    `${hex(key)}00`,
    `${hex(key).slice(0, -2)}zz`,
    "hello",
  ]) {
    const read = parseAgentKey(text);
    assert.equal(read.ok, false, text.slice(0, 30));
    assert.equal(read.words, GRANT_WORDS.agentKeyFormat, text.slice(0, 30));
  }
  assert.equal(parseAgentKey("").words, GRANT_WORDS.agentKeyEmpty);
  assert.equal(parseAgentKey("  \n").words, GRANT_WORDS.agentKeyEmpty);
});

test("the writer refuses bytes that are not a public key, and the file holds public data only", () => {
  assert.throws(() => formatAgentKey(new Uint8Array(32)), /1,952/);
  const file = JSON.parse(agentPubkeyFile(key));
  assert.deepEqual(Object.keys(file).sort(), [
    "keyHash",
    "line",
    "publicKey",
    "type",
  ]);
  assert.equal(file.type, "creaton/pq-agent-pubkey/v1");
});

test("a file that holds a seed, or anything besides a public key file's own fields, is refused and its secret is not echoed", () => {
  const seed = `${"c3".repeat(32)}`;
  const agentKeyFile = JSON.stringify({
    type: "creaton/pq-agent-key/v1",
    seed: `0x${seed}`,
    publicKey: hex(key),
    keyHash: hash,
  });
  const recoveryFile = JSON.stringify({
    type: "creaton/pq-recovery-file/v1",
    role: "recovery",
    seed,
    publicKey: hex(key),
    keyHash: hash,
    account: `0x${"11".repeat(20)}`,
    chain: 31337,
  });
  const noType = JSON.stringify({ seed, publicKey: hex(key) });
  const extra = JSON.stringify({ publicKey: hex(key), note: "hello" });
  const wrongType = JSON.stringify({
    type: "something/else",
    line: formatAgentKey(key),
  });
  for (const [what, text] of [
    ["the agent's private key file", agentKeyFile],
    ["the recovery file", recoveryFile],
    ["a seed beside a public key", noType],
    ["any other field", extra],
    ["another file type", wrongType],
  ]) {
    const read = parseAgentKey(text);
    assert.equal(read.ok, false, what);
    assert.equal(read.words, GRANT_WORDS.agentKeyPrivate, what);
    assert.equal(JSON.stringify(read).includes(seed), false, what);
  }
  // an array or a number is not a public key file either
  assert.equal(parseAgentKey(`{"publicKey": ["x"]}`).ok, false);
  assert.equal(parseAgentKey("[1,2]").ok, false);
  // the public key file the program saves is still read
  assert.equal(parseAgentKey(agentPubkeyFile(key)).ok, true);
});
