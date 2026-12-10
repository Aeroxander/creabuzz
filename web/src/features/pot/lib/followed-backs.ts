/**
 * What people you follow back: "Jo backs Tide Maps" on Home, and "Backed by Jo and 2 others you follow" on a project's
 * row and its page. Present tense on purpose: a line comes from what a wallet holds in the server's newest signed record
 * (`@creaton/core/pot/social/backs.ts`), never from a dated event, so someone who took their money out is no longer named.
 *
 * Who is who comes from each person's own wallet link (kind 37017, `features/projects/lib/bindings.ts`): only their newest
 * link counts, and a withdrawn one names nobody. Bounded: the wallet links of at most `MOST_FOLLOWED` people are read, and
 * an answer that may be cut is said once (`followedNote`), never taken as "nobody you follow backs it".
 *
 * A line is only said when it is true now: a record whose holder list was cut, or older than a day, gives no line (who
 * else backs it is not known, and what it says may have changed); the project's own people backing it are not news.
 *
 * Pure and alias-free on purpose: `followed-backs.test.mjs` drives it under `node --test`; the screens only draw its answer.
 */

import {
  freshnessOf,
  type ProjectNumbers,
} from "@creaton/core/pot/record/numbers.ts";
import { backsOf, insiders } from "@creaton/core/pot/social/backs.ts";

import {
  type BindingEvent,
  canonicalBindingByPubkey,
  KIND_EVM_BINDING,
  parseBindingRecord,
} from "../../projects/lib/bindings.ts";

/** The most people you follow whose wallet links are read. */
export const MOST_FOLLOWED = 200;

/** Wallet links asked for per person: a person may have linked a few wallets over time. */
const LINKS_PER_PERSON = 5;

/** The people whose wallet links are asked for: who the reader follows, never the reader, at most `MOST_FOLLOWED`. */
export function followedToAsk(
  following: readonly string[],
  reader: string | null,
): { people: string[]; cut: boolean } {
  const others = [...new Set(following)].filter((key) => key !== reader);
  return {
    people: others.slice(0, MOST_FOLLOWED),
    cut: others.length > MOST_FOLLOWED,
  };
}

/** The request for those people's wallet links: their own records only. */
export function walletsFilter(people: readonly string[]) {
  return {
    kinds: [KIND_EVM_BINDING],
    authors: [...people],
    limit: people.length * LINKS_PER_PERSON,
  };
}

/** Each person's linked wallet, and whether the answer was whole (it did not fill its limit). */
export interface FollowedWallets {
  walletByPerson: Map<string, string>;
  whole: boolean;
}

/**
 * The wallet each asked person links now: their newest link, a withdrawn one leaving them out (an older live link never
 * comes back behind it). A record by anyone not asked about is ignored.
 */
export function walletsOf(
  events: readonly BindingEvent[],
  people: readonly string[],
): FollowedWallets {
  const asked = new Set(people);
  const records = events.flatMap((event) => {
    if (!asked.has(event.pubkey)) return [];
    const record = parseBindingRecord(event);
    return record ? [record] : [];
  });
  const walletByPerson = new Map<string, string>();
  for (const [person, record] of canonicalBindingByPubkey(records))
    if (!record.revoked) walletByPerson.set(person, record.address);
  return {
    walletByPerson,
    whole: events.length < walletsFilter(people).limit,
  };
}

/** Who you follow backs what. */
export interface FollowedBacks {
  /** For each project (by coordinate), the people you follow who back it now, the biggest holding first. */
  byProject: Map<string, string[]>;
  /** Some project's holder list was cut, so someone you follow may back it unseen. */
  cut: boolean;
}

/**
 * The people you follow who back each project now. A project with none, a record whose holder list was cut or one older
 * than a day has no entry. The project's founder (by key) and anyone whose wallet is one of the project's own accounts
 * are left out.
 */
export function followedBacks(
  records: ReadonlyMap<string, ProjectNumbers>,
  walletByPerson: ReadonlyMap<string, string>,
  now: number,
): FollowedBacks {
  const coordinateOf = new Map<string, string>();
  const usable: ProjectNumbers[] = [];
  let cut = false;
  for (const [coordinate, numbers] of records) {
    if (freshnessOf(numbers, now).level === "stale") continue;
    if (numbers.truncated) {
      cut = true;
      continue;
    }
    coordinateOf.set(numbers.key, coordinate);
    usable.push(numbers);
  }
  const byKey = new Map(usable.map((n) => [n.key, n]));
  const out = new Map<string, { person: string; shares: bigint }[]>();
  for (const back of backsOf(usable, walletByPerson).backs) {
    const coordinate = coordinateOf.get(back.project);
    const numbers = byKey.get(back.project);
    if (!coordinate || !numbers) continue;
    if (coordinate.split(":")[1] === back.person) continue;
    const wallet = walletByPerson.get(back.person)?.toLowerCase() ?? "";
    if (insiders(numbers).has(wallet)) continue;
    const list = out.get(coordinate) ?? [];
    list.push({ person: back.person, shares: back.shares });
    out.set(coordinate, list);
  }
  const byProject = new Map(
    [...out].map(([coordinate, list]) => [
      coordinate,
      list
        .sort((a, b) =>
          a.shares !== b.shares
            ? a.shares > b.shares
              ? -1
              : 1
            : a.person < b.person
              ? -1
              : 1,
        )
        .map((b) => b.person),
    ]),
  );
  return { byProject, cut };
}

/**
 * "Backed by Jo and 2 others you follow", on a project's row and page. `names` are the ones with a name to show (the
 * first two are used), `known` is how many people you follow back it. Null when none do.
 */
export function backedByLine(
  names: readonly string[],
  known: number,
): string | null {
  if (known <= 0) return null;
  const [first, second] = names;
  if (!first)
    return known === 1
      ? "Backed by 1 person you follow"
      : `Backed by ${known} people you follow`;
  if (known === 1) return `Backed by ${first}, who you follow`;
  if (known === 2 && second)
    return `Backed by ${first} and ${second}, who you follow`;
  const others = known - 1;
  return `Backed by ${first} and ${others === 1 ? "1 other" : `${others} others`} you follow`;
}

/**
 * Who backs a project, said before its name on Home: "Jo backs", "Jo and Sam back", "Jo and 2 others you follow back".
 * Null when none do.
 */
export function backsLead(
  names: readonly string[],
  known: number,
): string | null {
  if (known <= 0) return null;
  const [first, second] = names;
  if (!first)
    return known === 1
      ? "1 person you follow backs"
      : `${known} people you follow back`;
  if (known === 1) return `${first} backs`;
  if (known === 2 && second) return `${first} and ${second} back`;
  const others = known - 1;
  return `${first} and ${others === 1 ? "1 other" : `${others} others`} you follow back`;
}

/** Home's order: the projects most people you follow back first, then by coordinate so it never flickers. */
export function homeOrder(
  backs: ReadonlyMap<string, readonly string[]>,
): string[] {
  return [...backs]
    .sort(([a, x], [b, y]) =>
      x.length !== y.length ? y.length - x.length : a < b ? -1 : 1,
    )
    .map(([coordinate]) => coordinate);
}

/** Said under the lines when some of them may be missing. */
export const FOLLOWED_PARTIAL =
  "Some backing by people you follow may be missing here. A project's page has its money.";

/**
 * Whether the lines may be missing someone: more people followed than are read, a wallet answer that filled its limit, a
 * project list that was cut, project records that failed or came back full, or a holder list that was cut.
 */
export function followedNote({
  followedCut,
  walletsWhole,
  recordsCut,
  recordsFailed,
  recordsUnsure,
  holdersCut,
}: {
  followedCut: boolean;
  walletsWhole: boolean;
  recordsCut: boolean;
  recordsFailed: number;
  recordsUnsure: number;
  holdersCut: boolean;
}): string | null {
  return followedCut ||
    !walletsWhole ||
    recordsCut ||
    recordsFailed > 0 ||
    recordsUnsure > 0 ||
    holdersCut
    ? FOLLOWED_PARTIAL
    : null;
}
