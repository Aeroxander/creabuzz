// The bench itself: one file that runs unchanged in Node and in the page of a headless Chromium (scripts/seal-bench-run.mjs
// serves it to both), so the two are timed with the same code.
//
// Two ways to seal one 32-byte period key to 3 key servers (2 needed), and to open one:
//   noble  the JavaScript code of packages/creaton-core/src/storage/seal-ibe.ts on @noble/curves
//   wasm   the Rust crate crates/buzz-sealed compiled to WebAssembly (scripts/seal-wasm)
// Every key sealed by one is opened by the other as well, outside the timing.

const SERVERS = 3;
const THRESHOLD = 2;

const bytes = (hex) =>
  Uint8Array.from(hex.match(/../g) ?? [], (h) => Number.parseInt(h, 16));
const join = (parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

/** Summary of times in milliseconds. Median: the middle of the sorted runs; p95: the run 95 in 100 are at or below. */
export function summarize(times) {
  const sorted = [...times].sort((a, b) => a - b);
  const n = sorted.length;
  const median =
    n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
  const p95 = sorted[Math.ceil(0.95 * n) - 1];
  const round = (x) => Math.round(x * 1000) / 1000;
  return {
    runs: n,
    min: round(sorted[0]),
    median: round(median),
    p95: round(p95),
    max: round(sorted[n - 1]),
  };
}

async function time(count, warmup, work) {
  const times = [];
  let cold = null;
  for (let i = 0; i < warmup + count; i++) {
    const start = performance.now();
    await work(i);
    const took = performance.now() - start;
    if (i === 0) cold = took;
    if (i >= warmup) times.push(took);
  }
  return { ...summarize(times), firstCall: Math.round(cold * 1000) / 1000 };
}

/**
 * Runs the bench. `noble` is the bundle of scripts/seal-bench-entry.mjs, `wasm` the wasm-bindgen module (already started) or
 * null, `vectors` is packages/creaton-core/test-fixtures/seal-vectors.json.
 */
export async function runBench({
  noble,
  wasm,
  vectors,
  runs = 30,
  warmup = 3,
}) {
  const ids = join(vectors.servers.map((s) => bytes(s.id)));
  const publicKeys = join(vectors.servers.map((s) => bytes(s.public_key)));
  const serverKeys = vectors.servers.map((s) => ({
    id: bytes(s.id),
    publicKey: bytes(s.public_key),
  }));
  const plan = bytes(vectors.plan);
  const access = bytes(vectors.access.slice(2));
  const usks = vectors.user_secret_keys.map((k) => bytes(k.usk));
  const base = {
    chainId: vectors.chain_id,
    access: vectors.access,
    plan,
    period: vectors.period,
    servers: serverKeys,
    threshold: THRESHOLD,
  };
  const fresh = () => crypto.getRandomValues(new Uint8Array(32));

  const sealNoble = async (periodKey) => {
    const sealed = await noble.sealPeriodKey({ ...base, periodKey });
    return { header: sealed.headerBase64, box: sealed.box };
  };
  const sealWasm = (periodKey) => {
    const sealed = wasm.seal_period_key(
      vectors.chain_id,
      access,
      plan,
      vectors.period,
      ids,
      publicKeys,
      THRESHOLD,
      periodKey,
    );
    const out = { header: sealed.header, box: sealed.boxed };
    sealed.free();
    return out;
  };
  // The ways to open, each from the same sealed key. A real key server opens its own share; here the shares are made from
  // the test servers' secret keys (a pairing each), so a share is made once, outside the viewer's timing.
  const sharesOf = (sealed) => {
    const header = noble.parseHeader(noble.fromBase64(sealed.header));
    return [0, 1].map((i) => noble.shareFromUserKey(header, i, usks[i]));
  };
  const openShares = async (sealed, shares = sharesOf(sealed)) => {
    const header = noble.parseHeader(noble.fromBase64(sealed.header));
    return noble.openSealedKey(header, sealed.box, shares);
  };
  const openNoble = async (sealed) => {
    const header = noble.parseHeader(noble.fromBase64(sealed.header));
    const keys = new Map([0, 1].map((i) => [vectors.servers[i].id, usks[i]]));
    return noble.openWithUserKeys(header, sealed.box, keys);
  };
  const openWasm = (sealed) =>
    wasm.open_with_user_keys(
      sealed.header,
      sealed.box,
      join([bytes(vectors.servers[0].id), bytes(vectors.servers[1].id)]),
      join([usks[0], usks[1]]),
    );

  const result = {
    servers: SERVERS,
    threshold: THRESHOLD,
    runs,
    warmup,
    seal: {},
    open: {},
    breakdown: {},
    crossCheck: {},
    samples: {},
  };

  // Sealing: every timed run seals a fresh random key; the sealed keys are kept to be opened below.
  const kept = { noble: [], wasm: [] };
  result.seal.noble = await time(runs, warmup, async () => {
    const key = fresh();
    kept.noble.push({ key, sealed: await sealNoble(key) });
  });
  if (wasm) {
    result.seal.wasm = await time(runs, warmup, async () => {
      const key = fresh();
      kept.wasm.push({ key, sealed: sealWasm(key) });
    });
  }

  // Cross-check, outside the timing: every key sealed by either way opens by every way, to the key that went in.
  const openers = {
    shares: openShares,
    noble: openNoble,
    ...(wasm ? { wasm: async (s) => openWasm(s) } : {}),
  };
  for (const [maker, list] of Object.entries(kept)) {
    for (const [opener, open] of Object.entries(openers)) {
      let good = 0;
      for (const { key, sealed } of list) {
        const got = await open(sealed);
        if (got && same(new Uint8Array(got), key)) good++;
      }
      result.crossCheck[`sealed by ${maker}, opened by ${opener}`] =
        `${good}/${list.length}`;
    }
  }
  const sample = (list) =>
    list.slice(-4).map((k, i) => ({
      label: `run ${i}`,
      header: k.sealed.header,
      box: noble.toBase64(k.sealed.box),
      period_key: noble.toHex(k.key),
    }));
  result.samples = { noble: sample(kept.noble), wasm: sample(kept.wasm) };

  // Opening: one sealed key, opened as a viewer would. The shares route needs no pairing, so it is the same in both.
  const target = {
    header: vectors.sealed.header,
    box: noble.fromBase64(vectors.sealed.box),
  };
  const targetShares = sharesOf(target);
  result.open["shares (no pairing): parse, combine, hash, unlock"] = await time(
    runs,
    warmup,
    () => openShares(target, targetShares),
  );
  result.open["pairing, noble: 2 pairings"] = await time(runs, warmup, () =>
    openNoble(target),
  );
  if (wasm)
    result.open["pairing, wasm: 2 pairings"] = await time(
      runs,
      warmup,
      async () => openWasm(target),
    );

  // Where the sealing time goes in the JavaScript route (the same steps sealPeriodKey takes).
  const { bls12_381: bls } = noble;
  const gid = bls.G1.hashToCurve(new TextEncoder().encode("breakdown"), {
    DST: "BLS_SIG_BLS12381G1_XMD:SHA-256_SSWU_RO_NUL_",
  });
  const pk = bls.G2.Point.fromBytes(serverKeys[0].publicKey);
  const r = 0x1234567890abcdef1234567890abcdef1234567890abcdefn;
  result.breakdown["hash to curve (1x)"] = await time(runs, warmup, () =>
    bls.G1.hashToCurve(new TextEncoder().encode(`id${performance.now()}`), {
      DST: "BLS_SIG_BLS12381G1_XMD:SHA-256_SSWU_RO_NUL_",
    }),
  );
  result.breakdown["multiply a first-group point (1x)"] = await time(
    runs,
    warmup,
    () => gid.multiply(r),
  );
  result.breakdown["multiply a second-group point (1x)"] = await time(
    runs,
    warmup,
    () => bls.G2.Point.BASE.multiply(r),
  );
  result.breakdown["decode and check a server key (1x)"] = await time(
    runs,
    warmup,
    () => {
      const point = bls.G2.Point.fromBytes(serverKeys[1].publicKey);
      point.assertValidity();
    },
  );
  result.breakdown["one pairing (1x; sealing needs 3)"] = await time(
    runs,
    warmup,
    () => bls.pairing(gid, pk),
  );
  return result;
}
