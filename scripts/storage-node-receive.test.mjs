// The operator's receiver: a real HTTP server on a local port, a stand-in chain that answers with values encoded by the
// ABIs, and a real temporary folder. Hostile inputs included: the wrong bytes, a deal that does not exist, a body too big,
// slow or short, a seat that is not free. Run with:
// node --experimental-strip-types --no-warnings --test scripts/storage-node-receive.test.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { spawn } from "node:child_process";
import { Agent, createServer, request } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { receivePath } from "../packages/creaton-core/src/storage/receive-choice.ts";
import { loadConfig, pruneFiles } from "./storage-node-lib.mjs";
import { checkOnDisk } from "./storage-node-files.mjs";
import { INCOMING, startReceiver } from "./storage-node-receive.mjs";
import {
  dealFor,
  fakeChain,
  FREE,
  HELD_BY,
  hashOf,
  KEY,
  madeUp,
  ME,
  NETWORK,
  NOSTR_KEY,
  OTHER,
  THIRD,
} from "./storage-node-testing.mjs";

const tmp = () => mkdtempSync(join(tmpdir(), "storage-receive-"));
/** Settings as the program reads them, with the receiver on a port the system chooses. */
function settings(dataDir, extra = []) {
  return loadConfig(
    [
      "--rpc",
      "http://127.0.0.1:8545",
      "--network",
      NETWORK,
      "--media",
      "http://media.test",
      "--data-dir",
      dataDir,
      "--receive-listen",
      "0",
      ...extra,
    ],
    { STORAGE_NODE_KEY: KEY },
    fs,
  );
}

/** A running receiver on a made-up chain; `stop()` closes it. */
async function running(
  deals,
  { args = [], failing = false, time, feeBps, limits = {} } = {},
) {
  const dataDir = tmp();
  const config = settings(dataDir, args);
  Object.assign(config.receive, limits);
  const chain = fakeChain(deals, { failing, feeBps });
  const lines = [];
  let nowMs = time ?? 1_800_000_000_000;
  const clock = { advance: (ms) => (nowMs += ms) };
  const started = await startReceiver({
    config,
    read: chain.read,
    now: () => nowMs,
    report: (entry) => lines.push(entry),
  });
  return {
    dataDir,
    config,
    chain,
    lines,
    clock,
    port: started.port,
    server: started.server,
    state: started.state,
    stop: async () => {
      started.server.close();
      started.server.closeAllConnections();
    },
  };
}

/** One PUT; resolves with status, headers and the text of the answer. `length` defaults to the body's own. */
function put(
  port,
  path,
  body,
  { length = body?.length, method = "PUT", headers = {} } = {},
) {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: "127.0.0.1",
        port,
        path,
        method,
        headers: {
          ...(length === undefined ? {} : { "content-length": length }),
          ...headers,
        },
        agent: false,
      },
      (res) => {
        let text = "";
        res.on("data", (chunk) => {
          text += chunk;
        });
        res.on("end", () =>
          resolve({ status: res.statusCode, headers: res.headers, text }),
        );
      },
    );
    req.on("error", reject);
    req.end(body === undefined ? undefined : Buffer.from(body));
  });
}

/** A push that sends `first` and then waits: gives `{answer, finish(rest), cancel()}`. */
function slowPut(port, path, length, first) {
  const req = request({
    host: "127.0.0.1",
    port,
    path,
    method: "PUT",
    headers: { "content-length": length },
    agent: false,
  });
  const answer = new Promise((resolve) => {
    req.on("response", (res) => {
      let text = "";
      res.on("data", (c) => {
        text += c;
      });
      res.on("end", () => resolve({ status: res.statusCode, text }));
    });
    req.on("error", (error) => resolve({ error }));
  });
  req.write(Buffer.from(first));
  return {
    answer,
    finish: (rest) => req.end(Buffer.from(rest)),
    cancel: () => req.destroy(),
  };
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const pathFor = (id, bytes) => receivePath(BigInt(id), hashOf(bytes));
const incomingOf = (dir) => readdirSync(join(dir, INCOMING));
const keptOf = (dir) => readdirSync(dir).filter((name) => name !== INCOMING);

// --- settings -------------------------------------------------------------------------------------------------------

test("the receiver is off unless --receive-listen is given, and its settings have bounds", () => {
  const base = [
    "--rpc",
    "http://127.0.0.1:8545",
    "--network",
    NETWORK,
    "--media",
    "http://media.test",
    "--data-dir",
    "/tmp/x",
  ];
  assert.equal(loadConfig(base, { STORAGE_NODE_KEY: KEY }, fs).receive, null);
  const got = loadConfig(
    [...base, "--receive-listen", "8787"],
    { STORAGE_NODE_KEY: KEY },
    fs,
  ).receive;
  assert.deepEqual(
    {
      host: got.host,
      port: got.port,
      concurrency: got.concurrency,
      timeoutMs: got.timeoutMs,
    },
    { host: "127.0.0.1", port: 8787, concurrency: 2, timeoutMs: 900_000 },
  );
  assert.equal(got.announceUrl, null);
  // never more than the node's own largest file, nor than it may take in a minute
  const small = loadConfig(
    [
      ...base,
      "--receive-listen",
      "0.0.0.0:80",
      "--receive-bytes-per-minute",
      "5000",
    ],
    { STORAGE_NODE_KEY: KEY },
    fs,
  ).receive;
  assert.equal(small.host, "0.0.0.0");
  assert.equal(small.maxBytes, 5000);
  const mixed = loadConfig(
    [...base, "--receive-listen", "1", "--max-file-bytes", "700"],
    { STORAGE_NODE_KEY: KEY },
    fs,
  ).receive;
  assert.equal(mixed.maxBytes, 700);
});

test("settings that cannot work are refused, each in words", () => {
  const base = [
    "--rpc",
    "http://127.0.0.1:8545",
    "--network",
    NETWORK,
    "--media",
    "http://media.test",
    "--data-dir",
    "/tmp/x",
  ];
  const env = { STORAGE_NODE_KEY: KEY };
  const nostr = { ...env, STORAGE_NODE_NOSTR_KEY: NOSTR_KEY };
  const refuses = (args, pattern, e = env) =>
    assert.throws(() => loadConfig([...base, ...args], e, fs), pattern);
  refuses(
    ["--receive-url", "https://ops.example.org"],
    /goes with --receive-listen/,
  );
  refuses(["--receive-concurrency", "3"], /goes with --receive-listen/);
  refuses(["--receive-listen", "abc"], /is a port, or host:port/);
  refuses(["--receive-listen", "99999"], /is a port, or host:port/);
  refuses(["--receive-listen", "1", "--once"], /not with --once/);
  refuses(
    ["--receive-listen", "1", "--role", "watcher"],
    /for a running operator/,
  );
  refuses(
    ["--receive-listen", "1", "--receive-url", "https://ops.example.org"],
    /needs the Nostr key/,
  );
  refuses(
    ["--receive-listen", "1", "--receive-url", "http://ops.example.org"],
    /cannot be announced: the address is not https/,
    nostr,
  );
  refuses(
    ["--receive-listen", "1", "--receive-url", "http://127.0.0.1:8787"],
    /cannot be announced: the address is this machine/,
    nostr,
  );
  refuses(
    ["--receive-listen", "1", "--receive-concurrency", "0"],
    /whole number of at least 1/,
  );
  refuses(
    ["--receive-listen", "1", "--announce-lifetime", "999999"],
    /at most 604800/,
  );
  // trying it out on one machine is allowed on purpose, and only with the flag
  const ok = loadConfig(
    [
      ...base,
      "--receive-listen",
      "1",
      "--receive-url",
      "http://127.0.0.1:8787/",
      "--receive-allow-local",
    ],
    nostr,
    fs,
  );
  assert.equal(ok.receive.announceUrl, "http://127.0.0.1:8787");
});

// --- a push that is right -------------------------------------------------------------------------------------------

test("a file for a deal with a free seat is checked and kept under its hash, as a fetched file is", async () => {
  const bytes = madeUp(5000, 1);
  const node = await running([
    { deal: dealFor(bytes), seats: [FREE, HELD_BY(OTHER)] },
  ]);
  try {
    const got = await put(node.port, pathFor(0, bytes), bytes);
    assert.equal(got.status, 200);
    assert.deepEqual(
      readFileSync(join(node.dataDir, hashOf(bytes))),
      Buffer.from(bytes),
    );
    assert.deepEqual(incomingOf(node.dataDir), []);
    assert.deepEqual(keptOf(node.dataDir), [hashOf(bytes)]);
    // the fetcher's own check reads what the receiver kept
    assert.equal(
      await checkOnDisk(
        { config: node.config },
        { ...dealFor(bytes), size: bytes.length },
      ),
      "fits",
    );
    assert.equal(node.state.active, 0);
    assert.ok(node.lines.some((l) => /received 5000 bytes/.test(l.reason)));
  } finally {
    await node.stop();
  }
});

test("a file arriving in many pieces is whole and kept", async () => {
  const bytes = madeUp(300_000, 2);
  const node = await running([{ deal: dealFor(bytes), seats: [FREE, FREE] }]);
  try {
    const got = await put(node.port, pathFor(0, bytes), bytes);
    assert.equal(got.status, 200);
    assert.equal(statSync(join(node.dataDir, hashOf(bytes))).size, 300_000);
  } finally {
    await node.stop();
  }
});

test("a seat this node already holds takes the file even when every other seat is held", async () => {
  const bytes = madeUp(2000, 3);
  const node = await running([
    { deal: dealFor(bytes), seats: [HELD_BY(ME), HELD_BY(OTHER)] },
  ]);
  try {
    assert.equal((await put(node.port, pathFor(0, bytes), bytes)).status, 200);
    assert.deepEqual(keptOf(node.dataDir), [hashOf(bytes)]);
  } finally {
    await node.stop();
  }
});

test("a file this node already keeps is answered 200 and left as it is", async () => {
  const bytes = madeUp(2000, 4);
  const node = await running([{ deal: dealFor(bytes), seats: [FREE, FREE] }]);
  try {
    const name = join(node.dataDir, hashOf(bytes));
    writeFileSync(name, bytes);
    const before = statSync(name).mtimeMs;
    await wait(20);
    const got = await put(node.port, pathFor(0, bytes), bytes);
    assert.equal(got.status, 200);
    assert.equal(statSync(name).mtimeMs, before);
    assert.deepEqual(incomingOf(node.dataDir), []);
  } finally {
    await node.stop();
  }
});

test("bytes after the declared length are never part of the file", async () => {
  const bytes = madeUp(3000, 5);
  const node = await running([{ deal: dealFor(bytes), seats: [FREE, FREE] }]);
  const head = `PUT ${pathFor(0, bytes)} HTTP/1.1\r\nhost: x\r\ncontent-length: ${bytes.length}\r\n\r\n`;
  const junk = Buffer.from("TRAILING JUNK, NOT A REQUEST\r\n\r\n");
  try {
    // junk sent after the answer: the file is as it was and the connection is ended
    const after = await new Promise((resolve) => {
      let text = "";
      const socket = connect(node.port, "127.0.0.1", () => {
        socket.write(head);
        socket.write(Buffer.from(bytes));
      });
      socket.on("data", (c) => {
        text += c;
        if (/^HTTP\/1\.1 200 /.test(text) && !text.includes("junk-sent")) {
          text += "junk-sent";
          socket.write(junk);
        }
      });
      socket.on("close", () => resolve(text));
      setTimeout(() => socket.destroy(), 2000);
    });
    assert.match(after, /^HTTP\/1\.1 200 /);
    assert.deepEqual(
      readFileSync(join(node.dataDir, hashOf(bytes))),
      Buffer.from(bytes),
    );
    // junk sent in the same breath as the body: whatever the server decides, it keeps no junk and leaves nothing half way
    const second = await running([
      { deal: dealFor(bytes), seats: [FREE, FREE] },
    ]);
    try {
      await new Promise((resolve) => {
        const socket = connect(second.port, "127.0.0.1", () =>
          socket.write(
            Buffer.concat([Buffer.from(head), Buffer.from(bytes), junk]),
          ),
        );
        socket.on("data", () => {});
        socket.on("close", resolve);
        setTimeout(() => socket.destroy(), 1000);
      });
      await wait(100);
      const kept = keptOf(second.dataDir);
      assert.ok(
        kept.length === 0 || (kept.length === 1 && kept[0] === hashOf(bytes)),
      );
      if (kept.length === 1)
        assert.deepEqual(
          readFileSync(join(second.dataDir, kept[0])),
          Buffer.from(bytes),
        );
      assert.deepEqual(incomingOf(second.dataDir), []);
      assert.equal(second.state.active, 0);
    } finally {
      await second.stop();
    }
  } finally {
    await node.stop();
  }
});

// --- hostile and wrong pushes: nothing is kept ---------------------------------------------------------------------

async function refusedWith(node, path, body, status, options) {
  const got = await put(node.port, path, body, options);
  assert.equal(got.status, status, got.text);
  assert.deepEqual(keptOf(node.dataDir), [], "nothing is kept");
  assert.deepEqual(incomingOf(node.dataDir), [], "nothing is left half way");
  assert.equal(node.state.active, 0);
  assert.equal(node.state.hashes.size, 0);
  return got;
}

test("bytes that are not the file the address names are refused and deleted", async () => {
  const bytes = madeUp(4000, 6);
  const other = madeUp(4000, 7);
  const node = await running([{ deal: dealFor(bytes), seats: [FREE, FREE] }]);
  try {
    const got = await refusedWith(node, pathFor(0, bytes), other, 400);
    assert.match(got.text, /not the file the address names/);
  } finally {
    await node.stop();
  }
});

test("a file whose hash is right but whose tree root is not the deal's is refused and deleted", async () => {
  const bytes = madeUp(4000, 8);
  const deal = dealFor(bytes, { root: `0x${"ab".repeat(32)}` });
  const node = await running([{ deal, seats: [FREE, FREE] }]);
  try {
    const got = await refusedWith(node, pathFor(0, bytes), bytes, 400);
    assert.match(got.text, /does not fit the deal/);
  } finally {
    await node.stop();
  }
});

test("a file other than the deal's is refused before a byte is read", async () => {
  const bytes = madeUp(3000, 9);
  const other = madeUp(3000, 10);
  const node = await running([{ deal: dealFor(bytes), seats: [FREE, FREE] }]);
  try {
    const got = await refusedWith(node, pathFor(0, other), other, 400);
    assert.match(got.text, /not the one the deal names/);
  } finally {
    await node.stop();
  }
});

test("a length other than the deal's is refused", async () => {
  const bytes = madeUp(3000, 11);
  const longer = Uint8Array.from([...bytes, 1, 2, 3]);
  const node = await running([{ deal: dealFor(bytes), seats: [FREE, FREE] }]);
  try {
    const got = await refusedWith(node, pathFor(0, bytes), longer, 400);
    assert.match(got.text, /names a file of 3000 bytes/);
  } finally {
    await node.stop();
  }
});

test("a file for a deal that does not exist is refused, and so is any other address", async () => {
  const bytes = madeUp(3000, 12);
  const node = await running([{ deal: dealFor(bytes), seats: [FREE, FREE] }]);
  try {
    const got = await refusedWith(node, pathFor(5, bytes), bytes, 404);
    assert.match(got.text, /no such deal/);
    await refusedWith(node, "/", bytes, 404);
    await refusedWith(node, `${pathFor(0, bytes)}?x=1`, bytes, 404);
    await refusedWith(node, `${pathFor(0, bytes)}/`, bytes, 404);
    await refusedWith(node, `/deals/00/${hashOf(bytes)}`, bytes, 404);
    await refusedWith(
      node,
      `/deals/0/${hashOf(bytes).toUpperCase()}`,
      bytes,
      404,
    );
    await refusedWith(node, "/deals/0/../x", bytes, 404);
  } finally {
    await node.stop();
  }
});

test("a deal whose answer cannot be read is refused as unreadable, not as a failure of the chain", async () => {
  const bytes = madeUp(3000, 30);
  const node = await running([
    { deal: dealFor(bytes, { size: 2n ** 60n }), seats: [FREE, FREE] },
  ]);
  try {
    const got = await refusedWith(node, pathFor(0, bytes), bytes, 404);
    assert.match(got.text, /cannot be read/);
  } finally {
    await node.stop();
  }
});

test("only PUT is taken", async () => {
  const bytes = madeUp(3000, 13);
  const node = await running([{ deal: dealFor(bytes), seats: [FREE, FREE] }]);
  try {
    for (const method of ["POST", "GET", "DELETE"]) {
      const got = await put(
        node.port,
        pathFor(0, bytes),
        method === "GET" ? undefined : bytes,
        {
          method,
          length: method === "GET" ? undefined : bytes.length,
        },
      );
      assert.equal(got.status, 405);
      assert.equal(got.headers.allow, "PUT");
    }
    assert.deepEqual(keptOf(node.dataDir), []);
  } finally {
    await node.stop();
  }
});

test("a page on another address may send: the preflight is answered, and every answer says so", async () => {
  const bytes = madeUp(2000, 40);
  const node = await running([{ deal: dealFor(bytes), seats: [FREE, FREE] }]);
  try {
    const ask = await put(node.port, pathFor(0, bytes), undefined, {
      method: "OPTIONS",
      headers: {
        origin: "https://community.example.org",
        "access-control-request-method": "PUT",
      },
    });
    assert.equal(ask.status, 204);
    assert.equal(ask.headers["access-control-allow-origin"], "*");
    assert.equal(ask.headers["access-control-allow-methods"], "PUT");
    assert.equal(ask.text, "");
    // the answers to the push itself, kept and refused, carry it too, with the wait a page may read
    const kept = await put(node.port, pathFor(0, bytes), bytes);
    assert.equal(kept.status, 200);
    assert.equal(kept.headers["access-control-allow-origin"], "*");
    const refused = await put(node.port, pathFor(5, bytes), bytes);
    assert.equal(refused.status, 404);
    assert.equal(refused.headers["access-control-allow-origin"], "*");
    assert.match(
      refused.headers["access-control-expose-headers"],
      /retry-after/,
    );
    // asking never keeps anything
    assert.deepEqual(keptOf(node.dataDir), [hashOf(bytes)]);
  } finally {
    await node.stop();
  }
});

test("a deal that is closed, stopped or over gets nothing", async () => {
  const bytes = madeUp(3000, 14);
  const seats = [FREE, FREE];
  const node = await running([
    { deal: dealFor(bytes, { closed: true }), seats },
    { deal: dealFor(bytes), seats, stopped: true },
    { deal: dealFor(bytes, { first: 1n, periods: 2n }), seats },
  ]);
  try {
    for (const id of [0, 1, 2]) {
      const got = await refusedWith(node, pathFor(id, bytes), bytes, 404);
      assert.match(got.text, /over/);
    }
  } finally {
    await node.stop();
  }
});

test("a deal whose seats are all held by others gets nothing, so nobody stores files for free here", async () => {
  const bytes = madeUp(3000, 15);
  const node = await running([
    { deal: dealFor(bytes), seats: [HELD_BY(OTHER), HELD_BY(THIRD)] },
  ]);
  try {
    const got = await refusedWith(node, pathFor(0, bytes), bytes, 409);
    assert.match(got.text, /no seat/);
  } finally {
    await node.stop();
  }
});

test("a node taking no new seats takes a file only for a seat it holds", async () => {
  const bytes = madeUp(3000, 16);
  const node = await running(
    [
      { deal: dealFor(bytes), seats: [FREE, HELD_BY(OTHER)] },
      { deal: dealFor(bytes), seats: [HELD_BY(ME), FREE] },
    ],
    { args: ["--no-new-seats"] },
  );
  try {
    await refusedWith(node, pathFor(0, bytes), bytes, 409);
    assert.equal((await put(node.port, pathFor(1, bytes), bytes)).status, 200);
  } finally {
    await node.stop();
  }
});

test("a body larger than this node takes is refused from its length, before anything is read", async () => {
  const bytes = madeUp(5000, 17);
  const node = await running([{ deal: dealFor(bytes), seats: [FREE, FREE] }], {
    args: ["--max-file-bytes", "4000"],
  });
  try {
    const got = await refusedWith(node, pathFor(0, bytes), bytes, 413);
    assert.match(got.text, /at most 4000 bytes/);
    assert.deepEqual(node.chain.seen, [], "the chain was not even asked");
  } finally {
    await node.stop();
  }
});

test("a push without a length, or with a chunked body, is refused", async () => {
  const bytes = madeUp(3000, 18);
  const node = await running([{ deal: dealFor(bytes), seats: [FREE, FREE] }]);
  try {
    const got = await new Promise((resolve, reject) => {
      const req = request(
        {
          host: "127.0.0.1",
          port: node.port,
          path: pathFor(0, bytes),
          method: "PUT",
          agent: false,
        },
        (res) => {
          res.resume();
          res.on("end", () => resolve(res.statusCode));
        },
      );
      req.on("error", reject);
      req.write(Buffer.from(bytes));
      req.end();
    });
    assert.equal(got, 411);
    assert.deepEqual(keptOf(node.dataDir), []);
    const empty = await put(node.port, pathFor(0, bytes), new Uint8Array(0));
    assert.equal(empty.status, 400);
  } finally {
    await node.stop();
  }
});

test("a chain that cannot be read gives a try-again answer and keeps nothing", async () => {
  const bytes = madeUp(3000, 19);
  const node = await running([{ deal: dealFor(bytes), seats: [FREE, FREE] }], {
    failing: true,
  });
  try {
    const got = await refusedWith(node, pathFor(0, bytes), bytes, 503);
    assert.equal(got.headers["retry-after"], "10");
    assert.ok(
      node.lines.some((l) => /could not read the chain/.test(l.reason)),
    );
  } finally {
    await node.stop();
  }
});

// --- bounds: time, places, bytes ------------------------------------------------------------------------------------

test("a body too slow to arrive is cut off with 408, and nothing stays", async () => {
  const bytes = madeUp(4000, 20);
  const node = await running([{ deal: dealFor(bytes), seats: [FREE, FREE] }], {
    args: ["--receive-timeout", "1"],
  });
  try {
    const slow = slowPut(
      node.port,
      pathFor(0, bytes),
      bytes.length,
      bytes.slice(0, 1000),
    );
    const started = Date.now();
    const got = await slow.answer;
    assert.equal(got.status, 408);
    // this node's own limit, not the server library's later one (about 30 s)
    assert.ok(Date.now() - started < 5000, `took ${Date.now() - started} ms`);
    await wait(100);
    assert.deepEqual(keptOf(node.dataDir), []);
    assert.deepEqual(incomingOf(node.dataDir), []);
    assert.equal(node.state.active, 0, "the place is free again");
    assert.equal(node.state.hashes.size, 0);
    // and the next push gets through
    assert.equal((await put(node.port, pathFor(0, bytes), bytes)).status, 200);
  } finally {
    await node.stop();
  }
});

test("a sender that stops before the file is whole leaves nothing, and its place is free", async () => {
  const bytes = madeUp(4000, 21);
  const node = await running([{ deal: dealFor(bytes), seats: [FREE, FREE] }]);
  try {
    const slow = slowPut(
      node.port,
      pathFor(0, bytes),
      bytes.length,
      bytes.slice(0, 1500),
    );
    await wait(150);
    assert.equal(node.state.active, 1);
    slow.cancel();
    await slow.answer;
    await wait(150);
    assert.equal(node.state.active, 0);
    assert.deepEqual(keptOf(node.dataDir), []);
    assert.deepEqual(incomingOf(node.dataDir), []);
  } finally {
    await node.stop();
  }
});

test("only as many files are received at once as allowed; the rest get a time to try again", async () => {
  const a = madeUp(4000, 22);
  const b = madeUp(4000, 23);
  const node = await running(
    [
      { deal: dealFor(a), seats: [FREE, FREE] },
      { deal: dealFor(b), seats: [FREE, FREE] },
    ],
    { args: ["--receive-concurrency", "1"] },
  );
  try {
    const slow = slowPut(node.port, pathFor(0, a), a.length, a.slice(0, 1000));
    await wait(150);
    const busy = await put(node.port, pathFor(1, b), b);
    assert.equal(busy.status, 503);
    assert.equal(busy.headers["retry-after"], "5");
    assert.deepEqual(keptOf(node.dataDir), []);
    slow.finish(a.slice(1000));
    assert.equal((await slow.answer).status, 200);
    assert.equal((await put(node.port, pathFor(1, b), b)).status, 200);
  } finally {
    await node.stop();
  }
});

test("a file already arriving is not received a second time at once", async () => {
  const bytes = madeUp(4000, 24);
  const node = await running([{ deal: dealFor(bytes), seats: [FREE, FREE] }], {
    args: ["--receive-concurrency", "3"],
  });
  try {
    const slow = slowPut(
      node.port,
      pathFor(0, bytes),
      bytes.length,
      bytes.slice(0, 1000),
    );
    await wait(150);
    const second = await put(node.port, pathFor(0, bytes), bytes);
    assert.equal(second.status, 503);
    assert.match(second.text, /already being sent/);
    slow.finish(bytes.slice(1000));
    assert.equal((await slow.answer).status, 200);
    assert.deepEqual(keptOf(node.dataDir), [hashOf(bytes)]);
  } finally {
    await node.stop();
  }
});

test("the bytes of a minute are bounded, with the time to wait, and room returns as the minute passes", async () => {
  const a = madeUp(4000, 25);
  const b = madeUp(4000, 26);
  const node = await running(
    [
      { deal: dealFor(a), seats: [FREE, FREE] },
      { deal: dealFor(b), seats: [FREE, FREE] },
    ],
    { args: ["--receive-bytes-per-minute", "6000"] },
  );
  try {
    assert.equal((await put(node.port, pathFor(0, a), a)).status, 200);
    node.clock.advance(20_000);
    const full = await put(node.port, pathFor(1, b), b);
    assert.equal(full.status, 429);
    assert.equal(full.headers["retry-after"], "40");
    assert.deepEqual(keptOf(node.dataDir), [hashOf(a)]);
    node.clock.advance(41_000);
    assert.equal((await put(node.port, pathFor(1, b), b)).status, 200);
  } finally {
    await node.stop();
  }
});

test("a push refused before its body is read costs no part of the minute's bytes", async () => {
  const bytes = madeUp(4000, 27);
  const other = madeUp(4000, 28);
  const node = await running(
    [
      { deal: dealFor(bytes), seats: [FREE, FREE] },
      { deal: dealFor(other), seats: [HELD_BY(OTHER), HELD_BY(THIRD)] },
    ],
    { args: ["--receive-bytes-per-minute", "5000"] },
  );
  try {
    assert.equal((await put(node.port, pathFor(0, other), other)).status, 400);
    assert.equal((await put(node.port, pathFor(1, other), other)).status, 409);
    assert.equal((await put(node.port, pathFor(0, bytes), bytes)).status, 200);
    // what did arrive counts, whether or not it was the file
    assert.equal(node.state.window.length, 1);
    assert.equal(node.state.window[0].bytes, 4000);
  } finally {
    await node.stop();
  }
});

// --- the node's own rules, its chain and its disk ------------------------------------------------------------------

test("a seat the node would not take for its pay is not taken by a push either, but a seat it holds is", async () => {
  const bytes = madeUp(3000, 50);
  // a proof pays 1000 less the pot's tenth: 900 units; the floor is 1000 units
  const node = await running(
    [
      { deal: dealFor(bytes), seats: [FREE, FREE] },
      { deal: dealFor(bytes), seats: [HELD_BY(ME), FREE] },
    ],
    { args: ["--pay-floor", "0.001"] },
  );
  try {
    const got = await refusedWith(node, pathFor(0, bytes), bytes, 409);
    assert.match(got.text, /pays so little/);
    assert.equal((await put(node.port, pathFor(1, bytes), bytes)).status, 200);
  } finally {
    await node.stop();
  }
  // a floor below the pay takes the file
  const fine = await running([{ deal: dealFor(bytes), seats: [FREE, FREE] }], {
    args: ["--pay-floor", "0.0005"],
  });
  try {
    assert.equal((await put(fine.port, pathFor(0, bytes), bytes)).status, 200);
  } finally {
    await fine.stop();
  }
});

test("the data directory has a size past which no file is accepted, counting files being received", async () => {
  const a = madeUp(4000, 51);
  const b = madeUp(4000, 52);
  const c = madeUp(4000, 53);
  const node = await running(
    [
      { deal: dealFor(a), seats: [FREE, FREE] },
      { deal: dealFor(b), seats: [FREE, FREE] },
      { deal: dealFor(c), seats: [FREE, FREE] },
    ],
    { args: ["--receive-disk-bytes", "9000"] },
  );
  try {
    assert.equal((await put(node.port, pathFor(0, a), a)).status, 200);
    // a file being received holds its room before it has arrived
    const slow = slowPut(node.port, pathFor(1, b), b.length, b.slice(0, 500));
    await wait(150);
    assert.equal(node.state.reserved, 4000);
    const full = await put(node.port, pathFor(2, c), c);
    assert.equal(full.status, 507);
    assert.match(full.text, /no room/);
    assert.deepEqual(
      keptOf(node.dataDir).sort(),
      [hashOf(a)],
      "the refused file is not kept",
    );
    slow.cancel();
    await slow.answer;
    await wait(150);
    assert.equal(
      node.state.reserved,
      0,
      "a push that ended gave its room back",
    );
    // room again: the cancelled push left nothing, and a file already kept needs none
    assert.equal((await put(node.port, pathFor(0, a), a)).status, 200);
    assert.equal((await put(node.port, pathFor(2, c), c)).status, 200);
  } finally {
    await node.stop();
  }
});

test("a deal read a moment ago is not read again for each push, and what refuses may come from that reading", async () => {
  const bytes = madeUp(3000, 54);
  const node = await running([
    { deal: dealFor(bytes), seats: [HELD_BY(OTHER), HELD_BY(THIRD)] },
  ]);
  try {
    for (let i = 0; i < 20; i += 1)
      await refusedWith(node, pathFor(0, bytes), bytes, 409);
    // the count, the deal, its two seats, whether it was stopped, and the period: once
    assert.equal(node.chain.seen.length, 6, node.chain.seen.join());
    // a deal that does not exist is not read beyond the count, and the count is read once more only to be sure
    for (let i = 0; i < 5; i += 1)
      await refusedWith(node, pathFor(7, bytes), bytes, 404);
    assert.ok(node.chain.seen.length <= 6 + 5);
    assert.ok(
      node.chain.seen.slice(6).every((name) => name === "dealCount"),
      "only the count",
    );
  } finally {
    await node.stop();
  }
});

test("a file is only taken on a fresh reading: seats filled since the last one are not missed", async () => {
  const bytes = madeUp(3000, 55);
  const deals = [{ deal: dealFor(bytes), seats: [FREE, FREE] }];
  const node = await running(deals);
  try {
    assert.equal((await put(node.port, pathFor(0, bytes), bytes)).status, 200);
    fs.rmSync(join(node.dataDir, hashOf(bytes)));
    // the deal's seats are taken by others within the seconds the earlier reading is kept
    deals[0].seats = [HELD_BY(OTHER), HELD_BY(THIRD)];
    const got = await refusedWith(node, pathFor(0, bytes), bytes, 409);
    assert.match(got.text, /no seat/);
  } finally {
    await node.stop();
  }
});

test("a flood of pushes that need the chain is answered 429 with a time to wait, and the chain is no longer asked", async () => {
  const bytes = madeUp(3000, 56);
  const deals = Array.from({ length: 6 }, () => ({
    deal: dealFor(bytes),
    seats: [HELD_BY(OTHER), HELD_BY(THIRD)],
  }));
  const node = await running(deals, {
    // nothing is kept, so every push is a reading; two readings a minute
    limits: { dealTtlMs: 0, readsPerMinute: 2 },
  });
  try {
    await refusedWith(node, pathFor(0, bytes), bytes, 409);
    await refusedWith(node, pathFor(1, bytes), bytes, 409);
    const reads = node.chain.seen.length;
    const limited = await refusedWith(node, pathFor(2, bytes), bytes, 429);
    assert.match(limited.text, /Try again/);
    assert.ok(Number(limited.headers["retry-after"]) >= 1);
    await refusedWith(node, pathFor(3, bytes), bytes, 429);
    assert.equal(node.chain.seen.length, reads, "no reading for the refused");
    // as the minute passes, readings are allowed again
    node.clock.advance(61_000);
    await refusedWith(node, pathFor(4, bytes), bytes, 409);
  } finally {
    await node.stop();
  }
});

test("a deal opened since the count was read is found, and a failed reading is not remembered", async () => {
  const bytes = madeUp(3000, 57);
  const deals = [{ deal: dealFor(bytes), seats: [FREE, FREE] }];
  const node = await running(deals);
  try {
    await refusedWith(node, pathFor(1, bytes), bytes, 404);
    deals.push({ deal: dealFor(bytes), seats: [FREE, FREE] });
    assert.equal((await put(node.port, pathFor(1, bytes), bytes)).status, 200);
  } finally {
    await node.stop();
  }
  const down = await running([{ deal: dealFor(bytes), seats: [FREE, FREE] }], {
    failing: true,
  });
  try {
    await refusedWith(down, pathFor(0, bytes), bytes, 503);
    await refusedWith(down, pathFor(0, bytes), bytes, 503);
  } finally {
    await down.stop();
  }
});

// --- a sender that stalls or crawls ---------------------------------------------------------------------------------

test("a sender that stops sending is cut off after its idle time, gives its bytes back to the minute, and the next push gets through", async () => {
  const bytes = madeUp(4000, 58);
  const node = await running([{ deal: dealFor(bytes), seats: [FREE, FREE] }], {
    limits: { idleMs: 300, watchMs: 50 },
  });
  try {
    const slow = slowPut(
      node.port,
      pathFor(0, bytes),
      bytes.length,
      bytes.slice(0, 1000),
    );
    const started = Date.now();
    const got = await slow.answer;
    assert.equal(got.status, 408);
    assert.ok(Date.now() - started < 3000, `took ${Date.now() - started} ms`);
    await wait(100);
    assert.equal(node.state.active, 0);
    assert.deepEqual(keptOf(node.dataDir), []);
    assert.deepEqual(incomingOf(node.dataDir), []);
    // what was declared was held while it arrived; only what arrived stays counted
    assert.equal(node.state.window.length, 1);
    assert.equal(node.state.window[0].bytes, 1000);
    assert.equal((await put(node.port, pathFor(0, bytes), bytes)).status, 200);
  } finally {
    await node.stop();
  }
});

test("a sender that only crawls is cut off once its grace is over, and one that keeps up is not", async () => {
  const bytes = madeUp(4000, 59);
  const node = await running([{ deal: dealFor(bytes), seats: [FREE, FREE] }], {
    limits: {
      idleMs: 60_000,
      graceMs: 250,
      minBytesPerSecond: 50_000,
      watchMs: 50,
    },
  });
  // a few bytes now and then: never idle for long, never keeping up
  function crawl(pieces) {
    const req = request({
      host: "127.0.0.1",
      port: node.port,
      path: pathFor(0, bytes),
      method: "PUT",
      headers: { "content-length": bytes.length },
      agent: false,
    });
    const answer = new Promise((resolve) => {
      req.on("response", (res) => {
        let text = "";
        res.on("data", (c) => {
          text += c;
        });
        res.on("end", () => resolve({ status: res.statusCode, text }));
      });
      req.on("error", (error) => resolve({ error }));
    });
    let at = 0;
    const step = Math.ceil(bytes.length / pieces);
    const timer = setInterval(() => {
      if (at >= bytes.length) return clearInterval(timer);
      req.write(Buffer.from(bytes.slice(at, at + step)));
      at += step;
      if (at >= bytes.length) req.end();
    }, 100);
    return { answer, stop: () => clearInterval(timer) };
  }
  try {
    const slow = crawl(400);
    const got = await slow.answer;
    slow.stop();
    assert.equal(got.status, 408);
    assert.match(got.text, /too slowly/);
    await wait(100);
    assert.deepEqual(keptOf(node.dataDir), []);
    assert.deepEqual(incomingOf(node.dataDir), []);
    assert.equal(node.state.active, 0);
    // 4000 bytes in four pieces 100 ms apart is 10 KB/s... fast enough once it is all there before the grace ends
    const quick = crawl(2);
    const ok = await quick.answer;
    quick.stop();
    assert.equal(ok.status, 200, ok.text);
  } finally {
    await node.stop();
  }
});

// --- the node keeps running while a big file is checked ---------------------------------------------------------------

test("a big file is checked as it arrives: the node's own timers are never held up for long", async () => {
  const bytes = madeUp(24 * 1024 * 1024, 60);
  const node = await running([{ deal: dealFor(bytes), seats: [FREE, FREE] }], {
    args: ["--receive-bytes-per-minute", String(64 * 1024 * 1024)],
  });
  let worst = 0;
  let last = Date.now();
  const probe = setInterval(() => {
    const at = Date.now();
    worst = Math.max(worst, at - last);
    last = at;
  }, 10);
  try {
    last = Date.now();
    const got = await put(node.port, pathFor(0, bytes), bytes);
    assert.equal(got.status, 200, got.text);
    assert.equal(
      statSync(join(node.dataDir, hashOf(bytes))).size,
      bytes.length,
    );
    // checking 24 MiB in one go takes about a second; a piece at a time no wait is near that
    assert.ok(worst < 300, `the node was held up for ${worst} ms`);
  } finally {
    clearInterval(probe);
    await node.stop();
  }
});

// --- bounds that hold the connection and the file open --------------------------------------------------------------

test("a file kept short under its name is replaced by the whole one", async () => {
  const bytes = madeUp(2000, 61);
  const node = await running([{ deal: dealFor(bytes), seats: [FREE, FREE] }]);
  try {
    const name = join(node.dataDir, hashOf(bytes));
    writeFileSync(name, bytes.slice(0, 700));
    const got = await put(node.port, pathFor(0, bytes), bytes);
    assert.equal(got.status, 200);
    assert.deepEqual(new Uint8Array(readFileSync(name)), bytes);
  } finally {
    await node.stop();
  }
});

test("a refusal ends the connection even for a sender that asked to keep it", async () => {
  const bytes = madeUp(2000, 62);
  const node = await running([{ deal: dealFor(bytes), seats: [FREE, FREE] }]);
  const agent = new Agent({ keepAlive: true });
  try {
    const headers = await new Promise((resolve, reject) => {
      const req = request(
        {
          host: "127.0.0.1",
          port: node.port,
          path: "/nothing",
          method: "PUT",
          agent,
          headers: { "content-length": 3 },
        },
        (res) => {
          res.resume();
          res.on("end", () => resolve(res.headers));
        },
      );
      req.on("error", reject);
      req.end("abc");
    });
    assert.equal(headers.connection, "close");
  } finally {
    agent.destroy();
    await node.stop();
  }
});

test("a file's handle is closed when its sender goes away", {
  skip: !fs.existsSync("/proc/self/fd") && "needs /proc",
}, async () => {
  const bytes = madeUp(4000, 63);
  const node = await running([{ deal: dealFor(bytes), seats: [FREE, FREE] }]);
  const handles = () => readdirSync("/proc/self/fd").length;
  try {
    const before = handles();
    for (let i = 0; i < 5; i += 1) {
      const slow = slowPut(
        node.port,
        pathFor(0, bytes),
        bytes.length,
        bytes.slice(0, 1500),
      );
      await wait(100);
      slow.cancel();
      await slow.answer;
      await wait(100);
    }
    assert.ok(
      handles() <= before + 1,
      `${before} handles before, ${handles()} after`,
    );
  } finally {
    await node.stop();
  }
});

test("connections are capped and the time they may take is bounded", async () => {
  const node = await running([]);
  try {
    const { server, config } = node;
    assert.equal(server.headersTimeout, 10_000);
    assert.equal(server.requestTimeout, config.receive.timeoutMs + 10_000);
    const sockets = Array.from({ length: server.maxConnections + 5 }, () =>
      connect(node.port, "127.0.0.1"),
    );
    for (const socket of sockets) socket.on("error", () => {});
    await wait(300);
    const closed = sockets.filter((s) => s.destroyed || s.readableEnded).length;
    for (const socket of sockets) socket.destroy();
    assert.ok(closed >= 5, `${closed} sockets were turned away`);
  } finally {
    await node.stop();
  }
});

// --- the folder -----------------------------------------------------------------------------------------------------

test("starting empties what an earlier run left half way, and pruning never touches the waiting folder", async () => {
  const bytes = madeUp(1000, 29);
  const dataDir = tmp();
  fs.mkdirSync(join(dataDir, INCOMING));
  writeFileSync(join(dataDir, INCOMING, "leftover.part"), "half");
  const config = settings(dataDir);
  const started = await startReceiver({
    config,
    read: fakeChain([{ deal: dealFor(bytes), seats: [FREE, FREE] }]).read,
    now: () => 0,
    report: () => {},
  });
  try {
    assert.deepEqual(incomingOf(dataDir), []);
    writeFileSync(join(dataDir, INCOMING, "arriving.part"), "x");
    await pruneFiles(dataDir, new Set());
    assert.deepEqual(incomingOf(dataDir), ["arriving.part"]);
  } finally {
    started.server.close();
    started.server.closeAllConnections();
  }
});

// --- the program itself ---------------------------------------------------------------------------------------------

const PROGRAM = join(import.meta.dirname, "storage-node.mjs");
const LOCKS = mkdtempSync(join(tmpdir(), "storage-receive-locks-"));

function runProgram(args, { ms = 15_000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ["--experimental-strip-types", "--no-warnings", PROGRAM, ...args],
      {
        env: {
          PATH: process.env.PATH,
          STORAGE_NODE_LOCK_DIR: LOCKS,
          STORAGE_NODE_KEY: KEY,
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (c) => {
      stdout += c;
    });
    child.stderr.on("data", (c) => {
      stderr += c;
    });
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`no exit within ${ms} ms:\n${stdout}\n${stderr}`));
    }, ms);
    child.on("exit", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

test("the program says what it accepts, and a port already taken stops it with 2", async () => {
  const help = await runProgram(["--help"]);
  assert.equal(help.code, 0);
  assert.match(help.stdout, /--receive-listen/);
  assert.match(help.stdout, /--receive-url/);
  const taken = createServer();
  await new Promise((resolve) => taken.listen(0, "127.0.0.1", resolve));
  try {
    const got = await runProgram([
      "--rpc",
      "http://127.0.0.1:1",
      "--network",
      NETWORK,
      "--media",
      "http://media.test",
      "--data-dir",
      tmp(),
      "--receive-listen",
      String(taken.address().port),
    ]);
    assert.equal(got.code, 2);
    assert.match(got.stderr, /cannot receive files at 127.0.0.1:/);
    assert.ok(!got.stdout.includes(KEY) && !got.stderr.includes(KEY));
  } finally {
    taken.close();
  }
});

test("a running node says where it accepts files, even while its chain cannot be reached", async () => {
  const got = await runProgram([
    "--rpc",
    "http://127.0.0.1:1",
    "--network",
    NETWORK,
    "--media",
    "http://media.test",
    "--data-dir",
    tmp(),
    "--receive-listen",
    "0",
    "--max-failures",
    "1",
    "--first-backoff-ms",
    "1",
  ]);
  assert.equal(got.code, 3);
  assert.match(
    got.stdout,
    /operator receive: accepting files at 127.0.0.1:\d+, at most 1073741824 bytes each/,
  );
});
