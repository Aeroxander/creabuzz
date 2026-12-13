// The key desk: the one socket a player asks for the key of a private video.
//
// The player never talks to whoever holds the keys. It asks a desk one question, "the key for this plan's period",
// and gets one of two answers: the key, or a refusal in plain words. Whatever sits behind the desk can change without
// the player noticing (STORAGE-PRIVATE-AND-PAY.md section 3.9):
//
// - the HAND desk (here): keys a creator or a tester holds and gives directly, or that a person's locked backup and
//   an "earlier months" file hand back (key-archive.ts);
// - the BOX desk (key-box.ts): one small record per paid-up person, locked to that person's reading key;
// - later, the operators who each hold a piece of the key. Not built.
//
// A desk is not trusted: what it answers is checked against the video's own list before a segment is opened
// (`openVideoKey` in video-unseal.ts), so a desk that lies gets a plain "this key does not open this video".
//
// This module holds no network or disk code and keeps nothing it was not given. A hand desk holds at most
// `MAX_HAND_KEYS` keys.

import type { ContentKind } from "./access-ids.ts";
import { isPeriod, isPlanName } from "./video-access.ts";
import { KEY_BYTES } from "./seal-lock.ts";

/**
 * What a desk is asked. `signal` is aborted when the person no longer wants the answer.
 *
 * `period` is the raw 4-byte number of the content id: a period, or `0x80000000 + item` for an item (access-ids.ts).
 * `kind` is what the asker means by it, when it knows (the player always does, from the list's access block): a desk
 * that reaches the key servers refuses a `kind` that does not agree with the number, so a list that claims a period
 * but names an item's number never gets an item key asked for on its behalf.
 */
export interface KeyRequest {
  plan: string;
  period: number;
  kind?: ContentKind;
  signal?: AbortSignal;
}

/** Why a desk did not give a key. */
export type KeyRefusal =
  /** The person has not paid for this period. */
  | "not-paid-up"
  /**
   * The person has not bought this and the contract that guards it sells access (AccessSales): the way in is a purchase, a
   * pass or a subscription, not backing. A desk that cannot tell says `not-paid-up`.
   */
  | "needs-purchase"
  /**
   * The desk that sells has no lock (sealed header) for this content on this device and no place to find one: it can be
   * neither bought nor opened from here. Nothing is charged for it, and trying again does not help.
   */
  | "no-lock"
  /** The person has paid, but the chain has not settled far enough for the servers to see it yet. */
  | "confirming"
  /** The key for this period has not been made available yet. */
  | "not-ready"
  /** The desk could not be reached or did not answer. */
  | "not-answering"
  /** Too few of the servers that hold pieces of the key answered. For the operator desk, later. */
  | "too-few-keepers"
  /** This desk was never given this key. */
  | "not-held"
  /** The desk answered something that is not a usable key, or a key that does not open the video. */
  | "bad-answer"
  /** The person stopped asking. */
  | "stopped";

/**
 * What a desk answers. A refusal of `needs-purchase` may carry the `price` of what is for sale (the dollar's smallest
 * unit), when the desk could read it; the Buy button reads the price itself when it is missing, so it is never a gate.
 */
export type KeyAnswer =
  | { ok: true; key: Uint8Array }
  | { ok: false; reason: KeyRefusal; price?: bigint };

export interface KeyDesk {
  /** The key of a plan's period, or why not. Does not throw for a refusal; a failure to answer may throw. */
  keyFor(request: KeyRequest): Promise<KeyAnswer>;
}

/** What each refusal says to a person: what happened and what to do next. */
const MESSAGES: Record<KeyRefusal, string> = {
  "not-paid-up":
    "This video is for people who have paid. Subscribe to watch it, or renew if your time has run out.",
  "needs-purchase":
    "This video is for sale. Buy it, or take a pass or a subscription if the creator offers one, to watch it.",
  "no-lock":
    "The lock for this video was not found, so it cannot be bought or opened here. You were not charged. If you already bought it, open it on the device you used, or tell the person who posted it.",
  confirming:
    "This is not confirmed yet. Try again in a minute; if it still has not opened, wait a few more minutes.",
  "not-ready":
    "The key for this video is not ready yet. Try again in a few minutes.",
  "not-answering":
    "The key service is not answering. Check your connection and try again.",
  "too-few-keepers": "Too few key servers answered. Try again in a minute.",
  "not-held":
    "This device does not have the key for this video. Sign in again, or ask the person who posted it.",
  "bad-answer":
    "The key we were given does not open this video. Try again, and tell the person who posted it if it keeps happening.",
  stopped: "Stopped.",
};

const REFUSALS: readonly string[] = Object.keys(MESSAGES);

/** The words to show for a refusal. */
export function refusalMessage(reason: KeyRefusal): string {
  return MESSAGES[reason];
}

/** True when `value` is one of the refusals above (a desk is not trusted to send only these). */
export function isRefusal(value: unknown): value is KeyRefusal {
  return typeof value === "string" && REFUSALS.includes(value);
}

/** The most keys a hand desk holds: a person's whole history on a long subscription. */
export const MAX_HAND_KEYS = 4096;

function slot(plan: string, period: number): string {
  return `${period}:${plan}`;
}

/**
 * A desk that holds keys it was given and answers from them. Keys are copied in, so what the caller does with its own
 * array afterwards changes nothing here.
 */
export class HandDesk implements KeyDesk {
  private readonly keys = new Map<string, Uint8Array>();

  /** How many keys it holds. */
  get size(): number {
    return this.keys.size;
  }

  /** Holds the key of a plan's period. Replaces one it already holds. Throws for a key or name that cannot be one. */
  add(plan: string, period: number, key: Uint8Array): void {
    if (!isPlanName(plan) || !isPeriod(period)) {
      throw new Error("this plan or period cannot hold a key");
    }
    if (!(key instanceof Uint8Array) || key.length !== KEY_BYTES) {
      throw new Error("a key is 32 bytes");
    }
    const name = slot(plan, period);
    if (!this.keys.has(name) && this.keys.size >= MAX_HAND_KEYS) {
      throw new Error("this desk holds as many keys as it may");
    }
    this.keys.set(name, key.slice());
  }

  /** Drops the key of a plan's period, if held. */
  forget(plan: string, period: number): void {
    this.keys.delete(slot(plan, period));
  }

  async keyFor(request: KeyRequest): Promise<KeyAnswer> {
    if (request.signal?.aborted) return { ok: false, reason: "stopped" };
    const key = this.keys.get(slot(request.plan, request.period));
    return key
      ? { ok: true, key: key.slice() }
      : { ok: false, reason: "not-held" };
  }
}

/**
 * Asks each desk in turn and gives the first key; when none has one, the most useful refusal: a desk that said the
 * person has not paid beats one that said it was never given the key, which beats one that did not answer. A desk
 * that throws counts as not answering.
 */
export function firstDeskWithKey(desks: readonly KeyDesk[]): KeyDesk {
  const weight: Record<KeyRefusal, number> = {
    stopped: 9,
    "needs-purchase": 8,
    "no-lock": 7,
    "not-paid-up": 6,
    confirming: 6,
    "not-ready": 5,
    "too-few-keepers": 4,
    "bad-answer": 3,
    // Above "not paid up": a desk that could not answer may have been the one that would have let the person in (a sold
    // post whose lock could not be fetched), so "we could not check, try again" is truer than "not paid up". Below a desk
    // that gave a definite answer about this very thing ("needs purchase", "no lock").
    "not-answering": 6.5,
    "not-held": 1,
  };
  return {
    async keyFor(request) {
      let worst: KeyRefusal = "not-held";
      let price: bigint | undefined;
      for (const desk of desks) {
        if (request.signal?.aborted) return { ok: false, reason: "stopped" };
        let answer: KeyAnswer;
        try {
          answer = await desk.keyFor(request);
        } catch {
          answer = { ok: false, reason: "not-answering" };
        }
        if (answer.ok) return answer;
        if (isRefusal(answer.reason) && weight[answer.reason] > weight[worst]) {
          worst = answer.reason;
          price = typeof answer.price === "bigint" ? answer.price : undefined;
        }
      }
      return price === undefined
        ? { ok: false, reason: worst }
        : { ok: false, reason: worst, price };
    },
  };
}
