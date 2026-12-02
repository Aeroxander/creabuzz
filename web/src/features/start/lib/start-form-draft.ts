/**
 * The contributor project form as typed, kept in this browser so a reload or a closed tab does not lose a long setup
 * (names, reviewers, how the founder knows them, the first work areas). It is kept per server, per signed-in account,
 * and per project it started from (a Projects-board project, or the founder's own project that Shares are being set up
 * for; "new" otherwise), and dropped only once the run itself has been
 * kept (the run then holds the draft) or the founder starts over.
 *
 * Someone with no account yet keeps theirs too, under the name "anonymous" and for the visit only (session storage, not
 * local storage), so a reload or a sign-in that reloads the page loses nothing. Once an account exists the form moves
 * under it (`adoptAnonymousForm`) and the visit's copy is dropped.
 *
 * Pure and alias-free: `start-form-draft.test.mjs` drives it under `node --test`.
 */

import type { ContributorDraft, ProjectDraft } from "./contributor-project.ts";

const PREFIX = "buzz.start.contributor-form:";

/** The account name a form is kept under before anyone has signed in. */
const ANONYMOUS_ACCOUNT = "anonymous";

export function formDraftKey(scope: {
  server: string;
  /** The signed-in account's public key; null when nobody has signed in yet. */
  account: string | null;
  /** The Projects-board project the form started from, if any. */
  fromBoard?: string | null;
  /**
   * The founder's own project the form is setting up Shares for, if any. Part of the key: what was typed for one
   * project is never brought back under another, where it would be published over that project's name and sentence.
   */
  fromIdea?: string | null;
}): string {
  const origin = scope.fromBoard
    ? scope.fromBoard
    : scope.fromIdea
      ? `idea:${scope.fromIdea}`
      : "new";
  return `${PREFIX}${[scope.server, scope.account ?? ANONYMOUS_ACCOUNT, origin]
    .map((part) => part.trim().toLowerCase())
    .join("|")}`;
}

/** Whether `key` is a form kept before anyone signed in. */
export function isAnonymousFormKey(key: string): boolean {
  return key.split("|")[1] === ANONYMOUS_ACCOUNT;
}

/** The key the same form had before anyone signed in: same server, same project, no account. */
export function anonymousFormKey(key: string): string {
  const [server = "", , ...origin] = key.slice(PREFIX.length).split("|");
  return `${PREFIX}${[server, ANONYMOUS_ACCOUNT, ...origin].join("|")}`;
}

/** Where a form is kept: this visit's storage before anyone signed in, this browser's once there is an account. */
function formStorage(key: string): Storage | null {
  try {
    if (typeof window === "undefined") return null;
    return isAnonymousFormKey(key)
      ? window.sessionStorage
      : window.localStorage;
  } catch {
    return null;
  }
}

const STRING_FIELDS = [
  "name",
  "pitch",
  "symbol",
  "founderShares",
  "budgetShares",
  "projectCap",
  "reviewers",
  "quorum",
] as const;

const isProject = (value: unknown): value is ProjectDraft =>
  value !== null &&
  typeof value === "object" &&
  typeof (value as ProjectDraft).name === "string" &&
  typeof (value as ProjectDraft).check === "string" &&
  typeof (value as ProjectDraft).shares === "string";

/** The kept form, or null when there is none or it is not well formed. */
export function loadFormDraft(
  key: string,
  storage: Pick<Storage, "getItem"> | null = formStorage(key),
): ContributorDraft | null {
  try {
    const raw = storage?.getItem(key);
    if (!raw) return null;
    const value = JSON.parse(raw) as Record<string, unknown> | null;
    if (value === null || typeof value !== "object") return null;
    for (const field of STRING_FIELDS)
      if (typeof value[field] !== "string") return null;
    const { projects } = value;
    if (
      !Array.isArray(projects) ||
      projects.length === 0 ||
      !projects.every(isProject)
    )
      return null;
    for (const field of [
      "reviewerTies",
      "builtOn",
      "remixAsks",
      "saleLot",
      "saleCliffDays",
      "saleDays",
    ] as const)
      if (value[field] !== undefined && typeof value[field] !== "string")
        return null;
    if (
      value.remixInvited !== undefined &&
      typeof value.remixInvited !== "boolean"
    )
      return null;
    return value as unknown as ContributorDraft;
  } catch {
    return null;
  }
}

/**
 * The form kept under `key`, to bring back when the page comes to that key later (someone signs in on the page), or
 * null. Never over a form that already holds typing (`current` differs from `blank`): that is not thrown away.
 */
export function keptFormFor(
  key: string,
  current: ContributorDraft,
  blank: ContributorDraft,
  storage: Pick<Storage, "getItem"> | null = formStorage(key),
): ContributorDraft | null {
  if (JSON.stringify(current) !== JSON.stringify(blank)) return null;
  return loadFormDraft(key, storage);
}

/**
 * Keep the form as it is now, or forget it when it is just as it started (`blank`): nothing typed is nothing to bring
 * back. False when storage refused it, so the page can say a reload would lose it.
 */
export function saveFormDraft(
  key: string,
  draft: ContributorDraft,
  blank: ContributorDraft,
  storage: Pick<Storage, "setItem" | "removeItem"> | null = formStorage(key),
): boolean {
  if (!storage) return false;
  try {
    if (JSON.stringify(draft) === JSON.stringify(blank))
      storage.removeItem(key);
    else storage.setItem(key, JSON.stringify(draft));
    return true;
  } catch {
    return false;
  }
}

export function clearFormDraft(
  key: string,
  storage: Pick<Storage, "removeItem"> | null = formStorage(key),
): void {
  try {
    storage?.removeItem(key);
  } catch {
    // Nothing to forget if storage is unavailable.
  }
}

/**
 * What was typed before anyone signed in, for the account's form to start from: only when that account has no form of
 * its own kept under this key (what the account kept is never written over), and only when something was typed. Read
 * from the visit's storage; the page drops that copy once the account's own is saved.
 */
export function adoptAnonymousForm(
  key: string,
  own: Pick<Storage, "getItem"> | null = formStorage(key),
  visit: Pick<Storage, "getItem"> | null = formStorage(anonymousFormKey(key)),
): ContributorDraft | null {
  if (isAnonymousFormKey(key)) return null;
  if (loadFormDraft(key, own)) return null;
  return loadFormDraft(anonymousFormKey(key), visit);
}
