/**
 * The steps of starting a contributor project, as the address names them (`/start/contributor?step=work`). Alone in a
 * file with nothing imported so the route can read it without loading the form's rules.
 *
 * Alias-free: `contributor-steps.test.mjs` drives it under `node --test`.
 */

export const STEP_KEYS = [
  "about",
  "work",
  "reviewers",
  "shares",
  "review",
] as const;

export type ContributorStep = (typeof STEP_KEYS)[number];

/** The step an address names; a missing or unknown one is the first. */
export function parseStep(value: unknown): ContributorStep {
  return STEP_KEYS.find((key) => key === value) ?? "about";
}

/** The step in the address, or nothing when it is the first (the clean address is the way in). */
export function stepSearch(step: ContributorStep): ContributorStep | undefined {
  return step === "about" ? undefined : step;
}
