/**
 * One money step from a dialog on web: the press (`lib/pot-press.ts`, which re-reads the account, runs the optional
 * check and sends through the shared sender that never sends a step twice), one at a time, with whether it is running
 * and whether an earlier send of the same step is still out in this browser. The page's figures are read again once a
 * step landed, and the step is left for the project's Money card (`landedStepKey`), which asks for the server's record
 * again until one counts it.
 */

import type { PendingSend } from "@creaton/core/pot/send/pending-sends.ts";
import { pendingSend, sendKey } from "@creaton/core/pot/send/pending-sends.ts";
import type { MoneyWallet } from "@creaton/core/pot/send/wallet-types.ts";
import { useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";

import {
  type LandedStep,
  leaveStep,
} from "@/features/launchpad/lib/pot-refresh";

import {
  type PressInput,
  type PressOutcome,
  pressLatch,
  pressPot,
} from "./lib/pot-press";
import { rereadWallet } from "./use-pot-wallet";

/** What a dialog hands the press besides the sender, the account and the step's name. */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown
  ? Omit<T, K>
  : never;
export type PotPress = DistributiveOmit<
  PressInput,
  "wallet" | "account" | "action"
>;

export function usePotSend({
  wallet,
  account,
  action,
  pot,
}: {
  wallet: MoneyWallet;
  /** The account the dialog's numbers were read for. */
  account: string;
  /** The step's name: one runs at a time under it, and a call that is out is remembered under it. */
  action: string;
  /** The project's pot (the key of the server's record), whose Money card waits for a record that counts the step. */
  pot?: string;
}) {
  const latch = useMemo(pressLatch, []);
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  // Bumped after every press, so what is remembered as still out is read again.
  const [, setPressed] = useState(0);
  const earlier: PendingSend | null = pendingSend(sendKey(action, account));

  /** Press once; null when a press was already running (this one did nothing). */
  const press = (input: PotPress): Promise<PressOutcome | null> =>
    latch.run(async () => {
      setBusy(true);
      try {
        const outcome = await pressPot({ ...input, wallet, account, action });
        if (outcome.ok) {
          if (pot !== undefined)
            void leaveStep(
              {
                get: (key) => queryClient.getQueryData<LandedStep>(key),
                set: (key, step) => queryClient.setQueryData(key, step),
              },
              pot,
              () => wallet.blockNumber(),
              Date.now(),
            );
          // The record, the holding and every pot read on the page are asked again.
          void queryClient.invalidateQueries({
            queryKey: ["launchpad", "pot"],
          });
          void queryClient.invalidateQueries({ queryKey: ["pot"] });
        } else if (outcome.unverified) {
          // The step went out and may have changed what is read on the page: ask again.
          void queryClient.invalidateQueries({ queryKey: ["pot"] });
        } else if (outcome.accountChanged) {
          // The wallet changed account without the page hearing of it: ask it again, so closing and opening the dialog
          // (what the sentence says to do) reads for the account the wallet shows now.
          void rereadWallet(queryClient);
        }
        return outcome;
      } finally {
        setBusy(false);
        setPressed((n) => n + 1);
      }
    });

  return { busy, earlier, press };
}
