// Stand-ins shared by the tests of the operator's receiver: made-up files, a deal on one, and a chain that answers the
// calls the receiver makes with values encoded by the ABIs.
import { sha256 } from "../packages/creaton-core/node_modules/@noble/hashes/sha2.js";
import { bytesToHex } from "../packages/creaton-core/node_modules/@noble/hashes/utils.js";
import { encodeParameters } from "../packages/creaton-core/src/launchpad/evmAbi.ts";
import {
  abiTypeOf,
  decodeCall,
  functionOf,
} from "../packages/creaton-core/src/pot/abi-codec.ts";
import { STORAGE_NETWORK_ABI } from "../packages/creaton-core/src/storage/abis.generated.ts";
import { fileRoot } from "../packages/creaton-core/src/storage/chunk-tree.ts";

// anvil's public development account 1: never a real key
export const KEY =
  "59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";
export const NOSTR_KEY = "11".repeat(32);
export const ME = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";
export const OTHER = "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc";
export const THIRD = "0x90f79bf6eb2c4f870365e785982e1f101e93b906";
export const NETWORK = "0x9fe46736679d2d9a65f0992f2272de9f3c7fa6e0";
export const ZERO = `0x${"0".repeat(40)}`;
export const NOW_PERIOD = 12;

export const madeUp = (length, salt) =>
  Uint8Array.from({ length }, (_, i) => (i * 31 + salt * 7 + (i >> 8)) & 0xff);
export const hashOf = (bytes) => bytesToHex(sha256(bytes));

/** A deal on `bytes`, in the ABI's field order. */
export function dealFor(bytes, extra = {}) {
  return {
    payer: OTHER,
    file: `0x${hashOf(bytes)}`,
    root: fileRoot(bytes),
    size: BigInt(bytes.length),
    first: 10n,
    periods: 5n,
    replicas: 2n,
    seen: 0n,
    price: 1_000n,
    penalty: 15_000n,
    left: 10_000n,
    closed: false,
    ...extra,
  };
}

/** A stand-in chain: `deals` is a list of `{deal, seats: [[operator, next, needs]], stopped}`. */
export function fakeChain(deals, { failing = false, feeBps = 1000n } = {}) {
  const fields = functionOf(STORAGE_NETWORK_ABI, "dealOf", 1).outputs[0]
    .components;
  const answers = {
    dealCount: () => [BigInt(deals.length)],
    dealOf: (id) => [fields.map((f) => deals[Number(id)].deal[f.name])],
    seatOf: (id, seat) => [deals[Number(id)].seats[Number(seat)]],
    stopped: (id) => [deals[Number(id)].stopped ?? false],
    periodNow: [BigInt(NOW_PERIOD)],
    // the network's fixed terms, read once for the pay floor
    period: [86_400n],
    genesis: [1_700_000_000n],
    feeBps: [feeBps],
    penaltyX: [15n],
    proverBps: [3000n],
    stake: [THIRD],
    dollar: [THIRD],
    treasury: [THIRD],
    moderator: [THIRD],
  };
  const seen = [];
  const read = async (_to, data) => {
    if (failing) throw new Error("the node is down");
    const call = decodeCall(STORAGE_NETWORK_ABI, data);
    if (!call || answers[call.name] === undefined)
      throw new Error("reverted: unknown call");
    seen.push(call.name);
    const answer = answers[call.name];
    const values = typeof answer === "function" ? answer(...call.args) : answer;
    return encodeParameters(
      functionOf(STORAGE_NETWORK_ABI, call.name, call.args.length).outputs.map(
        abiTypeOf,
      ),
      values,
    );
  };
  return { read, seen };
}

export const FREE = [ZERO, 0n, 0n];
export const HELD_BY = (operator) => [operator, 11n, 1n];
