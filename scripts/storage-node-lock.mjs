// One copy of the storage node per key, and per data directory: two copies with one key would sign over each other's
// nonces, and two operators on one directory would fetch, check and prune the same files at once. A lock is a file
// made with O_EXCL holding the owner's process id; a lock whose process is gone is taken over.
import {
  closeSync,
  openSync,
  readFileSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Another copy of the program holds a lock: the sentence says which and what to do. */
export class LockHeld extends Error {}

/** Whether process `pid` still runs (a process that exists but is not ours counts as running). */
function running(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
}

/** Where the per-key lock lives: STORAGE_NODE_LOCK_DIR, else XDG_RUNTIME_DIR, else the system's temporary directory. */
export function lockDir(env) {
  return env.STORAGE_NODE_LOCK_DIR || env.XDG_RUNTIME_DIR || tmpdir();
}

/** The lock files a run takes: one for the key's address, and one in the data directory when there is one. */
export function lockPaths(config, env) {
  const paths = [
    join(
      lockDir(env),
      `creaton-storage-node-${config.address.toLowerCase()}.lock`,
    ),
  ];
  if (config.dataDir) paths.push(join(config.dataDir, ".storage-node.lock"));
  return paths;
}

/**
 * Take the lock at `path` for this process, taking over one whose process is gone (`alive` decides; tests pass their
 * own). Gives a function that lets it go again (only while it is still this process's). Throws LockHeld when another
 * running copy holds it.
 */
export function takeLock(path, { pid = process.pid, alive = running } = {}) {
  for (let tries = 0; tries < 2; tries += 1) {
    try {
      const fd = openSync(path, "wx", 0o600);
      try {
        writeSync(fd, `${pid}\n`);
      } finally {
        closeSync(fd);
      }
      return () => {
        try {
          if (Number(readFileSync(path, "utf8").trim()) === pid)
            unlinkSync(path);
        } catch {
          // already gone
        }
      };
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
    }
    let owner = Number.NaN;
    try {
      owner = Number(readFileSync(path, "utf8").trim());
    } catch {
      continue; // let go between the open and the read: try again
    }
    if (Number.isInteger(owner) && owner > 0 && alive(owner))
      throw new LockHeld(
        `Another copy of the storage node (process ${owner}) is already running with this key or data directory. Stop it first, or remove ${path} if no copy is running.`,
      );
    try {
      unlinkSync(path); // its process is gone: take it over
    } catch {
      // someone else took it over first: the next open decides
    }
  }
  throw new LockHeld(
    `Another copy of the storage node is starting with this key or data directory. Wait for it, or stop it, and start again.`,
  );
}

/** Take every lock in `paths`, letting go of those taken when one is held; gives one function that lets go of all. */
export function takeLocks(paths, options) {
  const releases = [];
  try {
    for (const path of paths) releases.push(takeLock(path, options));
  } catch (error) {
    for (const release of releases.reverse()) release();
    throw error;
  }
  return () => {
    for (const release of releases.reverse()) release();
  };
}
