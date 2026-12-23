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
