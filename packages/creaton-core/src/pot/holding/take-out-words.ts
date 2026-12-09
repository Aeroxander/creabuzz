/**
 * Every sentence the Take out sheet says, so the phone app and web say the same thing. Only words: the numbers come from the
 * Take out read (`takeout-read.ts`).
 */
import { sharesWords, smallDollarsText } from "../record/pot-words.ts";

/** "Shares" or "Team Shares". */
export const takeOutWord = (kind: "backer" | "team"): string =>
  kind === "team" ? "Team Shares" : "Shares";

/** Said when the read failed; `potReadProblem` (what to do next, or the contract's own refusal) follows it. */
export const TAKE_OUT_READ_FAILED =
  "What taking out gives could not be read from the network, so nothing can be sent now. Nothing was taken.";

/** Why there is nothing to send, for a read that said no. */
export function takeOutRefusal(
  why: "none" | "tiny" | "nothing",
  kind: "backer" | "team",
): string {
  if (why === "none")
    return `You hold no ${takeOutWord(kind)} in this project, so there is nothing to take out.`;
  if (why === "tiny")
    return "That part is too small to take out. Choose a bigger part.";
  return kind === "team"
    ? "Team Shares pay only what the project's money holds above what backers put in, and that is nothing now. Nothing was taken."
    : "Taking these out would give nothing right now, so nothing was taken.";
}

/** Under a Team take-out's figure. */
export const TAKE_OUT_TEAM_WORDS =
  "Team Shares pay only the project's money above what backers put in. This figure is an estimate, and it can be nothing.";

/** Outside money still arriving, which this take-out leaves for those who stay. */
export const takeOutArriving = (amount: bigint): string =>
  `${smallDollarsText(amount)} dollars of outside money is still arriving. It is not paid out now: taking out now leaves it for the people who stay.`;

/** The guard in plain words, under "Details". */
export const takeOutGuard = (minCash: bigint): string =>
  `If what you are paid would be less than ${smallDollarsText(minCash)} dollars when this lands, nothing is taken. There is no fee for taking out.`;

/** The confirm button: the Shares this press takes out, once they are known. */
export const takeOutConfirm = (
  kind: "backer" | "team",
  shares: bigint | null,
): string =>
  shares === null
    ? "Take out"
    : `Take out ${sharesWords(shares)} ${takeOutWord(kind)}`;

/** After it landed; `own` is where the money went ("your wallet" or "your account"). */
export const takeOutDone = (own: string): string =>
  `Taken out. The money is in ${own}.`;

// --- Take out with parked Shares -----------------------------------------------------------------------------------------------

export function holdingWithParked(total: bigint, parked: bigint): string {
  return `${sharesWords(total)} Shares (${sharesWords(parked)} parked)`;
}

export const TAKE_OUT_UNPARKS =
  "Taking out takes your parked Shares back first, in the same press.";
export const TAKE_OUT_TWICE = "Your wallet is asked twice.";
