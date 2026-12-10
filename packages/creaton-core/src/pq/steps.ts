/**
 * The founder's wallet steps as plans: what still has to be sent to finish a step, worked out from what the chain says now.
 * Each planner reads first and returns only the calls that are missing, so a step that went through in part (a key saved
 * but the wallet not made, a key saved and the grant not signed) is finished by pressing again, and a step that is already
 * done gives no calls. Pure but for the reads it is handed: no key lives here. A signed step takes a `signer` callback that
 * makes the authorization (`authorization.ts`); the planner checks what comes back is what it asked for, from the key the
 * account expects, before it builds a call.
 *
 * `detail` names the step and what is left of it, for the sender's resume check (`sendStep`'s `detail`): it changes when
 * the calls left change, so a call that already landed is never skipped by position on the next press, and it does not
 * hold a signature, so it is the same for the same state. `confirm` says whether the step's last call took effect, for a
 * transaction the wallet replaced. Unaudited, test networks only.
 */
import { fromHex, hex } from "./hex.ts";
import { exactDollars } from "./pq-words.ts";
import { type Authorization, checkAuthorization } from "./authorization.ts";
import { keyHashOf, PUBLIC_KEY_BYTES } from "./mldsa.ts";
import {
  cancelRecoveryCall,
  createCall,
  finalizeRecoveryCall,
  grantCall,
  initiateRecoveryCall,
  type PqCall,
  registerCall,
  revokeAllCall,
  revokeCall,
  withdrawCall,
} from "./pq-calls.ts";
import {
  type AccountState,
  accountExists,
  isRegistered,
  type GrantState,
  type PqChain,
  predictAddress,
  readAccount,
  readBalance,
  readGrant,
} from "./pq-reads.ts";
import {
  GRANT_NAME_USED_WORDS,
  NOTHING_HELD_WORDS,
  overHeldWords,
  recoveryWaitingWords,
  refusalWordsFor,
} from "./pq-words.ts";
import {
  type GrantParams,
  type KindName,
  type MessageValues,
  message,
  type Where,
} from "./protocol.ts";

/** Seconds an owner's or the recovery key's signed message stays good for, unless the caller says otherwise. */
export const DEFAULT_VALID_FOR = 600;

/** Makes the authorization for one message: the caller holds the key. It must sign exactly these values at this nonce. */
export type Signer = (
  kind: KindName,
  values: MessageValues,
  where: Where,
  nonce: bigint,
) => Promise<Authorization> | Authorization;

/** What a planner gives back. */
export interface StepPlan {
  /** What still has to be sent, in order. Empty when the step is already done. */
  calls: PqCall[];
  /** Names the step and what is left of it: the same for the same state, different when calls were left out. */
  detail: string;
  /** Whether the step's last call took effect, read from the chain (for a transaction the wallet replaced). */
  confirm: (chain: PqChain) => Promise<boolean>;
  /** The authorization that was signed for this plan, if it has one: nothing but a call is built from it. */
  signed: Authorization | null;
  /** Why there is nothing to send, when there is not: a sentence. */
  words: string | null;
}

/** A step that cannot be done as asked, with the sentence that says why and what to do next. */
export class StepRefused extends Error {
  readonly words: string;
  constructor(words: string) {
    super(words);
    this.words = words;
  }
}

const done = (
  detail: string,
  confirm: StepPlan["confirm"],
  words: string,
): StepPlan => ({ calls: [], detail, confirm, signed: null, words });

function detailOf(step: string, id: string, left: readonly string[]): string {
  return `${step}:${id.toLowerCase()}:${left.length ? left.join("+") : "done"}`;
}

/** The public key as bytes, or a refusal when it is not a 1,952-byte key. */
function publicKeyBytes(publicKey: Uint8Array | string): Uint8Array {
  const bytes = typeof publicKey === "string" ? fromHex(publicKey) : publicKey;
  if (bytes.length !== PUBLIC_KEY_BYTES)
    throw new StepRefused(refusalWordsFor("BadKeyLength"));
  return bytes;
}

/**
 * Ask `signer` for the authorization of one message and check it is that message, from the key the account expects: the
 * message is the one built here from these values, the signature is the key's, and the key is `expectedKeyHash`'s.
 */
async function signChecked(
  signer: Signer,
  kind: KindName,
  values: MessageValues,
  where: Where,
  nonce: bigint,
  expectedKeyHash: string,
): Promise<Authorization> {
  const auth = await signer(kind, values, where, nonce);
  const expected = message(where, kind, nonce, values);
  if (
    auth.kind !== kind ||
    auth.account !== where.account.toLowerCase() ||
    auth.chainId !== Number(where.chainId) ||
    auth.epoch !== where.epoch ||
    auth.nonce !== String(nonce) ||
    auth.message !== hex(expected)
  )
    throw new StepRefused(refusalWordsFor("BadSignature"));
  if (auth.keyHash.toLowerCase() !== expectedKeyHash.toLowerCase())
    throw new StepRefused(refusalWordsFor("WrongKey"));
  if (!checkAuthorization(auth).ok)
    throw new StepRefused(refusalWordsFor("BadSignature"));
  return auth;
}

/** The chain, the account and when: what every signed step needs besides its own fields. */
interface SignedStep {
  chain: PqChain;
  /** The chain's id as the build names it, never as the node says it. */
  chainId: number;
  account: string;
  signer: Signer;
  /** Unix seconds now. */
  now: number;
  /** Seconds the signed message stays good for (default 600). */
  validFor?: number;
}

const deadlineOf = (step: { now: number; validFor?: number }): number =>
  step.now + (step.validFor ?? DEFAULT_VALID_FOR);

const whereOf = (step: SignedStep, state: AccountState): Where => ({
  chainId: step.chainId,
  account: state.account,
  epoch: state.epoch,
});

/** Save `publicKey` in the registry unless it is there: the calls, and the key's hash. */
async function registerIfNeeded(
  chain: PqChain,
  registry: string,
  publicKey: Uint8Array | string,
  label: string,
): Promise<{ calls: PqCall[]; left: string[]; keyHash: string }> {
  const bytes = publicKeyBytes(publicKey);
  const keyHash = keyHashOf(bytes);
  if (await isRegistered(chain.read, registry, keyHash))
    return { calls: [], left: [], keyHash };
  return { calls: [registerCall(registry, bytes)], left: [label], keyHash };
}

// --- Making the wallet ----------------------------------------------------------------------------------------------

/**
 * Make the wallet: save the owner key, save the recovery key, then create the account, each only if it is not done. The
 * account's address is the one the factory gives for these keys, delay and salt; `account` must be it (it was worked out
 * when the wallet's record was made) or nothing is built.
 */
export async function planCreate(input: {
  chain: PqChain;
  factory: string;
  registry: string;
  /** The address the wallet will have (`predictAddress`), as kept in the wallet's record. */
  account: string;
  ownerPublicKey: Uint8Array | string;
  recoveryPublicKey: Uint8Array | string;
  recoveryDelay: number;
  salt: string;
}): Promise<StepPlan> {
  const { chain } = input;
  const owner = await registerIfNeeded(
    chain,
    input.registry,
    input.ownerPublicKey,
    "save-owner-key",
  );
  const recovery = await registerIfNeeded(
    chain,
    input.registry,
    input.recoveryPublicKey,
    "save-recovery-key",
  );
  const cfg = {
    ownerKeyHash: owner.keyHash,
    recoveryKeyHash: recovery.keyHash,
    recoveryDelay: input.recoveryDelay,
    salt: input.salt,
  };
  const predicted = await predictAddress(chain.read, input.factory, cfg);
  if (predicted !== input.account.toLowerCase())
    throw new StepRefused(refusalWordsFor("BadConfig"));
  const exists = await accountExists(chain.readCode, predicted);
  const calls = [...owner.calls, ...recovery.calls];
  const left = [...owner.left, ...recovery.left];
  if (!exists) {
    calls.push(createCall(input.factory, cfg));
    left.push("create");
  }
  const confirm = (c: PqChain) => accountExists(c.readCode, predicted);
  const detail = detailOf("create", predicted, left);
  if (calls.length === 0)
    return done(detail, confirm, "The wallet is already made.");
  return { calls, detail, confirm, signed: null, words: null };
}

/** Save an agent's key in the registry, unless it is there. */
export async function planRegisterAgent(input: {
  chain: PqChain;
  registry: string;
  agentPublicKey: Uint8Array | string;
}): Promise<StepPlan> {
  const r = await registerIfNeeded(
    input.chain,
    input.registry,
    input.agentPublicKey,
    "save-agent-key",
  );
  const confirm = (c: PqChain) =>
    isRegistered(c.read, input.registry, r.keyHash);
  const detail = detailOf("agent-key", r.keyHash, r.left);
  if (r.calls.length === 0)
    return done(detail, confirm, "The agent's key is already saved.");
  return { calls: r.calls, detail, confirm, signed: null, words: null };
}

// --- Grants ---------------------------------------------------------------------------------------------------------

/**
 * What a grant that already holds a name means for someone giving a grant of that name now: `made` when it is this grant
 * (same terms, still in force: an earlier press made it), `used` when it is anything else (other terms, taken back, from
 * before a take-back-all, ended, or spent up). The account never lets a name be made twice, so `used` is a name to change.
 */
export function judgeGrantName(
  existing: GrantState,
  grant: GrantParams,
  accountEpoch: number,
  now: number,
): "made" | "used" {
  const sameTerms =
    existing.operatorKeyHash === grant.operatorKeyHash.toLowerCase() &&
    existing.token === grant.token.toLowerCase() &&
    existing.maxPerPayment === BigInt(grant.maxPerPayment) &&
    existing.totalAllowance === BigInt(grant.totalAllowance) &&
    existing.validAfter === grant.validAfter &&
    existing.validUntil === grant.validUntil &&
    existing.recipients.length === grant.recipients.length &&
    existing.recipients.every(
      (r, i) => r === (grant.recipients[i] ?? "").toLowerCase(),
    );
  const dead =
    existing.revoked ||
    existing.epoch !== accountEpoch ||
    existing.validUntil < now ||
    existing.remaining === 0n;
  return sameTerms && !dead ? "made" : "used";
}

/**
 * Give an agent a grant: save the agent's key if it is not saved, then the owner's signed grant, unless the account
 * already has this grant (an earlier press made it). `grant` is what `planGrant` gave, and the id was chosen once. A grant
 * of the same name that is not this one (other terms, taken back, ended, spent up) is refused: the account never lets a
 * name be made twice.
 */
export async function planGrantStep(
  input: SignedStep & {
    grant: Omit<GrantParams, "validAfter" | "validUntil"> & {
      validAfter: number;
      validUntil: number;
    };
    agentPublicKey: Uint8Array | string;
  },
): Promise<StepPlan> {
  const { chain, grant } = input;
  const state = await readAccount(chain.read, input.account);
  const confirm = async (c: PqChain) => {
    const g = await readGrant(c.read, state.account, grant.grantId);
    return (
      g !== null &&
      !g.revoked &&
      judgeGrantName(g, grant, g.epoch, input.now) === "made"
    );
  };
  const existing = await readGrant(chain.read, state.account, grant.grantId);
  if (existing !== null) {
    if (judgeGrantName(existing, grant, state.epoch, input.now) === "used")
      throw new StepRefused(GRANT_NAME_USED_WORDS);
    return done(
      detailOf("grant", grant.grantId, []),
      confirm,
      "This grant is already made.",
    );
  }
  const agent = await registerIfNeeded(
    chain,
    state.registry,
    input.agentPublicKey,
    "save-agent-key",
  );
  if (agent.keyHash !== grant.operatorKeyHash.toLowerCase())
    throw new StepRefused(refusalWordsFor("WrongKey"));
  const values = { ...grant, deadline: deadlineOf(input) };
  const auth = await signChecked(
    input.signer,
    "grant",
    values,
    whereOf(input, state),
    state.ownerNonce,
    state.ownerKeyHash,
  );
  return {
    calls: [...agent.calls, grantCall(state.account, auth)],
    detail: detailOf("grant", grant.grantId, [...agent.left, "grant"]),
    confirm,
    signed: auth,
    words: null,
  };
}

/** Take one grant back. Nothing to send when it is already taken back. */
export async function planRevoke(
  input: SignedStep & { grantId: string },
): Promise<StepPlan> {
  const { chain } = input;
  const state = await readAccount(chain.read, input.account);
  const confirm = async (c: PqChain) => {
    const g = await readGrant(c.read, state.account, input.grantId);
    return (
      g !== null &&
      (g.revoked ||
        g.epoch !== (await readAccount(c.read, state.account)).epoch)
    );
  };
  const grant = await readGrant(chain.read, state.account, input.grantId);
  if (grant === null) throw new StepRefused(refusalWordsFor("GrantNotLive"));
  if (grant.revoked || grant.epoch !== state.epoch)
    return done(
      detailOf("revoke", input.grantId, []),
      confirm,
      "This grant is already taken back.",
    );
  const auth = await signChecked(
    input.signer,
    "revoke",
    { grantId: input.grantId, deadline: deadlineOf(input) },
    whereOf(input, state),
    state.ownerNonce,
    state.ownerKeyHash,
  );
  return {
    calls: [revokeCall(state.account, auth)],
    detail: detailOf("revoke", input.grantId, ["revoke"]),
    confirm,
    signed: auth,
    words: null,
  };
}

/**
 * Take every grant back at once. `fromEpoch` is the epoch the page showed when the press began: when the account has moved
 * past it, an earlier press already did this and nothing is sent (a second revoke-all would also end a grant made since).
 */
export async function planRevokeAll(
  input: SignedStep & { fromEpoch: number },
): Promise<StepPlan> {
  const { chain } = input;
  const state = await readAccount(chain.read, input.account);
  const confirm = async (c: PqChain) =>
    (await readAccount(c.read, state.account)).epoch > input.fromEpoch;
  const id = `${state.account}-${input.fromEpoch}`;
  if (state.epoch > input.fromEpoch)
    return done(
      detailOf("revoke-all", id, []),
      confirm,
      "Every grant is already taken back.",
    );
  const auth = await signChecked(
    input.signer,
    "revokeAll",
    { deadline: deadlineOf(input) },
    whereOf(input, state),
    state.ownerNonce,
    state.ownerKeyHash,
  );
  return {
    calls: [revokeAllCall(state.account, auth)],
    detail: detailOf("revoke-all", id, ["revoke-all"]),
    confirm,
    signed: auth,
    words: null,
  };
}

// --- Money out ------------------------------------------------------------------------------------------------------

/**
 * Take money out of the wallet to the founder's own account. It cannot go back into the project's allowance, and the
 * words say so. `sinceNonce` is the owner's nonce when the press began: if it has moved, an earlier press (or another
 * owner step) already ran and nothing is sent again, so one press can never take the money out twice.
 */
export async function planWithdraw(
  input: SignedStep & {
    dollar: string;
    /** The founder's own account. */
    to: string;
    amount: bigint;
    sinceNonce: bigint;
  },
): Promise<StepPlan> {
  const { chain } = input;
  const state = await readAccount(chain.read, input.account);
  const confirm = async (c: PqChain) =>
    (await readAccount(c.read, state.account)).ownerNonce > input.sinceNonce;
  const id = `${state.account}-${input.sinceNonce}`;
  if (state.ownerNonce > input.sinceNonce)
    return done(
      detailOf("withdraw", id, []),
      confirm,
      "This money was already taken out.",
    );
  const held = await readBalance(chain.read, input.dollar, state.account);
  if (input.amount <= 0n || held === 0n)
    throw new StepRefused(NOTHING_HELD_WORDS);
  if (input.amount > held) throw new StepRefused(overHeldWords(held));
  if (input.to.toLowerCase() === state.account)
    throw new StepRefused(refusalWordsFor("BadConfig"));
  const auth = await signChecked(
    input.signer,
    "withdraw",
    {
      token: input.dollar,
      to: input.to,
      amount: input.amount,
      deadline: deadlineOf(input),
    },
    whereOf(input, state),
    state.ownerNonce,
    state.ownerKeyHash,
  );
  return {
    calls: [withdrawCall(state.account, auth)],
    detail: detailOf("withdraw", `${id}-${exactDollars(input.amount)}`, [
      "withdraw",
    ]),
    confirm,
    signed: auth,
    words: null,
  };
}

// --- Recovery -------------------------------------------------------------------------------------------------------

/**
 * Start a recovery to new owner and recovery keys, signed by the recovery key: save the new keys if they are not saved,
 * then the recovery's start. A recovery already waiting for these same keys is the step already done; one waiting for
 * other keys is refused (cancel it first).
 */
export async function planRecoveryStart(
  input: SignedStep & {
    newOwnerPublicKey: Uint8Array | string;
    newRecoveryPublicKey: Uint8Array | string;
  },
): Promise<StepPlan> {
  const { chain } = input;
  const state = await readAccount(chain.read, input.account);
  const newOwner = await registerIfNeeded(
    chain,
    state.registry,
    input.newOwnerPublicKey,
    "save-new-owner-key",
  );
  const newRecovery = await registerIfNeeded(
    chain,
    state.registry,
    input.newRecoveryPublicKey,
    "save-new-recovery-key",
  );
  if (newOwner.keyHash === newRecovery.keyHash)
    throw new StepRefused(refusalWordsFor("BadConfig"));
  const confirm = async (c: PqChain) => {
    const now = (await readAccount(c.read, state.account)).pendingRecovery;
    return (
      now !== null &&
      now.newOwnerKeyHash === newOwner.keyHash &&
      now.newRecoveryKeyHash === newRecovery.keyHash
    );
  };
  const id = `${state.account}-${newOwner.keyHash.slice(2, 10)}-${newRecovery.keyHash.slice(2, 10)}`;
  const waiting = state.pendingRecovery;
  if (waiting !== null) {
    if (
      waiting.newOwnerKeyHash === newOwner.keyHash &&
      waiting.newRecoveryKeyHash === newRecovery.keyHash
    )
      return done(
        detailOf("recovery-start", id, []),
        confirm,
        "This recovery has already started.",
      );
    throw new StepRefused(refusalWordsFor("RecoveryPending"));
  }
  const auth = await signChecked(
    input.signer,
    "initiateRecovery",
    {
      newOwnerKeyHash: newOwner.keyHash,
      newRecoveryKeyHash: newRecovery.keyHash,
      deadline: deadlineOf(input),
    },
    whereOf(input, state),
    state.recoveryNonce,
    state.recoveryKeyHash,
  );
  return {
    calls: [
      ...newOwner.calls,
      ...newRecovery.calls,
      initiateRecoveryCall(state.account, auth),
    ],
    detail: detailOf("recovery-start", id, [
      ...newOwner.left,
      ...newRecovery.left,
      "start",
    ]),
    confirm,
    signed: auth,
    words: null,
  };
}

/** Stop a recovery that is waiting. Nothing to send when none is waiting. */
export async function planRecoveryCancel(input: SignedStep): Promise<StepPlan> {
  const { chain } = input;
  const state = await readAccount(chain.read, input.account);
  const confirm = async (c: PqChain) =>
    (await readAccount(c.read, state.account)).pendingRecovery === null;
  const id = state.account;
  if (state.pendingRecovery === null)
    return done(
      detailOf("recovery-cancel", id, []),
      confirm,
      "No recovery is waiting.",
    );
  const auth = await signChecked(
    input.signer,
    "cancelRecovery",
    { deadline: deadlineOf(input) },
    whereOf(input, state),
    state.ownerNonce,
    state.ownerKeyHash,
  );
  return {
    calls: [cancelRecoveryCall(state.account, auth)],
    detail: detailOf("recovery-cancel", id, ["cancel"]),
    confirm,
    signed: auth,
    words: null,
  };
}

/**
 * Finish a recovery once its wait is over (anyone may send this: it needs no key). Before the wait is over it is refused
 * with the time it can finish; with nothing waiting there is nothing to send.
 */
export async function planFinalize(input: {
  chain: PqChain;
  account: string;
  now: number;
}): Promise<StepPlan> {
  const { chain } = input;
  const state = await readAccount(chain.read, input.account);
  const waiting = state.pendingRecovery;
  const confirm = async (c: PqChain) => {
    const now = await readAccount(c.read, state.account);
    return (
      now.pendingRecovery === null &&
      (waiting === null || now.ownerKeyHash === waiting.newOwnerKeyHash)
    );
  };
  const id = state.account;
  if (waiting === null)
    return done(
      detailOf("recovery-finish", id, []),
      confirm,
      "No recovery is waiting.",
    );
  if (input.now < waiting.readyAt)
    throw new StepRefused(recoveryWaitingWords(waiting.readyAt, input.now));
  if (
    state.pendingRecoveryKey !== null &&
    input.now >= state.pendingRecoveryKey.readyAt
  )
    throw new StepRefused(refusalWordsFor("RecoveryKeyChangeDue"));
  return {
    calls: [finalizeRecoveryCall(state.account)],
    detail: detailOf("recovery-finish", id, ["finish"]),
    confirm,
    signed: null,
    words: null,
  };
}
