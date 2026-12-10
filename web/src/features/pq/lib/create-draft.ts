/**
 * The keys made for a new agent wallet, and for the new keys of a recovery, held for the length of one press and dropped.
 *
 * A draft is made when the founder asks for their keys: an owner key and a recovery key (their seeds come from
 * `newSeed`, the one place keys are made), a random salt, the wallet's address (the factory works it out for those keys), the
 * public record, and the recovery file's text. Nothing is kept anywhere by making it: the seeds live in the draft until the
 * Create press saves the owner's (locked, `owner-key-store.ts`) and `discardDraft` zeroes both.
 *
 * Alias-free on purpose: `create-draft.test.mjs` drives it under `node --test`.
 */

import { hex } from "@creaton/core/pq/hex.ts";
import { keyHashOf, publicKeyOf } from "@creaton/core/pq/mldsa.ts";
import type { ReadCall } from "@creaton/core/pot/pot-reads.ts";
import { predictAddress } from "@creaton/core/pq/pq-reads.ts";
import {
  newWalletRecord,
  type WalletRecord,
} from "@creaton/core/pq/wallet-record.ts";

import { newSeed } from "./owner-key-store.ts";
import { recoveryFileName, recoveryFileText } from "./recovery-file.ts";

/** How long a recovery waits on a test network: a day, so a recovery that was not asked for can be cancelled. */
export const RECOVERY_DELAY_SECONDS = 86_400;

/** The keys and the public record of a wallet that is about to be made. */
export interface CreateDraft {
  ownerSeed: Uint8Array;
  recoverySeed: Uint8Array;
  /** What is kept in public: the address, the public keys, the salt. */
  record: WalletRecord;
  /** The recovery key's file, built here and saved by the person. */
  file: { name: string; text: string };
}

/** The keys that will take a wallet over in a recovery, held until the recovery starts. */
export interface RecoveryDraft {
  newOwnerSeed: Uint8Array;
  newRecoverySeed: Uint8Array;
  /** The new recovery key's file. */
  file: { name: string; text: string };
}

/** Make the keys, the salt, the address and the file for a new wallet on `factory`. Reads the address from the factory. */
export async function makeCreateDraft(input: {
  read: ReadCall;
  chainId: number;
  factory: string;
  appName: string;
  random?: (bytes: Uint8Array) => Uint8Array;
}): Promise<CreateDraft> {
  const ownerSeed = newSeed(input.random);
  const recoverySeed = newSeed(input.random);
  const salt = hex(newSeed(input.random));
  const ownerPublicKey = publicKeyOf(ownerSeed);
  const recoveryPublicKey = publicKeyOf(recoverySeed);
  try {
    const account = await predictAddress(input.read, input.factory, {
      ownerKeyHash: keyHashOf(ownerPublicKey),
      recoveryKeyHash: keyHashOf(recoveryPublicKey),
      recoveryDelay: RECOVERY_DELAY_SECONDS,
      salt,
    });
    const record = newWalletRecord({
      chainId: input.chainId,
      factory: input.factory,
      account,
      salt,
      recoveryDelay: RECOVERY_DELAY_SECONDS,
      ownerPublicKey,
      recoveryPublicKey,
    });
    return {
      ownerSeed,
      recoverySeed,
      record,
      file: {
        name: recoveryFileName(input.appName, account),
        text: recoveryFileText({
          seed: recoverySeed,
          account,
          chain: input.chainId,
        }),
      },
    };
  } catch (error) {
    ownerSeed.fill(0);
    recoverySeed.fill(0);
    throw error;
  }
}

/** Make the new keys of a recovery of the wallet at `account`. */
export function makeRecoveryDraft(input: {
  chainId: number;
  account: string;
  appName: string;
  random?: (bytes: Uint8Array) => Uint8Array;
}): RecoveryDraft {
  const newOwnerSeed = newSeed(input.random);
  const newRecoverySeed = newSeed(input.random);
  return {
    newOwnerSeed,
    newRecoverySeed,
    file: {
      name: recoveryFileName(input.appName, input.account),
      text: recoveryFileText({
        seed: newRecoverySeed,
        account: input.account,
        chain: input.chainId,
      }),
    },
  };
}

/** Zero the seeds of a draft. The page drops the draft with them. */
export function discardDraft(draft: {
  ownerSeed?: Uint8Array;
  recoverySeed?: Uint8Array;
  newOwnerSeed?: Uint8Array;
  newRecoverySeed?: Uint8Array;
}): void {
  for (const seed of [
    draft.ownerSeed,
    draft.recoverySeed,
    draft.newOwnerSeed,
    draft.newRecoverySeed,
  ])
    seed?.fill(0);
}
