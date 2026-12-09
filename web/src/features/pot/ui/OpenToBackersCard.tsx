/**
 * The founder's way to open a project to backers, on its page: what opening means, then the one thing that can be done
 * now (`lib/open-state.ts`). The network is asked whether the connected wallet account already opened it; if it did, or
 * this browser remembers a launch whose page is not tied yet, the only press is Finish linking, never a second launch.
 * Loaded only when the card is shown (`LaunchDetailPage`), so a page that never shows it never loads the money code.
 */

import { isLaunched } from "@creaton/core/pot/launch/launch-read.ts";
import { launchIdentity } from "@creaton/core/pot/launch/launch-ids.ts";
import type { PotNetwork } from "@creaton/core/pot/network.ts";
import { PLAY_MONEY_WORDS } from "@creaton/core/pot/record/pot-words.ts";
import { useQuery } from "@tanstack/react-query";
import { type RefObject, useEffect, useRef, useState } from "react";

import type { LaunchRecord } from "@/features/launchpad/models";
import { launchCoordinate } from "@/features/launchpad/models";
import { MONEY_HEADING_ID } from "@/features/launchpad/ui/ProjectPotCard";
import { Button } from "@/shared/ui/button";
import { Card } from "@/shared/ui/card";

import {
  type LaunchedRead,
  OPEN_HEADING_ID,
  openOffer,
} from "../lib/open-state";
import {
  CHECK_FAILED,
  CHECKING,
  LINKED,
  OPEN_MEANING,
  openTitle,
  UNLINKED,
} from "../lib/open-words";
import { potNetwork } from "../lib/pot-network";
import { potRead } from "../lib/pot-read";
import { focusLost } from "../lib/read-failure";
import { useOpenToBackers } from "../use-open-to-backers";
import { useFocusAfterRetry, useReadRetry } from "../use-read-retry";
import { OpenToBackersDialog } from "./OpenToBackersDialog";
import { PotGate, type PotReady } from "./PotGate";

type Open = ReturnType<typeof useOpenToBackers>;

/**
 * Tie this page to the launch: the one press once it is on the network. `remembered`: the key is this browser's note,
 * so the network is asked first whether it has that open.
 */
function FinishLinking({
  open,
  linkKey,
  action,
  remembered,
}: {
  open: Open;
  linkKey: string;
  action: RefObject<HTMLButtonElement | null>;
  remembered: boolean;
}) {
  return (
    <>
      <p className="text-sm" data-testid="open-unlinked">
        {UNLINKED}
      </p>
      <Button
        // Kept focusable while the tie is out, so a keyboard does not lose its place; a second press does nothing.
        aria-disabled={open.linking}
        className="self-start"
        data-testid="open-finish"
        onClick={() => void open.finish(linkKey, remembered)}
        ref={action}
        type="button"
      >
        {open.linking ? "Linking…" : "Finish linking"}
      </Button>
    </>
  );
}

/** What the card offers once a wallet account is connected: asked of the network for that account. */
function OpenReady({
  record,
  coordinate,
  ready,
  open,
  action,
  network,
}: {
  record: LaunchRecord;
  coordinate: string;
  ready: PotReady;
  open: Open;
  action: RefObject<HTMLButtonElement | null>;
  network: PotNetwork;
}) {
  const launcher = network.launcher;
  const { key } = launchIdentity({ coordinate }, ready.address);
  const readKey = ["pot", "launched", launcher, key];
  const launched = useQuery({
    queryKey: readKey,
    // A launch this browser remembers is finished, whatever this account has: nothing to ask.
    enabled: open.note === null,
    // Asked afresh every time, never kept, never retried on its own: "could not tell" is said, not guessed.
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: () => isLaunched(potRead(), launcher, key),
  });
  const retry = useReadRetry(launched, readKey);
  const read: LaunchedRead =
    retry.error !== null
      ? { status: "error" }
      : launched.isSuccess
        ? { status: "success", launched: launched.data }
        : { status: "pending" };
  const offer = openOffer({ note: open.note, read, accountKey: key });
  // Try again found the answer: its button is gone, so focus goes to the press in its place.
  useFocusAfterRetry(offer.kind === "failed", retry, () => action.current);
  const [dialog, setDialog] = useState(false);

  return (
    <>
      {offer.kind === "checking" ? (
        <p className="text-sm text-muted-foreground" role="status">
          {CHECKING}
        </p>
      ) : offer.kind === "failed" ? (
        <div className="flex flex-col gap-2" data-testid="open-check-failed">
          <p className="text-sm" role="alert">
            {CHECK_FAILED}
          </p>
          <Button
            className="self-start"
            data-testid="open-check-again"
            onClick={retry.retry}
            size="sm"
            type="button"
            variant="outline"
          >
            Try again
          </Button>
        </div>
      ) : offer.kind === "finish" && open.note === null ? (
        <FinishLinking
          action={action}
          linkKey={offer.key}
          open={open}
          remembered={false}
        />
      ) : offer.kind === "launch" ? (
        <Button
          className="self-start"
          data-testid="open-start"
          onClick={() => setDialog(true)}
          ref={action}
          type="button"
        >
          Open to backers
        </Button>
      ) : null}
      <OpenToBackersDialog
        alreadyOpen={offer.kind === "finish"}
        coordinate={coordinate}
        name={record.name}
        network={network}
        onClose={() => setDialog(false)}
        onLanded={open.landed}
        onStopped={() => void launched.refetch()}
        open={dialog}
        ready={ready}
        record={record}
        returnFocus={action}
      />
    </>
  );
}

/** "Open {name} to backers" on the founder's own project page: only on a build that names a pot network. */
export function OpenToBackersCard({ record }: { record: LaunchRecord }) {
  const network = potNetwork();
  return network ? <OpenCard network={network} record={record} /> : null;
}

function OpenCard({
  record,
  network,
}: {
  record: LaunchRecord;
  network: PotNetwork;
}) {
  const coordinate = launchCoordinate(record.author, record.id);
  const open = useOpenToBackers(record, coordinate, network);
  // The press in front of the person now (open, or finish linking): what the dialog gives focus back to.
  const action = useRef<HTMLButtonElement>(null);
  const done = useRef<HTMLParagraphElement>(null);
  const said = useRef<HTMLParagraphElement>(null);
  const linked = useRef(false);
  linked.current = open.linked;
  useEffect(() => {
    // Tied: Finish linking is gone, so focus goes to the sentence that says so.
    if (open.linked && focusLost(document.activeElement, document.body))
      done.current?.focus();
  }, [open.linked]);
  useEffect(() => {
    // A stop took the press away (the remembered open is gone from the network): focus goes to the sentence that says
    // so, never to the page's start.
    if (open.problem && focusLost(document.activeElement, document.body))
      said.current?.focus();
  }, [open.problem]);
  useEffect(
    () => () => {
      // The page now names the pot, so the Money card takes this card's place: focus goes to its heading.
      if (!linked.current) return;
      requestAnimationFrame(() => {
        if (focusLost(document.activeElement, document.body))
          document.getElementById(MONEY_HEADING_ID)?.focus();
      });
    },
    [],
  );
  return (
    <Card
      aria-labelledby={OPEN_HEADING_ID}
      className="flex flex-col gap-3 p-4"
      data-testid="open-to-backers"
      role="region"
    >
      {/* Focusable from code only: "Let people back this" on a just-started project brings the keyboard here. */}
      <h2
        className="text-base font-semibold outline-none"
        id={OPEN_HEADING_ID}
        tabIndex={-1}
      >
        {openTitle(record.name)}
      </h2>
      <p className="text-sm">{OPEN_MEANING}</p>
      <p
        className="text-sm text-muted-foreground"
        data-testid="open-play-money"
      >
        {PLAY_MONEY_WORDS}
      </p>
      {open.problem ? (
        <p
          className="text-sm text-destructive outline-none"
          data-testid="open-problem"
          ref={said}
          role="alert"
          tabIndex={-1}
        >
          {open.problem}
        </p>
      ) : null}
      {open.linked ? (
        <p
          className="text-sm outline-none"
          data-testid="open-linked"
          ref={done}
          role="status"
          tabIndex={-1}
        >
          {LINKED}
        </p>
      ) : (
        <>
          {/* A launch this browser remembers is finished from here, with or without a wallet. */}
          {open.note ? (
            <FinishLinking
              action={action}
              linkKey={open.note.key}
              open={open}
              remembered
            />
          ) : null}
          <PotGate
            chainId={network.chainId}
            quiet={open.note !== null}
            what="open this project to backers"
          >
            {(ready) => (
              <OpenReady
                action={action}
                coordinate={coordinate}
                network={network}
                open={open}
                ready={ready}
                record={record}
              />
            )}
          </PotGate>
        </>
      )}
    </Card>
  );
}
