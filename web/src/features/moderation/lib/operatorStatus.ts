/**
 * Whether the signed-in person runs this server, and what a page that needs it says when they do not. The check itself
 * (the server's info document, then a signed probe at its admin API) is in `use-escalated-reports.ts`; this module only
 * turns its answer into the one thing a page shows, so every way of not being an operator has words and a next step.
 *
 * Pure and alias-free; `operatorStatus.test.mjs` drives it under `node --test`.
 */

/** What the check found out. */
export type OperatorAnswer =
  | { kind: "no-admin" }
  | { kind: "not-operator" }
  | { kind: "operator"; origin: string }
  /** The check did not finish; `locked` says the passkey has to be unlocked before this browser can sign it. */
  | { kind: "failed"; locked: boolean };

export type OperatorStatus =
  | { kind: "signed-out" }
  | { kind: "checking" }
  | { kind: "no-admin" }
  | { kind: "not-operator" }
  | { kind: "locked" }
  | { kind: "unreachable" }
  | { kind: "operator"; origin: string };

/**
 * What a refused probe means. Only a 401 or 403 is the server saying it does not list this person; any other status
 * (a proxy's 502/503/504 while the server restarts, a 429 or 408) says nothing about them, so it is a check that did
 * not finish: shown with "Try again" and never kept as the answer.
 */
export function answerForRefusal(status: number): OperatorAnswer {
  return status === 401 || status === 403
    ? { kind: "not-operator" }
    : { kind: "failed", locked: false };
}

/** The status for the signed-in key (null when nobody is signed in here) and what the check has found so far. */
export function operatorStatus(
  signedInAs: string | null,
  answer: OperatorAnswer | null,
): OperatorStatus {
  if (signedInAs === null) return { kind: "signed-out" };
  if (answer === null) return { kind: "checking" };
  if (answer.kind === "failed")
    return { kind: answer.locked ? "locked" : "unreachable" };
  return answer;
}

/** What a page says when the status is not "operator", and what it offers next. */
export type WhatIsMissing = {
  title: string;
  body: string;
  /** The one thing to offer: sign in, unlock the passkey, check again, or nothing. */
  next: "sign-in" | "unlock" | "retry" | null;
};

/** The words for every status that is not "operator" (and for "checking", which only waits). */
export function whatIsMissing(
  status: Exclude<OperatorStatus, { kind: "operator" }>,
): WhatIsMissing {
  switch (status.kind) {
    case "checking":
      return {
        title: "Checking your access…",
        body: "Asking the server whether you run it.",
        next: null,
      };
    case "signed-out":
      return {
        title: "Sign in to open the dashboard",
        body: "The dashboard is for the people who run this server. Sign in with the account that runs it.",
        next: "sign-in",
      };
    case "locked":
      return {
        title: "Unlock your passkey",
        body: "This browser has to confirm it is you before the server can say whether you run it.",
        next: "unlock",
      };
    case "unreachable":
      return {
        title: "Couldn’t check your access",
        body: "The server didn’t answer. Check your connection, then try again.",
        next: "retry",
      };
    case "no-admin":
      return {
        title: "This server has no dashboard",
        body: "It isn’t set up with a separate address for the people who run it, so there is nothing to open here.",
        next: null,
      };
    case "not-operator":
      return {
        title: "This account is not set up to run the server.",
        body: "Only the people who run the server can open the dashboard. If that should be you, ask the person who set the server up to add this account.",
        next: null,
      };
  }
}

/** The path the dashboard is mounted at in the web app. */
export const ADMIN_PAGE_PATH = "/admin";
