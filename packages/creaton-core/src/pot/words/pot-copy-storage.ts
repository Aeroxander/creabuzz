/**
 * The sentences for the storage network's refusals (`contracts/stake/src/StorageNetwork.sol`), and what the pot's older
 * refusals say while a person keeps a video stored. Like `pot-copy-step4.ts` it is a leaf: `pot-copy.ts` keys its table
 * by every error name of every ABI it decodes, so it does not compile until each has words. A payer only ever opens
 * deals, so the payer-facing errors (`BadDeal`, `FileDenied`, `TokenMisbehaved`) have sentences for keeping; the rest are
 * an operator's or a watcher's and have one plain sentence for any step. Each says what happened and what to do next,
 * and shows no name, code or hex.
 */
import type { Text } from "./pot-copy-tasks.ts";

/** What a person was doing when a storage step stopped. */
export type StorageAction = "keep";

const NOTHING = "Nothing changed.";
const NOT_PAID = "Nothing more was paid.";

/** The errors that are new with the storage network: each has a sentence for any action, and some for keeping. */
export const STORAGE_ERRORS = {
  BadDeal: {
    keep: `The storage network did not take these terms for this file: its length, copies or time do not fit. ${NOT_PAID} Close this and try again.`,
    any: `The storage network did not take these terms. ${NOTHING}`,
  },
  FileDenied: {
    keep: `This file was taken down, so it cannot be kept. ${NOT_PAID}`,
    any: `This file was taken down, so it cannot be stored. ${NOTHING}`,
  },
  NoSuchDeal: {
    any: `That storage deal does not exist. ${NOTHING}`,
  },
  DealOver: {
    any: `That storage deal has ended. ${NOTHING}`,
  },
  DealNotOver: {
    any: `That storage deal is still running, so it cannot be closed yet. ${NOTHING} Try again after it ends.`,
  },
  NotModerator: {
    any: `Only the community's moderators can take a file down. ${NOTHING}`,
  },
  NoFreeSeat: {
    any: `Every copy of this file is already held. ${NOTHING}`,
  },
  AlreadySeated: {
    any: `This account already holds a copy of this file. ${NOTHING}`,
  },
  NotCovered: {
    any: `This account's stake is too small to hold another copy. ${NOTHING} Add stake, then try again.`,
  },
  NotEnoughStake: {
    any: `That is more stake than this account can take back now: its copies still need it. ${NOTHING}`,
  },
  NotYourSeat: {
    any: `This copy is held by another account. ${NOTHING}`,
  },
  NotStopped: {
    any: `This storage deal was not stopped, so its copy cannot be let go this way. ${NOTHING}`,
  },
  SeatEmpty: {
    any: `Nobody holds this copy now. ${NOTHING}`,
  },
  NotDue: {
    any: `This copy is not due to be checked yet. ${NOTHING} Try again later.`,
  },
  NothingMissed: {
    any: `This copy has missed no check. ${NOTHING}`,
  },
  NotLeaving: {
    any: `This account's stake is not held by its copies. ${NOTHING}`,
  },
  ReentrancyGuardReentrantCall: {
    any: `The storage network refused a call made in the middle of another. ${NOTHING} Try again.`,
  },
} as const satisfies Record<
  string,
  { any: Text } & Partial<Record<StorageAction, Text>>
>;

/** What the older refusals the storage network shares say while a video is being kept. */
export const STORAGE_EXTENSIONS = {
  TokenMisbehaved: {
    keep: `The dollar moved a different amount than asked, so the file was not kept. ${NOT_PAID} Try again.`,
  },
  SafeERC20FailedOperation: {
    keep: `The dollars for keeping this file could not be moved. Check that you hold enough dollars, then try again. ${NOT_PAID}`,
  },
  BadSetup: {
    keep: `The storage network was not set up completely, so nothing can be kept on it. ${NOT_PAID}`,
  },
  BadProof: {
    keep: `The storage network did not take this step. ${NOT_PAID} Try again.`,
  },
} as const satisfies Record<string, Partial<Record<StorageAction, Text>>>;

/** The press's name for the plain line. */
export const STORAGE_ACTION_WORDS: Record<StorageAction, string> = {
  keep: "Keeping the video stored",
};

/** What keeping says when the network gave no reason: each file is paid for only once, so nothing more was paid. */
export const KEEP_FALLBACK =
  "Keeping the video stored did not go through. Nothing more was paid. Try again.";
