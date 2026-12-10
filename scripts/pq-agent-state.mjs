// What scripts/pq-agent.mjs keeps between runs, in its state folder: the payment lock (one payment on its way at a time,
// kept after a payment that did not finish so a retry cannot pay twice) and the record of requests it posted to the
// founder (bounded: one identical request in ten minutes, twenty in a day). Both are small JSON files written whole
// through a rename; a file that cannot be read is refused loudly and never treated as empty.
import {
  closeSync,
  openSync,
  readFileSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { join } from "node:path";

import { writeFileAtomic } from "./pq-agent-files.mjs";

/** The lock's file name and the request record's, in the state folder. */
export const LOCK_FILE = "pq-agent-pay.lock";
export const REQUESTS_FILE = "pq-agent-requests.json";

/** The most requests posted in a day, and the wait before the same one is posted again. */
export const MAX_REQUESTS_PER_DAY = 20;
export const SAME_REQUEST_SECONDS = 600;
const DAY = 86_400;

/** A file of the state folder that is there but cannot be read as what it should be. */
export class StateBad extends Error {
  constructor(file) {
    super("a state file is damaged");
    this.file = file;
  }
}

/** Another payment is on its way: the lock names it. */
export class PaymentOnItsWay extends Error {
  constructor(record) {
    super("a payment is still on its way");
    this.record = record;
  }
}

/** Whether process `pid` still runs (a process that exists but is not ours counts as running). */
function running(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
}

/** The longest a lock held by a running process is believed: past it the number is taken to be another process's. */
export const LOCK_MAX_AGE_SECONDS = 3_600;

function readLock(path) {
  let text;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw new StateBad(path);
  }
  try {
    const r = JSON.parse(text);
    if (
      !Number.isInteger(r.pid) ||
      !Number.isSafeInteger(r.startedAt) ||
      !(r.deadline === null || Number.isSafeInteger(r.deadline)) ||
      !(r.tx === null || /^0x[0-9a-fA-F]{64}$/.test(r.tx))
    )
      throw new Error("shape");
    return r;
  } catch {
    throw new StateBad(path);
  }
}

/**
 * Take the payment lock at `dir`/pq-agent-pay.lock for this process. The lock says the process, when it was taken, until
 * when a signed payment can still be accepted (`deadline`, set when one is signed) and the transaction sent (`tx`).
 * Taken only when there is none, or the one there no longer holds a payment back: its process is gone and either nothing
 * was signed, or the payment's time (the deadline and `skewSeconds` more, the most the clocks may be apart) has run out,
 * or its transaction has a receipt (`receiptOf(tx)`: the payment landed or failed). A lock whose process still runs holds
 * it for at most `LOCK_MAX_AGE_SECONDS`. Throws `PaymentOnItsWay` otherwise, `StateBad` for a lock file that is not one.
 * Gives `{sign(deadline), sent(tx), release()}`: `release` removes the lock; leaving it is how a payment that may still
 * land holds the next one back.
 */
export async function takePayLock(
  dir,
  {
    pid = process.pid,
    now,
    alive = running,
    receiptOf,
    skewSeconds = 300,
    detail = {},
  },
) {
  const path = join(dir, LOCK_FILE);
  for (let tries = 0; tries < 3; tries += 1) {
    const record = {
      pid,
      startedAt: now(),
      deadline: null,
      tx: null,
      ...detail,
    };
    try {
      const fd = openSync(path, "wx", 0o600);
      try {
        writeSync(fd, `${JSON.stringify(record)}\n`);
      } finally {
        closeSync(fd);
      }
      let mine = record;
      const save = (patch) => {
        mine = { ...mine, ...patch };
        writeFileAtomic(path, `${JSON.stringify(mine)}\n`);
      };
      return {
        sign: (deadline) => save({ deadline }),
        sent: (tx) => save({ tx }),
        release: () => {
          try {
            if (readLock(path)?.pid === pid) unlinkSync(path);
          } catch {
            // gone, or not ours any more
          }
        },
      };
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
    }
    const held = readLock(path);
    if (held === null) continue;
    const age = now() - held.startedAt;
    if (alive(held.pid) && age <= LOCK_MAX_AGE_SECONDS)
      throw new PaymentOnItsWay(held);
    // its process is gone (or it is too old to be believed): it holds back only a payment that may still land
    if (held.deadline !== null && now() <= held.deadline + skewSeconds) {
      let landed = false;
      if (held.tx) landed = (await receiptOf(held.tx)) !== null;
      if (!landed) throw new PaymentOnItsWay(held);
    }
    try {
      unlinkSync(path);
    } catch {
      // someone else took it over first: the next open decides
    }
  }
  throw new PaymentOnItsWay({
    pid: 0,
    startedAt: now(),
    deadline: null,
    tx: null,
  });
}

// --- The record of requests -----------------------------------------------------------------------------------------

/** One request in the record: what was asked, when, and whether the post went through. */
function readRequests(path) {
  let text;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    if (error?.code === "ENOENT") return [];
    throw new StateBad(path);
  }
  try {
    const json = JSON.parse(text);
    if (json?.version !== 1 || !Array.isArray(json.requests))
      throw new Error("shape");
    for (const r of json.requests)
      if (
        typeof r.key !== "string" ||
        !Number.isSafeInteger(r.at) ||
        typeof r.posted !== "boolean"
      )
        throw new Error("shape");
    return json.requests;
  } catch {
    throw new StateBad(path);
  }
}

/** The request record's path in a state folder. */
export const requestsPath = (dir) => join(dir, REQUESTS_FILE);

/**
 * Whether a request may be posted now, from the record at `path`: `{ok: true}`, or `{ok: false, why: "recently", minutes}`
 * when the same request (`key`) was posted in the last ten minutes, or `{ok: false, why: "too-many"}` when twenty
 * attempts were made in the last day. Throws `StateBad` for a record that cannot be read.
 */
export function mayRequest(path, key, now) {
  const requests = readRequests(path);
  const recent = requests.filter((r) => now - r.at < DAY);
  const same = recent.find(
    (r) => r.key === key && r.posted && now - r.at < SAME_REQUEST_SECONDS,
  );
  if (same)
    return {
      ok: false,
      why: "recently",
      minutes: Math.floor((now - same.at) / 60),
    };
  if (recent.length >= MAX_REQUESTS_PER_DAY)
    return { ok: false, why: "too-many" };
  return { ok: true };
}

/** Add an attempt to the record (the day's attempts only are kept), written whole through a rename. */
export function noteRequest(path, key, now, posted) {
  const requests = readRequests(path).filter((r) => now - r.at < DAY);
  requests.push({ key, at: now, posted });
  writeFileAtomic(path, `${JSON.stringify({ version: 1, requests })}\n`);
}

/** Mark the attempt made at `at` for `key` as posted. */
export function markPosted(path, key, at) {
  const requests = readRequests(path).map((r) =>
    r.key === key && r.at === at ? { ...r, posted: true } : r,
  );
  writeFileAtomic(path, `${JSON.stringify({ version: 1, requests })}\n`);
}
