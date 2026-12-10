/**
 * The Agent wallet on a project's page, for the account that runs the project alone: one lazy chunk (nothing here is in the
 * page's first load, and nothing is asked for on a build that names no agent wallet network, or for anyone else).
 *
 * It says first that this is a test. Before anything is signed or sent, the network's contracts are checked against the code
 * this build knows; a check that could not finish is a refusal with Try again, never a pass. The sections are `CreateSection`
 * (making the wallet), `FundSection`, `GrantSection`, `GrantsList`, `TakeSection`, `RecoverySection` and the collapsed
 * `TechnicalDetails`. What each offers is decided in `../lib/card-view.ts` and `../lib/grant-view.ts`.
 */

import type { ProjectNumbers } from "@creaton/core/pot/record/numbers.ts";
import type { PqNetwork } from "@creaton/core/pq/pq-network.ts";
import { PQ_PROMISE } from "@creaton/core/pq/pq-words.ts";
import { useEffect, useId, useRef } from "react";

import { useFocusAfterRetry } from "../../pot/use-read-retry";
import type { PotReady } from "../../pot/ui/PotGate";
import {
  CARD_INTRO,
  CARD_TITLE,
  NOT_READY_WORDS,
  PINS_WORDS,
  TEST_ONLY_WORDS,
} from "../lib/pq-card-words";
import { type AgentCtx, useAgentWallet } from "../use-agent-wallet";
import { CreateSection } from "./CreateSection";
import { FundSection } from "./FundSection";
import { GrantSection } from "./GrantSection";
import { GrantsList } from "./GrantsList";
import { RecoverySection } from "./RecoverySection";
import { TakeSection } from "./TakeSection";
import { TechnicalDetails } from "./TechnicalDetails";
import { ReadFailed, WALLET_BODY_ID, WalletAddress } from "./ui-bits";

/** The sections of a wallet that exists, once it has been read. */
function WalletBody({ ctx, ready }: { ctx: AgentCtx; ready: PotReady }) {
  const wallet = ctx.ready;
  const record = ctx.record;
  if (!wallet || !record) return null;
  const { account } = record;
  const state = wallet.account;
  return (
    <>
      <WalletAddress account={account} />
      <FundSection
        account={account}
        ctx={ctx}
        held={wallet.held}
        ready={ready}
      />
      <GrantSection
        account={account}
        ctx={ctx}
        held={wallet.held}
        ready={ready}
        state={state}
      />
      <GrantsList account={account} ctx={ctx} ready={ready} />
      <TakeSection
        account={account}
        ctx={ctx}
        epoch={state.epoch}
        held={wallet.held}
        ownerNonce={state.ownerNonce}
        ready={ready}
      />
      <RecoverySection
        account={account}
        ctx={ctx}
        now={wallet.now}
        ready={ready}
        state={state}
      />
    </>
  );
}

/** What the card shows once the network's contracts are trusted. */
function Trusted({ ctx, ready }: { ctx: AgentCtx; ready: PotReady }) {
  const heading = useRef<HTMLDivElement>(null);
  const { stage, wallet } = ctx;
  // Try again found the wallet: its button is gone, so focus goes to the card's own place.
  useFocusAfterRetry(
    ctx.walletQuery.isError,
    ctx.walletRetry,
    () => heading.current,
  );
  // The wallet got made on this page: the Create press (and the dialog it opened) went with its section, so focus goes to
  // the wallet's own place instead of being lost on the page. A page that opens on a wallet that exists is not touched.
  const making = stage.kind === "none" || stage.kind === "pending";
  const wasMaking = useRef(false);
  useEffect(() => {
    if (!making && wasMaking.current) {
      const lost =
        document.activeElement === null ||
        document.activeElement === document.body;
      if (lost) heading.current?.focus();
    }
    wasMaking.current = making;
  }, [making]);
  if (!ctx.keys)
    return (
      <p className="text-sm" data-testid="agent-storage-missing">
        {NOT_READY_WORDS.storageMissing}
      </p>
    );
  if (stage.kind === "unreadable")
    return (
      <p className="text-sm" data-testid="agent-record-unreadable" role="alert">
        {NOT_READY_WORDS.unreadableRecord}
      </p>
    );
  if (stage.kind === "none" || stage.kind === "pending") {
    // A wallet that was started may already be on the network: it is read first, so it is finished and not made twice.
    if (stage.kind === "pending" && ctx.walletRetry.error !== null)
      return (
        <ReadFailed
          retry={ctx.walletRetry}
          testId="agent-wallet-read-failed"
          words={NOT_READY_WORDS.readFailed}
        />
      );
    // The section stays while a wallet that was started is read again (Create waits): a step that stopped keeps its dialog
    // open with its sentence, and focus stays where the person was.
    return (
      <CreateSection
        ctx={ctx}
        ready={ready}
        reading={stage.kind === "pending" && wallet === null}
      />
    );
  }
  // The wallet exists (its record says it was made, or the network has it).
  return (
    <div
      className="flex flex-col gap-4 outline-none"
      id={WALLET_BODY_ID}
      ref={heading}
      tabIndex={-1}
    >
      {ctx.walletRetry.error !== null ? (
        <ReadFailed
          retry={ctx.walletRetry}
          testId="agent-wallet-read-failed"
          words={NOT_READY_WORDS.readFailed}
        />
      ) : wallet === null ? (
        <p
          className="text-sm text-muted-foreground"
          data-testid="agent-reading"
          role="status"
        >
          {NOT_READY_WORDS.reading}
        </p>
      ) : !wallet.exists ? (
        <ReadFailed
          retry={ctx.walletRetry}
          testId="agent-wallet-missing"
          words={NOT_READY_WORDS.notOnNetwork}
        />
      ) : !wallet.ok ? (
        <p className="text-sm" data-testid="agent-wallet-refused" role="alert">
          {wallet.words}
        </p>
      ) : (
        <WalletBody ctx={ctx} ready={ready} />
      )}
    </div>
  );
}

export default function AgentWalletCard({
  numbers,
  pq,
  ready,
}: {
  numbers: ProjectNumbers;
  pq: PqNetwork;
  ready: PotReady;
}) {
  const ctx = useAgentWallet({ numbers, pq, account: ready.address });
  const titleId = useId();
  const { pins } = ctx;
  const account = ctx.record?.account ?? null;
  const wallet = ctx.ready;
  return (
    <section
      aria-labelledby={titleId}
      className="mt-4 flex flex-col gap-3 border-t border-border pt-4"
      data-testid="agent-wallet"
    >
      <h3 className="text-sm font-semibold" id={titleId}>
        {CARD_TITLE}
      </h3>
      <p className="text-sm font-medium" data-testid="agent-test-only">
        {TEST_ONLY_WORDS}
      </p>
      <p className="text-sm text-muted-foreground">{CARD_INTRO}</p>
      <p className="text-sm text-muted-foreground" data-testid="agent-promise">
        {PQ_PROMISE}
      </p>
      {pins.parts ? (
        <Trusted ctx={ctx} ready={ready} />
      ) : pins.refusal ? (
        pins.canRetry ? (
          <ReadFailed
            retry={pins.retry}
            testId="agent-pins-refused"
            words={pins.refusal}
          />
        ) : (
          <p className="text-sm" data-testid="agent-pins-refused" role="alert">
            {pins.refusal}
          </p>
        )
      ) : (
        <p
          className="text-sm text-muted-foreground"
          data-testid="agent-pins-checking"
          role="status"
        >
          {PINS_WORDS.checking}
        </p>
      )}
      <TechnicalDetails
        account={account}
        chainId={pq.chainId}
        factory={pq.factory}
        ownerKeyHash={wallet?.account.ownerKeyHash ?? null}
        parts={pins.parts}
        recoveryKeyHash={wallet?.account.recoveryKeyHash ?? null}
      />
    </section>
  );
}
