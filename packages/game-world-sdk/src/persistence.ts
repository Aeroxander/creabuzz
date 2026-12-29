import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, unlink } from "node:fs/promises";
import path from "node:path";

/** Persistence seam. JSON first; a Postgres adapter can implement the same two methods later. */
export interface SnapshotStore<T> {
  load(): Promise<T | null>;
  save(snapshot: T): Promise<void>;
}

/** In-memory store for tests and ephemeral worlds. Values are cloned on save/load. */
export class MemorySnapshotStore<T> implements SnapshotStore<T> {
  private snapshot: T | null = null;

  async load(): Promise<T | null> {
    return this.snapshot === null ? null : (JSON.parse(JSON.stringify(this.snapshot)) as T);
  }

  async save(snapshot: T): Promise<void> {
    this.snapshot = JSON.parse(JSON.stringify(snapshot)) as T;
  }
}

export interface JsonFileStoreOptions<T> {
  pretty?: boolean;
  /** Optional runtime validation of restored snapshots. Returning false rejects the snapshot. */
  validate?: (value: unknown) => value is T;
}

/**
 * Atomic JSON snapshot store.
 *
 * Writes go to a temp file in the same directory, are fsynced, then renamed
 * over the target. A crash therefore leaves either the previous snapshot or
 * the new one, never a truncated file. Saves are serialized within the process;
 * use `InstanceLock` to enforce one writer across processes.
 */
export class JsonFileStore<T> implements SnapshotStore<T> {
  readonly filePath: string;
  private readonly pretty: boolean;
  private readonly validate?: (value: unknown) => value is T;
  private queue: Promise<void> = Promise.resolve();

  constructor(filePath: string, options: JsonFileStoreOptions<T> = {}) {
    if (!filePath) throw new Error("persistence: filePath must be non-empty");
    this.filePath = filePath;
    this.pretty = options.pretty ?? true;
    this.validate = options.validate;
  }

  async load(): Promise<T | null> {
    let raw: string;
    try {
      raw = await readFile(this.filePath, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
    let value: unknown;
    try {
      value = JSON.parse(raw) as unknown;
    } catch {
      throw new Error(`persistence: snapshot at ${this.filePath} is not valid JSON`);
    }
    if (this.validate && !this.validate(value)) {
      throw new Error(`persistence: snapshot at ${this.filePath} failed validation`);
    }
    return value as T;
  }

  /** Save a snapshot atomically. Concurrent calls are queued in order. */
  save(snapshot: T): Promise<void> {
    const serialized = `${JSON.stringify(snapshot, null, this.pretty ? 2 : 0)}\n`;
    const write = this.queue.then(() => this.writeAtomic(serialized));
    // Keep the queue alive after a failed write; the caller still receives the rejection.
    this.queue = write.catch(() => undefined);
    return write;
  }

  /** Wait until every queued write has settled. Used by host shutdown before releasing locks. */
  async whenIdle(): Promise<void> {
    await this.queue;
  }

  private async writeAtomic(serialized: string): Promise<void> {
    await mkdir(path.dirname(this.filePath), { recursive: true });
    const temporary = `${this.filePath}.${process.pid}.${randomUUID()}.tmp`;
    const handle = await open(temporary, "wx", 0o600);
    try {
      try {
        await handle.writeFile(serialized, "utf8");
        await handle.sync();
      } finally {
        await handle.close();
      }
      await rename(temporary, this.filePath);
    } catch (error) {
      // Clean up on any failure after the temp file exists (write, sync, close
      // or rename), so a failed write cannot leak one .tmp file per attempt.
      await unlink(temporary).catch(() => undefined);
      throw error;
    }
  }
}

/** Read a lock file, distinguishing "missing" from an I/O error that must not look like a free lock. */
async function readLockFile(lockPath: string): Promise<string> {
  try {
    return await readFile(lockPath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw error;
  }
}

function processAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * Advisory single-writer lock file for a world shard's data directory. It stops
 * a second host process from opening the same world, which is required because
 * v0 supports one live writer per shard. Stale locks from dead processes are
 * reclaimed once.
 */
export class InstanceLock {
  readonly lockPath: string;
  private held = false;

  constructor(lockPath: string) {
    if (!lockPath) throw new Error("persistence: lockPath must be non-empty");
    this.lockPath = lockPath;
  }

  get isHeld(): boolean {
    return this.held;
  }

  /** Acquire the lock or throw with the holder's pid. */
  async acquire(): Promise<void> {
    await mkdir(path.dirname(this.lockPath), { recursive: true });
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const handle = await open(this.lockPath, "wx", 0o600);
        try {
          await handle.writeFile(JSON.stringify({ pid: process.pid, acquiredAt: Date.now() }), "utf8");
          await handle.sync();
        } finally {
          await handle.close();
        }
        this.held = true;
        return;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        // Only ENOENT means "no holder". A transient read error must not make
        // a live holder's lock look stale and let a second writer in.
        const raw = await readLockFile(this.lockPath);
        let holder = 0;
        try {
          holder = (JSON.parse(raw) as { pid?: number }).pid ?? 0;
        } catch {
          holder = 0;
        }
        if (processAlive(holder)) {
          throw new Error(`persistence: world lock ${this.lockPath} is held by live pid ${holder}`);
        }
        // Dead or corrupt holder: reclaim and retry once.
        await unlink(this.lockPath).catch(() => undefined);
      }
    }
    throw new Error(`persistence: could not acquire world lock ${this.lockPath}`);
  }

  /** Release the lock if this instance holds it. */
  async release(): Promise<void> {
    if (!this.held) return;
    this.held = false;
    const raw = await readLockFile(this.lockPath);
    let holder = 0;
    try {
      holder = (JSON.parse(raw) as { pid?: number }).pid ?? 0;
    } catch {
      holder = 0;
    }
    if (holder === process.pid) await unlink(this.lockPath).catch(() => undefined);
  }
}

/** Run `fn` while holding an instance lock, releasing it even on failure. */
export async function withInstanceLock<T>(lockPath: string, fn: () => Promise<T>): Promise<T> {
  const lock = new InstanceLock(lockPath);
  await lock.acquire();
  try {
    return await fn();
  } finally {
    await lock.release();
  }
}
