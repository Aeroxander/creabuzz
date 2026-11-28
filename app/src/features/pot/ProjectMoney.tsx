/**
 * The Money tab of a project: what the project holds and means for a person, what you hold and its Take out (the Back box is
 * in the top of the page, drawn once there),
 * and, for the people who run it, the allowance and the calls waiting for a second signer. Every money screen
 * of the test network says it is play money. Figures here are the server's record with its age; each sheet reads the chain.
 */
import { readFailureWords } from "@creaton/core/client/readable-error.ts";
import { mustSayPlayMoney } from "@creaton/core/pot/network.ts";
import { Banknote } from "lucide-react";
import type { ProfileMetadata } from "../../lib/profiles";
import type { Project } from "../project/project-record";
import { NotesCard } from "../tasks/chain/holder/NotesSection";
import { PlannedSection } from "../tasks/chain/holder/PlannedSection";
import { Button } from "../../ui/button";
import { Card } from "../../ui/card";
import { EmptyState } from "../../ui/empty-state";
import {
  freshnessOf,
  type ProjectNumbers,
  type RemovedNumbers,
} from "../money/numbers";
import { OwnershipLine } from "../money/OwnershipLine";
import { AllowanceSection } from "./AllowanceSection";
import { ChainOnlyShares } from "./ChainOnlyShares";
import { MoneyFacts, StaleMoney } from "./MoneyFacts";
import { PLAY_MONEY_WORDS } from "../money/copy";
import { targetOf } from "./target";
import { usePotWallet } from "./use-pot";
import { YourShares } from "./YourShares";

function PlayMoneyLine() {
  return (
    <p className="text-sm text-muted" data-testid="play-money">
      {PLAY_MONEY_WORDS}
    </p>
  );
}

export function ProjectMoney({
  projectName,
  chainKey,
  numbers,
  loading,
  error,
  onRetry,
  now,
  profiles,
  project,
}: {
  project?: Project;
  projectName: string;
  /** The chain key the founder's record names, or null. */
  chainKey: string | null;
  numbers: ProjectNumbers | RemovedNumbers | null | undefined;
  loading: boolean;
  error: unknown;
  onRetry: () => void;
  now: number;
  profiles: Record<string, ProfileMetadata> | undefined;
}) {
  const wallet = usePotWallet(
    numbers && !numbers.removed ? numbers.chainId : undefined,
  );
  if (loading) return <Card className="h-40 animate-pulse" />;
  if (error)
    return (
      <div className="flex flex-col gap-3">
        <EmptyState
          action={
            <Button onClick={onRetry} variant="secondary">
              Try again
            </Button>
          }
          title="The numbers could not be read"
        >
          {readFailureWords(error).text}
        </EmptyState>
        <ChainOnlyShares chainKey={chainKey} projectName={projectName} />
        <OwnershipLine className="text-sm text-muted" />
      </div>
    );
  if (!numbers || numbers.removed)
    return (
      <div className="flex flex-col gap-3">
        <EmptyState
          icon={<Banknote size={28} />}
          testId="money-none"
          title={
            numbers?.removed
              ? "Not on the network any more"
              : chainKey === null
                ? "Not open to backers yet"
                : "No numbers yet"
          }
        >
          <p>
            {numbers?.removed
              ? "This project's launch left the network, so it has no money to show."
              : chainKey === null
                ? "Nobody can back this project yet. When its founder launches it, its money shows here."
                : "The server has not read this project's money yet. This page looks again by itself for a couple of minutes."}
          </p>
        </EmptyState>
        {numbers?.removed ? null : (
          <ChainOnlyShares chainKey={chainKey} projectName={projectName} />
        )}
        <OwnershipLine className="text-sm text-muted" />
      </div>
    );
  const stale = freshnessOf(numbers, now).level === "stale";
  const target = targetOf(numbers);
  const queue =
    typeof numbers.tasks === "object" && numbers.tasks ? numbers.tasks : null;
  return (
    <div className="flex flex-col gap-3" data-testid="project-money">
      {mustSayPlayMoney(numbers.playMoney) ? <PlayMoneyLine /> : null}
      {stale ? (
        <StaleMoney numbers={numbers} />
      ) : (
        <MoneyFacts now={now} numbers={numbers} />
      )}
      <YourShares projectName={projectName} target={target} />
      <PlannedSection
        now={now}
        numbers={numbers}
        profiles={profiles}
        project={project ?? null}
      />
      {queue ? (
        <NotesCard
          anchor
          numbers={numbers}
          project={project ?? null}
          projectKey={numbers.key}
        />
      ) : null}
      <AllowanceSection address={wallet.address} now={now} numbers={numbers} />
      <OwnershipLine className="text-sm text-muted" />
    </div>
  );
}
