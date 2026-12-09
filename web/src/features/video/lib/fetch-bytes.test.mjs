import assert from "node:assert/strict";
import test from "node:test";

import { makeFetchBytes } from "./fetch-bytes.ts";

const HOST = "http://server.test";
const HASH = "cd".repeat(32);
const FILE = { hash: HASH, bytes: 100 };
const DATA = Uint8Array.from({ length: 100 }, (_, i) => i);

/** A body that hands out `chunks` one at a time and notes how many were pulled and whether it was cancelled. */
function streamed(chunks, seen = { pulled: 0, cancelled: false }) {
  let i = 0;
  return new ReadableStream({
    pull(controller) {
      if (i >= chunks.length) return controller.close();
      seen.pulled += 1;
      controller.enqueue(chunks[i++]);
    },
    cancel() {
      seen.cancelled = true;
    },
  });
}

/** A fake server holding DATA: answers ranges with at most `cap` bytes, as this community's server does. */
function server({ cap = Infinity, status401 = 0, ignoreRange = false } = {}) {
  const calls = [];
  let refusals = status401;
  const fetch = async (url, init) => {
    const headers = init.headers;
    calls.push({
      url,
      range: headers.Range ?? null,
      auth: headers.Authorization,
    });
    if (refusals > 0) {
      refusals -= 1;
      return new Response("no", { status: 401 });
    }
    const match = /^bytes=(\d+)-(\d+)$/.exec(headers.Range ?? "");
    if (!match || ignoreRange) {
      return new Response(streamed([DATA]), { status: 200 });
    }
    const from = Number(match[1]);
    const to = Math.min(Number(match[2]), from + cap - 1);
    return new Response(streamed([DATA.slice(from, to + 1)]), {
      status: 206,
      headers: { "Content-Range": `bytes ${from}-${to}/${DATA.length}` },
    });
  };
  return { fetch, calls };
}

function tokens() {
  let n = 0;
  const dropped = [];
  return {
    header: async () => `Nostr token-${++n}`,
    drop: (header) => dropped.push(header),
    dropped,
  };
}

const read = (fetchBytes, over = {}) =>
  fetchBytes({
    host: HOST,
    file: FILE,
    range: null,
    limit: FILE.bytes,
    signal: new AbortController().signal,
    ...over,
  });

test("a whole file is read with a signed request at its media address", async () => {
  const s = server();
  const t = tokens();
  const bytes = await read(makeFetchBytes({ ...t, fetch: s.fetch }));
  assert.deepEqual(bytes, DATA);
  assert.equal(s.calls.length, 1);
  assert.equal(s.calls[0].url, `${HOST}/media/${HASH}`);
  assert.equal(s.calls[0].auth, "Nostr token-1");
  assert.equal(s.calls[0].range, null);
});

test("a range the server answers short is asked for again from where it stopped", async () => {
  const s = server({ cap: 16 });
  const t = tokens();
  const bytes = await read(makeFetchBytes({ ...t, fetch: s.fetch }), {
    range: { from: 10, to: 59 },
    limit: 50,
  });
  assert.deepEqual(bytes, DATA.slice(10, 60));
  assert.deepEqual(
    s.calls.map((c) => c.range),
    ["bytes=10-59", "bytes=26-59", "bytes=42-59", "bytes=58-59"],
  );
});

test("a refused signature is replaced once, and a second refusal ends the read", async () => {
  const once = server({ status401: 1 });
  const t1 = tokens();
  const bytes = await read(makeFetchBytes({ ...t1, fetch: once.fetch }));
  assert.deepEqual(bytes, DATA);
  assert.deepEqual(t1.dropped, ["Nostr token-1"]);
  assert.deepEqual(
    once.calls.map((c) => c.auth),
    ["Nostr token-1", "Nostr token-2"],
  );

  const always = server({ status401: 99 });
  const t2 = tokens();
  await assert.rejects(
    read(makeFetchBytes({ ...t2, fetch: always.fetch })),
    /answered 401/,
  );
  assert.equal(always.calls.length, 2, "asked exactly twice, never more");
});

test("reading stops the moment more than the limit arrives", async () => {
  const seen = { pulled: 0, cancelled: false };
  const big = Array.from({ length: 10 }, () => new Uint8Array(40));
  const t = tokens();
  const fetchBytes = makeFetchBytes({
    ...t,
    fetch: async () => new Response(streamed(big, seen), { status: 200 }),
  });
  await assert.rejects(read(fetchBytes, { limit: 100 }), /more than the part/);
  assert.equal(seen.pulled <= 4, true, `pulled ${seen.pulled} chunks`);
  assert.equal(seen.cancelled, true);
});

test("a whole-file answer to a range is refused unless it is exactly the part", async () => {
  const s = server({ ignoreRange: true });
  const t = tokens();
  const fetchBytes = makeFetchBytes({ ...t, fetch: s.fetch });
  await assert.rejects(
    read(fetchBytes, { range: { from: 10, to: 19 }, limit: 10 }),
    /whole file/,
  );
  // From the first byte, but shorter than the file: still not the part.
  await assert.rejects(
    read(fetchBytes, { range: { from: 0, to: 9 }, limit: 10 }),
    /more than the part|whole file/,
  );
  // The whole file, asked for as a range: exactly the part.
  assert.deepEqual(
    await read(fetchBytes, { range: { from: 0, to: 99 }, limit: 100 }),
    DATA,
  );
});

test("a 206 for another part of the file, or an error answer, is refused", async () => {
  const t = tokens();
  const wrongPlace = makeFetchBytes({
    ...t,
    fetch: async () =>
      new Response(streamed([DATA.slice(0, 10)]), {
        status: 206,
        headers: { "Content-Range": "bytes 0-9/100" },
      }),
  });
  await assert.rejects(
    read(wrongPlace, { range: { from: 50, to: 59 }, limit: 10 }),
    /another part/,
  );
  const missing = makeFetchBytes({
    ...t,
    fetch: async () => new Response("gone", { status: 404 }),
  });
  await assert.rejects(read(missing), /answered 404/);
  const empty = makeFetchBytes({
    ...t,
    fetch: async () =>
      new Response(streamed([]), {
        status: 206,
        headers: { "Content-Range": "bytes 0-0/100" },
      }),
  });
  await assert.rejects(
    read(empty, { range: { from: 0, to: 9 }, limit: 10 }),
    /sent nothing/,
  );
});

test("a read called off part way stops reading", async () => {
  const controller = new AbortController();
  const seen = { pulled: 0, cancelled: false };
  let i = 0;
  const body = new ReadableStream({
    async pull(c) {
      seen.pulled += 1;
      if (i++ === 1) controller.abort();
      c.enqueue(new Uint8Array(10));
      await new Promise((resolve) => setTimeout(resolve, 5));
    },
    cancel() {
      seen.cancelled = true;
    },
  });
  const t = tokens();
  const fetchBytes = makeFetchBytes({
    ...t,
    fetch: async () => new Response(body, { status: 200 }),
  });
  await assert.rejects(
    read(fetchBytes, { signal: controller.signal, limit: 1000 }),
    (error) => error.name === "AbortError",
  );
  assert.equal(seen.cancelled, true);
  assert.equal(seen.pulled <= 3, true, `pulled ${seen.pulled} chunks`);
});
