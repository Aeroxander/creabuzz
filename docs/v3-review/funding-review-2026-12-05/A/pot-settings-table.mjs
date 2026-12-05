// Lane A, pass 1: the settings table. Prints every pot setting that shapes ownership or money, read from the
// contract constants (contracts/pot/src/*.sol at this commit), and the derived day-counts for a real and a test network.
// Usage: node pot-settings-table.mjs   (no dependencies)
const DAY = 86400n;
const REAL_UNIT_DAYS = 7n;
const rows = [
  ["Platform fee on a join", "Launcher.platform.feeBps (deploy FEE_BPS)", "200 bps = 2% default; ceiling MAX_FEE_BPS = 500 (5%)", "admin via Launcher.setSettings (new projects only); fixed per project at birth"],
  ["Platform fee rounding", "PotMath.fee", "rounds UP by at most 1 unit ($0.000001)", "code"],
  ["Smallest join", "Treasury.MIN_JOIN", "1e6 = $1 on the gross amount", "code"],
  ["Smallest outside payment", "Treasury.MIN_REVENUE", "$1", "code"],
  ["Largest outside payment", "Treasury.MAX_REVENUE", "1e30 units", "code"],
  ["Allowance rate", "Launcher.Terms.ratePpm (founder)", "0 to 2000 ppm a day (0.20%); default 1000 (0.10%) in app", "founder at launch; lower at once (setRate); raise: propose, wait 1 unit (applyRate)"],
  ["Allowance box cap", "Treasury._settled cap", "7 days of accrual on pot+box", "code"],
  ["Allowance accrues only inside check-in window", "Treasury.activeEnd", "last check-in + 2N", "derived"],
  ["Check-in window", "Treasury.CHECK_IN_MULT", "2 units (14 days)", "code"],
  ["Wind-down by anyone when quiet", "Treasury.WIND_MULT", "26 units (182 days) with no check-in", "code"],
  ["Team pool (Team Shares minted to Vester at birth)", "Launcher.Terms.teamPool (founder)", "0 to 100,000,000 Shares; app default 10,000,000", "founder once at launch; earlier-backer pool adds on top if bound"],
  ["Team pool ceiling (contract)", "Launcher.MAX_TEAM_POOL", "100,000,000e18", "code"],
  ["Earlier-backer reserve (deployment option)", "EarlierGrants.MAX_EARLIER_POOL", "1,000,000,000 Shares max; deploy EARLIER_TOTAL; script refuses above 100M unless EARLIER_ALLOW_LARGE=1", "deployer, once, first hour"],
  ["Vesting length", "Vester.VEST_MULT", "104 units (728 days) of ACTIVE time", "code"],
  ["Vesting cliff", "Vester.CLIFF_MULT", "13 units (91 days) of active time", "code"],
  ["Protected (earlier) grant length", "Vester.PROTECTED_LENGTH", "365 days calendar, no cliff, never forfeited", "code"],
  ["Forfeit notice", "Vester._announce -> burnAt", "1 unit before the burn", "code"],
  ["Member's own exit keeps", "Vester._announce(byMember)", "accrued (no cliff) kept; rest announced", "code"],
  ["Grants per member", "Vester.MAX_GRANTS_PER_MEMBER / MIN_GRANT", "8 ordinary, 8 protected; minimum 1 Team Share", "code"],
  ["Team take-out", "Treasury.leaveTeam", "only the part of pot above paid-in, shared over B+G", "code"],
  ["Backer take-out", "Treasury.leave", "any day, no fee, no vote; pot only (not box, not arriving)", "code"],
  ["Outside money arrival", "Treasury.addRevenue", "released evenly over 1 unit; joiners pay at face; leavers paid pot only", "code"],
  ["Task notice", "TaskBook.noticeFor", "2N + ceil(bps*N/1400): 14 days + 12h per 1%", "code"],
  ["Task take window", "TaskBook.noticeFor", "N (7 days) after notice", "code"],
  ["Task deadline after take", "TaskBook.DUE_MULT", "2N (14 days)", "code"],
  ["Task size cap", "TaskBook.MAX_SHARE_BPS / MIN_TASK", "5% of pot; minimum $1", "code"],
  ["Task cap in any 28 days", "TaskBook.CAP_BPS / CAP_WINDOW_MULT", "10% of pot in any 4N = 28 days", "code"],
  ["Tasks open at once", "TaskBook.MAX_OPEN", "8", "code"],
  ["Holder pause line", "HolderPause.LINE_DIVISOR", "one third of backer Shares parked", "deployment switch HOLDER_PAUSE (default off)"],
  ["Holder pause warning", "HolderPause unit/7", "24 hours seen unbroken", "code"],
  ["Agent daily dollar limit", "Launcher AGENT_USD", "$25 a day default", "deploy AGENT_USD; admin for new projects"],
  ["Agent daily Team limit", "Launcher.AGENT_SHARE_DIV", "pool / 1000", "code"],
  ["Time unit N (real network)", "Launcher.REAL_UNIT", "7 days; Launcher refuses anything else off a test network", "fixed"],
  ["Time unit N (test network)", "Launcher._set (unit % 168 == 0)", "any multiple of 168 s (chain 31337 or 11155111)", "admin/deployer on test networks only"],
  ["Price offset (quote only)", "PotMath.OFFSET_USD / OFFSET_SHARES", "$0.000001 and 1e14 wei; first Share about $0.01", "code"],
  ["Raise target / minimum to start", "none in code", "no target, no minimum, no failure state (only wind-down)", "n/a"],
];
console.log("Pot settings table (contracts/pot at lite-plus)");
for (const [name, where, value, who] of rows) console.log(`- ${name}\n    where: ${where}\n    value: ${value}\n    who sets/changes: ${who}`);
// derived day-counts for the two units
for (const [label, unitSecs] of [["real network N = 7 days", REAL_UNIT_DAYS * DAY], ["test network N = 168 s (smallest)", 168n], ["test network N = 1680 s (DEPLOYMENTS example)", 1680n]]) {
  const d = (k) => Number(k * unitSecs) / 86400;
  console.log(`\n${label}: checkin window ${d(2n)} days, quiet wind-down ${d(26n)} days, cliff ${d(13n)} days, vesting ${d(104n)} days, task notice for a 1% task ${Number(2n*unitSecs + (100n*unitSecs+1399n)/1400n)/86400} days, max task (5%) notice ${Number(2n*unitSecs + (500n*unitSecs+1399n)/1400n)/86400 } days`);
}
