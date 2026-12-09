/**
 * Open a project to backers: the founder's two numbers (the daily allowance and the Team pool) with their defaults, what
 * each means for a backer, the limits every project has, what can never change once it is open, the account that will run
 * it, and one press that sends one call. Creaton's settings are read when the dialog opens and again right before the
 * press: if they moved, nothing is sent and the new settings are shown; if the project turns out to be open already,
 * nothing is sent and Finish linking is said; if the founder's record (read again from the server) names a pot already,
 * nothing is sent. The call is made from exactly the two numbers and the settings on screen.
 */

import { isLaunched } from "@creaton/core/pot/launch/launch-read.ts";
import {
  launchIdentity,
  sharesName,
  sharesSymbol,
} from "@creaton/core/pot/launch/launch-ids.ts";
import { launchCallFor } from "@creaton/core/pot/launch/launch-plan.ts";
import {
  allowanceForBackers,
  DEFAULT_LAUNCH_DRAFT,
  fixedLimits,
  type LaunchDraft,
  launchTermsSentence,
  poolForBackers,
  readLaunchTerms,
  SETTINGS_MOVED_WORDS,
} from "@creaton/core/pot/launch/launch-terms.ts";
import type { PotNetwork } from "@creaton/core/pot/network.ts";
import { readLaunchOffer } from "@creaton/core/pot/pot-state.ts";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type RefObject, useId, useRef, useState } from "react";

import type { LaunchRecord } from "@/features/launchpad/models";
import {
  fetchOwnRecord,
  launchesQueryKey,
} from "@/features/launchpad/use-launches";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { TechnicalDetails } from "@/shared/ui/technical-details";

import { openAction } from "../lib/open-state";
import {
  ALREADY_OPEN,
  ALREADY_TIED,
  afterOpenWords,
  FINISH_INSTEAD,
  fingerprintWords,
  LOOK_LABEL,
  OFFER_FAILED,
  OPENED,
  OPENED_EARLIER,
  openTitle,
  pauseWords,
  runnerWords,
} from "../lib/open-words";
import { potRead } from "../lib/pot-read";
import { useFocusAfterRetry, useReadRetry } from "../use-read-retry";
import { PotDialog } from "./PotDialog";
import type { PotReady } from "./PotGate";

/** One of the two numbers: its box, what it means, why a value is refused, and what it means for a backer. */
function NumberBox({
  label,
  hint,
  value,
  onChange,
  problem,
  forBackers,
  testId,
  inputMode,
  inputRef,
}: {
  label: string;
  hint: string;
  value: string;
  onChange: (value: string) => void;
  problem: string | null;
  forBackers: string | null;
  testId: string;
  inputMode: "decimal" | "numeric";
  inputRef?: RefObject<HTMLInputElement | null>;
}) {
  const id = useId();
  const described = [
    `${id}-hint`,
    problem ? `${id}-problem` : null,
    forBackers ? `${id}-backers` : null,
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <div className="flex flex-col gap-1">
      <label className="text-sm font-medium" htmlFor={`${id}-box`}>
        {label}
      </label>
      <Input
        aria-describedby={described}
        aria-invalid={problem ? true : undefined}
        autoComplete="off"
        data-testid={testId}
        id={`${id}-box`}
        inputMode={inputMode}
        onChange={(event) => onChange(event.target.value)}
        ref={inputRef}
        value={value}
      />
      <p className="text-sm text-muted-foreground" id={`${id}-hint`}>
        {hint}
      </p>
      {problem ? (
        <p
          className="text-sm text-destructive"
          data-testid={`${testId}-problem`}
          id={`${id}-problem`}
          role="alert"
        >
          {problem}
        </p>
      ) : null}
      {forBackers ? (
        <p
          className="text-sm text-muted-foreground"
          data-testid={`${testId}-backers`}
          id={`${id}-backers`}
        >
          {forBackers}
        </p>
      ) : null}
    </div>
  );
}

export function OpenToBackersDialog({
  open,
  onClose,
  returnFocus,
  ready,
  network,
  coordinate,
  name,
  alreadyOpen,
  onLanded,
  onStopped,
  record,
}: {
  open: boolean;
  onClose: () => void;
  returnFocus: RefObject<HTMLElement | null>;
  ready: PotReady;
  network: PotNetwork;
  /** The project record's address ("37001:<pubkey>:<id>"): the project's id on the network is made from it. */
  coordinate: string;
  /** The project's name: the Shares are named after it. */
  name: string;
  /** The network says it is open already (or this browser remembers it is): nothing can be sent from here. */
  alreadyOpen: boolean;
  /** The launch landed, under `key` from `account`. */
  onLanded: (key: string, account: string) => void;
  /** A press stopped: the card asks the network again whether it is open already. */
  onStopped: () => void;
  /** The founder's project record: read again from the server right before the press. */
  record: LaunchRecord;
}) {
  const queryClient = useQueryClient();
  const { launcher, chainId } = network;
  const [draft, setDraft] = useState<LaunchDraft>(DEFAULT_LAUNCH_DRAFT);
  const offerKey = ["pot", "launch-offer", launcher];
  const offer = useQuery({
    queryKey: offerKey,
    enabled: open,
    // Read afresh every time the dialog opens, never kept for the next one.
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: () => readLaunchOffer(potRead(), launcher),
  });
  const retry = useReadRetry(offer, offerKey);
  const shown = retry.error === null ? offer.data : undefined;
  const terms = shown ? readLaunchTerms(draft, shown) : null;
  const project = { coordinate, name };
  const { projectId, key } = launchIdentity(project, ready.address);
  const call =
    shown && terms?.ok && !alreadyOpen
      ? launchCallFor({
          launcher,
          project,
          founder: ready.address,
          terms,
          offer: shown,
        })
      : null;
  const rate = useRef<HTMLInputElement>(null);
  const sectionId = useId();
  // Try again found the settings: its button is gone, so focus goes to the first box.
  useFocusAfterRetry(retry.error !== null, retry, () => rate.current);
  const set = (field: keyof LaunchDraft) => (value: string) =>
    setDraft((d) => ({ ...d, [field]: value }));

  return (
    <PotDialog
      account={ready.address}
      action={openAction(chainId, launcher, projectId)}
      calls={call ? [call] : null}
      chainId={chainId}
      confirmLabel={openTitle(name)}
      description="Putting the project on the network so people can back it"
      detail={terms?.ok ? `${terms.ratePpm}:${terms.teamPool}` : undefined}
      done={OPENED}
      doneEarlier={OPENED_EARLIER}
      landed={() => isLaunched(potRead(), launcher, key)}
      lookLabel={LOOK_LABEL}
      onClose={onClose}
      onLanded={() => onLanded(key, ready.address)}
      onStopped={onStopped}
      open={open}
      // The Money card that takes this card's place waits for a record that counts the new pot.
      pot={key}
      playMoney={network.playMoney}
      problemAction="launch"
      recheck={async () => {
        const now = await readLaunchOffer(potRead(), launcher);
        if (!shown || now.settingsHash !== shown.settingsHash) {
          // The dialog shows the new settings from here on; the sentence says why nothing was sent.
          await offer.refetch();
          return SETTINGS_MOVED_WORDS;
        }
        if (await isLaunched(potRead(), launcher, key)) {
          onStopped();
          return ALREADY_OPEN;
        }
        // The page may hold an older copy of the record: one tied to an opening meanwhile (from another device, or
        // another wallet account, whose key is not this one) is never opened a second time. The card gives way.
        const own = await fetchOwnRecord(record.author, record.id);
        if (own?.chainKey) {
          void queryClient.invalidateQueries({ queryKey: launchesQueryKey });
          return ALREADY_TIED;
        }
        return null;
      }}
      returnFocus={returnFocus}
      testId="open-dialog"
      title={openTitle(name)}
      wallet={ready.wallet}
    >
      {/* What arrives after the dialog opened (the settings, a failure) is read out. */}
      <div aria-live="polite" className="flex flex-col gap-3">
        {alreadyOpen ? (
          <p className="text-sm" data-testid="open-dialog-already">
            {FINISH_INSTEAD}
          </p>
        ) : retry.error !== null ? (
          <div className="flex flex-col gap-2" data-testid="open-offer-failed">
            <p className="text-sm">{OFFER_FAILED}</p>
            <Button
              className="self-start"
              onClick={retry.retry}
              size="sm"
              type="button"
              variant="outline"
            >
              Try again
            </Button>
          </div>
        ) : !shown ? (
          <p
            className="text-sm text-muted-foreground"
            data-testid="open-reading"
          >
            Reading the settings every project has…
          </p>
        ) : null}
      </div>
      {shown && !alreadyOpen ? (
        <>
          <p className="text-sm">
            You choose two numbers. Everything else is the same for every
            project.
          </p>
          <NumberBox
            forBackers={terms?.ok ? allowanceForBackers(terms.ratePpm) : null}
            hint="Percent of the project's money the team may draw a day. It starts at 0.10."
            inputMode="decimal"
            inputRef={rate}
            label="Daily allowance, percent a day"
            onChange={set("rate")}
            problem={terms && !terms.ok ? terms.rate : null}
            testId="open-rate"
            value={draft.rate}
          />
          <NumberBox
            forBackers={terms?.ok ? poolForBackers(terms.teamPool) : null}
            hint="Team Shares set aside for the people who build this. It starts at 10,000,000."
            inputMode="numeric"
            label="Team pool, Team Shares"
            onChange={set("pool")}
            problem={terms && !terms.ok ? terms.pool : null}
            testId="open-pool"
            value={draft.pool}
          />
          <section
            aria-labelledby={`${sectionId}-same`}
            className="flex flex-col gap-1.5"
            data-testid="open-limits"
          >
            <h3 className="text-sm font-semibold" id={`${sectionId}-same`}>
              The same for every project
            </h3>
            <ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm text-muted-foreground">
              {fixedLimits(shown).map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
            {shown.holderPause ? (
              <p className="text-sm" data-testid="open-pause">
                {pauseWords(shown.holderPause.lineDivisor)}
              </p>
            ) : null}
          </section>
          <section
            aria-labelledby={`${sectionId}-after`}
            className="flex flex-col gap-1.5"
            data-testid="open-after"
          >
            <h3 className="text-sm font-semibold" id={`${sectionId}-after`}>
              After you open it
            </h3>
            <p className="text-sm text-muted-foreground">
              {afterOpenWords(shown, name).cannot}
            </p>
            <p className="text-sm text-muted-foreground">
              {afterOpenWords(shown, name).can}
            </p>
          </section>
          <p className="text-sm" data-testid="open-runner">
            {runnerWords(ready.address)}
          </p>
          {terms?.ok ? (
            <p className="text-sm" data-testid="open-terms">
              {launchTermsSentence(name, terms)} Its Shares will be named{" "}
              {sharesName(name)} ({sharesSymbol(name)}). You sign once.
            </p>
          ) : null}
          <TechnicalDetails
            detail={fingerprintWords(shown.settingsHash)}
            testId="open-fingerprint"
          />
        </>
      ) : null}
    </PotDialog>
  );
}
