import assert from "node:assert/strict";
import { test } from "node:test";
import { lockPlaceOf } from "./lock-place.ts";

const HASH = "ab".repeat(32);

test("the place is the server the list is on and the hash of the list, nothing else of the address", () => {
  assert.deepEqual(
    lockPlaceOf(`https://files.example.com:8443/m/${HASH}?x=1#y`, HASH),
    {
      host: "https://files.example.com:8443",
      list: HASH,
    },
  );
});

test("a hash that is not 64 lower-case hex, or an address that is no address, gives no place", () => {
  assert.equal(lockPlaceOf("https://a.example/x", HASH.toUpperCase()), null);
  assert.equal(lockPlaceOf("https://a.example/x", HASH.slice(2)), null);
  assert.equal(lockPlaceOf("https://a.example/x", ""), null);
  assert.equal(lockPlaceOf("not a url", HASH), null);
  assert.equal(lockPlaceOf("", HASH), null);
});
