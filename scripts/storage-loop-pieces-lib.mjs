// The reading side of scripts/storage-loop-pieces.mjs, kept apart so it can be tested without a chain: how one piece is
// fetched from one operator (bounded in size and in time, never trusted), and how a piece is found across the operators
// that hold it. The operators' read endpoint here is the stand-in the loop runs (a small HTTP server over each operator's
// data folder, GET /media/<sha256>); real operators do not serve reads yet (STORAGE-ERASURE.md, "Built").

/**
 * Fetch `/media/<hash>` from an operator's read endpoint at `baseUrl`: the bytes, or null when it answers 404 (it does
 * not hold the file). At most `maxBytes` are read: a longer file is refused from its declared length, or cut off as soon
 * as it runs over, so a lying operator cannot make the reader hold more than a piece. Whatever way this ends (the bytes,
 * null, an error) the request is aborted, so no connection is left open behind it. Throws when the operator cannot be
 * reached, answers anything else, or `signal` is aborted.
 */
export async function fetchFromOperator(
  baseUrl,
  hash,
  { maxBytes, signal, fetchImpl = globalThis.fetch },
) {
  if (!/^[0-9a-f]{64}$/.test(hash))
    throw new Error("a file's name is 64 lowercase hex characters");
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1)
    throw new Error("maxBytes is a whole number above zero");
  const stop = new AbortController();
  const relay = () => stop.abort();
  signal?.addEventListener("abort", relay, { once: true });
  if (signal?.aborted) stop.abort();
  try {
    const res = await fetchImpl(`${baseUrl}/media/${hash}`, {
      signal: stop.signal,
    });
    if (res.status === 404) return null;
    if (res.status !== 200 || !res.body) {
      throw new Error(`the operator answered ${res.status}`);
    }
    const declared = Number(res.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new Error(
        `the operator would send ${declared} bytes and a piece is ${maxBytes}`,
      );
    }
    const chunks = [];
    let total = 0;
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        throw new Error(
          `the operator sent more than the ${maxBytes} bytes of a piece`,
        );
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(total);
    let at = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, at);
      at += chunk.byteLength;
    }
    return bytes;
  } finally {
    signal?.removeEventListener("abort", relay);
    stop.abort();
  }
}

/**
 * The fetch function core's `readFromPieces` and `auditPieces` take, over operators:
 *   `holdersOf(index)`  the operators (addresses) that hold, or held, piece `index`, newest deal first;
 *   `urlOf(address)`    where that operator answers reads, or null when it is not running;
 *   `hashOf(index)`     the piece's file name (sha256, no 0x);
 *   `accept(index, bytes)`  whether bytes are the piece (core's `pieceFits` over the record). An operator whose answer is
 *                       not accepted is passed over for the next holder; what is finally returned is checked again by
 *                       the reader, which trusts nothing.
 * Gives the first accepted answer. When any holder failed to answer (not running, an error, too slow) it throws, so the
 * reader records the piece as unreachable and not as absent: a holder that could not be asked may well have the piece, so
 * even one that said no, or gave wrong bytes, does not settle it. Only when every holder answered is the result final:
 * wrong bytes are handed over for the reader to set aside by name, and null means no holder has the piece (or there are
 * none).
 */
export function pieceFetcher({ holdersOf, urlOf, hashOf, accept, fetchImpl }) {
  return async (index, { signal, maxBytes }) => {
    let failure = null;
    let lie = null;
    for (const holder of await holdersOf(index)) {
      const url = urlOf(holder);
      if (url === null) {
        failure = new Error(`operator ${holder} is not answering`);
        continue;
      }
      try {
        const bytes = await fetchFromOperator(url, hashOf(index), {
          maxBytes,
          signal,
          fetchImpl,
        });
        if (bytes === null) continue;
        if (accept(index, bytes)) return bytes;
        lie = bytes;
      } catch (error) {
        if (signal.aborted) throw error;
        failure = error;
      }
    }
    if (failure !== null) throw failure;
    // every holder answered, and each that gave bytes gave the wrong ones: hand one over so the reader sets it aside by name
    return lie;
  };
}

/** Anvil's accounts: the run uses account 10 for the payer and 11 and up for the operators (storage-loop.sh makes 48). */
export const PIECES_FIRST_OPERATOR_ACCOUNT = 11;

/**
 * What the pieces run needs, checked before anything is sent: whole numbers k >= 1 and m >= 1, `k + 2m` operators (k + m
 * for the pieces and m for the repairs), each on an anvil account of its own from `PIECES_FIRST_OPERATOR_ACCOUNT` up, and
 * exactly that many `op-<n>` key files (a leftover or extra one is not picked up). Gives the number of operators; throws
 * an Error saying what is wrong and what to lower.
 */
export function checkPiecesRun({ k, m, accounts, keyNames }) {
  if (!Number.isInteger(k) || !Number.isInteger(m) || k < 1 || m < 1)
    throw new Error("PIECES_K and PIECES_M are whole numbers above zero");
  const operators = k + 2 * m;
  const needed = operators + PIECES_FIRST_OPERATOR_ACCOUNT;
  if (accounts < needed)
    throw new Error(
      `${k} + 2 x ${m} = ${operators} operators need ${needed} anvil accounts (10 is the payer, operators from ${PIECES_FIRST_OPERATOR_ACCOUNT}) and only ${accounts} exist; lower PIECES_K or PIECES_M`,
    );
  const want = Array.from({ length: operators }, (_, j) => `op-${j}`);
  const have = keyNames.filter((name) => /^op-\d+$/.test(name));
  const extra = have.filter((name) => !want.includes(name));
  const lacking = want.filter((name) => !have.includes(name));
  if (extra.length > 0 || lacking.length > 0)
    throw new Error(
      `${operators} operator key files op-0 to op-${operators - 1} are needed: ${lacking.length > 0 ? `missing ${lacking.join(", ")}` : ""}${lacking.length > 0 && extra.length > 0 ? "; " : ""}${extra.length > 0 ? `not part of this run: ${extra.join(", ")}` : ""}`,
    );
  return operators;
}
