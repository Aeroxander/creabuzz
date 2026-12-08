/**
 * Supporters: people who follow a launch. Following is a bookmark (`a` tag in
 * the person's kind 10003 list), so counting is a read over those lists — no
 * extra write exists to forge, and unfollowing removes the person.
 *
 * Alias-free on purpose: `supporters.test.mjs` drives it under `node --test`.
 */

interface ListEvent {
  pubkey: string;
  created_at: number;
  tags: string[][];
}

/**
 * Who follows each launch coordinate, as sorted account keys. Only each person's newest list counts (the list is
 * replaceable), and a launch's own founder does not count as a supporter of it.
 */
export function supporterPeople(
  events: readonly ListEvent[],
  coordinates: readonly string[],
): Map<string, string[]> {
  const wanted = new Set(coordinates);
  const newest = new Map<string, ListEvent>();
  for (const event of events) {
    const key = event.pubkey.toLowerCase();
    const seen = newest.get(key);
    if (!seen || event.created_at > seen.created_at) newest.set(key, event);
  }
  const people = new Map<string, Set<string>>();
  for (const [person, event] of newest) {
    for (const tag of event.tags) {
      if (tag[0] !== "a" || !wanted.has(tag[1])) continue;
      // `37001:<founder>:<id>`: the founder backing their own idea is not news.
      if (tag[1].split(":")[1]?.toLowerCase() === person) continue;
      const set = people.get(tag[1]) ?? new Set<string>();
      set.add(person);
      people.set(tag[1], set);
    }
  }
  return new Map(
    coordinates.map((c) => [c, [...(people.get(c) ?? [])].sort()]),
  );
}

/** Unique supporters per launch coordinate ({@link supporterPeople}, counted). */
export function countSupporters(
  events: readonly ListEvent[],
  coordinates: readonly string[],
): Map<string, number> {
  return supporterCounts(supporterPeople(events, coordinates));
}

/** How many people follow each coordinate. */
export function supporterCounts(
  people: ReadonlyMap<string, readonly string[]>,
): Map<string, number> {
  return new Map([...people].map(([c, list]) => [c, list.length]));
}

/**
 * The followers of a project that the reader follows too; never the reader, and never the project's own team: a
 * team member following their own project is not someone from outside vouching for it.
 */
export function knownFollowers(
  followers: readonly string[],
  following: readonly string[],
  reader: string | null,
  team: ReadonlySet<string> = new Set(),
): string[] {
  const mine = new Set(following.map((key) => key.toLowerCase()));
  const me = reader?.toLowerCase();
  const own = new Set([...team].map((key) => key.toLowerCase()));
  return followers.filter(
    (key) => key !== me && mine.has(key) && !own.has(key),
  );
}

/**
 * "Followed by Robin Lee, who you follow": the people the reader follows who follow this project. `names` are the
 * ones with a name to show, `known` is how many there are in all. Null when there are none.
 */
export function knownFollowersLine(
  names: readonly string[],
  known: number,
): string | null {
  if (known <= 0) return null;
  const [first, second] = names;
  if (!first)
    return known === 1
      ? "Followed by 1 person you follow"
      : `Followed by ${known} people you follow`;
  if (known === 1) return `Followed by ${first}, who you follow`;
  if (known === 2 && second)
    return `Followed by ${first} and ${second}, who you follow`;
  const others = known - 1;
  return `Followed by ${first} and ${others === 1 ? "1 other" : `${others} others`} you follow`;
}

/**
 * How many people follow a project, in the one word the app uses for them: they press Follow, so they are followers.
 */
export function followersLine(count: number): string {
  if (count === 0) return "No followers yet";
  return count === 1 ? "1 follower" : `${count} followers`;
}

/** "1 new follower on " / "3 new followers on ": the start of the founder's line about a project, before its name. */
export function newFollowersLead(fresh: number): string {
  return fresh === 1 ? "1 new follower on " : `${fresh} new followers on `;
}
