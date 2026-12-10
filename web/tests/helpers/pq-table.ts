import {
  type AbiValue,
  type DecodedValue,
  encodeParameters,
} from "@creaton/core/launchpad/evmAbi.ts";
import {
  type Abi,
  type AbiItem,
  abiTypeOf,
  decodeCall,
} from "@creaton/core/pot/abi-codec.ts";
import { TREASURY_ABI } from "@creaton/core/pot/abis.generated.ts";
import {
  PQ_ACCOUNT_ABI,
  PQ_FACTORY_ABI,
  PQ_REGISTRY_ABI,
  PQ_VERIFIER_ABI,
} from "@creaton/core/pq/abis.generated.ts";
import { fromHex, keccak } from "@creaton/core/pq/hex.ts";
import {
  keyHashOf,
  PUBLIC_KEY_BYTES,
  SIGNATURE_BYTES,
  verify,
} from "@creaton/core/pq/mldsa.ts";
import { PQ_TOPICS } from "@creaton/core/pq/pq-logs.ts";
import { cloneCodeOf } from "@creaton/core/pq/pq-reads.ts";
import {
  contextFor,
  type KindName,
  message,
} from "@creaton/core/pq/protocol.ts";

import { MARKER_CODE } from "./pq-stand-in-code.ts";

/**
 * What the agent wallet's stand-in network knows (`fake-pq-chain.ts` puts it behind a node and a wallet): the registry's keys,
 * the factory's accounts, their keys, nonces, epoch, grants, waiting recovery, and the play dollar each holds. Pure: no page,
 * no browser, so `fake-pq-chain.test.mjs` runs it under `node --test`.
 *
 * It holds no contract rules except one binding, which is what makes the browser specs mean something: every signed call
 * (grant, revoke, revoke all, withdraw, pay, cancel a recovery, start a recovery) is decoded, and its signature is checked
 * off chain, with the shared rules' own `verify`, against the key the table says holds that role, over the message the
 * shared rules build for the table's chain, account, epoch and nonce, the call's own fields and its deadline. The state
 * change is made only when that holds, so a wrong nonce, deadline, field or key stops a spec instead of passing. The contract's
 * other rules (what a grant may say, the limits of a payment) are the page's rules and the agent's, and are tested where they
 * live (`contracts/pq` and the shared rules); the table does not repeat them. A register and a create update the table.
 */

const ZERO_HASH = `0x${"0".repeat(64)}`;
const ZERO_ADDRESS = `0x${"0".repeat(40)}`;

/** A grant as the account keeps it. */
export interface TableGrant {
  operator: string;
  token: string;
  recipients: string[];
  maxPerPayment: bigint;
  total: bigint;
  spent: bigint;
  nonce: bigint;
  epoch: number;
  revoked: boolean;
  validAfter: number;
  validUntil: number;
}

/** An account as the table keeps it. */
export interface TableAccount {
  address: string;
  owner: string;
  recovery: string;
  delay: number;
  epoch: number;
  ownerNonce: bigint;
  recoveryNonce: bigint;
  grants: Map<string, TableGrant>;
  pending: { owner: string; recovery: string; readyAt: number } | null;
}

/** A log the table's change made. */
export interface TableLog {
  address: string;
  topics: string[];
  data: string;
}

/** What a call comes to: the contract's error name, or the change to make once it lands. */
export type Verdict = { revert: string } | { apply: () => void };

/** The contracts the table stands for. */
export interface TableAddresses {
  factory: string;
  implementation: string;
  verifier: string;
  registry: string;
  helper: string;
  /** The play dollar the accounts hold. */
  dollar: string;
  /** The pot's treasury: a `draw` of it puts dollars in the account it names. */
  treasury: string;
}

/** A refusal a read gives with the contract's own error `name`. */
interface Refusal {
  refuse: string;
}

/** What a read answers: values, a refusal, or undefined when the table has nothing to say about it. */
export type ReadAnswer = AbiValue[] | Refusal | undefined;

export interface TableOptions {
  chainId: number;
  addresses: TableAddresses;
  /** The chain's time in unix seconds. */
  now: () => number;
  /** Takes a new block's number for the log a change made, and keeps what the change did. */
  emit: (log: TableLog) => void;
}

const lower = (value: unknown): string => String(value).toLowerCase();
const big = (value: unknown): bigint => value as bigint;
const list = (value: unknown): readonly DecodedValue[] =>
  value as readonly DecodedValue[];

function eventItem(name: string): AbiItem {
  const item = (PQ_ACCOUNT_ABI as Abi).find(
    (entry) => entry.type === "event" && entry.name === name,
  );
  if (!item) throw new Error(`no event ${name}`);
  return item;
}

/** The log of the account's event `name`: topics for the indexed fields, the rest in the data, as the contract writes it. */
export function eventLog(
  address: string,
  name: string,
  values: Record<string, AbiValue>,
): TableLog {
  const item = eventItem(name);
  const key =
    `${name.slice(0, 1).toLowerCase()}${name.slice(1)}` as keyof typeof PQ_TOPICS;
  const topics: string[] = [PQ_TOPICS[key]];
  const types = [];
  const data: AbiValue[] = [];
  for (const input of item.inputs ?? []) {
    const value = values[input.name ?? ""];
    if (value === undefined)
      throw new Error(`event ${name} needs ${input.name}`);
    if ((input as { indexed?: boolean }).indexed) {
      const text = String(value).replace(/^0x/, "").toLowerCase();
      topics.push(`0x${text.padStart(64, "0")}`);
    } else {
      types.push(abiTypeOf(input));
      data.push(value);
    }
  }
  return { address, topics, data: encodeParameters(types, data) };
}

export function newPqTable(options: TableOptions) {
  const { chainId, addresses, now, emit } = options;
  const registered = new Map<string, Uint8Array>();
  const accounts = new Map<string, TableAccount>();
  const balances = new Map<string, bigint>();
  /** The kinds of signed message the table checked and found good, in order. */
  const verified: KindName[] = [];

  const balance = (who: string) => balances.get(lower(who)) ?? 0n;
  const move = (from: string | null, to: string, amount: bigint) => {
    if (from !== null) balances.set(lower(from), balance(from) - amount);
    balances.set(lower(to), balance(to) + amount);
  };

  const addressOf = (
    owner: string,
    recovery: string,
    delay: bigint | number,
    salt: string,
  ): string =>
    `0x${keccak(
      fromHex(
        `${addresses.factory}${owner.slice(2)}${recovery.slice(2)}${BigInt(delay).toString(16).padStart(16, "0")}${salt.slice(2)}`,
      ),
    ).slice(-40)}`;

  const accountAt = (to: string) => accounts.get(lower(to));

  /** The signature check every signed call goes through. Returns the contract's error name, or null when it holds. */
  function checked(input: {
    account: TableAccount;
    kind: KindName;
    nonce: bigint;
    values: Record<string, unknown>;
    deadline: bigint;
    key: string;
    signature: string;
    holder: string;
  }): string | null {
    const { account, kind, nonce, deadline, key, signature, holder } = input;
    if (BigInt(now()) > deadline) return "Expired";
    if (keccak(fromHex(key)) !== holder) return "WrongKey";
    const publicKey = registered.get(holder);
    if (!publicKey) return "KeyNotRegistered";
    const sig = fromHex(signature);
    if (sig.length !== SIGNATURE_BYTES) return "BadSignature";
    let bytes: Uint8Array;
    try {
      bytes = message(
        { chainId, account: account.address, epoch: account.epoch },
        kind,
        nonce,
        { ...input.values, deadline: Number(deadline) },
      );
    } catch {
      return "BadSignature";
    }
    if (!verify(publicKey, bytes, contextFor(kind), sig)) return "BadSignature";
    verified.push(kind);
    return null;
  }

  const liveGrant = (account: TableAccount, id: string): TableGrant | null => {
    const g = account.grants.get(id);
    if (!g || g.revoked || g.epoch !== account.epoch) return null;
    const t = now();
    return t >= g.validAfter && t <= g.validUntil ? g : null;
  };

  /** What a signed call to an account comes to. */
  function signedCall(
    account: TableAccount,
    name: string,
    a: readonly DecodedValue[],
  ): Verdict {
    const sigAt = (i: number) => ({
      deadline: big(a[i]),
      key: String(a[i + 1]),
      signature: String(a[i + 2]),
    });
    const owner = (
      kind: KindName,
      values: Record<string, unknown>,
      i: number,
    ) =>
      checked({
        account,
        kind,
        nonce: account.ownerNonce,
        values,
        ...sigAt(i),
        holder: account.owner,
      });
    const done = (change: () => void): Verdict => ({ apply: change });
    switch (name) {
      case "grant": {
        const p = list(a[0]);
        const id = lower(p[0]);
        if (account.grants.has(id)) return { revert: "GrantExists" };
        const grant: TableGrant = {
          operator: lower(p[1]),
          token: lower(p[2]),
          recipients: list(p[3]).map(lower),
          maxPerPayment: big(p[4]),
          total: big(p[5]),
          spent: 0n,
          nonce: 0n,
          epoch: account.epoch,
          revoked: false,
          validAfter: Number(big(p[6])),
          validUntil: Number(big(p[7])),
        };
        const bad = owner(
          "grant",
          {
            grantId: id,
            operatorKeyHash: grant.operator,
            token: grant.token,
            recipients: grant.recipients,
            maxPerPayment: grant.maxPerPayment,
            totalAllowance: grant.total,
            validAfter: grant.validAfter,
            validUntil: grant.validUntil,
          },
          1,
        );
        if (bad) return { revert: bad };
        return done(() => {
          account.ownerNonce += 1n;
          account.grants.set(id, grant);
          emit(
            eventLog(account.address, "Granted", {
              grantId: id,
              params: [
                id,
                grant.operator,
                grant.token,
                grant.recipients,
                grant.maxPerPayment,
                grant.total,
                BigInt(grant.validAfter),
                BigInt(grant.validUntil),
              ],
              epoch: BigInt(account.epoch),
            }),
          );
        });
      }
      case "revoke": {
        const id = lower(a[0]);
        const g = account.grants.get(id);
        if (!g || g.revoked) return { revert: "GrantNotLive" };
        const bad = owner("revoke", { grantId: id }, 1);
        if (bad) return { revert: bad };
        return done(() => {
          account.ownerNonce += 1n;
          g.revoked = true;
          emit(eventLog(account.address, "Revoked", { grantId: id }));
        });
      }
      case "revokeAll": {
        const bad = owner("revokeAll", {}, 0);
        if (bad) return { revert: bad };
        return done(() => {
          account.ownerNonce += 1n;
          account.epoch += 1;
          emit(
            eventLog(account.address, "RevokedAll", {
              newEpoch: BigInt(account.epoch),
            }),
          );
        });
      }
      case "withdraw": {
        const token = lower(a[0]);
        const to = lower(a[1]);
        const amount = big(a[2]);
        if (balance(account.address) < amount)
          return { revert: "TransferFailed" };
        const bad = owner("withdraw", { token, to, amount }, 3);
        if (bad) return { revert: bad };
        return done(() => {
          account.ownerNonce += 1n;
          move(account.address, to, amount);
          emit(eventLog(account.address, "Withdrawn", { token, to, amount }));
        });
      }
      case "pay": {
        const id = lower(a[0]);
        const to = lower(a[1]);
        const amount = big(a[2]);
        const g = liveGrant(account, id);
        if (!g) return { revert: "GrantNotLive" };
        const bad = checked({
          account,
          kind: "pay",
          nonce: g.nonce,
          values: { grantId: id, token: g.token, to, amount },
          ...sigAt(3),
          holder: g.operator,
        });
        if (bad) return { revert: bad };
        return done(() => {
          const nonce = g.nonce;
          g.nonce += 1n;
          g.spent += amount;
          move(account.address, to, amount);
          emit(
            eventLog(account.address, "Paid", {
              grantId: id,
              token: g.token,
              to,
              amount,
              nonce,
              spent: g.spent,
            }),
          );
        });
      }
      case "cancelRecovery": {
        if (!account.pending) return { revert: "NothingPending" };
        const bad = owner("cancelRecovery", {}, 0);
        if (bad) return { revert: bad };
        return done(() => {
          account.ownerNonce += 1n;
          account.pending = null;
          emit(eventLog(account.address, "RecoveryCancelled", {}));
        });
      }
      case "initiateRecovery": {
        if (account.pending) return { revert: "RecoveryPending" };
        const newOwner = lower(a[0]);
        const newRecovery = lower(a[1]);
        if (!registered.has(newOwner) || !registered.has(newRecovery))
          return { revert: "KeyNotRegistered" };
        const bad = checked({
          account,
          kind: "initiateRecovery",
          nonce: account.recoveryNonce,
          values: {
            newOwnerKeyHash: newOwner,
            newRecoveryKeyHash: newRecovery,
          },
          ...sigAt(2),
          holder: account.recovery,
        });
        if (bad) return { revert: bad };
        return done(() => {
          account.recoveryNonce += 1n;
          const readyAt = now() + account.delay;
          account.pending = {
            owner: newOwner,
            recovery: newRecovery,
            readyAt,
          };
          emit(
            eventLog(account.address, "RecoveryInitiated", {
              newOwnerKeyHash: newOwner,
              newRecoveryKeyHash: newRecovery,
              readyAt: BigInt(readyAt),
            }),
          );
        });
      }
      default:
        throw new Error(
          `the stand-in network does not model ${name}: add it here before a spec uses it`,
        );
    }
  }

  /** What a sent call comes to, or null when it is not one the table knows. */
  function judge(call: { to: string; data: string }): Verdict | null {
    const to = lower(call.to);
    if (to === addresses.registry) {
      const c = decodeCall(PQ_REGISTRY_ABI, call.data);
      if (c?.name !== "register") return null;
      const publicKey = fromHex(String(c.args[0]));
      if (publicKey.length !== PUBLIC_KEY_BYTES)
        return { revert: "BadKeyLength" };
      return {
        apply: () => {
          registered.set(keyHashOf(publicKey), publicKey);
        },
      };
    }
    if (to === addresses.factory) {
      const c = decodeCall(PQ_FACTORY_ABI, call.data);
      if (c?.name !== "create") return null;
      const [owner, recovery, delay, salt] = c.args.map(String);
      if (!registered.has(lower(owner)) || !registered.has(lower(recovery)))
        return { revert: "KeyNotRegistered" };
      const address = addressOf(
        lower(owner),
        lower(recovery),
        BigInt(delay),
        salt,
      );
      if (accounts.has(address)) return { revert: "CreateFailed" };
      return {
        apply: () => {
          accounts.set(address, {
            address,
            owner: lower(owner),
            recovery: lower(recovery),
            delay: Number(delay),
            epoch: 0,
            ownerNonce: 0n,
            recoveryNonce: 0n,
            grants: new Map(),
            pending: null,
          });
        },
      };
    }
    if (to === addresses.treasury) {
      const c = decodeCall(TREASURY_ABI, call.data);
      if (c?.name !== "draw") return null;
      const [dest, amount] = c.args;
      return { apply: () => move(null, lower(dest), big(amount)) };
    }
    const account = accountAt(to);
    if (!account) return null;
    const c = decodeCall(PQ_ACCOUNT_ABI, call.data);
    if (!c) return null;
    if (c.name === "finalizeRecovery") {
      const pending = account.pending;
      if (!pending) return { revert: "NothingPending" };
      if (now() < pending.readyAt) return { revert: "TooEarly" };
      return {
        apply: () => {
          account.owner = pending.owner;
          account.recovery = pending.recovery;
          account.epoch += 1;
          account.pending = null;
          emit(
            eventLog(account.address, "Recovered", {
              newOwnerKeyHash: pending.owner,
              newRecoveryKeyHash: pending.recovery,
              newEpoch: BigInt(account.epoch),
            }),
          );
        },
      };
    }
    return signedCall(account, c.name, c.args);
  }

  const GRANT_ZERO: AbiValue[] = [
    ZERO_HASH,
    ZERO_ADDRESS,
    0n,
    0n,
    0n,
    0n,
    0n,
    0n,
    0n,
    false,
  ];

  /** The views of the contracts the table stands for. */
  function read(
    name: string,
    args: readonly unknown[],
    to: string,
  ): ReadAnswer {
    const at = lower(to);
    const a = addresses;
    if (at === a.dollar && name === "balanceOf")
      return [balance(String(args[0]))];
    if (at === a.factory) {
      if (name === "IMPLEMENTATION") return [a.implementation];
      if (name === "VERIFIER") return [a.verifier];
      if (name === "KEYS") return [a.registry];
      if (name === "addressOf")
        return [
          addressOf(
            lower(args[0]),
            lower(args[1]),
            args[2] as bigint,
            String(args[3]),
          ),
        ];
      return undefined;
    }
    if (at === a.registry) {
      if (name === "F1600") return [a.helper];
      if (name === "isRegistered") return [registered.has(lower(args[0]))];
      return undefined;
    }
    if (at === a.verifier)
      return name === "f1600Helper" ? [a.helper] : undefined;
    if (at === a.implementation) {
      if (name === "VERIFIER") return [a.verifier];
      if (name === "KEYS") return [a.registry];
      if (name === "FACTORY") return [a.factory];
      return undefined;
    }
    const account = accountAt(at);
    if (!account) return undefined;
    switch (name) {
      case "VERIFIER":
        return [a.verifier];
      case "KEYS":
        return [a.registry];
      case "FACTORY":
        return [a.factory];
      case "epoch":
        return [BigInt(account.epoch)];
      case "recoveryDelay":
        return [BigInt(account.delay)];
      case "ownerKeyHash":
        return [account.owner];
      case "recoveryKeyHash":
        return [account.recovery];
      case "ownerNonce":
        return [account.ownerNonce];
      case "recoveryNonce":
        return [account.recoveryNonce];
      case "pendingOwnerKeyHash":
        return [account.pending?.owner ?? ZERO_HASH];
      case "pendingRecoveryKeyHash":
        return [account.pending?.recovery ?? ZERO_HASH];
      case "recoveryReadyAt":
        return [BigInt(account.pending?.readyAt ?? 0)];
      case "scheduledRecoveryKeyHash":
        return [ZERO_HASH];
      case "recoveryKeyChangeReadyAt":
        return [0n];
      case "getGrant": {
        const id = lower(args[0]);
        const g = account.grants.get(id);
        if (!g) return [GRANT_ZERO, [], false];
        return [
          [
            g.operator,
            g.token,
            BigInt(g.validAfter),
            BigInt(g.validUntil),
            g.maxPerPayment,
            g.total,
            g.spent,
            g.nonce,
            BigInt(g.epoch),
            g.revoked,
          ],
          [...g.recipients],
          liveGrant(account, id) !== null,
        ];
      }
      default:
        return undefined;
    }
  }

  /** The code at an address: the marker for the contracts, the real clone code for an account, none elsewhere. */
  function codeOf(address: string): string {
    const at = lower(address);
    if (
      [
        addresses.factory,
        addresses.implementation,
        addresses.verifier,
        addresses.registry,
        addresses.helper,
      ].includes(at)
    )
      return MARKER_CODE;
    return accounts.has(at) ? cloneCodeOf(addresses.implementation) : "0x";
  }

  return {
    addresses,
    registered,
    accounts,
    balance,
    credit: (who: string, amount: bigint) => move(null, who, amount),
    verified,
    judge,
    read,
    codeOf,
    addressOf,
    /** The contracts' ABIs, for a node that decodes the calls it is asked. */
    abis: [
      PQ_ACCOUNT_ABI,
      PQ_FACTORY_ABI,
      PQ_REGISTRY_ABI,
      PQ_VERIFIER_ABI,
    ] as readonly Abi[],
  };
}

/** The table `newPqTable` makes. */
export type PqTable = ReturnType<typeof newPqTable>;
