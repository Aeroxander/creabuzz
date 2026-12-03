import assert from "node:assert/strict";
import { test } from "node:test";
import { sha256Hex } from "./file-hash.ts";

test("a file's hash needs no https: it works where the browser offers no crypto.subtle", async () => {
  const real = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  // As a phone on http://192.168.x.x sees it.
  Object.defineProperty(globalThis, "crypto", {
    value: {},
    configurable: true,
  });
  try {
    assert.equal(
      await sha256Hex(new Blob(["abc"])),
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  } finally {
    Object.defineProperty(globalThis, "crypto", real);
  }
});
