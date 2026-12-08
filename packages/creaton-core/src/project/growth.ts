/**
 * A live project's growth numbers: how many users it has and its revenue last month, each saved with where it came
 * from.
 *
 * The numbers ride on the project's update records (kind 47003) as tags, one per number:
 *
 *   ["growth", "users", "<whole number>"]
 *   ["growth", "revenue", "<amount>", "<USD|EUR|GBP>"]     revenue last month
 *
 * Today the only source is the team: a number counts only when the founder or a team member signed the record (the
 * server already refuses tags it does not know from anyone else, and readers check again against the team as it stands).
 * Nothing about a number says it is true, so every number is shown as "Reported by the team". The source is worked out
 * from who signed, never read from a tag, so nobody can label their own number as checked. Later sources (a payment
 * provider, the chain) get their own label here.
 *
 * Pure and alias-free: `growth.test.mjs` drives it under `node --test`.
 */

/**
 * Where a project is, in its founder's word: still being built, or live (people use it or pay for it). Only a live
 * project shows growth numbers. Saved on the project record (`phase`).
 */
export type ProjectPhase = "building" | "live";

/** A record's `phase`, or null when it says neither (a record from before this was asked reads as being built). */
export function parsePhase(value: unknown): ProjectPhase | null {
  return value === "building" || value === "live" ? value : null;
}

export const GROWTH_CURRENCIES = ["USD", "EUR", "GBP"] as const;
export type GrowthCurrency = (typeof GROWTH_CURRENCIES)[number];

/** Where a number came from. One source for now. */
export type GrowthSource = "team";

export const GROWTH_SOURCE_LABEL: Record<GrowthSource, string> = {
  team: "Reported by the team",
};

/** The labels a number is shown under, the same for every project so two projects read alike. */
export const GROWTH_LABEL = {
  users: "Users",
  revenue: "Revenue last month",
} as const;

/** The largest numbers taken: well past any real project, small enough to stay exact. */
export const GROWTH_LIMITS = { users: 10_000_000_000, revenue: 1e12 } as const;

const TAG = "growth";

type Tags = readonly (readonly string[])[];

/** The numbers one record carries. Either may be missing. */
export interface GrowthNumbers {
  users?: number;
  revenue?: { amount: number; currency: GrowthCurrency };
}

/** What the founder typed: text as typed, empty for "not this time". */
export interface GrowthDraft {
  users: string;
  revenue: string;
  currency: GrowthCurrency;
}

export const EMPTY_GROWTH: GrowthDraft = {
  users: "",
  revenue: "",
  currency: "USD",
};

export function isGrowthCurrency(value: unknown): value is GrowthCurrency {
  return (GROWTH_CURRENCIES as readonly string[]).includes(value as string);
}

/** Spaces and thousands commas are how people type numbers; anything else is not a number here. */
function typed(value: string): string {
  return value.trim().replace(/[\s,]/g, "");
}

const WHOLE = /^\d{1,11}$/;
const MONEY = /^\d{1,13}(\.\d{1,2})?$/;

function wholeNumber(text: string): number | null {
  if (!WHOLE.test(text)) return null;
  const value = Number(text);
  return value <= GROWTH_LIMITS.users ? value : null;
}

function moneyAmount(text: string): number | null {
  if (!MONEY.test(text)) return null;
  const value = Number(text);
  return value <= GROWTH_LIMITS.revenue ? value : null;
}

/** Which box is wrong and why, or null when what was typed can be saved (empty boxes included). */
export function growthProblem(
  draft: GrowthDraft,
): { field: "users" | "revenue"; message: string } | null {
  const users = typed(draft.users);
  if (users !== "" && wholeNumber(users) === null)
    return { field: "users", message: "Write users as a whole number." };
  const revenue = typed(draft.revenue);
  if (revenue !== "" && moneyAmount(revenue) === null)
    return {
      field: "revenue",
      message: "Write revenue as an amount, like 420 or 420.50.",
    };
  return null;
}

/** The numbers a draft holds, or an empty object when it holds none (or holds something {@link growthProblem} refuses). */
export function growthFromDraft(draft: GrowthDraft): GrowthNumbers {
  if (growthProblem(draft)) return {};
  const users = typed(draft.users);
  const revenue = typed(draft.revenue);
  const currency = isGrowthCurrency(draft.currency) ? draft.currency : "USD";
  return {
    ...(users !== "" ? { users: Number(users) } : {}),
    ...(revenue !== ""
      ? { revenue: { amount: Number(revenue), currency } }
      : {}),
  };
}

export function hasGrowth(numbers: GrowthNumbers): boolean {
  return numbers.users !== undefined || numbers.revenue !== undefined;
}

/** The tags for these numbers, one per number. */
export function growthTags(numbers: GrowthNumbers): string[][] {
  const tags: string[][] = [];
  if (numbers.users !== undefined)
    tags.push([TAG, "users", String(numbers.users)]);
  if (numbers.revenue)
    tags.push([
      TAG,
      "revenue",
      String(numbers.revenue.amount),
      numbers.revenue.currency,
    ]);
  return tags;
}

/** "€420" or "$1,250.50". */
export function formatRevenue(
  amount: number,
  currency: GrowthCurrency,
): string {
  return new Intl.NumberFormat("en", {
    style: "currency",
    currency,
    minimumFractionDigits: Number.isInteger(amount) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

export function formatUsers(users: number): string {
  return new Intl.NumberFormat("en").format(users);
}

/** The numbers as plain lines for the record's body, so an app that shows only the body still shows them. */
export function growthBody(numbers: GrowthNumbers): string {
  const lines: string[] = [];
  if (numbers.users !== undefined)
    lines.push(`${GROWTH_LABEL.users}: ${formatUsers(numbers.users)}`);
  if (numbers.revenue)
    lines.push(
      `${GROWTH_LABEL.revenue}: ${formatRevenue(numbers.revenue.amount, numbers.revenue.currency)}`,
    );
  return lines.join("\n");
}

/**
 * The numbers a record's tags carry, read strictly: the same rules a draft must pass, the first tag of each kind only.
 * A tag that breaks them is skipped, never guessed at.
 */
export function parseGrowth(tags: Tags): GrowthNumbers | null {
  let users: number | undefined;
  let revenue: GrowthNumbers["revenue"];
  for (const tag of tags) {
    if (tag[0] !== TAG || typeof tag[2] !== "string") continue;
    if (tag[1] === "users" && users === undefined) {
      const value = wholeNumber(tag[2]);
      if (value !== null) users = value;
    } else if (tag[1] === "revenue" && revenue === undefined) {
      const amount = moneyAmount(tag[2]);
      if (amount !== null && isGrowthCurrency(tag[3]))
        revenue = { amount, currency: tag[3] };
    }
  }
  const numbers: GrowthNumbers = {
    ...(users !== undefined ? { users } : {}),
    ...(revenue ? { revenue } : {}),
  };
  return hasGrowth(numbers) ? numbers : null;
}

/** One number at one moment. */
export interface GrowthPoint {
  at: number;
  value: number;
  source: GrowthSource;
}

export interface GrowthSeries {
  users: GrowthPoint[];
  /** In one currency: the newest number's. Older numbers in another currency are left out, never converted. */
  revenue: GrowthPoint[];
  currency: GrowthCurrency | null;
}

interface UpdateLike {
  author: string;
  createdAt: number;
  growth?: GrowthNumbers | null;
}

const DAY = 86_400;

/** Oldest first, one point a day: a second number on the same day replaces the first. */
function oneADay(points: GrowthPoint[]): GrowthPoint[] {
  const byDay = new Map<number, GrowthPoint>();
  for (const point of [...points].sort((a, b) => a.at - b.at))
    byDay.set(Math.floor(point.at / DAY), point);
  return [...byDay.values()];
}

/**
 * A project's numbers over time, from its update records. Only records the team signed count: `team` is the founder
 * and every team member as the project record now stands.
 */
export function growthSeries(
  updates: readonly UpdateLike[],
  team: ReadonlySet<string>,
): GrowthSeries {
  const signed = updates.filter((u) => u.growth && team.has(u.author));
  const users = oneADay(
    signed.flatMap((u) =>
      u.growth?.users !== undefined
        ? [{ at: u.createdAt, value: u.growth.users, source: "team" as const }]
        : [],
    ),
  );
  const withRevenue = signed
    .filter((u) => u.growth?.revenue)
    .sort((a, b) => a.createdAt - b.createdAt);
  const currency =
    withRevenue[withRevenue.length - 1]?.growth?.revenue?.currency ?? null;
  const revenue = oneADay(
    withRevenue.flatMap((u) =>
      u.growth?.revenue && u.growth.revenue.currency === currency
        ? [
            {
              at: u.createdAt,
              value: u.growth.revenue.amount,
              source: "team" as const,
            },
          ]
        : [],
    ),
  );
  return { users, revenue, currency };
}

/** "3 Nov" in the reader's language (English when none is given). */
function shortDate(at: number, locale?: string): string {
  return new Date(at * 1000).toLocaleDateString(locale ?? "en-GB", {
    day: "numeric",
    month: "short",
  });
}

/**
 * How the newest number compares with the first one: "Up from 240 on 3 Nov", "Down from …", "Same as on …". Null with
 * fewer than two numbers. Always against the first, so a founder cannot pick the window that flatters them.
 */
export function growthChangeLine(
  points: readonly GrowthPoint[],
  format: (value: number) => string,
  locale?: string,
): string | null {
  if (points.length < 2) return null;
  const first = points[0];
  const last = points[points.length - 1];
  const when = shortDate(first.at, locale);
  if (last.value > first.value)
    return `Up from ${format(first.value)} on ${when}`;
  if (last.value < first.value)
    return `Down from ${format(first.value)} on ${when}`;
  return `Same as on ${when}`;
}

/** What a weekly rate needs before it is shown, so that small or stale numbers do not make a headline. */
export const GROWTH_RATE = {
  /** The earlier number must be at least this: 2 users growing to 10 is not "400%". */
  minBase: 10,
  /** The two numbers must be at least this many calendar days apart (a week, whatever the hour each was posted). */
  minDays: 7,
  /** The earlier number is the oldest one no more than this many days before the newest. */
  windowDays: 35,
  /** The newest number must be no older than this, or the rate is about the past. */
  freshDays: 14,
  /**
   * The fastest rate that is told apart: past it, the line says "more than" and lists order by users. Doubling every
   * week is already more than any real project keeps up, and a typed number can claim anything.
   */
  maxRate: 1,
} as const;

/** How many days back a reader must look to have every number a weekly rate can use. */
export const GROWTH_RATE_READ_DAYS =
  GROWTH_RATE.windowDays + GROWTH_RATE.freshDays;

export interface WeeklyGrowth {
  /** The average change per week between the two numbers, compounded: 0.07 is 7% a week. */
  rate: number;
  from: GrowthPoint;
  to: GrowthPoint;
}

/**
 * How fast a number has been changing per week over about the last month: the newest number against the oldest one in
 * the window that is big enough to make a fair percentage, as an average weekly rate. Null when the newest number is
 * stale or there is no such earlier number ({@link GROWTH_RATE}). Days are calendar days (UTC), the same days
 * `growthSeries` keeps one number for, so two weekly updates posted at different hours are still a week apart. Numbers
 * dated after `now` are ignored.
 */
export function weeklyGrowth(
  points: readonly GrowthPoint[],
  now: number,
): WeeklyGrowth | null {
  const known = points.filter((p) => p.at <= now).sort((a, b) => a.at - b.at);
  const to = known[known.length - 1];
  if (!to || now - to.at > GROWTH_RATE.freshDays * DAY) return null;
  const daysBefore = (p: GrowthPoint) =>
    Math.floor(to.at / DAY) - Math.floor(p.at / DAY);
  const from = known.find(
    (p) =>
      daysBefore(p) >= GROWTH_RATE.minDays &&
      daysBefore(p) <= GROWTH_RATE.windowDays &&
      p.value >= GROWTH_RATE.minBase,
  );
  if (!from) return null;
  const weeks = daysBefore(from) / 7;
  return { rate: (to.value / from.value) ** (1 / weeks) - 1, from, to };
}

/** A rate as lists order by it: nothing counts for more than {@link GROWTH_RATE}.maxRate. */
export function rankedGrowthRate(rate: number): number {
  return Math.min(rate, GROWTH_RATE.maxRate);
}

/** "Up 7% a week", "Down 3% a week", "Steady" when it rounds to no change, or "Up more than 100% a week". */
export function growthRateLine(rate: number): string {
  if (rate > GROWTH_RATE.maxRate)
    return `Up more than ${Math.round(GROWTH_RATE.maxRate * 100)}% a week`;
  const percent = Math.round(rate * 100);
  if (percent > 0) return `Up ${percent}% a week`;
  if (percent < 0) return `Down ${-percent}% a week`;
  return "Steady";
}
