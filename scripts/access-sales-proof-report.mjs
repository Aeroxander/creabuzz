// The report of a proof run: its steps, its legs (the world broken on purpose, and the check that must then fail) and the problems
// that make a run "NOT PROVEN". Shared by scripts/access-sales-proof.mjs and scripts/access-sales-composer-proof.mjs.
import { ProofCheckFailed } from "./access-sales-proof-pages.mjs";

/**
 * A report for one run. `noLegs` is the quick-look mode: the legs are not run, and the run says so and fails at the end.
 * Returns `step` (a claim that held), `must` (throws `ProofCheckFailed` when a claim does not hold, so a leg can tell the check
 * failed and the story stops at the first failure), `leg` (see below), `problems` and `report`.
 */
export function makeReport({ noLegs = false } = {}) {
  const problems = [];
  const report = { steps: [], legs: [] };
  const step = (name, detail = {}) => {
    report.steps.push({ name, ...detail });
    console.error(`ok  ${name}`);
  };
  const must = (condition, message) => {
    if (!condition) throw new ProofCheckFailed(message);
  };
  /**
   * A leg: the world was broken on purpose, and `check` (the same function the story used) must now fail with a
   * `ProofCheckFailed`, the claim itself not holding. If it passes, the proof could not have caught the break, and that is a
   * problem of the proof itself; if it fails any other way, the leg tested nothing and the proof stops.
   */
  async function leg(name, check) {
    if (noLegs) {
      report.legs.push({ name, skipped: true });
      return;
    }
    let failedWith = null;
    try {
      await check();
    } catch (error) {
      // Only the claim failing is a catch. Anything else (a page that would not open, a crash) says nothing about the claim.
      if (!(error instanceof ProofCheckFailed)) throw error;
      failedWith = String(error?.message ?? error)
        .split("\n")[0]
        .slice(0, 160);
    }
    if (failedWith === null)
      problems.push(
        `leg "${name}": the check did not fail with the thing broken`,
      );
    report.legs.push({ name, failedWith });
    console.error(
      `leg ${failedWith === null ? "NOT CAUGHT" : "caught"}  ${name}${failedWith ? `  (${failedWith})` : ""}`,
    );
  }
  return { problems, report, step, must, leg, noLegs };
}
