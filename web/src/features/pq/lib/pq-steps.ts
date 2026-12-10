/**
 * Every wallet step of the founder's page as what a press does at press time (`PressBuild`, `lib/pot-press.ts`): the chain
 * is read, the key that signs is read and used for this one step, and the calls come from the shared planners
 * (`@creaton/core/pq/steps.ts`), which send only what is still missing. A signed message carries a nonce and a deadline, so
 * it is made here, when the person presses, and never ahead of time.
 *
 * What each step keeps to:
 * - Nothing is sent before what must outlive it is kept: the owner's key is saved (and read back) before the wallet's
 *   first call, a recovery's new owner key before its first call.
 * - A locked account, a key that cannot be read, or one that is not the wallet's stops the press with its sentence before
 *   anything is signed or sent.
 * - A step with nothing left to send stops with the sentence that says it is already done, and sends nothing.
 * - The seed that signs is zeroed as soon as the step is signed, and never leaves this file.
 *
 * Browser-only pieces (storage, the account's lock, the chain's clock) come in as `StepDeps` so `pq-steps.test.mjs` drives
 * this under `node --test`. Alias-free on purpose.
 */

import { decodeCall } from "@creaton/core/pot/abi-codec.ts";
import {
  PQ_ACCOUNT_ABI,
  PQ_FACTORY_ABI,
  PQ_REGISTRY_ABI,
} from "@creaton/core/pq/abis.generated.ts";
import { authorize } from "@creaton/core/pq/authorization.ts";
import { keccak } from "@creaton/core/pq/hex.ts";
import { publicKeyOf } from "@creaton/core/pq/mldsa.ts";
import { type PqCall, registerCall } from "@creaton/core/pq/pq-calls.ts";
import {
  type PqChain,
  type PqParts,
  readAccount,
  readGrant,
} from "@creaton/core/pq/pq-reads.ts";
import { type KindName, ROLE_OF_KIND } from "@creaton/core/pq/protocol.ts";
import type { GrantPlan } from "@creaton/core/pq/grant-rules.ts";
import {
  planCreate,
  planFinalize,
  planGrantStep,
  planRecoveryCancel,
  planRecoveryStart,
  planRevoke,
  judgeGrantName,
  planRevokeAll,
  planWithdraw,
  type Signer,
  StepRefused,
  type StepPlan,
} from "@creaton/core/pq/steps.ts";
import {
  markCreated,
  type WalletRecord,
} from "@creaton/core/pq/wallet-record.ts";
import { PREPARE_WORDS } from "./pq-card-words.ts";
import {
  hasOwnerKey,
  type KeyStorage,
  OWNER_KEY_WORDS,
  type OwnerKeyDeps,
  ownerKeyWords,
  ownerSeedFor,
  saveNextOwnerSeed,
  saveOwnerSeed,
} from "./owner-key-store.ts";
import type { PressBuild, PressBuilt } from "../../pot/lib/pot-press.ts";
import { saveWallet, WalletRecordExists } from "./wallet-store.ts";

/** What the steps need from the browser and the chain. */
export interface StepDeps {
  chain: PqChain;
  keys: OwnerKeyDeps;
  storage: KeyStorage;
  /** The chain's own clock, in unix seconds (never the browser's). */
  now: () => Promise<number>;
}

/** Where the wallet is. */
export interface StepWallet {
  chainId: number;
  /** The contracts the factory names, once checked against the pinned code. */
  parts: PqParts;
  /** The project the wallet is kept for in this browser. */
  project: string;
  account: string;
}

/** The longest a step's `detail` may be (the shared sender keeps 80 characters with a call that is out). */
const DETAIL_CHARS = 80;

/** A short name for what is left of a step: the same for the same state, different when calls were left out. */
export function shortDetail(detail: string): string {
  const head = detail.split(":")[0] ?? "step";
  return `${head.slice(0, 20)}:${keccak(new TextEncoder().encode(detail)).slice(2, 2 + 24)}`.slice(
    0,
    DETAIL_CHARS,
  );
}

const CALL_WORDS: Readonly<Record<string, string>> = Object.freeze({
  register: "Saving a key",
  create: "Making the wallet",
  grant: "Saving the grant",
  revoke: "Taking the grant back",
  revokeAll: "Taking every grant back",
  withdraw: "Taking the money out",
  initiateRecovery: "Starting the recovery",
  cancelRecovery: "Cancelling the recovery",
  finalizeRecovery: "Finishing the recovery",
});

/** What a call is, in a few plain words, for the progress line. `named` gives a call that is a known key its own name. */
function labelOf(call: PqCall, named: ReadonlyMap<string, string>): string {
  const known = named.get(call.data);
  if (known) return known;
  for (const abi of [PQ_REGISTRY_ABI, PQ_FACTORY_ABI, PQ_ACCOUNT_ABI]) {
    const name = decodeCall(abi, call.data)?.name;
    if (name && CALL_WORDS[name]) return CALL_WORDS[name];
  }
  return "Sending";
}

/** The plan as what a press sends, or the sentence that says there is nothing to send. */
function builtOf(
  plan: StepPlan,
  chain: PqChain,
  named: ReadonlyMap<string, string> = new Map(),
): PressBuilt {
  if (plan.calls.length === 0)
    return { stop: plan.words ?? PREPARE_WORDS.failed };
  return {
    calls: plan.calls,
    detail: shortDetail(plan.detail),
    landed: () => plan.confirm(chain),
    steps: plan.calls.map((call) => labelOf(call, named)),
  };
}

/** A step that failed before anything was sent: the sentence for it. */
function stopOf(error: unknown): { stop: string } {
  if (error instanceof StepRefused) return { stop: error.words };
  const own = ownerKeyWords(error);
  if (own) return { stop: own };
  if (error instanceof WalletRecordExists)
    return { stop: PREPARE_WORDS.recordExists };
  return { stop: PREPARE_WORDS.failed };
}

/** Make a press build that turns a failure before the first send into a stop with its sentence. */
function guarded(make: () => Promise<PressBuilt>): PressBuild {
  return async () => {
    try {
      return await make();
    } catch (error) {
      return stopOf(error);
    }
  };
}

/** A signer that signs with `seed`: the planners ask for the message, and check what comes back is that message. */
export const signerFor =
  (seed: Uint8Array, role: "owner" | "recovery"): Signer =>
  (kind: KindName, values, where, nonce) => {
    if (ROLE_OF_KIND[kind] !== role)
      throw new StepRefused(OWNER_KEY_WORDS.mismatch);
    return authorize(seed, where, kind, nonce, values);
  };

/** Run `plan` with the owner's key, which the wallet holds now, and drop the key once it has signed. */
async function withOwner(
  deps: StepDeps,
  w: StepWallet,
  plan: (step: {
    chain: PqChain;
    chainId: number;
    account: string;
    signer: Signer;
    now: number;
  }) => Promise<PressBuilt>,
): Promise<PressBuilt> {
  const state = await readAccount(deps.chain.read, w.account);
  const seed = await ownerSeedFor(
    deps.keys,
    w.chainId,
    w.account,
    state.ownerKeyHash,
  );
  try {
    return await plan({
      chain: deps.chain,
      chainId: w.chainId,
      account: w.account,
      signer: signerFor(seed, "owner"),
      now: await deps.now(),
    });
  } finally {
    seed.fill(0);
  }
}

// --- Making the wallet ----------------------------------------------------------------------------------------------

/**
 * Make the wallet, or finish making it. `ownerSeed` is the key made for it in this page (null when the page was reloaded:
 * then the key saved in an earlier press is used, and one that is not saved stops the press). The owner's key is saved and
 * read back first, the public record next, and only then is anything read for the calls.
 */
export function createBuild(
  deps: StepDeps,
  input: {
    wallet: StepWallet;
    record: WalletRecord;
    ownerSeed: Uint8Array | null;
  },
): PressBuild {
  const { wallet: w, record } = input;
  return guarded(async () => {
    if (input.ownerSeed)
      await saveOwnerSeed(
        deps.keys,
        w.chainId,
        record.account,
        input.ownerSeed,
      );
    else if (!hasOwnerKey(deps.keys, w.chainId, record.account))
      return { stop: OWNER_KEY_WORDS.unreadable };
    saveWallet(deps.storage, w.project, record);
    const plan = await planCreate({
      chain: deps.chain,
      factory: w.parts.factory,
      registry: w.parts.registry,
      account: record.account,
      ownerPublicKey: record.ownerPublicKey,
      recoveryPublicKey: record.recoveryPublicKey,
      recoveryDelay: record.recoveryDelay,
      salt: record.salt,
    });
    if (plan.calls.length === 0 && record.status === "pending")
      saveWallet(deps.storage, w.project, markCreated(record));
    const named = new Map<string, string>([
      [
        registerCall(w.parts.registry, record.ownerPublicKey).data,
        "Saving your key",
      ],
      [
        registerCall(w.parts.registry, record.recoveryPublicKey).data,
        "Saving the recovery key",
      ],
    ]);
    return builtOf(plan, deps.chain, named);
  });
}

// --- Grants ---------------------------------------------------------------------------------------------------------

/**
 * Give the agent the grant `params` (what `planGrant` accepted): the agent's key is saved if it is not, then the owner's
 * signed grant. A grant of the same name that is not this one (other terms, taken back, ended, spent up) is refused, never
 * finished as if it were this one; this grant, still in force, is the step already done.
 */
export function grantBuild(
  deps: StepDeps,
  w: StepWallet,
  input: {
    params: NonNullable<GrantPlan["params"]>;
    agentPublicKey: Uint8Array;
    name: string;
  },
): PressBuild {
  return guarded(async () => {
    const existing = await readGrant(
      deps.chain.read,
      w.account,
      input.params.grantId,
    );
    if (
      existing !== null &&
      judgeGrantName(
        existing,
        input.params,
        (await readAccount(deps.chain.read, w.account)).epoch,
        await deps.now(),
      ) === "used"
    )
      return { stop: PREPARE_WORDS.grantNameTaken(input.name) };
    return withOwner(deps, w, async (step) =>
      builtOf(
        await planGrantStep({
          ...step,
          grant: input.params,
          agentPublicKey: input.agentPublicKey,
        }),
        deps.chain,
        new Map([
          [
            registerCall(w.parts.registry, input.agentPublicKey).data,
            "Saving the agent's key",
          ],
        ]),
      ),
    );
  });
}

/** Take one grant back. */
export function revokeBuild(
  deps: StepDeps,
  w: StepWallet,
  grantId: string,
): PressBuild {
  return guarded(() =>
    withOwner(deps, w, async (step) =>
      builtOf(await planRevoke({ ...step, grantId }), deps.chain),
    ),
  );
}

/** Take every grant back. `fromEpoch` is the wallet's epoch when the press was offered. */
export function revokeAllBuild(
  deps: StepDeps,
  w: StepWallet,
  fromEpoch: number,
): PressBuild {
  return guarded(() =>
    withOwner(deps, w, async (step) =>
      builtOf(await planRevokeAll({ ...step, fromEpoch }), deps.chain),
    ),
  );
}

/** Take money out to the founder's own account. `sinceNonce` is the owner's nonce when the press was offered. */
export function withdrawBuild(
  deps: StepDeps,
  w: StepWallet,
  input: { dollar: string; to: string; amount: bigint; sinceNonce: bigint },
): PressBuild {
  return guarded(() =>
    withOwner(deps, w, async (step) =>
      builtOf(await planWithdraw({ ...step, ...input }), deps.chain),
    ),
  );
}

// --- Recovery -------------------------------------------------------------------------------------------------------

/**
 * Start a recovery: signed by the recovery key from the file the person chose, to a new owner key and a new recovery key
 * made in this page. The new owner key is saved (beside the old one) before the first call; it signs only once the wallet
 * holds it.
 */
export function recoveryStartBuild(
  deps: StepDeps,
  w: StepWallet,
  input: {
    recoverySeed: Uint8Array;
    newOwnerSeed: Uint8Array;
    newRecoverySeed: Uint8Array;
  },
): PressBuild {
  return guarded(async () => {
    const newOwnerPublicKey = publicKeyOf(input.newOwnerSeed);
    const newRecoveryPublicKey = publicKeyOf(input.newRecoverySeed);
    const plan = await planRecoveryStart({
      chain: deps.chain,
      chainId: w.chainId,
      account: w.account,
      signer: signerFor(input.recoverySeed, "recovery"),
      now: await deps.now(),
      newOwnerPublicKey,
      newRecoveryPublicKey,
    });
    if (plan.calls.length > 0)
      await saveNextOwnerSeed(
        deps.keys,
        w.chainId,
        w.account,
        input.newOwnerSeed,
      );
    return builtOf(
      plan,
      deps.chain,
      new Map([
        [
          registerCall(w.parts.registry, newOwnerPublicKey).data,
          "Saving the new key",
        ],
        [
          registerCall(w.parts.registry, newRecoveryPublicKey).data,
          "Saving the new recovery key",
        ],
      ]),
    );
  });
}

/** Stop a recovery that is waiting, with the owner's key. */
export function recoveryCancelBuild(deps: StepDeps, w: StepWallet): PressBuild {
  return guarded(() =>
    withOwner(deps, w, async (step) =>
      builtOf(await planRecoveryCancel(step), deps.chain),
    ),
  );
}

/** Finish a recovery once its wait is over. Anyone may; no key is needed. */
export function recoveryFinishBuild(deps: StepDeps, w: StepWallet): PressBuild {
  return guarded(async () =>
    builtOf(
      await planFinalize({
        chain: deps.chain,
        account: w.account,
        now: await deps.now(),
      }),
      deps.chain,
    ),
  );
}
