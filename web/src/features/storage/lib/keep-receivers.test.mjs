// The servers a page may send to: announcements read and checked, and the operators the chain shows with stake.
import assert from "node:assert/strict";
import test from "node:test";

import { encodeParameters } from "@creaton/core/launchpad/evmAbi.ts";
import { decodeCall } from "@creaton/core/pot/abi-codec.ts";
import { CREATE_STAKE_ABI } from "@creaton/core/storage/abis.generated.ts";
import { RECEIVER_EVENT_KIND } from "@creaton/core/storage/receive-announcement.ts";

import {
  readReceivers,
  StakeUnreadable,
  stakedOperators,
} from "./keep-receivers.ts";
import {
  announce,
  announcementText,
  CHAIN,
  eventOf,
  NETWORK,
  NOW,
} from "./keep-send-testing.mjs";

const STAKE = `0x${"57".repeat(20)}`;
const ask = (events) => {
  const asked = [];
  return {
    asked,
    query: async (filters, options) => {
      asked.push({ filters, options });
      return events;
    },
  };
};
const read = (input) =>
  readReceivers({
    network: NETWORK,
    chain: CHAIN,
    now: NOW,
    rules: {},
    ...input,
  });

test("the announcement events are asked for by their kind and topic, and the good ones come back", async () => {
  const world = ask([
    eventOf(announcementText(1)),
    eventOf(announcementText(2)),
  ]);
  const signal = new AbortController().signal;
  const got = await read({ query: world.query, signal });
  assert.deepEqual(got.map((a) => a.url).sort(), [
    "https://op1.example.org",
    "https://op2.example.org",
  ]);
  assert.deepEqual(world.asked[0].filters[0].kinds, [RECEIVER_EVENT_KIND]);
  assert.deepEqual(world.asked[0].filters[0]["#t"], ["creaton-storage"]);
  assert.equal(world.asked[0].options.signal, signal);
});

test("an announcement that is expired, for another network, forged, or an address a page may not use is dropped", async () => {
  const forged = JSON.parse(announcementText(3));
  forged.url = "https://evil.example.org";
  const events = [
    eventOf(announcementText(1, { expires: NOW - 1, issued: NOW - 100 })),
    eventOf(announcementText(2, { network: `0x${"cd".repeat(20)}` })),
    eventOf(JSON.stringify(forged)),
    eventOf("not even json"),
    eventOf(announcementText(4)),
    // right kind, but not tagged as an announcement
    {
      kind: RECEIVER_EVENT_KIND,
      tags: [["creaton-receive", announcementText(5)]],
    },
  ];
  const got = await read({ query: ask(events).query });
  assert.deepEqual(
    got.map((a) => a.operator),
    [announce(4).operator],
  );
});

test("this machine's address is taken only when the build allows it", async () => {
  const events = [
    eventOf(
      announcementText(
        6,
        { url: "http://127.0.0.1:8787" },
        { allowLoopback: true },
      ),
    ),
  ];
  assert.deepEqual(await read({ query: ask(events).query }), []);
  assert.equal(
    (await read({ query: ask(events).query, rules: { allowLoopback: true } }))
      .length,
    1,
  );
});

test("a server that cannot be asked fails the look, never reads as no servers", async () => {
  await assert.rejects(
    read({
      query: async () => {
        throw new Error("did not answer");
      },
    }),
    /did not answer/,
  );
});

// --- stake ---------------------------------------------------------------------------------------------------------

/** A chain whose stake contract says each operator's weight, or fails for the ones in `broken`. */
function stakeChain(weights, broken = new Set()) {
  const asked = [];
  let live = 0;
  let most = 0;
  const readCall = async (to, data) => {
    const call = decodeCall(CREATE_STAKE_ABI, data);
    assert.equal(call?.name, "weightOf");
    assert.equal(to, STAKE);
    const who = String(call.args[0]).toLowerCase();
    asked.push(who);
    live += 1;
    most = Math.max(most, live);
    await new Promise((r) => setTimeout(r, 2));
    live -= 1;
    if (broken.has(who)) throw new Error("node down");
    return encodeParameters(["uint256"], [weights[who] ?? 0n]);
  };
  return { asked, readCall, most: () => most };
}
const A = `0x${"a1".repeat(20)}`;
const B = `0x${"b2".repeat(20)}`;
const C = `0x${"c3".repeat(20)}`;

test("only operators with live stake count", async () => {
  const chain = stakeChain({ [A]: 5n, [B]: 0n, [C]: 1n });
  const got = await stakedOperators({
    read: chain.readCall,
    stake: STAKE,
    operators: [A, B, C.toUpperCase().replace("0X", "0x")],
  });
  assert.deepEqual([...got].sort(), [A, C]);
});

test("an operator that cannot be read is left out, the others still count", async () => {
  const chain = stakeChain({ [A]: 5n, [B]: 5n }, new Set([B]));
  const got = await stakedOperators({
    read: chain.readCall,
    stake: STAKE,
    operators: [A, B],
  });
  assert.deepEqual([...got], [A]);
});

test("when none can be read the chain is the problem, and that is said, not 'nobody has stake'", async () => {
  const chain = stakeChain({}, new Set([A, B]));
  await assert.rejects(
    stakedOperators({ read: chain.readCall, stake: STAKE, operators: [A, B] }),
    StakeUnreadable,
  );
});

test("reads run a few at a time, each operator once, and a stop ends them", async () => {
  const many = Array.from(
    { length: 30 },
    (_, i) => `0x${String(i + 10).repeat(20)}`,
  );
  const chain = stakeChain(Object.fromEntries(many.map((m) => [m, 1n])));
  const got = await stakedOperators({
    read: chain.readCall,
    stake: STAKE,
    operators: [...many, ...many],
  });
  assert.equal(got.size, 30);
  assert.equal(chain.asked.length, 30);
  assert.ok(chain.most() <= 6, `at once: ${chain.most()}`);
  const stop = new AbortController();
  const second = stakeChain({});
  stop.abort();
  const none = await stakedOperators({
    read: second.readCall,
    stake: STAKE,
    operators: many,
    signal: stop.signal,
  });
  assert.equal(none.size, 0);
  assert.equal(second.asked.length, 0);
});
