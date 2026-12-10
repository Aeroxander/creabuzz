/**
 * What the page and the agent's program ask the chain about the agent wallet (`contracts/pq`): an account's keys, nonces,
 * epoch and waiting recovery, a grant, the dollar it holds, whether a key is saved in the registry, whether an account
 * exists yet, and whether the contracts a network names are the pinned code. Each read builds its call from the generated
 * ABI, sends it through the sender's `readCall` and decodes the answer strictly: an answer that is too short, not hex, or
 * does not fit what it should be throws `UnreadableAnswer`, and a read that fails throws whatever the sender threw. Nothing
 * here turns a failed read into an empty, zero or "no" answer; the one question that may be answered "no" is a grant that
 * does not exist (the account says so itself).
 *
 * Numbers that always fit a safe integer (the epoch, times, a delay) are numbers; nonces and amounts are bigints;
 * addresses and hashes are lowercase 0x hex. A struct is read by the field names the ABI gives, never by position.
 * Unaudited, test networks only.
 */
import { type Abi, decodeReturn, encodeCall } from "../pot/abi-codec.ts";
import { PLAY_DOLLAR_ABI } from "../pot/abis.generated.ts";
import type { ReadCall } from "../pot/pot-reads.ts";
import {
  asAddress,
  asBool,
  asHash,
  asSafeInt,
  structReader,
  UnreadableAnswer,
} from "../storage/network-reads.ts";
import {
  PQ_ACCOUNT_ABI,
  PQ_FACTORY_ABI,
  PQ_REGISTRY_ABI,
  PQ_VERIFIER_ABI,
} from "./abis.generated.ts";
import { fromHex, keccak } from "./hex.ts";
import { type PinnedCode, PQ_PINS } from "./pins.generated.ts";
import { PINS_REFUSED_WORDS } from "./pq-words.ts";

export { UnreadableAnswer };

/** The chain's code at an address, as `0x` hex (`eth_getCode`): `0x` when there is none. */
export type ReadCode = (address: string) => Promise<string>;

/** What a read of the chain needs: calls and code. The sender has both. */
export interface PqChain {
  read: ReadCall;
  readCode: ReadCode;
}

const ZERO_HASH = `0x${"0".repeat(64)}`;

/** One call and its decoded answer; an answer that is not readable is an `UnreadableAnswer`, a failed call is thrown as it is. */
async function ask(
  read: ReadCall,
  abi: Abi,
  to: string,
  name: string,
  args: readonly (bigint | boolean | string)[],
) {
  const answer = await read(to, encodeCall(abi, name, args));
  if (typeof answer !== "string" || !/^0x([0-9a-fA-F]{2})*$/.test(answer))
    throw new UnreadableAnswer(
      "The network gave an answer that is not readable.",
    );
  try {
    return decodeReturn(abi, name, answer, args.length);
  } catch {
    throw new UnreadableAnswer(
      `The network gave an unreadable answer to ${name}.`,
    );
  }
}

const asBigint = (value: unknown, what = "number"): bigint => {
  if (typeof value !== "bigint")
    throw new UnreadableAnswer(`A ${what} was expected.`);
  return value;
};

async function one(
  read: ReadCall,
  abi: Abi,
  to: string,
  name: string,
  args: readonly (bigint | boolean | string)[] = [],
) {
  return (await ask(read, abi, to, name, args))[0];
}

// --- The account ----------------------------------------------------------------------------------------------------

/** A recovery that is waiting. */
export interface PendingRecovery {
  newOwnerKeyHash: string;
  newRecoveryKeyHash: string;
  /** When it can finish, in seconds since 1970. */
  readyAt: number;
}

/** A new recovery key that is waiting to take over. */
export interface PendingRecoveryKey {
  newRecoveryKeyHash: string;
  readyAt: number;
}

/** What an account holds about its keys and waits (`readAccount`). */
export interface AccountState {
  account: string;
  /** The verifier, registry and factory the account was made with (its immutables). */
  verifier: string;
  registry: string;
  factory: string;
  /** Every grant made in an earlier epoch is dead. Moves on with a revoke-all and with a finished recovery. */
  epoch: number;
  /** Seconds a recovery waits, fixed when the account was made. */
  recoveryDelay: number;
  ownerKeyHash: string;
  recoveryKeyHash: string;
  /** The nonce of the owner's next signed message. */
  ownerNonce: bigint;
  /** The nonce of the recovery key's next signed message. */
  recoveryNonce: bigint;
  pendingRecovery: PendingRecovery | null;
  pendingRecoveryKey: PendingRecoveryKey | null;
}

/**
 * An account's state at the chain's latest block. The values are read one after another, so a block may land between two
 * of them; a signer reads the epoch and nonce again just before it signs, and the account refuses a stale one.
 */
export async function readAccount(
  read: ReadCall,
  account: string,
): Promise<AccountState> {
  const get = (name: string) => one(read, PQ_ACCOUNT_ABI, account, name);
  const [
    verifier,
    registry,
    factory,
    epoch,
    recoveryDelay,
    ownerKeyHash,
    recoveryKeyHash,
    ownerNonce,
    recoveryNonce,
    pendingOwner,
    pendingRecoveryHash,
    recoveryReadyAt,
    scheduledHash,
    scheduledReadyAt,
  ] = await Promise.all(
    [
      "VERIFIER",
      "KEYS",
      "FACTORY",
      "epoch",
      "recoveryDelay",
      "ownerKeyHash",
      "recoveryKeyHash",
      "ownerNonce",
      "recoveryNonce",
      "pendingOwnerKeyHash",
      "pendingRecoveryKeyHash",
      "recoveryReadyAt",
      "scheduledRecoveryKeyHash",
      "recoveryKeyChangeReadyAt",
    ].map(get),
  );
  const readyAt = asSafeInt(recoveryReadyAt, "time");
  const keyReadyAt = asSafeInt(scheduledReadyAt, "time");
  return {
    account: asAddress(account),
    verifier: asAddress(verifier),
    registry: asAddress(registry),
    factory: asAddress(factory),
    epoch: asSafeInt(epoch, "epoch"),
    recoveryDelay: asSafeInt(recoveryDelay, "delay"),
    ownerKeyHash: asHash(ownerKeyHash),
    recoveryKeyHash: asHash(recoveryKeyHash),
    ownerNonce: asBigint(ownerNonce),
    recoveryNonce: asBigint(recoveryNonce),
    pendingRecovery:
      readyAt === 0
        ? null
        : {
            newOwnerKeyHash: asHash(pendingOwner),
            newRecoveryKeyHash: asHash(pendingRecoveryHash),
            readyAt,
          },
    pendingRecoveryKey:
      keyReadyAt === 0
        ? null
        : { newRecoveryKeyHash: asHash(scheduledHash), readyAt: keyReadyAt },
  };
}

// --- A grant --------------------------------------------------------------------------------------------------------

/** A grant as the account keeps it (`getGrant`). */
export interface GrantState {
  grantId: string;
  /** The agent key's hash. */
  operatorKeyHash: string;
  token: string;
  recipients: string[];
  maxPerPayment: bigint;
  totalAllowance: bigint;
  spent: bigint;
  /** What is left of the total: `totalAllowance - spent`. */
  remaining: bigint;
  /** The nonce of the agent's next payment. */
  nonce: bigint;
  /** The account's epoch when it was granted. */
  epoch: number;
  revoked: boolean;
  validAfter: number;
  validUntil: number;
  /** What the account says now: not revoked, this epoch, inside its window. A grant that is spent up is still "live" here. */
  live: boolean;
}

/**
 * Grant `grantId` at the chain's latest block, or null when the account has no such grant (its answer, not a failure: an
 * unreadable answer throws).
 */
export async function readGrant(
  read: ReadCall,
  account: string,
  grantId: string,
): Promise<GrantState | null> {
  const answer = await ask(read, PQ_ACCOUNT_ABI, account, "getGrant", [
    grantId,
  ]);
  const field = structReader(PQ_ACCOUNT_ABI, "getGrant", 1, answer);
  const operatorKeyHash = asHash(field("operatorKeyHash"));
  const recipients = answer[1];
  if (!Array.isArray(recipients))
    throw new UnreadableAnswer("The recipients were not readable.");
  if (operatorKeyHash === ZERO_HASH) return null;
  const total = asBigint(field("totalAllowance"));
  const spent = asBigint(field("spent"));
  if (spent > total)
    throw new UnreadableAnswer("A grant spent more than it allows.");
  return {
    grantId: asHash(grantId),
    operatorKeyHash,
    token: asAddress(field("token")),
    recipients: recipients.map((r) => asAddress(r)),
    maxPerPayment: asBigint(field("maxPerPayment")),
    totalAllowance: total,
    spent,
    remaining: total - spent,
    nonce: asBigint(field("nonce")),
    epoch: asSafeInt(field("epoch"), "epoch"),
    revoked: asBool(field("revoked")),
    validAfter: asSafeInt(field("validAfter"), "time"),
    validUntil: asSafeInt(field("validUntil"), "time"),
    live: asBool(answer[2]),
  };
}

// --- Money and keys -------------------------------------------------------------------------------------------------

/** What `holder` holds of the pot's dollar (`balanceOf`), in dollar units. */
export async function readBalance(
  read: ReadCall,
  dollar: string,
  holder: string,
): Promise<bigint> {
  return asBigint(
    await one(read, PLAY_DOLLAR_ABI, dollar, "balanceOf", [holder]),
    "balance",
  );
}

/** Whether the registry holds the key with this hash (`isRegistered`). */
export async function isRegistered(
  read: ReadCall,
  registry: string,
  keyHash: string,
): Promise<boolean> {
  return asBool(
    await one(read, PQ_REGISTRY_ABI, registry, "isRegistered", [keyHash]),
  );
}

/**
 * Whether there is code at `address` (`eth_getCode`): an account made by the factory has some. An answer that is not hex
 * throws; a failed read throws; neither is "no account".
 */
export async function accountExists(
  readCode: ReadCode,
  address: string,
): Promise<boolean> {
  const code = await readCode(address);
  if (typeof code !== "string" || !/^0x([0-9a-fA-F]{2})*$/.test(code))
    throw new UnreadableAnswer("The network gave code that is not readable.");
  return code.length > 2;
}

/** The address the factory would make an account at for these keys, delay and salt (`addressOf`), before it exists. */
export async function predictAddress(
  read: ReadCall,
  factory: string,
  input: {
    ownerKeyHash: string;
    recoveryKeyHash: string;
    recoveryDelay: number | bigint;
    salt: string;
  },
): Promise<string> {
  return asAddress(
    await one(read, PQ_FACTORY_ABI, factory, "addressOf", [
      input.ownerKeyHash,
      input.recoveryKeyHash,
      BigInt(input.recoveryDelay),
      input.salt,
    ]),
  );
}

// --- Whether the contracts are the code that is known ---------------------------------------------------------------

/** The contracts a factory names. */
export interface PqParts {
  factory: string;
  implementation: string;
  verifier: string;
  registry: string;
  /** The Keccak helper both the registry and the verifier call. */
  helper: string;
}

/**
 * The code a network's contracts are checked against: the shape of `PQ_PINS`. `checkPinnedCode` takes the real pins unless
 * a caller hands in others; only a test's stand-in network does (`web/tests/helpers/pq-stand-in-code.ts`), and a page that
 * ships never does.
 */
export interface PinSet {
  readonly f1600CodeHash: string;
  readonly implementation: PinnedCode;
  readonly factory: PinnedCode;
  readonly verifier: PinnedCode;
  readonly registry: PinnedCode;
}

/** The answer of `checkPinnedCode`: the contracts, or a sentence for why not. */
export type PinCheck =
  | { ok: true; parts: PqParts }
  | { ok: false; reason: "different" | "unreadable"; words: string };

/** `keccak256` of `code` with every immutable slot of `pin` set to zero bytes, or null when the code is not as long as the pin says. */
function maskedHash(code: string, pin: PinnedCode): string | null {
  const bytes = fromHex(code);
  if (bytes.length !== pin.bytes) return null;
  for (const [start, length] of pin.immutables) {
    if (start + length > bytes.length) return null;
    bytes.fill(0, start, start + length);
  }
  return keccak(bytes);
}

const different = (): PinCheck => ({
  ok: false,
  reason: "different",
  words: PINS_REFUSED_WORDS.different,
});

/**
 * Whether the factory a build names, and everything it names, is the pinned code: the factory, its implementation,
 * verifier and key registry (deployed code with the immutable slots zeroed, in the pinned length) and the Keccak helper
 * the registry and verifier call (whole code). The immutable slots are zeroed in the hash, so what they hold is checked
 * separately: the implementation and the registry must name the same verifier, registry and helper the factory does. Any
 * difference, and any read that fails or does not read, is a refusal with a sentence; it is never `ok`.
 */
export async function checkPinnedCode(
  chain: PqChain,
  factory: string,
  pins: PinSet = PQ_PINS,
): Promise<PinCheck> {
  try {
    const { read, readCode } = chain;
    const f = asAddress(factory);
    const named = async (abi: Abi, at: string, name: string) =>
      asAddress(await one(read, abi, at, name));
    const [implementation, verifier, registry] = await Promise.all([
      named(PQ_FACTORY_ABI, f, "IMPLEMENTATION"),
      named(PQ_FACTORY_ABI, f, "VERIFIER"),
      named(PQ_FACTORY_ABI, f, "KEYS"),
    ]);
    const [
      implVerifier,
      implRegistry,
      implFactory,
      registryHelper,
      verifierHelper,
    ] = await Promise.all([
      named(PQ_ACCOUNT_ABI, implementation, "VERIFIER"),
      named(PQ_ACCOUNT_ABI, implementation, "KEYS"),
      named(PQ_ACCOUNT_ABI, implementation, "FACTORY"),
      named(PQ_REGISTRY_ABI, registry, "F1600"),
      named(PQ_VERIFIER_ABI, verifier, "f1600Helper"),
    ]);
    if (
      implVerifier !== verifier ||
      implRegistry !== registry ||
      implFactory !== f ||
      registryHelper !== verifierHelper
    )
      return different();
    const codeOf = async (at: string): Promise<string> => {
      const code = await readCode(at);
      if (typeof code !== "string" || !/^0x([0-9a-fA-F]{2})*$/.test(code))
        throw new UnreadableAnswer(
          "The network gave code that is not readable.",
        );
      return code;
    };
    for (const [part, at] of [
      ["factory", f],
      ["implementation", implementation],
      ["verifier", verifier],
      ["registry", registry],
    ] as const) {
      const hash = maskedHash(await codeOf(at), pins[part]);
      if (hash !== pins[part].maskedCodeHash) return different();
    }
    const helperCode = fromHex(await codeOf(registryHelper));
    if (keccak(helperCode) !== pins.f1600CodeHash) return different();
    return {
      ok: true,
      parts: {
        factory: f,
        implementation,
        verifier,
        registry,
        helper: registryHelper,
      },
    };
  } catch {
    return {
      ok: false,
      reason: "unreadable",
      words: PINS_REFUSED_WORDS.unreadable,
    };
  }
}

/** The 45 bytes of code an account made by the factory has: a minimal proxy to the implementation (EIP-1167). */
export function cloneCodeOf(implementation: string): string {
  return `0x363d3d373d3d3d363d73${implementation.slice(2).toLowerCase()}5af43d82803e903d91602b57fd5bf3`;
}

/**
 * Whether `account` is a clone of the pinned implementation `parts` names: its code is exactly the minimal proxy to it,
 * so every call it gets runs the checked code. A failed read is a refusal, never `ok`.
 */
export async function checkAccountCode(
  readCode: ReadCode,
  account: string,
  parts: PqParts,
): Promise<{ ok: true } | { ok: false; words: string }> {
  try {
    const code = await readCode(asAddress(account));
    if (typeof code !== "string" || !/^0x([0-9a-fA-F]{2})*$/.test(code))
      throw new UnreadableAnswer("The network gave code that is not readable.");
    if (code.toLowerCase() === cloneCodeOf(parts.implementation))
      return { ok: true };
    return { ok: false, words: PINS_REFUSED_WORDS.notAWallet };
  } catch {
    return { ok: false, words: PINS_REFUSED_WORDS.unreadable };
  }
}
