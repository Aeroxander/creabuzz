// Pushing one file to the servers `chooseReceivers` named, with bounded tries (docs/next-version/STORAGE-DELIVERY.md).
// The caller supplies `send`, which sends the whole file to one server once (a browser streams it from where the file
// is kept, so the driver itself never holds a byte); this decides how many run at once, which to start, when to try again
// and when to stop. A push never throws and never makes the keep fail: what it came to is a summary the page can say in
// words, and the operators that were not reached fetch the file from the community's server as before.
//
// Bounds: at most `concurrency` files are in flight (each is one stream), each server gets at most `maxAttempts` tries
// with doubling, jittered waits (an operator's "try again in" is believed up to a minute), each try has a time limit, the
// whole push has one, and a caller's abort stops everything at once.

import {
  MAX_RETRY_AFTER_MS,
  type ReceiveTarget,
  type SendOutcome,
} from "./receive-choice.ts";

/** How one server ended up. */
export type PushStatus =
  /** It checked and kept the file. */
  | "stored"
  /** It will not take this file (a final answer). */
  | "refused"
  /** Every try failed, or time ran out. */
  | "failed"
  /** It was not tried: enough servers had taken the file, or the push was stopped first. */
  | "skipped";

/** What happened with one server. */
export interface PushResult {
  operator: string;
  status: PushStatus;
  /** How many tries were made. */
  attempts: number;
  /** In plain words, for a log; absent when stored. */
  reason?: string;
}

/** What a push came to. */
export interface PushSummary {
  /** How many servers the deal needed. */
  wanted: number;
  /** How many took the file. */
  stored: number;
  /** Whether the caller stopped it. */
  cancelled: boolean;
  /** One entry per chosen server, in the order chosen. */
  results: PushResult[];
}

/** Sends the whole file to `target` once; throws or returns `retry` for trouble that may pass. Must stop when `signal` aborts. */
export type PushSend = (
  target: ReceiveTarget,
  context: { signal: AbortSignal; attempt: number },
) => Promise<SendOutcome>;

/** The limits of one push, each with a default. */
export interface PushOptions {
  /** How many servers are sent to at once: the file is streamed once for each. Default 2. */
  concurrency?: number;
  /** Tries per server, the first included. Default 4. */
  maxAttempts?: number;
  /** The wait after the first failed try, in milliseconds; it doubles. Default 1000. */
  baseDelayMs?: number;
  /** The longest wait between tries. Default 30000. */
  maxDelayMs?: number;
  /** The longest one try may take. Default 15 minutes. */
  attemptTimeoutMs?: number;
  /** The longest the whole push may take. Default 30 minutes. */
  deadlineMs?: number;
  /** Stops the push: running tries are aborted and no more start. */
  signal?: AbortSignal;
  /** Waits `ms`, ending early when `signal` aborts. Default: a timer. */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  /** A number from 0 up to 1 for the waits' jitter. Default Math.random. */
  random?: () => number;
  /** The time now in milliseconds, to hold the push to its deadline. Default Date.now. */
  now?: () => number;
}

export const PUSH_DEFAULTS = {
  concurrency: 2,
  maxAttempts: 4,
  baseDelayMs: 1000,
  maxDelayMs: 30_000,
  attemptTimeoutMs: 15 * 60_000,
  deadlineMs: 30 * 60_000,
} as const;
/** The most servers one push may name, so a long list cannot make a long push. */
export const MAX_PUSH_TARGETS = 10;

function timerSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
  });
}

/** The wait before try `attempt + 1` (`attempt` tries have failed): doubling from the base, jittered between half and all of it. */
export function backoffMs(
  attempt: number,
  base: number,
  max: number,
  random: () => number,
): number {
  const full = Math.min(max, base * 2 ** Math.max(0, attempt - 1));
  return Math.floor(full * (0.5 + 0.5 * Math.min(1, Math.max(0, random()))));
}

/**
 * Push to `targets` in order until `wanted` of them have the file. A server is started only while the ones stored and
 * the ones running are fewer than `wanted`, so the spare servers are used only to replace a failure.
 */
export async function pushFile(
  targets: readonly ReceiveTarget[],
  wanted: number,
  send: PushSend,
  options: PushOptions = {},
): Promise<PushSummary> {
  const o = { ...PUSH_DEFAULTS, ...definedOnly(options) };
  const list = targets.slice(0, MAX_PUSH_TARGETS);
  const sleep = options.sleep ?? timerSleep;
  const random = options.random ?? Math.random;
  const now = options.now ?? Date.now;
  const started = now();
  const results: PushResult[] = list.map((t) => ({
    operator: t.operator,
    status: "skipped",
    attempts: 0,
    reason: "not needed",
  }));
  // One controller for the whole push: the caller's abort and the deadline both stop it.
  const stop = new AbortController();
  const onAbort = () => stop.abort();
  if (options.signal?.aborted) stop.abort();
  options.signal?.addEventListener("abort", onAbort, { once: true });
  let timedOut = false;
  const deadline = setTimeout(() => {
    timedOut = true;
    stop.abort();
  }, o.deadlineMs);
  let stored = 0;
  let running = 0;
  let next = 0;

  async function tryServer(index: number): Promise<void> {
    const target = list[index] as ReceiveTarget;
    const result = results[index] as PushResult;
    delete result.reason;
    for (let attempt = 1; attempt <= o.maxAttempts; attempt += 1) {
      if (stop.signal.aborted) {
        result.status = "skipped";
        result.reason = timedOut ? "the push ran out of time" : "stopped";
        return;
      }
      result.attempts = attempt;
      const one = new AbortController();
      const abortOne = () => one.abort();
      stop.signal.addEventListener("abort", abortOne, { once: true });
      const limit = setTimeout(() => one.abort(), o.attemptTimeoutMs);
      let outcome: SendOutcome;
      try {
        outcome = await send(target, { signal: one.signal, attempt });
      } catch {
        outcome = {
          kind: "retry",
          reason: one.signal.aborted
            ? "the server took too long"
            : "the server could not be reached",
        };
      } finally {
        clearTimeout(limit);
        stop.signal.removeEventListener("abort", abortOne);
      }
      if (outcome.kind === "stored") {
        result.status = "stored";
        delete result.reason;
        stored += 1;
        return;
      }
      if (stop.signal.aborted) {
        result.status = "skipped";
        result.reason = timedOut ? "the push ran out of time" : "stopped";
        return;
      }
      result.reason = outcome.reason;
      if (outcome.kind === "refused") {
        result.status = "refused";
        return;
      }
      result.status = "failed";
      if (attempt === o.maxAttempts) return;
      const wait = Math.max(
        backoffMs(attempt, o.baseDelayMs, o.maxDelayMs, random),
        Math.min(outcome.afterMs ?? 0, MAX_RETRY_AFTER_MS),
      );
      if (now() - started + wait >= o.deadlineMs) {
        result.reason = "there was no time left to try again";
        return;
      }
      await sleep(wait, stop.signal);
    }
  }

  await new Promise<void>((resolve) => {
    const pump = () => {
      while (
        next < list.length &&
        running < o.concurrency &&
        stored + running < wanted &&
        !stop.signal.aborted
      ) {
        const index = next;
        next += 1;
        running += 1;
        void tryServer(index).finally(() => {
          running -= 1;
          pump();
        });
      }
      if (running === 0) resolve();
    };
    pump();
  });
  clearTimeout(deadline);
  options.signal?.removeEventListener("abort", onAbort);
  const cancelled = options.signal?.aborted === true;
  if (stop.signal.aborted) {
    for (const result of results) {
      if (result.status === "skipped" && result.attempts === 0)
        result.reason = timedOut ? "the push ran out of time" : "stopped";
    }
  }
  return { wanted, stored, cancelled, results };
}

function definedOnly(options: PushOptions): Partial<typeof PUSH_DEFAULTS> {
  const out: Partial<Record<keyof typeof PUSH_DEFAULTS, number>> = {};
  for (const key of Object.keys(
    PUSH_DEFAULTS,
  ) as (keyof typeof PUSH_DEFAULTS)[]) {
    const value = options[key];
    if (typeof value === "number" && Number.isFinite(value) && value >= 0)
      out[key] = value;
  }
  // a zero or fractional count would never start or never end
  out.concurrency = Math.max(
    1,
    Math.floor(out.concurrency ?? PUSH_DEFAULTS.concurrency),
  );
  out.maxAttempts = Math.max(
    1,
    Math.floor(out.maxAttempts ?? PUSH_DEFAULTS.maxAttempts),
  );
  return out as Partial<typeof PUSH_DEFAULTS>;
}

/** What a push came to, in plain words for the page ("Sent to 2 of 3 servers; the rest will fetch it themselves."). */
export function describePush(summary: PushSummary): string {
  const { stored, wanted } = summary;
  const servers = (n: number) => (n === 1 ? "1 server" : `${n} servers`);
  if (summary.cancelled)
    return stored > 0
      ? `Sending was stopped after ${servers(stored)}; the rest will fetch it themselves.`
      : "Sending was stopped; the servers will fetch it themselves.";
  if (wanted === 0) return "Nothing needed to be sent.";
  if (stored >= wanted)
    return wanted === 1
      ? "Sent to 1 server."
      : `Sent to all ${wanted} servers.`;
  if (stored === 0)
    return "Could not send it to any server; they will fetch it themselves.";
  return `Sent to ${stored} of ${servers(wanted)}; the rest will fetch it themselves.`;
}
