// Exact integer replica of contracts/pot/src/PotMath.sol and the join/leave/addRevenue
// paths of contracts/pot/src/Treasury.sol (no arriving-money release timing beyond what the caller models).
// Node, no dependencies. Units: dollars 6 decimals (BigInt micro-dollars), Shares 18 decimals.
export const PPM = 1000000n;
export const BPS = 10000n;
export const OFFSET_USD = 1n;
export const OFFSET_SHARES = 10n ** 14n;

export const mulDiv = (a, b, c) => (a * b) / c;
export const mulDivUp = (a, b, c) => (a * b + c - 1n) / c;

export const fee = (a, feeBps) => (a * feeBps + BPS - 1n) / BPS;

export function quote(pot, arriving, paidIn, b, ge) {
  const x = pot + arriving + OFFSET_USD;
  const aq = paidIn + OFFSET_USD;
  const bq = b + OFFSET_SHARES;
  const mn = x < aq ? x : aq;
  const sur = x - mn;
  return { num: mn * (bq + ge) + sur * bq, den: bq * (bq + ge) };
}

export function credit(m, n, paidIn, b, pot, arriving, ge) {
  const x = pot + arriving + OFFSET_USD;
  const aq = paidIn + OFFSET_USD;
  const sur = x > aq ? x - aq : 0n;
  const slice = mulDivUp(n, sur, b + OFFSET_SHARES + ge);
  let c = slice >= m ? 0n : m - slice;
  if (b !== 0n) {
    const cap = mulDiv(n, paidIn, b);
    if (cap < c) c = cap;
  }
  return c;
}

export function cash(n, pot, paidIn, b, g) {
  const a1 = pot < paidIn ? pot : paidIn;
  const s = pot - a1;
  return mulDiv(n, a1, b) + mulDiv(n, s, b + g);
}

export function teamCash(n, pot, paidIn, b, g) {
  const s = pot > paidIn ? pot - paidIn : 0n;
  return mulDiv(n, s, b + g);
}

// A project state. `arriving` is outside money counted at face in joins but not paid to leavers.
export function newProject(feeBps, teamShares) {
  return { feeBps, pot: 0n, arriving: 0n, paidIn: 0n, b: 0n, g: teamShares, feesOwed: 0n, log: [] };
}

export function join(p, who, amount) {
  const f = fee(amount, p.feeBps);
  const m = amount - f;
  const { num, den } = quote(p.pot, p.arriving, p.paidIn, p.b, p.g);
  const n = mulDiv(m, den, num);
  if (m === 0n || n === 0n) throw new Error("ZeroMint");
  const c = credit(m, n, p.paidIn, p.b, p.pot, p.arriving, p.g);
  p.feesOwed += f;
  p.pot += m;
  p.paidIn += c;
  p.b += n;
  p.log.push({ act: "join", who, dollars: amount, shares: n });
  return n;
}

export function leave(p, who, n) {
  const c = cash(n, p.pot, p.paidIn, p.b, p.g);
  p.paidIn -= mulDiv(p.paidIn, n, p.b);
  p.pot -= c;
  p.b -= n;
  p.log.push({ act: "leave", who, cash: c });
  return c;
}

export function leaveTeam(p, who, n) {
  const c = teamCash(n, p.pot, p.paidIn, p.b, p.g);
  p.pot -= c;
  p.g -= n;
  p.log.push({ act: "leaveTeam", who, cash: c });
  return c;
}

export const dollars = (micro) => Number(micro) / 1e6;
export const shares = (wei) => Number(wei) / 1e18;
