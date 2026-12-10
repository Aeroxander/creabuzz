/**
 * Where the Agent wallet joins the project's Money card. This file is in the page's first load, so it stays light: it asks
 * only `lib/access.ts` (who is offered what) and loads the card's own chunk (`AgentWalletCard`, with all its cryptography)
 * only for the account that runs the project alone, on a build that names an agent wallet network. A signer of a Pair is
 * told in one sentence that the wallet is not offered for two signers yet. Anyone else, and a build with no network, get nothing and never fetch the chunk.
 */

import type { ProjectNumbers } from "@creaton/core/pot/record/numbers.ts";
import type { PqNetwork } from "@creaton/core/pq/pq-network.ts";
import { lazy, Suspense, useMemo } from "react";

import { PotGate, type PotReady } from "../../pot/ui/PotGate";
import { agentWalletAccess } from "../lib/access";
import { CARD_TITLE, NOT_READY_WORDS } from "../lib/pq-card-words";
import { pqNetwork } from "../lib/pq-network";

const AgentWalletCard = lazy(() => import("./AgentWalletCard"));

function Mounted({
  numbers,
  pq,
  ready,
}: {
  numbers: ProjectNumbers;
  pq: PqNetwork;
  ready: PotReady;
}) {
  const access = agentWalletAccess({ pq, numbers, account: ready.address });
  if (access.kind === "hidden") return null;
  if (access.kind === "pair")
    return (
      <section
        aria-labelledby="agent-wallet-pair-title"
        className="mt-4 flex flex-col gap-2 border-t border-border pt-4"
        data-testid="agent-wallet-pair"
      >
        <h3 className="text-sm font-semibold" id="agent-wallet-pair-title">
          {CARD_TITLE}
        </h3>
        <p className="text-sm">{access.words}</p>
      </section>
    );
  return (
    <Suspense
      fallback={
        <p
          className="mt-4 text-sm text-muted-foreground"
          data-testid="agent-wallet-loading"
          role="status"
        >
          {NOT_READY_WORDS.reading}
        </p>
      }
    >
      <AgentWalletCard numbers={numbers} pq={pq} ready={ready} />
    </Suspense>
  );
}

export function AgentWalletMount({ numbers }: { numbers: ProjectNumbers }) {
  const pq = useMemo(() => pqNetwork(), []);
  if (pq === null) return null;
  return (
    <PotGate chainId={numbers.chainId} quiet what="use the agent wallet">
      {(ready) => <Mounted numbers={numbers} pq={pq} ready={ready} />}
    </PotGate>
  );
}
