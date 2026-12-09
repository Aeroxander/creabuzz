/**
 * The chain calls of the storage network (`contracts/stake`: StorageNetwork, its CreateStake and its SlashPayout) as
 * plain data for a sender to send: `{to, data, value}`, built from the generated ABIs (`abis.generated.ts`) so no
 * signature is typed by hand. Pure: the calldata of each builder is read back with the ABI in `network-calls.test.mjs`,
 * and a few are pinned against `cast calldata`.
 *
 * Who may send what: anyone opens a deal and pays for it; an operator with enough stake takes a seat and proves it;
 * anyone reports a missed proof, evicts an operator whose stake fell below what its seats need, clears a seat on a
 * stopped deal, closes a deal that is over or stopped, fixes a period's seed (`poke`), sends the fees to the pot and
 * pays out a slash's claim.
 */
import { bytesToHex } from "@noble/hashes/utils.js";
import type { AbiValue } from "../launchpad/evmAbi.ts";
import {
  type Abi,
  type DecodedRevert,
  decodeRevert,
  encodeCall,
} from "../pot/abi-codec.ts";
import { PLAY_DOLLAR_ABI, SHARE_TOKEN_ABI } from "../pot/abis.generated.ts";
import {
  CREATE_STAKE_ABI,
  SLASH_PAYOUT_ABI,
  STORAGE_NETWORK_ABI,
} from "./abis.generated.ts";
import {
  type DealOpening,
  type DealTerms,
  dealCost,
  MAX_FILE_SIZE,
} from "./deal.ts";

/** One call for a sender: always carries a zero native value. */
export interface NetworkCall {
  to: string;
  data: string;
  value: "0x0";
}

function build(
  abi: Abi,
  to: string,
  name: string,
  args: readonly AbiValue[],
): NetworkCall {
  return {
    to: to.toLowerCase(),
    data: encodeCall(abi, name, args),
    value: "0x0",
  };
}

// --- Deals ----------------------------------------------------------------------------------------------------------

/**
 * Open a deal for a file: approve the network for the deal's whole cost in the pot's dollar (`dealCost`: every seat for
 * every period), then `open`. Two calls, in that order; the sender lets the first land before it sends the second.
 * `opening` is what `dealOpening` gives for the file; `terms` are the seats, periods and price per seat per period. A
 * file of no bytes or longer than `MAX_FILE_SIZE` throws, as `open` would refuse it.
 */
export function openDealCalls(input: {
  dollar: string;
  network: string;
  opening: DealOpening;
  terms: DealTerms;
}): NetworkCall[] {
  const { opening, terms } = input;
  // open: size == 0 || size > MAX_SIZE reverts BadDeal
  if (
    !Number.isInteger(opening.size) ||
    opening.size < 1 ||
    opening.size > MAX_FILE_SIZE
  )
    throw new Error(`a deal names a file of 1 to ${MAX_FILE_SIZE} bytes`);
  const cost = dealCost(terms);
  return [
    build(PLAY_DOLLAR_ABI, input.dollar, "approve", [input.network, cost]),
    build(STORAGE_NETWORK_ABI, input.network, "open", [
      opening.file,
      opening.tree,
      BigInt(opening.size),
      BigInt(terms.seats),
      BigInt(terms.periods),
      terms.price,
    ]),
  ];
}

/** Take the first free seat of deal `dealId` (an operator whose stake covers it). */
export function acceptCall(network: string, dealId: bigint): NetworkCall {
  return build(STORAGE_NETWORK_ABI, network, "accept", [dealId]);
}

/**
 * Prove a seat for this period: the drawn chunk's bytes and its path in the hash tree, as `chunkProof` in
 * `chunk-tree.ts` gives them for the index `challengeOf` (or `drawnChunk`) names.
 */
export function proveCall(input: {
  network: string;
  dealId: bigint;
  seat: number;
  proof: { chunk: Uint8Array; path: readonly string[] };
}): NetworkCall {
  return build(STORAGE_NETWORK_ABI, input.network, "prove", [
    input.dealId,
    BigInt(input.seat),
    `0x${bytesToHex(input.proof.chunk)}`,
    input.proof.path,
  ]);
}

/** Say that a seat let a period pass without a proof: its operator is slashed and the caller is the prover. */
export function missCall(
  network: string,
  dealId: bigint,
  seat: number,
): NetworkCall {
  return build(STORAGE_NETWORK_ABI, network, "miss", [dealId, BigInt(seat)]);
}

/** Evict a seat whose operator's live stake fell below what its seats need; the caller is paid the prover's part. */
export function evictCall(
  network: string,
  dealId: bigint,
  seat: number,
): NetworkCall {
  return build(STORAGE_NETWORK_ABI, network, "evict", [dealId, BigInt(seat)]);
}

/** Clear a seat on a deal stopped because its file was taken down, freeing the stake behind it (anyone). */
export function releaseCall(
  network: string,
  dealId: bigint,
  seat: number,
): NetworkCall {
  return build(STORAGE_NETWORK_ABI, network, "release", [dealId, BigInt(seat)]);
}

/** Close a deal that is over or stopped (anyone): unspent dollars go back to the payer. */
export function closeCall(network: string, dealId: bigint): NetworkCall {
  return build(STORAGE_NETWORK_ABI, network, "close", [dealId]);
}

/** Fix this period's seed, which decides the chunk every seat must show (anyone). */
export function pokeCall(network: string): NetworkCall {
  return build(STORAGE_NETWORK_ABI, network, "poke", []);
}

/** Send the network's fees to Creaton's pot (anyone). */
export function sweepFeesCall(network: string): NetworkCall {
  return build(STORAGE_NETWORK_ABI, network, "sweepFees", []);
}

// --- Stake ----------------------------------------------------------------------------------------------------------

/**
 * Stake `amount` more CREATE: approve the stake contract for it, then `stake`. Two calls, in that order. `create` is the
 * CREATE token (`CreateStake.token`), `stake` the network's stake contract (`StorageNetwork.stake`).
 */
export function stakeCalls(input: {
  create: string;
  stake: string;
  amount: bigint;
}): NetworkCall[] {
  return [
    build(SHARE_TOKEN_ABI, input.create, "approve", [
      input.stake,
      input.amount,
    ]),
    build(CREATE_STAKE_ABI, input.stake, "stake", [input.amount]),
  ];
}

/** Ask back `amount` of live stake: it loses its weight now and can be withdrawn after the wait. */
export function unstakeCall(stake: string, amount: bigint): NetworkCall {
  return build(CREATE_STAKE_ABI, stake, "unstake", [amount]);
}

/** Withdraw all stake whose wait is over, to `to`. */
export function withdrawCall(stake: string, to: string): NetworkCall {
  return build(CREATE_STAKE_ABI, stake, "withdraw", [to]);
}

// --- Slash payouts --------------------------------------------------------------------------------------------------

/** Pay out claim `id` of a slash (anyone): its CREATE is taken out of the pot and the harmed and the prover are paid. */
export function payOutCall(payout: string, id: bigint): NetworkCall {
  return build(SLASH_PAYOUT_ABI, payout, "payOut", [id]);
}

/** Send the payout's reserve to Creaton's pot (anyone; only on a payout that does not top up, as the network's). */
export function sweepReserveCall(payout: string): NetworkCall {
  return build(SLASH_PAYOUT_ABI, payout, "sweepReserve", []);
}

// --- Refusals -------------------------------------------------------------------------------------------------------

/**
 * Which of the network's own errors a failed call's data carries (`NotCovered`, `NotDue`, `NoFreeSeat` and the rest,
 * from the network, its stake and its payout), with its arguments by position; null for anything else.
 */
export function networkRefusal(data: unknown): DecodedRevert | null {
  return decodeRevert(
    [STORAGE_NETWORK_ABI, CREATE_STAKE_ABI, SLASH_PAYOUT_ABI],
    data,
  );
}
