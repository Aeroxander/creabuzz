import { Link2Off, X } from "lucide-react";
import { useMemo } from "react";

import { usePeopleWithWallets } from "@/features/launchpad/use-people";
import { Chip } from "@/shared/ui/chip";
import { MoreInfo } from "@/shared/ui/more-info";
import { useUserNames } from "@/features/profiles/use-profiles";

import { reviewerList } from "../../lib/contributor-project";

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/** An account address in a few characters, for the account nobody here is linked to. */
const shortAddress = (address: string) =>
  `${address.slice(0, 6)}…${address.slice(-4)}`;

export interface ReviewerEntry {
  address: string;
  /** The name shown for them when someone here linked this account, else null. */
  name: string | null;
}

/** The reviewers named in the box, each with the person's name when an account here is linked to that address. */
export function useReviewerEntries(reviewers: string): ReviewerEntry[] {
  const people = usePeopleWithWallets();
  // A repeated address is one chip: Remove takes every copy out of the box, so two chips would show one gone and one left.
  const named = useMemo(() => {
    const seen = new Set<string>();
    return reviewerList(reviewers).filter((entry) => {
      const key = entry.toLowerCase();
      if (!ADDRESS.test(entry) || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [reviewers]);
  const linked = useMemo(() => {
    const byAddress = new Map<string, string>();
    for (const person of people.data ?? [])
      byAddress.set(person.address.toLowerCase(), person.pubkey);
    return byAddress;
  }, [people.data]);
  const keys = useMemo(
    () =>
      named
        .map((address) => linked.get(address.toLowerCase()))
        .filter((key): key is string => key !== undefined),
    [named, linked],
  );
  const nameOf = useUserNames(keys);
  return named.map((address) => {
    const key = linked.get(address.toLowerCase());
    return { address, name: key ? nameOf(key) : null };
  });
}

/**
 * The people named as reviewers, one chip each: by name when an account here is linked to the address, else the short
 * address in amber, said in words ("Not linked to anyone here") so the colour is never the only sign. Each chip has its
 * own Remove button. Chips are read from the reviewers box, which stays the one place the list lives.
 */
export function ReviewerChips({
  entries,
  onRemove,
  readOnly = false,
}: {
  entries: readonly ReviewerEntry[];
  /** Absent when the chips are only read (the last step's summary). */
  onRemove?: (address: string) => void;
  readOnly?: boolean;
}) {
  if (entries.length === 0)
    return (
      <p
        className="text-sm text-muted-foreground"
        data-testid="contributor-reviewers-empty"
      >
        No one yet
      </p>
    );
  return (
    <>
      {entries.some((entry) => !entry.name) ? (
        <div className="flex flex-wrap items-center gap-2">
          <Chip
            data-testid="contributor-not-linked"
            icon={Link2Off}
            tone="warning"
          >
            Not linked
          </Chip>
          <MoreInfo label="What does it mean?">
            This address has no linked account on this server, so it shows as an
            address, not a name. It can still be named as a reviewer.
          </MoreInfo>
        </div>
      ) : null}
      <ul
        aria-label="Reviewers named"
        className="flex flex-wrap gap-2"
        data-testid="contributor-reviewers-picked"
      >
        {entries.map((entry) => {
          const who = entry.name ?? shortAddress(entry.address);
          return (
            <li
              className={`flex items-center gap-1 rounded-full py-1 pl-3 text-sm ${readOnly || !onRemove ? "pr-3" : "pr-1"} ${entry.name ? "bg-secondary" : "bg-amber-500/15 text-amber-900 dark:text-amber-100"}`}
              data-linked={entry.name ? "yes" : "no"}
              data-testid="contributor-reviewer-picked"
              key={entry.address.toLowerCase()}
              title={entry.address}
            >
              {entry.name ? (
                <span className="font-medium">{entry.name}</span>
              ) : (
                <>
                  <span className="font-mono text-xs">
                    {shortAddress(entry.address)}
                  </span>
                  <span className="sr-only">Not linked to anyone here</span>
                </>
              )}
              {readOnly || !onRemove ? null : (
                <button
                  aria-label={`Remove ${who}`}
                  className="flex h-6 w-6 items-center justify-center rounded-full hover:bg-foreground/10 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring max-sm:h-11 max-sm:w-11"
                  data-testid="contributor-reviewer-remove"
                  onClick={() => onRemove(entry.address)}
                  type="button"
                >
                  <X aria-hidden className="h-3.5 w-3.5" />
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}
