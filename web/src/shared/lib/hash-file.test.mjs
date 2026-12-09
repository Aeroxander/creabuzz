import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

import { hashFile } from "./hash-file.ts";

test("a file is hashed in slices to the same name as whole", async () => {
  // Over two 8 MiB slices, ending part-way into the third.
  const bytes = new Uint8Array(8 * 1024 * 1024 * 2 + 12345);
  for (let i = 0; i < bytes.length; i += 4096) bytes[i] = i % 251;
  const whole = createHash("sha256").update(bytes).digest("hex");
  assert.equal(await hashFile(new Blob([bytes])), whole);
  assert.equal(
    await hashFile(new Blob([])),
    createHash("sha256").digest("hex"),
  );
});

test("a stopped hash throws instead of finishing", async () => {
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    hashFile(new Blob([new Uint8Array(10)]), controller.signal),
  );
});
