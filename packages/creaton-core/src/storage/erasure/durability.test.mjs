// The durability model: checked against closed forms, against a separate integration of the same chain, and for the
// properties any sensible model has; and its refusals.
// Run with: node --experimental-strip-types --test src/storage/erasure/durability.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import {
  cheapestGroup,
  copiesLoss,
  costMultiple,
  groupLoss,
  lossProbability,
  MAX_REPAIR_DAYS,
  MIN_REPAIR_DAYS,
  MIN_TARGET,
  nines,
  repairReadMultiple,
  sharedHitLoss,
} from "./durability.ts";
import { between, rng } from "./erasure-testing.mjs";

const near = (got, want, tolerance, what = "") =>
  assert.ok(
    Math.abs(got - want) <= tolerance * Math.abs(want),
    `${what} got ${got}, want ${want} (within ${tolerance} of itself)`,
  );

// A different way to the same number: the chain's equations stepped forward with fourth-order Runge-Kutta. Slow, so
// only for small chains.
function integrated(n, tolerate, p, repairDays, years = 1) {
  const lambda = -Math.log(1 - p);
  const mu = Number.isFinite(repairDays) ? 365 / repairDays : 0;
  const size = tolerate + 2;
  const rates = (v) => {
    const d = new Array(size).fill(0);
    for (let j = 0; j <= tolerate; j++) {
      const up = (n - j) * lambda * v[j];
      d[j] -= up;
      d[j + 1] += up;
      if (j > 0) {
        const down = j * mu * v[j];
        d[j] -= down;
        d[j - 1] += down;
      }
    }
    return d;
  };
  const add = (a, b, f) => a.map((x, i) => x + f * b[i]);
  let v = new Array(size).fill(0);
  v[0] = 1;
  const steps = 20_000;
  const h = years / steps;
  for (let s = 0; s < steps; s++) {
    const k1 = rates(v);
    const k2 = rates(add(v, k1, h / 2));
    const k3 = rates(add(v, k2, h / 2));
    const k4 = rates(add(v, k3, h));
    v = v.map((x, i) => x + (h / 6) * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]));
  }
  return v[size - 1];
}

function choose(n, r) {
  let out = 1;
  for (let i = 1; i <= r; i++) out = (out * (n - r + i)) / i;
  return out;
}

test("no spare piece: the file is lost when any piece is, 1 - (1 - p)^n, exactly", () => {
  for (const p of [1e-6, 0.001, 0.02, 0.1, 0.5, 0.9]) {
    for (const n of [1, 2, 3, 10, 40]) {
      for (const repairDays of [1, 30, Number.POSITIVE_INFINITY]) {
        const want = -Math.expm1(n * Math.log1p(-p));
        near(
          lossProbability(n, 0, { lossRate: p, repairDays }),
          want,
          1e-9,
          `p=${p} n=${n}`,
        );
      }
    }
  }
});

test("with no repair at all the loss is the binomial tail, to many digits", () => {
  for (const p of [0.001, 0.02, 0.1, 0.3]) {
    for (const [n, tolerate] of [
      [2, 1],
      [3, 2],
      [6, 3],
      [15, 5],
      [30, 10],
    ]) {
      let want = 0;
      for (let j = tolerate + 1; j <= n; j++)
        want += choose(n, j) * p ** j * (1 - p) ** (n - j);
      near(
        lossProbability(n, tolerate, {
          lossRate: p,
          repairDays: Number.POSITIVE_INFINITY,
        }),
        want,
        1e-8,
        `p=${p} n=${n} t=${tolerate}`,
      );
    }
  }
});

test("with repair, agrees with a separate integration of the same chain", () => {
  for (const [n, tolerate, p, days] of [
    [2, 1, 0.1, 7],
    [3, 2, 0.2, 30],
    [5, 2, 0.3, 14],
    [6, 3, 0.5, 90],
    [8, 4, 0.2, 3],
    [4, 1, 0.05, 365],
  ]) {
    near(
      lossProbability(n, tolerate, { lossRate: p, repairDays: days }),
      integrated(n, tolerate, p, days),
      1e-6,
      `n=${n} t=${tolerate} p=${p} ${days}d`,
    );
  }
  near(
    lossProbability(5, 2, { lossRate: 0.3, repairDays: 14, years: 3 }),
    integrated(5, 2, 0.3, 14, 3),
    1e-6,
    "three years",
  );
  near(
    lossProbability(5, 2, { lossRate: 0.3, repairDays: 14, years: 0.25 }),
    integrated(5, 2, 0.3, 14, 0.25),
    1e-6,
    "a quarter",
  );
});

test("two copies with repair: matches the two-copy closed form for small loss rates", () => {
  // Loss needs both gone at once: about 2 * lambda * (lambda * r) per year when repair is fast.
  const p = 0.01;
  const r = 7 / 365;
  const lambda = -Math.log(1 - p);
  near(
    copiesLoss(2, { lossRate: p, repairDays: 7 }),
    2 * lambda * lambda * r,
    0.05,
  );
});

test("a copy is a group with k = 1, and the numbers agree", () => {
  const model = { lossRate: 0.1, repairDays: 7 };
  for (let c = 1; c <= 6; c++)
    assert.equal(copiesLoss(c, model), groupLoss(1, c - 1, model));
  assert.equal(copiesLoss(1, model), lossProbability(1, 0, model));
});

test("seeded property: more parity, a lower loss rate, quicker repair or a shorter wait never make a file less safe", () => {
  const rand = rng(60);
  for (let round = 0; round < 60; round++) {
    const k = between(rand, 1, 12);
    const m = between(rand, 0, 8);
    const model = {
      lossRate: 0.01 + rand() * 0.4,
      repairDays: 1 + rand() * 60,
      years: 1,
    };
    const base = groupLoss(k, m, model);
    assert.ok(base >= 0 && base <= 1);
    assert.ok(groupLoss(k, m + 1, model) <= base, "one more parity piece");
    assert.ok(
      groupLoss(k, m, { ...model, lossRate: model.lossRate * 0.5 }) <= base,
      "a lower loss rate",
    );
    assert.ok(
      groupLoss(k, m, { ...model, repairDays: model.repairDays * 0.5 }) <=
        base * (1 + 1e-12),
      "quicker repair",
    );
    assert.ok(
      groupLoss(k, m, { ...model, years: 0.5 }) <= base,
      "a shorter wait",
    );
    assert.ok(groupLoss(k, m, { ...model, years: 2 }) >= base, "a longer wait");
    assert.ok(
      groupLoss(k, m, { ...model, repairDays: Number.POSITIVE_INFINITY }) >=
        base,
      "no repair is worst",
    );
    if (k > 1)
      assert.ok(
        groupLoss(k - 1, m, model) <= base,
        "fewer data pieces for the same parity",
      );
  }
});

test("the claim the design rests on: about 1.5x cost is safer than 3 copies at the same repair speed", () => {
  for (const p of [0.02, 0.05, 0.1, 0.2]) {
    const model = { lossRate: p, repairDays: 7 };
    assert.ok(groupLoss(10, 5, model) < copiesLoss(3, model), `p=${p}`);
    assert.equal(costMultiple(10, 5), 1.5);
    assert.equal(costMultiple(1, 2), 3);
    const choice = cheapestGroup({ ...model, target: copiesLoss(3, model) });
    assert.ok(choice.cost < 1.5, `p=${p} cost ${choice.cost}`);
    assert.ok(choice.loss <= copiesLoss(3, model));
  }
});

test("cost multiple, repair reads and nines", () => {
  assert.equal(costMultiple(1, 0), 1);
  assert.equal(costMultiple(4, 2), 1.5);
  assert.equal(costMultiple(10, 5), 1.5);
  assert.equal(costMultiple(1, 2), 3);
  assert.equal(repairReadMultiple(1), 1);
  assert.equal(repairReadMultiple(10), 10);
  assert.equal(nines(1e-9), 9);
  assert.equal(nines(1), 0);
  assert.equal(nines(0), Number.POSITIVE_INFINITY);
  assert.throws(() => nines(-0.1), RangeError);
  assert.throws(() => nines(1.1), RangeError);
  assert.throws(() => nines(Number.NaN), RangeError);
});

test("cheapestGroup: meets the target, and nothing cheaper does (checked by trying every shape)", () => {
  const rand = rng(61);
  for (let round = 0; round < 12; round++) {
    const model = {
      lossRate: 0.02 + rand() * 0.3,
      repairDays: 2 + rand() * 40,
    };
    const maxPieces = between(rand, 3, 12);
    const target = 10 ** -(2 + rand() * 6);
    const choice = cheapestGroup({ ...model, target, maxPieces });
    let best = null;
    for (let k = 1; k <= maxPieces; k++) {
      for (let m = 0; k + m <= maxPieces; m++) {
        if (groupLoss(k, m, model) > target) continue;
        const better =
          best === null ||
          (k + m) * best.k < (best.k + best.m) * k ||
          ((k + m) * best.k === (best.k + best.m) * k &&
            (k + m < best.k + best.m ||
              (k + m === best.k + best.m && k < best.k)));
        if (better) best = { k, m };
      }
    }
    if (best === null) {
      assert.equal(choice, null);
    } else {
      assert.deepEqual(
        { k: choice.k, m: choice.m },
        best,
        `${JSON.stringify(model)} target ${target} max ${maxPieces}`,
      );
      assert.ok(choice.loss <= target);
      assert.equal(choice.cost, (choice.k + choice.m) / choice.k);
    }
  }
});

test("cheapestGroup: an easy target is one piece; an impossible one is null", () => {
  assert.deepEqual(
    cheapestGroup({ lossRate: 0.1, repairDays: 7, target: 0.5 }),
    {
      k: 1,
      m: 0,
      cost: 1,
      loss: groupLoss(1, 0, { lossRate: 0.1, repairDays: 7 }),
    },
  );
  assert.equal(
    cheapestGroup({
      lossRate: 0.9,
      repairDays: Number.POSITIVE_INFINITY,
      target: 1e-12,
      maxPieces: 4,
    }),
    null,
  );
});

test("cheapestGroup: a longer horizon is honoured, so a group safe for a year is not offered for ten", () => {
  const base = { lossRate: 0.1, repairDays: 7, target: 1e-9 };
  const one = cheapestGroup(base);
  const ten = cheapestGroup({ ...base, years: 10 });
  assert.ok(one !== null && ten !== null);
  assert.ok(ten.cost > one.cost, `${ten.cost} against ${one.cost}`);
  assert.notDeepEqual([ten.k, ten.m], [one.k, one.m]);
  assert.equal(ten.loss, groupLoss(ten.k, ten.m, { ...base, years: 10 }));
  assert.ok(ten.loss <= base.target);
  // The one-year answer is not good enough over ten years.
  assert.ok(groupLoss(one.k, one.m, { ...base, years: 10 }) > base.target);
});

test("cheapestGroup: the work stays bounded for the biggest search with a quick repair", () => {
  const started = Date.now();
  const choice = cheapestGroup({
    lossRate: 0.1,
    repairDays: 3,
    target: 1e-9,
    maxPieces: 64,
  });
  assert.ok(
    choice !== null && choice.k + choice.m <= 64 && choice.loss <= 1e-9,
  );
  assert.ok(Date.now() - started < 20_000);
});

test("the largest group (255 pieces) is worked out, and a rate too fast for the size is refused", () => {
  const model = { lossRate: 0.05, repairDays: 30 };
  const loss = groupLoss(100, 155, model);
  assert.ok(loss >= 0 && loss < 1e-100);
  // Just over the limit is refused, and well under it is worked out.
  const quick = { lossRate: 0.5, repairDays: MIN_REPAIR_DAYS };
  assert.throws(() => groupLoss(1, 100, quick), /too much/);
  const loss50 = groupLoss(1, 50, quick);
  assert.ok(loss50 >= 0 && loss50 < 1);
});

test("nonsense is refused, not turned into a number", () => {
  const ok = { lossRate: 0.1, repairDays: 7 };
  for (const lossRate of [
    0,
    1,
    -0.1,
    1.5,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    "0.1",
    null,
    undefined,
  ]) {
    assert.throws(
      () => groupLoss(4, 2, { ...ok, lossRate }),
      /yearly loss rate/,
      String(lossRate),
    );
  }
  for (const repairDays of [
    0,
    -1,
    MIN_REPAIR_DAYS / 2,
    MAX_REPAIR_DAYS + 1,
    Number.NaN,
    Number.NEGATIVE_INFINITY,
    "7",
    undefined,
  ]) {
    assert.throws(
      () => groupLoss(4, 2, { ...ok, repairDays }),
      RangeError,
      String(repairDays),
    );
  }
  for (const years of [0, -1, 101, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(
      () => groupLoss(4, 2, { ...ok, years }),
      RangeError,
      String(years),
    );
  }
  assert.doesNotThrow(() =>
    groupLoss(4, 2, { ...ok, repairDays: MIN_REPAIR_DAYS }),
  );
  assert.doesNotThrow(() =>
    groupLoss(4, 2, { ...ok, repairDays: MAX_REPAIR_DAYS }),
  );
  assert.doesNotThrow(() =>
    groupLoss(4, 2, { ...ok, repairDays: Number.POSITIVE_INFINITY }),
  );
  for (const [pieces, tolerate] of [
    [0, 0],
    [3, 3],
    [3, -1],
    [2.5, 1],
    [256, 10],
    [300, 1],
    [3, 1.5],
  ]) {
    assert.throws(
      () => lossProbability(pieces, tolerate, ok),
      Error,
      `${pieces}, ${tolerate}`,
    );
  }
  assert.throws(() => groupLoss(0, 1, ok));
  assert.throws(() => groupLoss(250, 6, ok));
  assert.throws(() => costMultiple(0, 1));
  assert.throws(() => copiesLoss(0, ok));
  for (const target of [0, MIN_TARGET / 10, -1, 1, 2, Number.NaN]) {
    assert.throws(
      () => cheapestGroup({ ...ok, target }),
      RangeError,
      String(target),
    );
  }
  for (const maxPieces of [0, 65, 2.5, Number.NaN]) {
    assert.throws(
      () => cheapestGroup({ ...ok, target: 1e-6, maxPieces }),
      RangeError,
      String(maxPieces),
    );
  }
  assert.throws(
    () => cheapestGroup({ ...ok, lossRate: 2, target: 1e-6 }),
    RangeError,
  );
});

test("sharedHitLoss: a binomial tail, checked against hand values and an exact sum", () => {
  // 3 copies are lost only when all 3 go.
  for (const f of [0.1, 0.2, 0.5])
    near(sharedHitLoss(1, 2, f), f ** 3, 1e-12, `3 copies at ${f}`);
  // 4 data + 2 spare: lost when 3 or more of 6 go (hand-worked at f = 0.5: 42 of 64).
  near(sharedHitLoss(4, 2, 0.5), 42 / 64, 1e-12);
  assert.equal(sharedHitLoss(3, 0, 0), 0);
  assert.equal(sharedHitLoss(3, 0, 1), 1);
  assert.equal(sharedHitLoss(3, 2, 1), 1);
  assert.equal(sharedHitLoss(3, 2, 0), 0);
  // Against a direct sum with exact small integers, over many shapes.
  const rand = rng(40);
  for (let round = 0; round < 60; round++) {
    const k = between(rand, 1, 12);
    const m = between(rand, 0, 8);
    const f = between(rand, 1, 99) / 100;
    const n = k + m;
    let direct = 0;
    for (let j = m + 1; j <= n; j++) {
      let c = 1;
      for (let i = 1; i <= j; i++) c = (c * (n - j + i)) / i;
      direct += c * f ** j * (1 - f) ** (n - j);
    }
    near(sharedHitLoss(k, m, f), direct, 1e-9, `k=${k} m=${m} f=${f}`);
  }
  // The point of it: under a shared hit, wider groups with few spares lose more than copies do.
  assert.ok(sharedHitLoss(10, 5, 0.2) > sharedHitLoss(1, 2, 0.2));
  assert.ok(sharedHitLoss(28, 4, 0.2) > sharedHitLoss(10, 5, 0.2));
  // Refusals.
  for (const bad of [-0.1, 1.1, Number.NaN]) {
    assert.throws(() => sharedHitLoss(3, 2, bad), RangeError);
  }
  assert.throws(() => sharedHitLoss(0, 2, 0.1));
  assert.throws(() => sharedHitLoss(200, 100, 0.1));
});
