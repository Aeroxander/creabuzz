/**
 * Who backs what, from the server's signed pot records and people's linked wallets. Pure: the lists that say "Jo backs
 * Tide Maps", a profile's backs and the "Most backed" order are all made here, so one test holds every rule.
 *
 * Only real holdings count: backer Shares in hand, as a signed record lists them (`holders`, RECORD-V2 section 2.11).
 * Team Shares are not a back, a removed launch says nothing, and a record whose holder list was cut at its cap never
 * says that a person does not back the project: it says it is not certain.
 */
import type {
  ProjectNumbers,
  RemovedNumbers,
} from "../record/numbers-types.ts";

/** Raw Share units in one Share. */
const SHARE = 1_000_000_000_000_000_000n;

/** A record as the readers give it: the numbers, or a launch that left the chain. */
export type PotRecord = ProjectNumbers | RemovedNumbers;

/** One person backing one project: the person's key, the project's chain key and the backer Shares their wallet holds. */
export interface Back {
  person: string;
  project: string;
  shares: bigint;
}

export interface Backs {
  /** Every person found holding backer Shares, biggest holding first within a project. */
  backs: Back[];
  /** Projects whose holder list was cut: a person not found backing one of them may still back it. */
  cut: string[];
  /** Projects whose holder list is whole: a person not found backing one of them does not back it. */
  whole: string[];
}

/** The newest record of each project, removed launches left out: two records of one project never count twice. */
function latestRecords(records: readonly PotRecord[]): ProjectNumbers[] {
  const byKey = new Map<string, ProjectNumbers>();
  for (const r of records) {
    if (r.removed) continue;
    const seen = byKey.get(r.key);
    if (
      !seen ||
      r.builtAt > seen.builtAt ||
      (r.builtAt === seen.builtAt && r.asOf.block > seen.asOf.block)
    )
      byKey.set(r.key, r);
  }
  return [...byKey.values()];
}

/**
 * Which person each wallet belongs to, by the lower-case address a record lists. A wallet two people say is theirs belongs to neither here: a link is only a claim,
 * and naming the wrong person as a backer is worse than naming nobody.
 */
function personByWallet(
  walletByPerson: ReadonlyMap<string, string>,
): Map<string, string> {
  const owner = new Map<string, string | null>();
  for (const [person, wallet] of walletByPerson) {
    const w = wallet.toLowerCase();
    owner.set(w, owner.has(w) && owner.get(w) !== person ? null : person);
  }
  const out = new Map<string, string>();
  for (const [w, person] of owner) if (person !== null) out.set(w, person);
  return out;
}

/**
 * "These people back these projects": for each record, the listed holders with backer Shares whose account is a person's
 * linked wallet (`walletByPerson`: a person's key to their wallet address).
 */
export function backsOf(
  records: readonly PotRecord[],
  walletByPerson: ReadonlyMap<string, string>,
): Backs {
  const people = personByWallet(walletByPerson);
  const backs: Back[] = [];
  const cut: string[] = [];
  const whole: string[] = [];
  for (const r of latestRecords(records)) {
    (r.truncated ? cut : whole).push(r.key);
    for (const h of r.holders) {
      if (h.shares <= 0n) continue;
      const person = people.get(h.account);
      if (person) backs.push({ person, project: r.key, shares: h.shares });
    }
  }
  return { backs, cut, whole };
}

/**
 * Whether `person` backs `project`, by an answer of `backsOf`: "unsure" when that project's list was cut or its record
 * was not read, never "no" for what a record could not say.
 */
export function backsProject(
  answer: Backs,
  person: string,
  project: string,
): "yes" | "no" | "unsure" {
  if (answer.backs.some((b) => b.person === person && b.project === project))
    return "yes";
  return answer.whole.includes(project) ? "no" : "unsure";
}

/**
 * The accounts of the project's own people: the founder, whoever runs it, its signers, its Team grants and its helpers.
 * A read record writes every address in lower case, as the holders are. Their backing is not someone from outside
 * vouching for the project, so neither "Most backed" nor a line about people you follow counts it.
 */
export function insiders(r: ProjectNumbers): Set<string> {
  return new Set([
    r.founder,
    r.runner.address,
    ...(r.runner.signers ?? []),
    ...r.team.grants.map((g) => g.member),
    ...r.agents.map((a) => a.agent),
  ]);
}

/** A project's standing among backers: the different people backing it and the money their Shares would take out now. */
export interface BackedStanding {
  record: ProjectNumbers;
  /** Accounts holding backer Shares, the project's own people left out. */
  backers: number;
  /** What those accounts' Shares would get if taken out now, in dollar units. */
  money: bigint;
}

/**
 * How many backers a project has and what they hold, its own people left out, so a founder cannot climb by backing their
 * own project. The record's count is whole even when its list was cut; an insider who is not listed cannot be left out.
 */
export function backedStanding(r: ProjectNumbers): BackedStanding {
  const own = insiders(r);
  let ownCount = 0;
  let ownShares = 0n;
  for (const h of r.holders)
    if (h.shares > 0n && own.has(h.account)) {
      ownCount += 1;
      ownShares += h.shares;
    }
  const outside =
    r.shares.backers > ownShares ? r.shares.backers - ownShares : 0n;
  return {
    record: r,
    backers: Math.max(0, r.holderCount - ownCount),
    money: (outside * r.value.leaveValue) / SHARE,
  };
}

/**
 * "Most backed": the most different backers first, then the most money they hold, then the chain key so the order never
 * flickers. One big backer never outranks many small ones.
 */
export function backersOrder(records: readonly PotRecord[]): BackedStanding[] {
  return latestRecords(records)
    .map(backedStanding)
    .sort((a, b) => {
      if (a.backers !== b.backers) return b.backers - a.backers;
      if (a.money !== b.money) return a.money > b.money ? -1 : 1;
      return a.record.key < b.record.key
        ? -1
        : a.record.key > b.record.key
          ? 1
          : 0;
    });
}
