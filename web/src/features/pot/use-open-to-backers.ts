/**
 * The two writes of opening a project to backers, and what this browser remembers between them.
 *
 * The launch goes to the network first (the dialog's press). The moment it is known to have landed, a note is written
 * (`lib/open-note.ts`, kept per server and pot network), and only then the founder's own record is changed to name the
 * key (`useChangeOwnRecord`, which reads the server's copy first and keeps everything else on it). The note is cleared
 * once the record names the key. A tie that failed is said, with Finish linking, which does the same tie again: as often
 * as needed, never a second launch.
 *
 * A tie from a remembered note asks the network first whether it has that open: the link is only ever written for a key
 * the network knows. A record that turns out to name another pot already is never replaced, and that nothing was tied is
 * said, not "open to backers".
 */

import { isLaunched } from "@creaton/core/pot/launch/launch-read.ts";
import type { PotNetwork } from "@creaton/core/pot/network.ts";
import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { toast } from "sonner";

import { launchesQueryKey } from "@/features/launchpad/use-launches";
import { useChangeOwnRecord } from "@/features/launchpad/use-own-record";
import type { LaunchRecord } from "@/features/launchpad/models";
import { relayWsUrl } from "@/shared/lib/relay-url";

import {
  browserStore,
  clearOpenNote,
  type OpenNote,
  readOpenNote,
  writeOpenNote,
} from "./lib/open-note";
import { linkChange, linkOutcome } from "./lib/open-state";
import {
  LINK_FAILED,
  LINKED,
  LINKED_ELSEWHERE,
  NOTE_CHECK_FAILED,
  NOTE_GONE,
} from "./lib/open-words";
import { potRead } from "./lib/pot-read";

export function useOpenToBackers(
  record: LaunchRecord,
  coordinate: string,
  network: PotNetwork,
) {
  const queryClient = useQueryClient();
  const change = useChangeOwnRecord();
  const place = {
    server: relayWsUrl(),
    chainId: network.chainId,
    launcher: network.launcher,
  };
  const where = `${place.server}|${place.chainId}|${place.launcher.toLowerCase()}|${coordinate}`;
  const [kept, setKept] = useState<{ where: string; note: OpenNote | null }>(
    () => ({ where, note: readOpenNote(browserStore(), place, coordinate) }),
  );
  // Another project, server or network on the same card: read its own note.
  const note =
    kept.where === where
      ? kept.note
      : readOpenNote(browserStore(), place, coordinate);
  if (kept.where !== where) setKept({ where, note });
  const [linking, setLinking] = useState(false);
  const [linked, setLinked] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // One tie at a time, whatever the button shows by then.
  const running = useRef(false);

  /** Forget the note: on the page and in this browser. */
  const forget = () => {
    clearOpenNote(browserStore(), place, coordinate);
    setKept({ where, note: null });
  };

  /**
   * Tie this page to the launch under `key`: the founder's record names it. Pressed again after a failure. `remembered`
   * is a tie from this browser's note rather than from a launch just seen landing or from the network's own answer: the
   * network is asked first whether it has that open.
   */
  const finish = async (key: string, remembered = false) => {
    if (running.current) return;
    running.current = true;
    setLinking(true);
    setProblem(null);
    try {
      if (remembered) {
        let known: boolean;
        try {
          known = await isLaunched(potRead(), network.launcher, key);
        } catch {
          // "Could not tell" is not "no": nothing is written and nothing forgotten.
          setProblem(NOTE_CHECK_FAILED);
          return;
        }
        if (!known) {
          // The network was reset or moved: the note points at nothing. The card asks the network for the connected
          // account instead, which offers opening it again.
          forget();
          setProblem(NOTE_GONE);
          return;
        }
      }
      const { before } = await change(record.id, (own) => linkChange(own, key));
      const outcome = linkOutcome(before, key);
      if (outcome === "elsewhere") {
        // The record names another pot: nothing was tied, and a link is never replaced from here. The note is kept, the
        // only memory of this open: once the page reads the record this card gives way to the Money card, which tells
        // the founder of it (`OtherOpening`) and lets them forget it.
        setProblem(LINKED_ELSEWHERE);
        toast.error(LINKED_ELSEWHERE);
        return;
      }
      // Written now, or already there: the note is no longer needed.
      clearOpenNote(browserStore(), place, coordinate);
      setLinked(true);
      toast.success(LINKED);
    } catch {
      setProblem(LINK_FAILED);
    } finally {
      running.current = false;
      setLinking(false);
      // The page reads the record again (it now names the pot, so the Money card takes this card's place), and the
      // pot's figures are asked for.
      void queryClient.invalidateQueries({ queryKey: launchesQueryKey });
      void queryClient.invalidateQueries({ queryKey: ["launchpad", "pot"] });
    }
  };

  /** The launch landed under `key` from `account`: remember it at once, then tie the page to it. */
  const landed = (key: string, account: string) => {
    const opened = { key: key.toLowerCase(), account: account.toLowerCase() };
    // Kept on the page even where the browser would not keep it: a refusal to store it must not lose the step.
    writeOpenNote(browserStore(), place, coordinate, opened);
    setKept({ where, note: opened });
    void finish(opened.key);
  };

  return { note, linking, linked, problem, finish, landed };
}
