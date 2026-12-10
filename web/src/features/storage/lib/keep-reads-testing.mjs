// Stand-ins for the chain and its logs that the keep reads' tests share (`keep-reads.test.mjs`, `kept-lines.test.mjs`): not a test
// itself.
import assert from "node:assert/strict";

import { encodeParameters } from "@creaton/core/launchpad/evmAbi.ts";
import {
  abiTypeOf,
  decodeCall,
  functionOf,
} from "@creaton/core/pot/abi-codec.ts";
import { SHARE_TOKEN_ABI } from "@creaton/core/pot/abis.generated.ts";
import { STORAGE_NETWORK_ABI } from "@creaton/core/storage/abis.generated.ts";
import {
  EVICTED_TOPIC,
  MISSED_TOPIC,
  OPENED_TOPIC,
} from "@creaton/core/storage/deal-finder.ts";

const NETWORK = "0x9fe46736679d2d9a65f0992f2272de9f3c7fa6e0";
export const CHAIN_DOLLAR = "0x5fbdb2315678afecb367f032d93f642f64180aa3";
export const PAYER = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";
export const OP = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266";
const ZERO = `0x${"0".repeat(40)}`;
export const SETTINGS = {
  chainId: 31337,
  network: NETWORK,
  fromBlock: 5,
  rate: 50_000n,
};
const word = (v) => `0x${v.toString(16).padStart(64, "0")}`;

export const LIST = { hash: "aa".repeat(32), bytes: 900 };
export const INDEX = { hash: "bb".repeat(32), bytes: 400 };
export const PACK = { hash: "cc".repeat(32), bytes: 90_000 };
export const VIDEO = {
  sizes: [{ index: INDEX, pack: PACK }],
  audio: null,
  poster: null,
};
export const FILES = [LIST, INDEX, PACK];

export const PERIOD = 3600;
export const GENESIS = 1_800_000_000;

/** A stand-in chain: deals by id ({part, seated, replicas}), the period now, and a dollar balance per holder. */
export function chain({ deals = {}, now = 12, balances = {} } = {}) {
  const asked = [];
  const read = async (to, data) => {
    const storage = decodeCall(STORAGE_NETWORK_ABI, data);
    const call = storage ?? decodeCall(SHARE_TOKEN_ABI, data);
    const abi = storage ? STORAGE_NETWORK_ABI : SHARE_TOKEN_ABI;
    asked.push({ to, name: call.name });
    const fn = functionOf(abi, call.name, call.args.length);
    const out = (values) => encodeParameters(fn.outputs.map(abiTypeOf), values);
    const struct = (by) => [fn.outputs[0].components.map((f) => by[f.name])];
    switch (call.name) {
      case "period":
        return out([BigInt(PERIOD)]);
      case "genesis":
        return out([BigInt(GENESIS)]);
      case "feeBps":
      case "proverBps":
        return out([500n]);
      case "penaltyX":
        return out([3n]);
      case "stake":
      case "treasury":
      case "moderator":
        return out([OP]);
      case "dollar":
        return out([CHAIN_DOLLAR]);
      case "periodNow":
        return out([BigInt(now)]);
      case "balanceOf":
        assert.equal(to, CHAIN_DOLLAR);
        return out([balances[call.args[0].toLowerCase()] ?? 0n]);
      case "dealOf": {
        const d = deals[call.args[0]];
        return out(
          struct({
            payer: PAYER,
            file: `0x${d.part.hash}`,
            root: d.root ?? `0x${"11".repeat(32)}`,
            size: BigInt(d.part.bytes),
            first: 10n,
            periods: BigInt(d.periods ?? 30),
            replicas: BigInt(d.replicas ?? 2),
            seen: 0n,
            price: d.price ?? 3n,
            penalty: 180n,
            left: 180n,
            closed: false,
          }),
        );
      }
      case "seatOf": {
        const d = deals[call.args[0]];
        const seated = Number(call.args[1]) < (d.seated ?? 2);
        return out(
          struct({ operator: seated ? OP : ZERO, next: 10n, needs: 1n }),
        );
      }
      case "stopped":
        return out([false]);
      default:
        throw new Error(`no answer for ${call.name}`);
    }
  };
  return { read, asked };
}

/** Logs of the storage network: Opened for each deal, and Missed or Evicted where given; `refuse` fails every wide ask. */
export function logs(
  deals,
  { lost = {}, head = 1000, refuse = false, block = 0x10 } = {},
) {
  const all = [];
  for (const [id, d] of Object.entries(deals))
    all.push({
      address: NETWORK,
      topics: [
        OPENED_TOPIC,
        word(BigInt(id)),
        word(BigInt(PAYER)),
        `0x${d.part.hash}`,
      ],
      data: d.data ?? "0x",
      blockNumber: `0x${block.toString(16)}`,
    });
  for (const [id, kind] of Object.entries(lost))
    all.push({
      address: NETWORK,
      topics: [
        kind === "missed" ? MISSED_TOPIC : EVICTED_TOPIC,
        word(BigInt(id)),
        word(0n),
      ],
      data: "0x",
      blockNumber: "0x20",
    });
  const match = (want, have) =>
    want === null ||
    (Array.isArray(want) ? want.includes(have) : want === have);
  return {
    blockNumber: async () => head,
    async getLogs({ topics, from, to }) {
      if (refuse && to - from + 1 > 50_000) throw new Error("range too wide");
      return all.filter(
        (l) =>
          Number(BigInt(l.blockNumber)) >= from &&
          Number(BigInt(l.blockNumber)) <= to &&
          topics.every((t, i) => match(t, l.topics[i])),
      );
    },
  };
}

/** What the network writes in an `Opened` log besides what it indexes: the root, the length, the window, the price. */
export const opened = ({ root, size, price }) =>
  encodeParameters(
    ["bytes32", "uint64", "uint64", "uint32", "uint16", "uint128", "uint128"],
    [root, BigInt(size), 10n, 30n, 2n, price, 180n],
  );

export const KEPT = {
  0: { part: LIST },
  1: { part: INDEX },
  2: { part: PACK },
};
