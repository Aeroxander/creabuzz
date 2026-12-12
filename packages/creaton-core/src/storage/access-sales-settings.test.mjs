import assert from "node:assert/strict";
import test from "node:test";

import { parseAccessSales } from "./access-sales-settings.ts";

const SALES = "0x00000000000000000000000000000000000000Ac";
const ok = { VITE_CREATON_CHAIN_ID: "31337", VITE_CREATON_ACCESS_SALES: SALES };

test("a build names the sales contract with an address on a play-money chain, and a block to start from", () => {
  assert.deepEqual(parseAccessSales(ok), {
    chainId: 31337,
    sales: SALES.toLowerCase(),
    fromBlock: 0,
  });
  assert.deepEqual(
    parseAccessSales({
      VITE_CREATON_CHAIN_ID: "11155111",
      VITE_CREATON_ACCESS_SALES: ` ${SALES} `,
      VITE_CREATON_ACCESS_SALES_FROM_BLOCK: "9000000",
    }),
    { chainId: 11155111, sales: SALES.toLowerCase(), fromBlock: 9_000_000 },
  );
});

test("a build with no contract, no chain, a main network or a bad value has none", () => {
  assert.equal(parseAccessSales({}), null);
  assert.equal(parseAccessSales({ VITE_CREATON_ACCESS_SALES: SALES }), null);
  assert.equal(parseAccessSales({ ...ok, VITE_CREATON_CHAIN_ID: "1" }), null);
  assert.equal(
    parseAccessSales({ ...ok, VITE_CREATON_ACCESS_SALES: "0x12" }),
    null,
  );
  assert.equal(
    parseAccessSales({ ...ok, VITE_CREATON_ACCESS_SALES_FROM_BLOCK: "-3" }),
    null,
  );
  assert.equal(
    parseAccessSales({ ...ok, VITE_CREATON_ACCESS_SALES_FROM_BLOCK: "abc" }),
    null,
  );
});

import { parseKeyServers } from "./access-sales-settings.ts";

const ID_A = "ab".repeat(32);
const ID_B = "cd".repeat(32);

test("a build names its key servers as id@address, over a secure connection or on this machine", () => {
  assert.deepEqual(
    parseKeyServers({
      VITE_CREATON_KEY_SERVERS: ` ${ID_A}@https://key-1.example.org/ , ${ID_B.toUpperCase()}@http://127.0.0.1:7070 `,
    }),
    [
      { id: ID_A, url: "https://key-1.example.org" },
      { id: ID_B, url: "http://127.0.0.1:7070" },
    ],
  );
});

test("one bad key server makes the whole setting unusable, never half used", () => {
  const bad = [
    "",
    ID_A,
    `${ID_A}@`,
    `${ID_A}@not a url`,
    `${ID_A}@http://key.example.org`,
    `${ID_A}@https://user:pass@key.example.org`,
    `${ID_A}@https://key.example.org/?x=1`,
    `${"12".repeat(31)}@https://key.example.org`,
    `${ID_A}@https://a.example.org,${ID_A}@https://b.example.org`,
    `${ID_A}@https://a.example.org,${ID_B}@https://a.example.org/`,
    `${ID_A}@https://a.example.org,nonsense`,
  ];
  for (const value of bad)
    assert.equal(
      parseKeyServers({ VITE_CREATON_KEY_SERVERS: value }),
      null,
      value,
    );
  assert.equal(parseKeyServers({}), null);
});
