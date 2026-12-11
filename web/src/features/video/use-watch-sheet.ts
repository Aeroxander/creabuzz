import { useCallback, useEffect, useRef, useState } from "react";

import type { FailureWords } from "@creaton/core/client/readable-error.ts";
import { hexOf } from "@creaton/core/storage/seal-lock.ts";

import { accountInvites, accountKeys } from "./lib/account-keys";
import type { Invitee, InviteList } from "./lib/invite-list";
import type { PrivateKeys } from "./lib/private-keys";
import {
  letWatch,
  removeWatcher,
  republish,
  type WatchDeps,
} from "./lib/watch-actions";
import { watchFailure } from "./lib/watch-failure";
import {
  accountReadingSecret,
  findReadingKey,
  publishRecord,
  uploadBox,
} from "./lib/watch-wire";

/** What the last change did, for the sheet to say with the person's name. */
export type Outcome = {
  kind: "added" | "already" | "removed" | "not-ready";
  person: string;
} | null;

type Loaded = {
  keys: PrivateKeys;
  invites: InviteList;
  readingSecret: Uint8Array;
};

type Load =
  | { state: "loading" }
  /** This page cannot read the account's own secret: it cannot make a reading key or open the kept keys. */
  | { state: "no-secret" }
  | { state: "failed"; failure: FailureWords }
  | ({ state: "ready" } & Loaded);

/** The newest period the creator holds a key for, or null when there is none (no private video made here). */
function currentPeriod(keys: PrivateKeys, creator: string): number | null {
  const periods = keys
    .keys()
    .filter((entry) => entry.plan === creator)
    .map((entry) => entry.period);
  return periods.length > 0 ? Math.max(...periods) : null;
}

/**
 * The state of the "Let people watch" sheet: who is on the list now, whether the last change reached the server, and
 * the changes a creator can make. One change runs at a time; closing the sheet stops one that is still sending (the
 * list is then offered again as "not sent yet", never lost).
 */
export function useWatchSheet(creator: string) {
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [people, setPeople] = useState<Invitee[]>([]);
  const [notSent, setNotSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>(null);
  const [failure, setFailure] = useState<FailureWords | null>(null);
  const stop = useRef(new AbortController());
  const working = useRef(false);

  const refresh = useCallback(
    (from: Loaded) => {
      const period = currentPeriod(from.keys, creator);
      setPeople(period === null ? [] : from.invites.get(period).people);
      setNotSent(from.invites.notLive().length > 0);
    },
    [creator],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: opened once per sheet; `refresh` only reads `creator`
  useEffect(() => {
    const leaving = new AbortController();
    stop.current = leaving;
    (async () => {
      try {
        const [keys, invites, readingSecret] = await Promise.all([
          accountKeys(),
          accountInvites(),
          accountReadingSecret(),
        ]);
        if (leaving.signal.aborted) return;
        if (!keys || !invites || !readingSecret) {
          setLoad({ state: "no-secret" });
          return;
        }
        const loaded = { keys, invites, readingSecret };
        setLoad({ state: "ready", ...loaded });
        refresh(loaded);
      } catch (error) {
        if (!leaving.signal.aborted) {
          setLoad({ state: "failed", failure: watchFailure(error) });
        }
      }
    })();
    return () => leaving.abort();
  }, []);

  /** One change at a time: what it does, then what the sheet shows of it. */
  const run = useCallback(
    async (change: (deps: WatchDeps) => Promise<Outcome>) => {
      if (load.state !== "ready" || working.current) return;
      working.current = true;
      setBusy(true);
      setFailure(null);
      setOutcome(null);
      const deps: WatchDeps = {
        creator,
        readingSecret: load.readingSecret,
        keys: load.keys,
        invites: load.invites,
        upload: uploadBox,
        publish: (template) => publishRecord(template),
        signal: stop.current.signal,
      };
      try {
        const done = await change(deps);
        if (!stop.current.signal.aborted) setOutcome(done);
      } catch (error) {
        if (!stop.current.signal.aborted) setFailure(watchFailure(error));
      } finally {
        working.current = false;
        if (!stop.current.signal.aborted) {
          setBusy(false);
          refresh(load);
        }
      }
    },
    [load, creator, refresh],
  );

  const add = useCallback(
    (person: string) =>
      run(async (deps) => {
        const key = await findReadingKey(person);
        if (!key) return { kind: "not-ready", person };
        const done = await letWatch(deps, { person, key: hexOf(key) });
        return { kind: done, person };
      }),
    [run],
  );

  const remove = useCallback(
    (person: string) =>
      run(async (deps) => {
        const done = await removeWatcher(deps, person);
        return done === "removed" ? { kind: "removed", person } : null;
      }),
    [run],
  );

  const retry = useCallback(
    () =>
      run(async (deps) => {
        await republish(deps);
        return null;
      }),
    [run],
  );

  return { load, people, notSent, busy, outcome, failure, add, remove, retry };
}
