/**
 * Keep a posted video stored by the storage network: choose how long and how many copies, see the price in play dollars
 * before anything is sent, then one press keeps each file in turn through the pot's wallet path. A run that stops
 * part-way lists what is kept and offers Finish, which reads the chain again first so nothing is paid twice. Escape and
 * Close always close it: the reads stop, and no further file is sent (a prompt already open in the wallet is answered
 * there, and the shared sender remembers its call). What it shows is decided by `lib/keep-view.ts` and said by
 * `lib/keep-copy.ts`; the work is `use-keep-stored.ts`.
 *
 * Lazy-loaded: a build that names no storage network never loads it.
 */

import type { StoredVideoRef } from "@creaton/core/social/post-video.ts";
import type { StorageNetworkSettings } from "@creaton/core/storage/storage-settings.ts";
import { LoaderCircle } from "lucide-react";
import { type RefObject, useEffect, useId, useRef } from "react";

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/shared/ui/alert-dialog";
import { Button } from "@/shared/ui/button";

import { dialogDescription } from "../../pot/lib/pot-dialog-words";
import { PotGate, usePotGateLink } from "../../pot/ui/PotGate";
import {
  copiesLabel,
  KEEP_COPIES_LABEL,
  KEEP_EARLIER_OPEN,
  KEEP_GATE_WHAT,
  KEEP_INTRO,
  KEEP_LENGTH_LABEL,
  KEEP_LOADING,
  KEEP_TITLE,
  monthsLabel,
} from "../lib/keep-copy";
import { storageNetwork } from "../lib/storage-network";
import { deliveryLine } from "../lib/keep-send-copy";
import { keepStandingLines, progressText } from "../lib/keep-view";
import { useKeepStored } from "../use-keep-stored";
import { KeepPress, KeepPrice, KeepResult } from "./KeepParts";

type Keep = ReturnType<typeof useKeepStored>;

interface DialogProps {
  video: StoredVideoRef;
  open: boolean;
  onClose: () => void;
  /** Where focus goes when the dialog closes: what opened it. */
  returnFocus: RefObject<HTMLElement | null>;
}

export default function KeepStoredDialog(props: DialogProps) {
  const settings = storageNetwork();
  // The entry points draw nothing without a storage network; this never draws one either.
  if (!settings) return null;
  return <KeepDialog {...props} settings={settings} />;
}

function KeepDialog({
  video,
  open,
  onClose,
  returnFocus,
  settings,
}: DialogProps & { settings: StorageNetworkSettings }) {
  const keep = useKeepStored({ settings, video });
  const close = () => {
    // The reads stop and no further file is sent.
    keep.stop();
    onClose();
  };
  const running =
    keep.phase === "reading" ||
    keep.phase === "sending" ||
    keep.delivery?.kind === "sending";
  const status =
    progressText(keep.phase, keep.progress) ??
    deliveryLine(keep.delivery) ??
    (keep.settling ? KEEP_EARLIER_OPEN : keep.loading ? KEEP_LOADING : "");
  return (
    <AlertDialog
      onOpenChange={(next) => {
        if (!next) close();
      }}
      open={open}
    >
      <AlertDialogContent
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto"
        data-testid="keep-dialog"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocus.current?.focus();
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{KEEP_TITLE}</AlertDialogTitle>
          <AlertDialogDescription>
            {`${KEEP_INTRO} ${dialogDescription()}`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <PotGate chainId={settings.chainId} what={KEEP_GATE_WHAT}>
          {() => <KeepBody keep={keep} />}
        </PotGate>
        <p
          aria-live="polite"
          className="flex items-center gap-2 text-sm text-muted-foreground"
          data-testid="keep-status"
          role="status"
        >
          {status ? (
            <>
              {running || keep.loading ? (
                <LoaderCircle
                  aria-hidden
                  className="h-4 w-4 shrink-0 motion-safe:animate-spin"
                />
              ) : null}
              {status}
            </>
          ) : null}
        </p>
        {keepStandingLines().map((line) => (
          <p
            className="text-xs text-muted-foreground"
            data-testid={`keep-${line.key}`}
            key={line.key}
          >
            {line.text}
          </p>
        ))}
        <AlertDialogFooter>
          <AlertDialogCancel data-testid="keep-close">Close</AlertDialogCancel>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Everything that needs the wallet: drawn by the gate once the person can send. */
function KeepBody({ keep }: { keep: Keep }) {
  // The gate keeps this drawn while the dialog is open: a wallet that changes under it is said here, with its press.
  const gate = usePotGateLink();
  const hold = gate?.hold;
  useEffect(() => hold?.(), [hold]);
  const held = gate?.held ?? null;
  const heldPress = useRef<HTMLButtonElement>(null);
  const isHeld = held !== null;
  // What happened is said, and focus goes to the press that fixes it.
  useEffect(() => {
    if (isHeld) heldPress.current?.focus();
  }, [isHeld]);

  const keptSoFar = keep.opened.length + keep.alreadyKept.length;
  const locked =
    keep.phase === "reading" ||
    keep.phase === "sending" ||
    (keep.phase === "stopped" && keptSoFar > 0);
  return (
    <div className="flex flex-col gap-4">
      {keep.phase === "done" ? null : <Choices disabled={locked} keep={keep} />}
      {keep.phase === "done" ? null : <KeepPrice keep={keep} />}
      <KeepResult keep={keep} />
      {held ? (
        <div className="flex flex-col gap-2" data-testid="keep-held">
          <p className="text-sm" role="alert">
            {held.sentence}
          </p>
          {held.problem ? (
            <p className="text-sm text-destructive" role="alert">
              {held.problem}
            </p>
          ) : null}
          {held.label ? (
            <Button
              aria-disabled={held.busy}
              className="self-start"
              onClick={held.press}
              ref={heldPress}
              size="sm"
              type="button"
              variant="outline"
            >
              {held.label}
            </Button>
          ) : null}
        </div>
      ) : null}
      <KeepPress held={held !== null} keep={keep} />
    </div>
  );
}

/** How long, and how many copies: native radios, each group named by its legend. */
function Choices({ keep, disabled }: { keep: Keep; disabled: boolean }) {
  const name = useId();
  if (keep.offered.length === 0) return null;
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:gap-8">
      <fieldset
        className="m-0 flex flex-col gap-1 border-0 p-0"
        disabled={disabled}
      >
        <legend className="mb-1 text-sm font-semibold">
          {KEEP_LENGTH_LABEL}
        </legend>
        {keep.offered.map((months) => (
          <label className="flex items-center gap-2 text-sm" key={months}>
            <input
              checked={keep.months === months}
              data-testid={`keep-months-${months}`}
              name={`${name}-months`}
              onChange={() => keep.setMonths(months)}
              type="radio"
              value={months}
            />
            {monthsLabel(months)}
          </label>
        ))}
      </fieldset>
      <fieldset
        className="m-0 flex flex-col gap-1 border-0 p-0"
        disabled={disabled}
      >
        <legend className="mb-1 text-sm font-semibold">
          {KEEP_COPIES_LABEL}
        </legend>
        {keep.copiesOffered.map((copies) => (
          <label className="flex items-center gap-2 text-sm" key={copies}>
            <input
              checked={keep.copies === copies}
              data-testid={`keep-copies-${copies}`}
              name={`${name}-copies`}
              onChange={() => keep.setCopies(copies)}
              type="radio"
              value={copies}
            />
            {copiesLabel(copies)}
          </label>
        ))}
      </fieldset>
    </div>
  );
}
