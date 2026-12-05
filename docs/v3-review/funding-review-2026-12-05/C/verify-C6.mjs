// Replays Treasury._settled() (contracts/pot/src/Treasury.sol, lines 915-960) for the C4 scenario
// in whole dollars and days. Shows the stored box (what `box()` returns without a settle) against
// the box a draw would settle to. Run: node verify-C6.mjs
const PPM = 1_000_000;
const DAY = 1; // days as the unit of time
const UNIT = 7; // N = 7 days on a real network
const RATE = 1000; // ppm of pot a day (default 0.10%)

// join: $250,000 in, 2% fee -> pot 245,000; check-in at day 0 starts the clock
let pot = 245000;
let box = 0;
let lastSettle = 0;
let lastCheckIn = 0;
const activeEnd = () => lastCheckIn + 2 * UNIT; // door shuts 2N after the last check-in

// Settle exactly as _settled()/_settle() do: accrue to min(now, activeEnd), cap at 7 days of accrual.
function settleAt(t) {
  const end = activeEnd();
  const upto = Math.min(t, end);
  const dt = upto > lastSettle ? upto - lastSettle : 0;
  const cap = ((pot + box) * RATE * 7) / PPM;
  let toBox = 0;
  if (dt > 0) {
    toBox = (pot * RATE * dt) / (PPM * (UNIT / 7)) ;
    box += toBox;
    pot -= toBox;
  }
  if (box > cap) {
    const back = box - cap;
    box = cap;
    pot += back;
  }
  lastSettle = t;
  return { toBox, cap };
}

// Day 6: the runner's check-in settles first (the C4 test's _wait -> _checkIn).
lastSettle = 0;
settleAt(6);
lastCheckIn = 6;
const storedAt6 = box;

// Day 27 (C4: _warp(3 * UNIT) after day 6): stored box is read without settling.
const storedAt27 = box; // what t.box() returns: still the day-6 value
// A draw settles first, then pays.
settleAt(27);
const drawableAt27 = box;

console.log("pot after join (dollars)            ", 245000);
console.log("day-6 check-in settles box          ", storedAt6.toFixed(2));
console.log("stored box() read on day 27 (no settle)", storedAt27.toFixed(2));
console.log("door activeEnd (day)                 ", activeEnd());
console.log("box a draw can take on day 27        ", drawableAt27.toFixed(2));
console.log("box cap = 7 days of accrual          ", (245000 * RATE * 7 / PPM).toFixed(2));
console.log("cap at 250,000 pot (finding headline) ", (250000 * RATE * 7 / PPM).toFixed(2));
console.log("cap at 2,000 ppm on 250,000 pot      ", (250000 * 2000 * 7 / PPM).toFixed(2));
console.log("quiet span, 26N minus 2N (days)      ", (26 - 2) * UNIT);
console.log("C4 test drew (boxBefore)             ", storedAt6.toFixed(2), "-> left in box:", (drawableAt27 - storedAt6).toFixed(2));
