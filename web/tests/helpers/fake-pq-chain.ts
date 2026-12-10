import type { AbiValue } from "@creaton/core/launchpad/evmAbi.ts";
import { decodeCall } from "@creaton/core/pot/abi-codec.ts";
import { TREASURY_ABI } from "@creaton/core/pot/abis.generated.ts";
import { authorize } from "@creaton/core/pq/authorization.ts";
import { hex } from "@creaton/core/pq/hex.ts";
import { payCall } from "@creaton/core/pq/pq-calls.ts";
import { message } from "@creaton/core/pq/protocol.ts";
import type { Page } from "@playwright/test";

import {
  type FakePotChain,
  NODE_URL,
  refuse,
  type SentTx,
} from "./fake-pot-chain";
import { newPqTable, type PqTable, type TableAccount } from "./pq-table";

/**
 * A stand-in for the agent wallet's contracts in the web specs (`contracts/pq`: the key registry, the account factory, the
 * accounts), laid on the pot's stand-in (`fake-pot-chain.ts`): the same node and the same wallet in the page, with the agent
 * wallet's table (`pq-table.ts`) answering what the card reads and taking what it sends.
 *
 * It holds no contract logic except one binding. Every signed call the page sends (grant, revoke, revoke all, withdraw, pay,
 * cancel or start a recovery) is decoded and its signature is checked off chain, with the shared rules, against the key the
 * table says holds that role and the message the shared rules build for the table's chain, account, epoch and nonce; the
 * state changes only when it holds, and a call that fails it lands as reverted with the contract's own error. A register and
 * a create update the table; a `draw` of the pot's treasury puts dollars in the account it names. `fake-pq-chain.test.mjs`
 * shows the binding refuses a wrong nonce, deadline, field, key or signature.
 *
 * The contracts' code is a marker (`pq-stand-in-code.ts`): the specs' copy of the page checks it with the real check held to
 * the marker, and the real check refuses it. The chain keeps its own clock (`advance`), so a grant can end and a recovery's
 * wait can pass without waiting; the page reads the time from the node's newest block, never from the browser.
 *
 * It wraps the pot's `refuseSend` and `onSend`; a spec adds its own reaction to a landed call through `whenLanded`, never by
 * replacing `onSend`. The pot's stand-in is installed first.
 */

/** The factory the pot build names (`scripts/web-pot-mock-e2e.sh` builds with it). */
export const PQ_FACTORY = "0x9f0b6c1d00000000000000000000000000000001";

const ADDRESSES = {
  factory: PQ_FACTORY,
  implementation: "0x9f0b6c1d00000000000000000000000000000002",
  verifier: "0x9f0b6c1d00000000000000000000000000000003",
  registry: "0x9f0b6c1d00000000000000000000000000000004",
  helper: "0x9f0b6c1d00000000000000000000000000000005",
};

/** The reads of the agent wallet's contracts the table answers, by function name. */
const READS = [
  "IMPLEMENTATION",
  "VERIFIER",
  "KEYS",
  "FACTORY",
  "F1600",
  "f1600Helper",
  "addressOf",
  "isRegistered",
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
  "getGrant",
  "balanceOf",
];

export interface FakePqChain {
  /** The pot's stand-in this one is laid on: its wallet, its sent calls, its answers. */
  pot: FakePotChain;
  /** What the agent wallet's contracts hold. */
  table: PqTable;
  addresses: typeof ADDRESSES & { dollar: string; treasury: string };
  /** The chain's time now, in unix seconds. */
  now: () => number;
  /** Move the chain's clock on by `seconds`: grants end, a recovery's wait passes. */
  advance: (seconds: number) => void;
  /** The agent wallet's calls (and the treasury's draws) the wallet sent, by function name, in order. */
  names: () => string[];
  /** Called after each sent call lands and the table has moved (the pot's `onSend` is wrapped, never replaced). */
  whenLanded: ((tx: SentTx) => void) | null;
  /**
   * The `n`th call the wallet sends in all (counted from 1) lands as reverted with the contract's error `error`, once: a
   * step that stops part-way.
   */
  failSend: (n: number, error: string) => void;
  /** While true, the node cannot give any contract's code (as a node that is down does). */
  codeDown: boolean;
  /** Code served at an address in place of the table's (a look-alike contract). */
  codes: Record<string, string>;
  /**
   * An agent pays under a grant, signing with `seed` as the agent's program does: the same check as any signed call. Returns
   * the contract's error name when the payment is refused, or null when it landed.
   */
  agentPays: (input: {
    account: string;
    grantId: string;
    seed: Uint8Array;
    to: string;
    amount: bigint;
    deadline?: number;
    /**
     * The call carries other figures than the ones that were signed (the signature is the honest one): a forged payment,
     * which the contract refuses with `BadSignature`.
     */
    carry?: { to?: string; amount?: bigint };
  }) => string | null;
  /** An account of the table. */
  account: (address: string) => TableAccount | undefined;
}

/** Install the agent wallet's stand-in on `page`, on `pot` (installed first). */
export async function installFakePqChain(
  page: Page,
  pot: FakePotChain,
  options: {
    chainId: number;
    /** The pot's dollar, which the accounts hold. */
    dollar: string;
    /** The pot's treasury. */
    treasury: string;
  },
): Promise<FakePqChain> {
  let offset = 0;
  const now = () => Math.floor(Date.now() / 1000) + offset;
  const blockTimes = new Map<number, number>();
  const addresses = {
    ...ADDRESSES,
    dollar: options.dollar.toLowerCase(),
    treasury: options.treasury.toLowerCase(),
  };
  const table = newPqTable({
    chainId: options.chainId,
    addresses,
    now,
    emit: (log) => pot.logs.push({ ...log, block: pot.head }),
  });
  /** A block is mined for each change the table makes. */
  const mine = () => {
    pot.head += 1;
    blockTimes.set(pot.head, now());
  };
  const failures = new Map<number, string>();
  const pending = new Map<string, () => void>();
  const chain: FakePqChain = {
    pot,
    table,
    addresses,
    now,
    advance: (seconds) => {
      offset += seconds;
    },
    names: () =>
      pot.sent.flatMap((tx) => {
        for (const abi of [...table.abis, TREASURY_ABI]) {
          const name = decodeCall(abi, tx.data)?.name;
          if (name) return [name];
        }
        return [];
      }),
    whenLanded: null,
    failSend: (n, error) => {
      failures.set(n, error);
    },
    codeDown: false,
    codes: {},
    agentPays: (input) => {
      const account = table.accounts.get(input.account.toLowerCase());
      const grant = account?.grants.get(input.grantId.toLowerCase());
      if (!account || !grant) return "GrantNotLive";
      const deadline = input.deadline ?? now() + 600;
      const auth = authorize(
        input.seed,
        {
          chainId: options.chainId,
          account: account.address,
          epoch: account.epoch,
        },
        "pay",
        grant.nonce,
        {
          grantId: input.grantId.toLowerCase(),
          token: grant.token,
          to: input.to.toLowerCase(),
          amount: input.amount,
          deadline,
        },
      );
      const where = {
        chainId: options.chainId,
        account: account.address,
        epoch: account.epoch,
      };
      const fields = {
        grantId: input.grantId.toLowerCase(),
        token: grant.token,
        to: (input.carry?.to ?? input.to).toLowerCase(),
        amount: input.carry?.amount ?? input.amount,
        deadline,
      };
      // What is carried is built as an honest call for those figures, with the signature of the figures that were signed.
      const carried = input.carry
        ? {
            ...auth,
            values: JSON.parse(
              JSON.stringify(fields, (_k, v) =>
                typeof v === "bigint" ? v.toString() : v,
              ),
            ),
            message: hex(message(where, "pay", grant.nonce, fields)),
          }
        : auth;
      const call = payCall(account.address, carried);
      const verdict = table.judge(call);
      if (verdict === null) return "GrantNotLive";
      if ("revert" in verdict) return verdict.revert;
      mine();
      verdict.apply();
      return null;
    },
    account: (address) => table.accounts.get(address.toLowerCase()),
  };

  // --- what the card reads -------------------------------------------------------------------------------------------
  pot.abis.push(...table.abis);
  for (const name of READS) {
    const before = pot.answers[name];
    pot.answers[name] = (args, to) => {
      const mine = table.read(name, args, to);
      if (mine !== undefined) return mine as AbiValue[];
      if (typeof before === "function") return before(args, to);
      if (Array.isArray(before)) return before;
      // A contract the table does not stand for, asked something only it answers.
      return refuse("BadSetup");
    };
  }

  // --- what the wallet sends -----------------------------------------------------------------------------------------
  const beforeRefuse = pot.refuseSend;
  pot.refuseSend = (tx) => {
    const failure = failures.get(pot.sent.length);
    if (failure) {
      failures.delete(pot.sent.length);
      return failure;
    }
    const verdict = table.judge(tx);
    if (verdict === null) return beforeRefuse?.(tx) ?? null;
    if ("revert" in verdict) return verdict.revert;
    pending.set(tx.hash, verdict.apply);
    return null;
  };
  const beforeSend = pot.onSend;
  pot.onSend = (tx) => {
    const apply = pending.get(tx.hash);
    if (apply) {
      pending.delete(tx.hash);
      mine();
      apply();
    }
    beforeSend?.(tx);
    chain.whenLanded?.(tx);
  };

  // --- what the node adds: contract code, and the chain's own clock --------------------------------------------------------
  await page.route(`${NODE_URL}/**`, async (route) => {
    const text = route.request().postData();
    let body: { id?: number; method?: string; params?: unknown[] } = {};
    try {
      body = JSON.parse(text ?? "{}");
    } catch {
      return route.fallback();
    }
    const reply = (value: object) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ jsonrpc: "2.0", id: body.id ?? 1, ...value }),
      });
    if (body.method === "eth_getCode") {
      if (chain.codeDown)
        return reply({
          error: { code: -32000, message: "header not found" },
        });
      const at = String(body.params?.[0]).toLowerCase();
      return reply({ result: chain.codes[at] ?? table.codeOf(at) });
    }
    if (body.method === "eth_getBlockByNumber") {
      const tag = String(body.params?.[0]);
      const number = tag === "latest" ? pot.head : Number.parseInt(tag, 16);
      // The newest block is as new as the chain's clock (an advanced clock makes it newer), named by tag or by number; an older one keeps the time it was mined at.
      const time =
        number >= pot.head
          ? now()
          : (blockTimes.get(number) ?? now() - (pot.head - number) * 12);
      return reply({
        result: {
          number: `0x${number.toString(16)}`,
          timestamp: `0x${time.toString(16)}`,
        },
      });
    }
    return route.fallback();
  });
  return chain;
}
