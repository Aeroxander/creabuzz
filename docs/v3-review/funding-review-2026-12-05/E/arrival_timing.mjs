// Outside money arrives over one time unit (7 days). A joiner pays for arriving money at face, but a leaver is paid
// on the pot only. Two timing cases with a seed of $50,000 and a $50,000 outside payment (2% fee on joins, none on payments):
//  T1: a $100,000 joiner backs during the arrival window and takes out at once (what BackSheet's "Taking out right now" shows).
//  T2: a $100,000 holder backs BEFORE the payment is announced, then takes out after it has arrived (insider timing).
// Exact integer model: pot_model.mjs. Node, no dependencies.
import { newProject, join, leave, cash, dollars } from "./pot_model.mjs";
const D = (x) => BigInt(Math.round(x * 1e6));
const TEAM = 10_000_000n * 10n ** 18n;

// T1
{
  const p = newProject(200n, TEAM);
  join(p, "seed", D(50_000));
  p.arriving = D(50_000); // payment sent, still arriving
  const n = join(p, "joiner", D(100_000));
  const pay = dollars(p.log[p.log.length - 1].dollars ?? 0);
  const out = leave(p, "joiner", n); // pot only, the arriving money is not paid
  console.log("T1 joiner during arrival: paid 100000, takes out now", dollars(out).toFixed(2),
    "loss", (100000 - dollars(out)).toFixed(2), "arriving left behind for stayers", dollars(p.arriving).toFixed(2));
}
// T2
{
  const p = newProject(200n, TEAM);
  join(p, "seed", D(50_000));
  const n = join(p, "trader", D(100_000));
  p.pot += D(50_000); // payment arrived (announced after the trader joined)
  const v = dollars(cash(n, p.pot, p.paidIn, p.b, p.g));
  console.log("T2 trader before announcement: paid 100000, value after arrival", v.toFixed(2), "gain", (v - 100000).toFixed(2));
  const seedV = dollars(cash(join.length ? 1n : 1n, p.pot, p.paidIn, p.b, p.g)); // placeholder, replaced below
}
// T2 control: same payment, nobody buys before it, so the trader's dollars join after it arrived (priced at face)
{
  const p = newProject(200n, TEAM);
  join(p, "seed", D(50_000));
  p.pot += D(50_000);
  const n = join(p, "trader", D(100_000));
  const v = dollars(cash(n, p.pot, p.paidIn, p.b, p.g));
  console.log("T2 control, trader joins after arrival: paid 100000, value", v.toFixed(2), "gain", (v - 100000).toFixed(2));
}
