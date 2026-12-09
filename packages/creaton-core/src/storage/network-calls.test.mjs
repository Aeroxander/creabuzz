// Every storage network call builder, read back with the ABI: the right contract, the right function, the right
// arguments. A few are also pinned against `cast calldata` (foundry 1.5.1), and the network's refusals are read back
// into their names. Run with: node --experimental-strip-types --test src/storage/network-calls.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { selectorOf } from "../launchpad/evmAbi.ts";
import { decodeCall, errorSignatures } from "../pot/abi-codec.ts";
import { PLAY_DOLLAR_ABI, SHARE_TOKEN_ABI } from "../pot/abis.generated.ts";
import {
  CREATE_STAKE_ABI,
  SLASH_PAYOUT_ABI,
  STORAGE_NETWORK_ABI,
} from "./abis.generated.ts";
import { chunkProof, chunkProves, fileRoot } from "./chunk-tree.ts";
import { dealOpening, MAX_FILE_SIZE } from "./deal.ts";
import * as calls from "./network-calls.ts";

const DOLLAR = "0x5FbDB2315678afecb367f032d93F642f64180aa3";
const NETWORK = "0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0";
const STAKE = "0xCf7Ed3AccA5a467e9e704C703E8D87F634fB0Fc9";
const CREATE = "0xDc64a140Aa3E981100a9becA4E685f962f0cF6C9";
const PAYOUT = "0x5FC8d32690cc91D4c39d9d3abcBD16989F875707";
const YOU = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const low = (a) => a.toLowerCase();

function read(abi, call, to) {
  assert.equal(call.value, "0x0");
  assert.equal(call.to, low(to));
  const found = decodeCall(abi, call.data);
  assert.ok(found, `calldata to ${call.to} is not in its ABI`);
  return found;
}

function fileOf(length) {
  return Uint8Array.from({ length }, (_, i) => (i * 7 + 3) % 251);
}

test("opening a deal approves the dollar for its whole cost, then opens it with the file's opening and terms", () => {
  const file = fileOf(3000);
  const opening = dealOpening(file);
  const list = calls.openDealCalls({
    dollar: DOLLAR,
    network: NETWORK,
    opening,
    terms: { seats: 2, periods: 4, price: 600n },
  });
  assert.equal(list.length, 2);
  const approve = read(PLAY_DOLLAR_ABI, list[0], DOLLAR);
  assert.equal(approve.name, "approve");
  assert.deepEqual(approve.args, [low(NETWORK), 600n * 4n * 2n]);
  const open = read(STORAGE_NETWORK_ABI, list[1], NETWORK);
  assert.equal(
    open.signature,
    "open(bytes32,bytes32,uint64,uint16,uint32,uint128)",
  );
  assert.deepEqual(open.args, [
    opening.file,
    opening.tree,
    3000n,
    2n,
    4n,
    600n,
  ]);
});

test("open matches cast byte for byte", () => {
  const [approve, open] = calls.openDealCalls({
    dollar: DOLLAR,
    network: NETWORK,
    opening: {
      file: `0x${"ab".repeat(32)}`,
      tree: `0x${"cd".repeat(32)}`,
      size: 3000,
    },
    terms: { seats: 2, periods: 4, price: 600n },
  });
  // cast calldata "approve(address,uint256)" <NETWORK> 4800
  assert.equal(
    approve.data,
    "0x095ea7b30000000000000000000000009fe46736679d2d9a65f0992f2272de9f3c7fa6e000000000000000000000000000000000000000000000000000000000000012c0",
  );
  // cast calldata "open(bytes32,bytes32,uint64,uint16,uint32,uint128)" 0xabab.. 0xcdcd.. 3000 2 4 600
  assert.equal(
    open.data,
    "0x506e01e3ababababababababababababababababababababababababababababababababcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd0000000000000000000000000000000000000000000000000000000000000bb8000000000000000000000000000000000000000000000000000000000000000200000000000000000000000000000000000000000000000000000000000000040000000000000000000000000000000000000000000000000000000000000258",
  );
});

test("a deal with terms the network would refuse is not built", () => {
  const opening = dealOpening(fileOf(10));
  for (const terms of [
    { seats: 0, periods: 4, price: 600n },
    { seats: 9, periods: 4, price: 600n },
    { seats: 2, periods: 0, price: 600n },
    { seats: 2, periods: 4, price: 0n },
  ])
    assert.throws(() =>
      calls.openDealCalls({ dollar: DOLLAR, network: NETWORK, opening, terms }),
    );
  // A price past uint128 is refused by the encoder, never truncated.
  assert.throws(() =>
    calls.openDealCalls({
      dollar: DOLLAR,
      network: NETWORK,
      opening,
      terms: { seats: 1, periods: 1, price: 1n << 128n },
    }),
  );
});

test("a deal for a file of no bytes or longer than MAX_FILE_SIZE is not built (open: BadDeal)", () => {
  assert.equal(MAX_FILE_SIZE, 2 ** 40);
  const terms = { seats: 1, periods: 1, price: 1n };
  const opening = (size) => ({
    file: `0x${"ab".repeat(32)}`,
    tree: `0x${"cd".repeat(32)}`,
    size,
  });
  for (const size of [0, MAX_FILE_SIZE + 1, 2 ** 60, 1.5])
    assert.throws(
      () =>
        calls.openDealCalls({
          dollar: DOLLAR,
          network: NETWORK,
          opening: opening(size),
          terms,
        }),
      /a deal names a file of 1 to 1099511627776 bytes/,
      `size ${size}`,
    );
  const [, open] = calls.openDealCalls({
    dollar: DOLLAR,
    network: NETWORK,
    opening: opening(MAX_FILE_SIZE),
    terms,
  });
  assert.equal(
    read(STORAGE_NETWORK_ABI, open, NETWORK).args[2],
    BigInt(MAX_FILE_SIZE),
  );
});

test("prove carries the chunk's bytes and its path as chunk-tree gives them", () => {
  const file = fileOf(5000);
  const proof = chunkProof(file, 3);
  const call = calls.proveCall({
    network: NETWORK,
    dealId: 7n,
    seat: 1,
    proof,
  });
  const found = read(STORAGE_NETWORK_ABI, call, NETWORK);
  assert.equal(found.signature, "prove(uint256,uint256,bytes,bytes32[])");
  const [dealId, seat, chunk, path] = found.args;
  assert.equal(dealId, 7n);
  assert.equal(seat, 1n);
  assert.deepEqual(path, proof.path);
  // What the network gets back proves the chunk against the deal's root, as the contract checks it.
  const bytes = Uint8Array.from(chunk.slice(2).match(/../g), (b) =>
    Number.parseInt(b, 16),
  );
  assert.ok(
    chunkProves({
      root: fileRoot(file),
      size: file.length,
      index: 3,
      chunk: bytes,
      path,
    }),
  );
});

test("prove matches cast byte for byte", () => {
  const call = calls.proveCall({
    network: NETWORK,
    dealId: 7n,
    seat: 1,
    proof: {
      chunk: Uint8Array.of(1, 2, 3),
      path: [`0x${"11".repeat(32)}`, `0x${"22".repeat(32)}`],
    },
  });
  // cast calldata "prove(uint256,uint256,bytes,bytes32[])" 7 1 0x010203 "[0x1111..,0x2222..]"
  assert.equal(
    call.data,
    "0x2abc658c00000000000000000000000000000000000000000000000000000000000000070000000000000000000000000000000000000000000000000000000000000001000000000000000000000000000000000000000000000000000000000000008000000000000000000000000000000000000000000000000000000000000000c000000000000000000000000000000000000000000000000000000000000000030102030000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000211111111111111111111111111111111111111111111111111111111111111112222222222222222222222222222222222222222222222222222222222222222",
  );
});

test("the seat calls name the deal and the seat", () => {
  for (const [build, name] of [
    [calls.missCall, "miss"],
    [calls.evictCall, "evict"],
    [calls.releaseCall, "release"],
  ]) {
    const found = read(STORAGE_NETWORK_ABI, build(NETWORK, 7n, 1), NETWORK);
    assert.equal(found.name, name);
    assert.deepEqual(found.args, [7n, 1n]);
  }
  // cast calldata "miss(uint256,uint256)" 7 1
  assert.equal(
    calls.missCall(NETWORK, 7n, 1).data,
    "0x37da568c00000000000000000000000000000000000000000000000000000000000000070000000000000000000000000000000000000000000000000000000000000001",
  );
  assert.throws(() => calls.missCall(NETWORK, 7n, 1.5));
  assert.throws(() => calls.evictCall(NETWORK, 7n, -1));
});

test("accept, close, poke and sweepFees", () => {
  const accept = read(
    STORAGE_NETWORK_ABI,
    calls.acceptCall(NETWORK, 7n),
    NETWORK,
  );
  assert.equal(accept.name, "accept");
  assert.deepEqual(accept.args, [7n]);
  const close = read(
    STORAGE_NETWORK_ABI,
    calls.closeCall(NETWORK, 7n),
    NETWORK,
  );
  assert.equal(close.name, "close");
  assert.deepEqual(close.args, [7n]);
  const poke = read(STORAGE_NETWORK_ABI, calls.pokeCall(NETWORK), NETWORK);
  assert.equal(poke.name, "poke");
  assert.deepEqual(poke.args, []);
  const sweep = read(
    STORAGE_NETWORK_ABI,
    calls.sweepFeesCall(NETWORK),
    NETWORK,
  );
  assert.equal(sweep.name, "sweepFees");
  assert.deepEqual(sweep.args, []);
});

test("staking approves CREATE for the stake contract, then stakes", () => {
  const list = calls.stakeCalls({
    create: CREATE,
    stake: STAKE,
    amount: 10n ** 18n,
  });
  assert.equal(list.length, 2);
  const approve = read(SHARE_TOKEN_ABI, list[0], CREATE);
  assert.equal(approve.name, "approve");
  assert.deepEqual(approve.args, [low(STAKE), 10n ** 18n]);
  const stake = read(CREATE_STAKE_ABI, list[1], STAKE);
  assert.equal(stake.signature, "stake(uint256)");
  assert.deepEqual(stake.args, [10n ** 18n]);
  // cast calldata "stake(uint256)" 1000000000000000000
  assert.equal(
    list[1].data,
    "0xa694fc3a0000000000000000000000000000000000000000000000000de0b6b3a7640000",
  );
});

test("unstake and withdraw", () => {
  const unstake = read(CREATE_STAKE_ABI, calls.unstakeCall(STAKE, 5n), STAKE);
  assert.equal(unstake.name, "unstake");
  assert.deepEqual(unstake.args, [5n]);
  const withdraw = calls.withdrawCall(STAKE, YOU);
  assert.deepEqual(read(CREATE_STAKE_ABI, withdraw, STAKE).args, [low(YOU)]);
  // cast calldata "withdraw(address)" <YOU>
  assert.equal(
    withdraw.data,
    "0x51cff8d900000000000000000000000070997970c51812dc3a010c7d01b50e0d17dc79c8",
  );
});

test("payOut and sweepReserve go to the payout", () => {
  const payOut = read(SLASH_PAYOUT_ABI, calls.payOutCall(PAYOUT, 3n), PAYOUT);
  assert.equal(payOut.name, "payOut");
  assert.deepEqual(payOut.args, [3n]);
  const sweep = read(SLASH_PAYOUT_ABI, calls.sweepReserveCall(PAYOUT), PAYOUT);
  assert.equal(sweep.name, "sweepReserve");
  assert.deepEqual(sweep.args, []);
});

test("the network's refusals are read back into their names and arguments", () => {
  // cast calldata "NotCovered(uint256,uint256)" 5 9
  assert.deepEqual(
    calls.networkRefusal(
      "0x09d16e8100000000000000000000000000000000000000000000000000000000000000050000000000000000000000000000000000000000000000000000000000000009",
    ),
    { name: "NotCovered", args: [5n, 9n] },
  );
  // cast calldata "NotDue(uint64,uint64)" 12 11
  assert.deepEqual(
    calls.networkRefusal(
      "0x28df6155000000000000000000000000000000000000000000000000000000000000000c000000000000000000000000000000000000000000000000000000000000000b",
    ),
    { name: "NotDue", args: [12n, 11n] },
  );
  // From the stake: cast calldata "BelowMinStake(uint256,uint256)" 100 7
  assert.deepEqual(
    calls.networkRefusal(
      "0x9be9d80a00000000000000000000000000000000000000000000000000000000000000640000000000000000000000000000000000000000000000000000000000000007",
    ),
    { name: "BelowMinStake", args: [100n, 7n] },
  );
  // From the payout: cast calldata "AlreadyPaid()"
  assert.deepEqual(calls.networkRefusal("0xd70a0e30"), {
    name: "AlreadyPaid",
    args: [],
  });
  // Anything else is not the network's.
  assert.equal(calls.networkRefusal("0x08c379a0"), null);
  assert.equal(calls.networkRefusal(undefined), null);
  assert.equal(calls.networkRefusal("0x"), null);
});

test("every custom error of the three contracts is one the refusal reader knows", () => {
  for (const abi of [STORAGE_NETWORK_ABI, CREATE_STAKE_ABI, SLASH_PAYOUT_ABI]) {
    for (const item of abi.filter((i) => i.type === "error")) {
      const zeros = "00".repeat(32 * item.inputs.length);
      const signature = errorSignatures([item])[0];
      const found = calls.networkRefusal(`${selectorOf(signature)}${zeros}`);
      assert.equal(found?.name, item.name, signature);
    }
  }
});
