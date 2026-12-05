// Lane C: how fast can a runner (solo, or a Pair whose second signer is a puppet) move a pot's money to the team
// through the two doors the contracts allow: the daily allowance (Treasury._settled, draw) and the task queue
// (TaskBook.announce/take/accept, the 10% in 28 days cap, the 5% per task cap, the notice of 2N + N/1400 per basis point).
// Read from: contracts/pot/src/TaskBook.sol (MAX_SHARE_BPS 500, CAP_BPS 1000, CAP_WINDOW_MULT 4, NOTICE_FLOOR_MULT 2,
// NOTICE_PER_BP_DIV 1400, DUE_MULT 2), contracts/pot/src/Treasury.sol (MAX_RATE_PPM 2000, the 7-day box cap, draw),
// contracts/pot/src/Launcher.sol (default rate 1,000 ppm per the Launcher doc comment).
// Run: node pot_drain_schedule.mjs   (no dependencies)

const DAY = 86400;
const UNIT = 7 * DAY; // real-network time unit N
const POT0 = 250_000; // dollars in the pot at the start (a $250k project; every result scales linearly in dollars)
const NOTICE_FLOOR_MULT = 2, NOTICE_PER_BP_DIV = 1400, CAP_WINDOW_MULT = 4, CAP_BPS = 1000, MAX_SHARE_BPS = 500;

// the notice a task waits out, in seconds (TaskBook.noticeFor)
function noticeSecs(bps) {
  return NOTICE_FLOOR_MULT * UNIT + Math.ceil((bps * UNIT) / NOTICE_PER_BP_DIV);
}

// The notice of the 5% cap and of a 1% task, in days
const notice = { bps500Days: noticeSecs(500) / DAY, bps100Days: noticeSecs(100) / DAY };

// One year of a runner who takes the biggest tasks the cap allows (two 5% tasks every 28 days, each announced so it can be
// taken on the first day its notice is over), and who draws the whole allowance every day. Pot in dollars, daily steps.
function runYear(ratePpm) {
  const r = ratePpm / 1e6;
  const takeDays = new Set();
  // first takes at the day the 5% notice ends; then every 28 days (the rolling cap lets two 5% takes per 28 days)
  const firstTake = Math.ceil(noticeSecs(MAX_SHARE_BPS) / DAY);
  for (let d = firstTake; d < 365; d += CAP_WINDOW_MULT * 7) takeDays.add(d);
  let pot = POT0, paidTasks = 0, paidAllowance = 0;
  const log = [];
  for (let d = 1; d <= 365; d++) {
    // the allowance: a day's share of the pot moves to the box and the runner draws it
    const a = pot * r;
    pot -= a;
    paidAllowance += a;
    if (takeDays.has(d)) {
      for (let k = 0; k < 2; k++) {
        const t = pot * (MAX_SHARE_BPS / 10000); // min(maxDollars, share of pot): the share binds
        pot -= t;
        paidTasks += t;
      }
    }
    if (d === 28 || d === 91 || d === 182 || d === 273 || d === 365) log.push({ day: d, potLeft: pot });
  }
  return { ratePpm, potLeftPct: (100 * pot) / POT0, paidTasks, paidAllowance, log };
}

console.log("Inputs: pot", POT0.toLocaleString("en-US"), "dollars; unit N = 7 days; task share cap 5%; cap 10% in 28 days");
console.log("Notice for a 5% task (days):", notice.bps500Days, "| for a 1% task (days):", notice.bps100Days);
console.log("Holders can leave for the whole notice, then the take window of one unit: a 5% task is announced at day 0,");
console.log("taken on day", Math.ceil(noticeSecs(MAX_SHARE_BPS) / DAY), "at the earliest, and is due 14 days later.");
console.log("");
for (const rate of [0, 1000, 2000]) {
  const y = runYear(rate);
  console.log(`allowance ${rate} ppm a day (${(rate / 1e4).toFixed(2)}% a day), two 5% tasks every 28 days, one year:`);
  console.log(
    `  paid to the payee of the tasks: ${Math.round(y.paidTasks).toLocaleString("en-US")} dollars;` +
      ` drawn as allowance: ${Math.round(y.paidAllowance).toLocaleString("en-US")} dollars;` +
      ` pot left: ${y.potLeftPct.toFixed(1)}% of the start`,
  );
  console.log("  pot left by day:", y.log.map((l) => `d${l.day}=${((100 * l.potLeft) / POT0).toFixed(1)}%`).join(" "));
}
// allowance alone, the rate a founder may set (Launcher: at most 2,000 ppm)
for (const rate of [1000, 2000]) {
  const r = rate / 1e6;
  const left = 100 * Math.pow(1 - r, 365);
  console.log(`allowance alone at ${rate} ppm a day: ${(100 - left).toFixed(1)}% of the pot leaves in a year (${left.toFixed(1)}% left)`);
}
// the box cap: 7 days of accrual on pot plus box, so the most the runner can draw at one time
for (const rate of [1000, 2000]) {
  console.log(`box cap at ${rate} ppm: ${((7 * rate) / 1e4).toFixed(2)}% of the pot (${Math.round((POT0 * 7 * rate) / 1e6).toLocaleString("en-US")} dollars at ${POT0.toLocaleString("en-US")})`);
}

// A holder who wants to freeze draws and new tasks (HolderPause): park a third of the backer Shares. The Shares a join
// buys are priced at about the pot per Share, so a joiner paying m (net of fee) into a pot P holds m / (P + m) of the
// Shares; a third needs m = P / 2. The fee is 2% of the gross (test settings). The holder can unpark at any time.
for (const pot of [50_000, 250_000]) {
  const feeBps = 200;
  const net = pot / 2;
  const gross = net / (1 - feeBps / 10000);
  const fee = gross - net;
  console.log(
    `whale freeze at a ${pot.toLocaleString("en-US")}-dollar pot: join about ${Math.round(gross).toLocaleString("en-US")} dollars` +
      ` (fee ${Math.round(fee).toLocaleString("en-US")}) to hold a third of the Shares; parked for 24 hours, the team cannot draw or announce a task`,
  );
}
