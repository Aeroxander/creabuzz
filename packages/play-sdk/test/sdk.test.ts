import assert from "node:assert/strict";
import test from "node:test";
import { matchParamsFromSearch, PLAY_SDK_VERSION } from "../src/index.ts";

const base =
  "creatonMatchEndpoint=http%3A%2F%2F127.0.0.1%3A3110&creatonMatchRoom=abc_123&creatonMatchTicket=payload.sig";

test("match parameters are read and validated from the frame query", () => {
  assert.deepEqual(matchParamsFromSearch(`?${base}`), {
    endpoint: "http://127.0.0.1:3110",
    roomId: "abc_123",
    ticket: "payload.sig",
  });
  assert.equal(matchParamsFromSearch(""), null);
  assert.equal(
    matchParamsFromSearch(
      "?creatonMatchEndpoint=https%3A%2F%2Fgame.test&creatonMatchRoom=abc",
    ),
    null,
  );
  assert.equal(
    matchParamsFromSearch(
      "?creatonMatchEndpoint=javascript%3Aalert(1)&creatonMatchRoom=abc&creatonMatchTicket=x",
    ),
    null,
  );
  assert.equal(
    matchParamsFromSearch(
      "?creatonMatchEndpoint=http%3A%2F%2Fgame.test&creatonMatchRoom=not+valid&creatonMatchTicket=x",
    ),
    null,
  );
  assert.match(PLAY_SDK_VERSION, /^\d+\.\d+\.\d+$/);
});

test("a match response's host-share attribution is validated from the frame query", () => {
  const matchKey = `0x${"a".repeat(64)}`;
  const host = "0x4444444444444444444444444444444444444444";
  const attestation = `0x${"ab".repeat(65)}`;
  const query = `${base}&creatonMatchKey=${matchKey}&creatonMatchHostPayout=${host}&creatonMatchHostShareBps=2500&creatonMatchAttestation=${attestation}`;
  assert.deepEqual(matchParamsFromSearch(`?${query}`)?.attribution, {
    matchKey,
    host,
    hostShareBps: 2500,
    attestation,
  });
  assert.equal(
    matchParamsFromSearch(
      `?${query.replace("creatonMatchHostShareBps=2500", "creatonMatchHostShareBps=10001")}`,
    ),
    null,
  );
  assert.equal(
    matchParamsFromSearch(`?${query.replace(attestation, "0x1234")}`),
    null,
  );
  // Partial attribution params are refused rather than silently dropping the host split.
  assert.equal(
    matchParamsFromSearch(`?${base}&creatonMatchKey=${matchKey}`),
    null,
  );
});
