// The storage node's one-copy lock: held by a running process it refuses, left by a gone one it is taken over, let go
// only by its own process, and a run that cannot take all its locks keeps none. Run with:
// node --experimental-strip-types --no-warnings --test scripts/storage-node-lock.test.mjs
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  LockHeld,
  lockPaths,
  takeLock,
  takeLocks,
} from "./storage-node-lock.mjs";

const dir = () => mkdtempSync(join(tmpdir(), "storage-node-lock-"));

test("a lock held by a running process is refused; letting go frees it", () => {
  const path = join(dir(), "a.lock");
  const release = takeLock(path, { pid: 111, alive: () => true });
  assert.equal(readFileSync(path, "utf8").trim(), "111");
  assert.throws(
    () => takeLock(path, { pid: 222, alive: () => true }),
    (e) => e instanceof LockHeld && /process 111/.test(e.message),
  );
  release();
  assert.equal(existsSync(path), false);
  takeLock(path, { pid: 222, alive: () => true });
  assert.equal(readFileSync(path, "utf8").trim(), "222");
});

test("a lock whose process is gone is taken over", () => {
  const path = join(dir(), "a.lock");
  writeFileSync(path, "111\n");
  takeLock(path, { pid: 222, alive: (pid) => pid !== 111 });
  assert.equal(readFileSync(path, "utf8").trim(), "222");
});

test("a lock taken over by another process is not let go by the one that had it", () => {
  const path = join(dir(), "a.lock");
  const release = takeLock(path, { pid: 111, alive: () => true });
  writeFileSync(path, "222\n"); // 111 was thought gone and 222 took it over
  release();
  assert.equal(readFileSync(path, "utf8").trim(), "222");
});

test("when one of a run's locks is held, the ones it took are let go", () => {
  const d = dir();
  const [first, second] = [join(d, "key.lock"), join(d, "data.lock")];
  writeFileSync(second, "999\n");
  assert.throws(
    () => takeLocks([first, second], { pid: 111, alive: () => true }),
    LockHeld,
  );
  assert.equal(existsSync(first), false);
});

test("an operator takes one lock for its key and one in its data directory; a watcher only the first", () => {
  const address = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
  const env = { STORAGE_NODE_LOCK_DIR: "/locks" };
  assert.deepEqual(lockPaths({ address, dataDir: "/files" }, env), [
    "/locks/creaton-storage-node-0x70997970c51812dc3a010c7d01b50e0d17dc79c8.lock",
    "/files/.storage-node.lock",
  ]);
  assert.deepEqual(lockPaths({ address, dataDir: null }, env), [
    "/locks/creaton-storage-node-0x70997970c51812dc3a010c7d01b50e0d17dc79c8.lock",
  ]);
});
