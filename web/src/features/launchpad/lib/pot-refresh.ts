/**
 * When the project's money is read again. A record that is not there yet is looked for soon, then less often, then not
 * at all until someone asks. A record that is there is read again about as often as the server rebuilds it, so the page
 * never keeps showing figures the server has since replaced, and never asks more than a few times a minute.
 */

/** How long to wait before asking again for a record that is not there yet; false once it is time to stop. */
export function lookAgainEvery(waitedMs: number): number | false {
  if (waitedMs < 30_000) return 5_000;
  if (waitedMs < 120_000) return 15_000;
  return false;
}

const SOONEST_MS = 15_000;
const LATEST_MS = 5 * 60_000;

/** How long to wait before reading a found record again: the server's own refresh period, kept between 15 seconds and 5 minutes. */
export function readAgainEvery(refreshEverySecs: number): number {
  const asked = Number.isFinite(refreshEverySecs)
    ? refreshEverySecs * 1000
    : LATEST_MS;
  return Math.min(LATEST_MS, Math.max(SOONEST_MS, asked));
}
