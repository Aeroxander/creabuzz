/**
 * The collapsed "Technical details": the account, the chain, the contract addresses, the key fingerprints and the gas facts,
 * including the line that the chain underneath is not quantum-safe. This is the one place the protocol's names and numbers
 * are said on the card (`technicalDetails`, `@creaton/core/pq/pq-words.ts`).
 */

import type { PqParts } from "@creaton/core/pq/pq-reads.ts";
import { technicalDetails } from "@creaton/core/pq/pq-words.ts";

import { TECH_WORDS } from "../lib/pq-card-words";

export function TechnicalDetails({
  chainId,
  factory,
  account,
  parts,
  ownerKeyHash,
  recoveryKeyHash,
}: {
  chainId: number;
  factory: string;
  account: string | null;
  parts: PqParts | null;
  ownerKeyHash: string | null;
  recoveryKeyHash: string | null;
}) {
  const lines = technicalDetails({
    chainId,
    factory,
    account,
    registry: parts?.registry ?? null,
    verifier: parts?.verifier ?? null,
  });
  return (
    <details className="text-sm" data-testid="agent-technical">
      <summary className="cursor-pointer font-medium">
        {TECH_WORDS.summary}
      </summary>
      <div className="mt-2 flex flex-col gap-2 text-muted-foreground">
        {lines.map((line) => (
          <p className="break-all" key={line}>
            {line}
          </p>
        ))}
        {parts ? (
          <p className="break-all">
            {TECH_WORDS.contracts(parts.implementation, parts.helper)}
          </p>
        ) : null}
        {ownerKeyHash && recoveryKeyHash ? (
          <p className="break-all" data-testid="agent-fingerprints">
            {TECH_WORDS.fingerprints(ownerKeyHash, recoveryKeyHash)}
          </p>
        ) : null}
      </div>
    </details>
  );
}
