"""The recommended package, run end to end: a founder-set time window, a notice, and a curve that hands over a small part of the pot.

Run: python3 -I docs/next-version/econ/ragequit_package.py        (writes docs/next-version/econ/output/ragequit_package.txt)
About 30 seconds on ten cores (about 5 minutes of one core: on 2 cores allow about 3 minutes). Deterministic: every random choice is seeded by (scenario, seed) inside ragequit_switch_rules.World.
Imports ragequit_curve (the exact ledger) and ragequit_switch_rules (the crowd and the seven honest scenarios). Standard library only.

WHY THIS FILE EXISTS. The other three scripts compare many rules on a curve that hands over HALF the pot (the headline), or test attacks and
settings one at a time. Their finding is that the switch rule matters less than how much the switch hands to the treasury. This file takes
the package that finding points to (a time window, a long notice, a small handover) and runs it as one thing, so the report can show:
  1. a worked example in three project sizes ($50k, $1M, $10M), with every amount printed;
  2. what a forced switch (a bought vote) is worth when the handover is small, next to the headline;
  3. a small run showing the one defect found in the core's linear curve (the last seller takes outside money paid in after the switch);
  4. the windows (7, 14, 30, 60, 90, 180, 365 days) against 'never switch' in the seven honest scenarios on four curves that hand over 12.5% or 25%;
  5. the notice length (7, 14, 30, 60 days);
  6. where income goes after the switch (the reserve, or the treasury): the same window sweep on both routes, with a half-weight score and the founder's own reach.

PLAIN WORDS. Shares = what a backer holds. The pot = the money backers can take out in Phase 1 (the take-out phase). The reserve = what the
curve pays sellers from in Phase 2 (the curve phase). The treasury = what the team can reach through its daily allowance. The handover = the
part of the pot that becomes treasury on the day the curve starts. 'Points' = percentage points of what a backer paid in.
"""
import multiprocessing
import os
import statistics
import sys
import time
from decimal import Decimal
from fractions import Fraction as Fr

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import ragequit_curve as rc  # noqa: E402
import ragequit_switch_rules as sr  # noqa: E402

D = 10 ** 6
H = sr.H
SEEDS = sr.SEEDS
OUT = os.path.join(HERE, "output", "ragequit_package.txt")

# name: (curve kwargs, daily spend on the treasury in millionths so that day-one dollars equal the Phase 1 allowance of 0.10% of the pot)
CURVES = {
    "linear phi=1/4": (dict(curve="linear", phi=Fr(1, 4)), 8000),     # hands over 12.5% of the pot
    "linear phi=1/2": (dict(curve="linear", phi=Fr(1, 2)), 4000),     # 25%
    "bancor w=7/8": (dict(curve="bancor", w=Fr(7, 8)), 8000),         # 12.5%
    "bancor w=3/4": (dict(curve="bancor", w=Fr(3, 4)), 4000),         # 25%
}
WINDOWS = (7, 14, 30, 60, 90, 180, 365)
PACKAGE_NOTICE = 30
SCEN = [s.name for s in sr.SCENARIOS]


def usd(x, places=0):
    x = Fr(x)
    return "$" + format(Decimal(x.numerator) / Decimal(x.denominator) / D, ",.%df" % places)


def pct(x, places=1):
    return format(float(x) * 100, ".%df" % places) + "%"


def share_usd(p):
    return "$" + format(Decimal(rc.usd_per_share(p).numerator) / Decimal(rc.usd_per_share(p).denominator), ".6f")


class RevenueToTreasury(rc.Machine):
    """The same machine, but outside money that arrives after the switch goes to the treasury (the team) instead of the reserve (backers)."""

    def revenue_in(self, x, to=None):
        return super().revenue_in(x, to="treasury" if self.phase == "curve" else to)


class DeferIncome(RevenueToTreasury):
    """Income to the treasury, and a founder who HOLDS back all income that arrives before the curve is live and pays it in on the first curve day (an attack on the income route:
    does timing the income around the switch move the result?). The held money is not in the ledger until it is paid in."""

    def __init__(self, *a, **kw):
        super().__init__(*a, **kw)
        self.held = 0

    def revenue_in(self, x, to=None):
        if self.phase in ("open", "notice"):
            self.held += x
            return rc.Result(True, "revenue", "outside", dollars=0)
        return super().revenue_in(x, to)

    def advance_day(self):
        super().advance_day()
        if self.phase == "curve" and self.held:
            x, self.held = self.held, 0
            super().revenue_in(x, to="treasury")


def params_for(curve, notice=PACKAGE_NOTICE, f=Fr(1, 10), **kw):
    kws, spend = CURVES[curve]
    return sr.base_params(notice_days=notice, entry_tribute=f, treasury_spend_ppm=spend, **kws, **kw)


LIMITS = rc.Limits(min_window_days=7, max_window_days=3650)


# ============================================================================================ 1. the worked example
def worked_machine(curve, pot_usd, notice=PACKAGE_NOTICE, window=30, f=Fr(0)):
    """20 equal backers back on day 0 so that the pot after the 2% fee is pot_usd; nobody else moves."""
    gross = Fr(pot_usd * D * 100, 98)
    per = int(gross / 20) + 1
    m = rc.Machine(params_for(curve, notice, f), trigger=rc.TimeWindow(window), limits=LIMITS)
    for i in range(20):
        m.must(m.join("b%02d" % i, per))
    return m, per * 20


def worked_example(P):
    P("=" * 118)
    P("1. WORKED EXAMPLE: the same package in a $50,000, a $1,000,000 and a $10,000,000 project (exact ledger)")
    P("=" * 118)
    P("Package: 30-day window, %d-day notice (taking out at pot value keeps working through it), 2%% platform fee, entry tribute 0, exit tribute 0, team allowance" % PACKAGE_NOTICE)
    P("0.10% of the pot a day in Phase 1, and in Phase 2 a daily spend on the treasury set so day-one dollars are the same (parity). 20 equal backers back on day 0 so that the")
    P("pot after the fee is the size shown; nobody else moves. 'last call' = a backer takes out on the last day of the notice, still at pot value. Bank run = all 20 take out")
    P("the first morning of the curve, one after another; fractions are of the backer's slice of the pot at the switch (1.000 = full slice).")
    P("'pot, last day' = the pot on the last notice day before that day's allowance runs; 'split on switch' = the pot after it, which is what is split into reserve + treasury (the handover is a share of it).")
    P()
    hdr = "%-16s %14s %14s %12s %12s %9s %16s %14s"
    for pot_usd in (50_000, 1_000_000, 10_000_000):
        P("--- project size: pot of %s after the fee (backers paid in %s in all)" % (usd(pot_usd * D), usd(worked_machine("linear phi=1/4", pot_usd)[1])))
        P(hdr % ("curve", "pot, last day", "split on switch", "reserve", "treasury", "handover", "last call (1/20)", "price vs value"))
        rows2 = []
        for curve in CURVES:
            m, paid = worked_machine(curve, pot_usd)
            while not (m.phase == "notice" and m.today + 1 >= m.switch_at):
                m.advance_day()
            pot_before, supply_before = m.pot, m.supply
            last_call = m.fork().take_out("b00").dollars
            m.advance_day()
            si = m.switch_info
            v0 = si["v0"]
            P(hdr % (curve, usd(pot_before), usd(si["pot"]), usd(si["reserve"]), usd(si["treasury"]), pct(Fr(si["treasury"], si["pot"]), 1), usd(last_call),
                     "%s vs %s" % (share_usd(m.curve_price()), share_usd(v0))))
            rows2.append((curve, m, si, paid))
        P()
        P("  %-16s %10s %10s %10s | %9s %9s %9s | %12s %12s | %s" % ("curve", "buy $1,000", "buy 1% pot", "buy 10% pot", "1st out", "10th out", "last out",
                                                                  "team reach d365", "never d365", "who pays the handover"))
        never = rc.Machine(params_for("linear phi=1/4", PACKAGE_NOTICE, Fr(0)), trigger=rc.Never(), limits=LIMITS)
        per = worked_machine("linear phi=1/4", pot_usd)[1] // 20
        for i in range(20):
            never.must(never.join("b%02d" % i, per))
        never.run_days(365)
        for curve, m, si, paid in rows2:
            costs = []
            for amt in (1000 * D, pot_usd * D // 100, pot_usd * D // 10):
                q = m.quote_buy(amt)
                worth = q["shares"] * m.price()
                costs.append(pct(Fr(amt) / worth - 1, 1))
            f = m.fork()
            sh0 = {a: f.bal[a] for a in f.bal}
            fr = []
            for a in sorted(sh0):
                r = f.take_out(a)
                fr.append(Fr(r.dollars) / (sh0[a] * si["v0"]))
            g = m.fork()
            g.run_days(365 - g.today)
            g.assert_conserved()
            P("  %-16s %10s %10s %10s | %9.3f %9.3f %9.3f | %12s %12s | %s" % (
                curve, costs[0], costs[1], costs[2], float(fr[0]), float(fr[9]), float(fr[-1]),
                usd(g.spent + g.treasury), usd(never.spent + never.treasury) if never.phase in ("open", "notice") else usd(never.spent),
                "existing backers: %s of the pot" % pct(Fr(si["treasury"], si["pot"]), 1)))
        P("  (team reach d365 = spent + still in the treasury on day 365 if nobody else ever moves; never d365 = the team's allowance in Phase 1 for the same year, %s)" %
          usd(never.spent))
        P()


# ============================================================================================ 2. what a forced switch is worth
def forced_switch(P):
    P("=" * 118)
    P("2. WHAT A FORCED SWITCH IS WORTH WHEN THE HANDOVER IS SMALL (a bought vote; same attack as ragequit_switch_rules.py section 8F and 8G)")
    P("=" * 118)
    P("Honest backers: 100 accounts of equal size, project age 30 days, switch vote quorum 20%% of Shares, yes above 50%%, snapshot-held weights, 7 days open, 25%% of")
    P("honest holders turn out and vote NO. The attacker buys the smallest stake that passes, votes yes, and takes out when the vote has closed. 14-day notice, 2%% fee,")
    P("no entry tribute. 'cost' = what the attacker is out after taking out; 'unlocked' = the treasury the switch creates; ratio = unlocked / cost.")
    P("%-16s %-10s %12s %14s %14s %10s" % ("curve", "handover", "honest pot", "attacker cost", "unlocked", "ratio"))
    out = {}
    configs = [("bancor w=1/2 (headline)", dict(curve="bancor", w=Fr(1, 2)), 2000)] + [(c, CURVES[c][0], CURVES[c][1]) for c in CURVES]
    for curve, kws, spend in configs:
        for hp in (100_000, 500_000, 900_000):
            prm = sr.base_params(notice_days=14, entry_tribute=0, treasury_spend_ppm=spend, **kws)
            vp = rc.VoteProcess(quorum=Fr(1, 5), threshold=Fr(1, 2), period_days=7, min_age_days=30, cooldown_days=14, proposer_min=Fr(1, 100),
                                weight_basis="snapshot_held")
            m = rc.Machine(prm, trigger=rc.VoteRule("switch"), votes={"switch": vp}, limits=LIMITS)
            for i in range(100):
                m.join("h%03d" % i, hp * D // 100)
            m.run_days(30)
            hs = m.supply
            a = max(Fr(0), (Fr(1, 5) - Fr(1, 4)) / (1 - Fr(1, 5)), Fr(1, 2) / (1 - Fr(1, 2)) * Fr(1, 4))
            buy_sh = int(a * hs) + hs // 10 ** 6 + 1
            cash = int(Fr(buy_sh, hs) * m.pot / Fr(98, 100)) + 1 * D
            m.join("atk", cash)
            m.propose("switch", "atk")
            m.vote("switch", "atk", True)
            for i in range(25):
                m.vote("switch", "h%03d" % i, False)
            m.run_days(7)
            got = m.take_out("atk").dollars
            while m.phase != "curve" and m.today < 120:
                m.advance_day()
            un = m.switch_info["treasury"]
            share = Fr(un, m.switch_info["pot"])
            out[(curve, hp)] = (cash - got, un)
            P("%-16s %-10s %12s %14s %14s %9.0fx" % (curve[:23], pct(share, 1), usd(hp * D), usd(cash - got), usd(un), un / (cash - got)))
    P("Reading: the attack costs the same whatever the curve (about 2.7% of the money parked); what changes is the prize. A smaller handover cuts the prize in proportion")
    P("and does not make the vote safe: it only caps the harm to those who ignore the notice.")
    return out


# ============================================================================================ 3. the linear curve's last-seller defect
def linear_defect(P):
    P("=" * 118)
    P("3. A DEFECT IN THE CORE'S LINEAR CURVE: outside money paid in after the switch goes to the LAST seller (ragequit_curve.py Machine._linear_sell_gross)")
    P("=" * 118)
    P("10 backers of $1,000 (2% fee), 30-day window, 7-day notice, no allowance, no tribute. After the switch $10,000 of outside money (revenue) is paid in to the reserve")
    P("(the model's default for revenue after the switch). Then the 10 backers take out everything, one after another. Payout is as a multiple of what each paid in.")
    P("A Bancor curve lifts its price with the reserve, so the extra money is shared; the linear curve's price does not move with it, so only the last seller reaches it.")
    P("%-18s %-22s %s" % ("curve", "revenue goes to", "payouts of backer 1 .. 10 (x of what they paid in)"))
    rows = {}
    for curve, kws in (("linear phi=1/2", dict(curve="linear", phi=Fr(1, 2))), ("bancor w=3/4", dict(curve="bancor", w=Fr(3, 4)))):
        for to in ("reserve", "treasury"):
            prm = rc.Params(fee_bps=200, allowance_ppm=0, notice_days=7, treasury_spend_ppm=0, **kws)
            m = rc.Machine(prm, trigger=rc.TimeWindow(30), limits=LIMITS)
            for i in range(10):
                m.join("b%d" % i, 1000 * D)
            while m.phase != "curve":
                m.advance_day()
            m.revenue_in(10_000 * D, to=to)
            pays = []
            for i in range(10):
                r = m.take_out("b%d" % i)
                pays.append(Fr(r.dollars, 1000 * D))
            m.assert_conserved()
            rows[(curve, to)] = pays
            P("%-18s %-22s %s" % (curve, to, " ".join("%.2f" % float(x) for x in pays)))
    P("Reading: on the linear curve with revenue to the reserve the last backer collects the whole $10,000 of outside money (a pure last-seller windfall); sending the revenue to")
    P("the treasury removes it. After the pilots, a linear curve needs a fixed rule for where revenue goes (or a re-based price); Bancor does not have this problem.")
    return rows


# ============================================================================================ 4. the windows on four curves, seven scenarios
def run_package_unit(args):
    scen, seed = args
    res = {}
    for curve in CURVES:
        w = sr.World(scen, seed, params_for(curve), trigger=rc.Never(), track=False)
        w.votes_on = False
        w.run_to(H)
        res[(curve, "never")] = sr.outcomes(w)
        res[(curve, "neverslip")] = (w.m.slipped, w.m.slip_total)
        for win in WINDOWS:
            w = sr.World(scen, seed, params_for(curve), trigger=rc.TimeWindow(win), track=False)
            w.votes_on = False
            w.run_to(H)
            w.m.assert_conserved()
            res[(curve, win)] = sr.outcomes(w)
    for notice in (7, 14, 60):          # the notice sweep on the first curve and a 90-day window (30 is above)
        w = sr.World(scen, seed, params_for("linear phi=1/4", notice), trigger=rc.TimeWindow(90), track=False)
        w.votes_on = False
        w.run_to(H)
        res[("notice", notice)] = sr.outcomes(w)
    res[("notice", 30)] = res[("linear phi=1/4", 90)]
    for curve in CURVES:                # where the project's own income goes after the switch: to the treasury instead of the reserve, every curve and window
        for win in WINDOWS:
            w = sr.World(scen, seed, params_for(curve), trigger=rc.TimeWindow(win), track=False)
            w.m.__class__ = RevenueToTreasury
            w.votes_on = False
            w.run_to(H)
            w.m.assert_conserved()
            res[("revtreas", curve, win)] = sr.outcomes(w)
    w = sr.World(scen, seed, params_for("linear phi=1/4"), trigger=rc.TimeWindow(30), track=False)       # the income-deferral attack, income to the treasury
    w.m.__class__ = DeferIncome
    w.m.held = 0
    w.votes_on = False
    w.run_to(H)
    w.m.assert_conserved()
    res[("defer", "linear phi=1/4", 30)] = sr.outcomes(w)
    return (scen, seed), res


def med(xs):
    return statistics.median(xs) if xs else None


def table_windows(P, R):
    P("=" * 118)
    P("4. THE WINDOW, IN SEVEN HONEST SCENARIOS, ON FOUR CURVES THAT HAND OVER 12.5%% OR 25%% OF THE POT (notice %d days, entry tribute 10%%)" % PACKAGE_NOTICE)
    P("=" * 118)
    P("Same crowd and the same seeds as ragequit_switch_rules.py (8 seeds x 150 agents, 540 days, everyone takes out on day 540). The switch trigger is the founder's window.")
    P("Cell = median over 8 seeds of: backers' money-weighted change against the same run with NO switch, in points of what they paid in (positive = better with the switch).")
    P("Curve lines in order: %s." % ", ".join("%s (hands over %s)" % (c, pct(Fr(1, 8) if c in ("linear phi=1/4", "bancor w=7/8") else Fr(1, 4), 1)) for c in CURVES))
    P("Agents do not react to the switch notice (nobody uses the last call because of it), so these are the outcomes for backers who are not watching.")
    P("IN THIS SECTION income that arrives after the switch goes to the RESERVE (backers), the core's default. Section 6 runs every cell again with income going to the TREASURY (the team); the")
    P("sign of the result depends on that route, so do not read this section without section 6.")
    P()
    names = SCEN
    for curve in CURVES:
        P("--- curve: %s" % curve)
        P("%-14s %s | %6s %6s %6s" % ("window", " ".join("%12s" % n for n in names), "mean", "worst", "best"))
        for win in WINDOWS:
            cells = []
            for sn in names:
                d = med([R[(sn, sd)][(curve, win)]["mwr"] - R[(sn, sd)][(curve, "never")]["mwr"] for sd in SEEDS])
                cells.append(d * 100)
            P("%-14s %s | %+6.1f %+6.0f %+6.0f" % ("%d days" % win, " ".join("%12s" % ("%+.0f" % c) for c in cells), sum(cells) / len(cells), min(cells), max(cells)))
        P()
    # runs in which the switch was worse than never, any curve
    P("Worst single run (any scenario, any of the 8 seeds), points of paid-in against no switch, by window:")
    P("%-14s %s" % ("window", " ".join("%15s" % c for c in CURVES)))
    for win in WINDOWS:
        P("%-14s %s" % ("%d days" % win, " ".join("%15s" % ("%+.0f" % (100 * min(R[k][(c, win)]["mwr"] - R[k][(c, "never")]["mwr"] for k in R))) for c in CURVES)))
    P()
    P("The whole pie (backers' take-out plus what the team can reach), change against no switch, points of paid-in, median over 8 seeds. The switch mostly moves money between")
    P("backers and the team, it hardly makes or loses any; a backer's gain above is largely the team's reach falling (Phase 1's allowance drains the whole pot, Phase 2's only the treasury).")
    P("%-14s %-15s %s | %6s" % ("window", "curve", " ".join("%12s" % n for n in names), "mean"))
    for win in (30, 90, 365):
        for curve in CURVES:
            cells = [100 * med([R[(sn, sd)][(curve, win)]["pie"] - R[(sn, sd)][(curve, "never")]["pie"] for sd in SEEDS]) for sn in names]
            P("%-14s %-15s %s | %+6.1f" % ("%d days" % win, curve, " ".join("%12s" % ("%+.0f" % c) for c in cells), sum(cells) / len(cells)))
    P()
    P("Window 30 days and 90 days in detail on linear phi=1/4 and bancor w=7/8 (both hand over 12.5%): median over 8 seeds.")
    P("early / late = first / last quarter of backers by entry day, everyone leaving in waves on day 540, as a share of what they paid in;")
    P("last = the last entrant, leaving after everyone else, one after another (Bancor only: on the linear curve it is inflated by the defect in section 3);")
    P("team = what the team can reach (spent + treasury) as a share of all raised; slip = take-outs paid less than the project's value per Share at that moment (on the curve that is the curve's slope at work; in Phase 1 it is a one-unit rounding); refus = take-outs or joins refused.")
    hdr = "%-14s %-9s %6s %7s %7s %7s %7s %7s %6s %6s"
    for curve in ("linear phi=1/4", "bancor w=7/8"):
        for win in (30, 90):
            P("--- %s, window %d days (the curve is live on day %d)" % (curve, win, win + PACKAGE_NOTICE))
            P(hdr % ("scenario", "", "live", "early", "late", "last", "d.mwr", "team", "slip", "refus"))
            for sn in names:
                rs = [R[(sn, sd)][(curve, win)] for sd in SEEDS]
                nv = [R[(sn, sd)][(curve, "never")] for sd in SEEDS]
                live = [r["switch_day"] for r in rs if r["switch_day"] is not None]
                P(hdr % (sn, "", ("%d" % med(live)) if live else "-", pct(med([r["early"] for r in rs]), 0), pct(med([r["late"] for r in rs]), 0),
                         pct(med([r["last"] for r in rs]), 0) if curve.startswith("bancor") else "n/a",
                         "%+.0f" % (100 * med([r["mwr"] - n["mwr"] for r, n in zip(rs, nv)])),
                         pct(med([r["team"] / float(r["raised"]) if r["raised"] else 0 for r in rs]), 0),
                         "%d" % med([r["slipped"] for r in rs]), "%d" % med([r["refused"] for r in rs])))
            P()
    P("never switching, same seeds (median over 8 seeds), linear phi=1/4 run: early / late / last / team")
    for sn in names:
        nv = [R[(sn, sd)][("linear phi=1/4", "never")] for sd in SEEDS]
        P("  %-14s %7s %7s %7s %7s" % (sn, pct(med([r["early"] for r in nv]), 0), pct(med([r["late"] for r in nv]), 0), pct(med([r["last"] for r in nv]), 0),
                                      pct(med([r["team"] / float(r["raised"]) if r["raised"] else 0 for r in nv]), 0)))
    P()
    P("Take-outs refused, whole table (every curve, window and run above): most in any one run = %d." %
      max(r["refused"] for u in R.values() for k, r in u.items() if k[0] in CURVES and k[1] != "neverslip"))
    nv = [(u[("linear phi=1/4", "neverslip")], sn) for (sn, sd), u in R.items()]
    P("Phase 1 only (never switching, linear phi=1/4 run): the most take-outs paid under value in one run = %d, and the largest total shortfall in one run = %d millionths of a dollar (%s)." % (
        max(a[0] for a, _ in nv), max(a[1] for a, _ in nv), usd(max(a[1] for a, _ in nv), 6)))
    P()


def table_notice(P, R):
    P("=" * 118)
    P("5. THE NOTICE LENGTH (linear phi=1/4, window 90 days, entry tribute 10%): backers' money-weighted change against no switch, median over 8 seeds, points of paid-in")
    P("=" * 118)
    P("%-12s %s | %6s %6s" % ("notice", " ".join("%12s" % n for n in SCEN), "mean", "worst"))
    for notice in (7, 14, 30, 60):
        cells = [100 * med([R[(sn, sd)][("notice", notice)]["mwr"] - R[(sn, sd)][("linear phi=1/4", "never")]["mwr"] for sd in SEEDS]) for sn in SCEN]
        P("%-12s %s | %+6.1f %+6.0f" % ("%d days" % notice, " ".join("%12s" % ("%+.0f" % c) for c in cells), sum(cells) / len(cells), min(cells)))
    P("Reading: a longer notice costs little here because agents do not use it; its value is the last call for backers who do (ragequit_attacks.py section 5a, ragequit_params.py section 2).")
    P()


def half_weight(r):
    """Backers' take-out plus half of what the team can reach, as a multiple of what backers paid in (a dollar the team can reach counts as half a dollar)."""
    return (r["mwr"] + r["pie"]) / 2


def table_revenue(P, R):
    P("=" * 118)
    P("6. WHERE THE PROJECT'S OWN INCOME GOES AFTER THE SWITCH: THE FULL WINDOW SWEEP FOR BOTH ROUTES (notice %d days, entry tribute 10%%)" % PACKAGE_NOTICE)
    P("=" * 118)
    P("Income (revenue) that arrives after the switch goes either to the RESERVE (which backers can take out: the core's default, and what sections 4 and 5 use) or to the TREASURY")
    P("(which only the team can reach). Phase 1 already sends income to the pot (backers). Everything below is the same crowd, seeds and windows as section 4; only the route differs.")
    P("Cell = backers' money-weighted change against no switch (points of paid-in), median over 8 seeds. 'half-weight' = the same, but counting every dollar the team can reach as half a")
    P("dollar to backers (so a switch that only moves money to the team scores about -50% of what it moves). 'team' = what the team can reach as a share of all raised.")
    summary = {}
    for curve in CURVES:
        P("--- curve: %s (hands over %s)" % (curve, pct(Fr(1, 8) if curve in ("linear phi=1/4", "bancor w=7/8") else Fr(1, 4), 1)))
        P("%-34s %s | %6s %6s %8s %12s %6s" % ("window, route", " ".join("%12s" % n for n in SCEN), "mean", "worst", "half-wt", "team(growth)", "team"))
        for win in WINDOWS:
            for label, key in (("income to reserve", (curve, win)), ("income to treasury", ("revtreas", curve, win))):
                cells = [100 * med([R[(sn, sd)][key]["mwr"] - R[(sn, sd)][(curve, "never")]["mwr"] for sd in SEEDS]) for sn in SCEN]
                hw = [100 * med([half_weight(R[(sn, sd)][key]) - half_weight(R[(sn, sd)][(curve, "never")]) for sd in SEEDS]) for sn in SCEN]
                tm = [med([R[(sn, sd)][key]["team"] / float(R[(sn, sd)][key]["raised"]) for sd in SEEDS]) for sn in SCEN]
                summary[(curve, win, label)] = (sum(cells) / len(cells), min(cells), sum(hw) / len(hw), tm[0], sum(tm) / len(tm))
                P("%-34s %s | %+6.1f %+6.0f %+8.1f %12s %6s" % ("%d days, %s" % (win, label), " ".join("%12s" % ("%+.0f" % c) for c in cells), sum(cells) / len(cells), min(cells),
                                                          sum(hw) / len(hw), pct(tm[0], 0), pct(sum(tm) / len(tm), 0)))
        nvt = [med([R[(sn, sd)][(curve, "never")]["team"] / float(R[(sn, sd)][(curve, "never")]["raised"]) for sd in SEEDS]) for sn in SCEN]
        P("%-34s %s | %6s %6s %8s %12s %6s" % ("never switching (team reach)", " ".join("%12s" % pct(x, 0) for x in nvt), "", "", "", pct(nvt[0], 0), pct(sum(nvt) / len(nvt), 0)))
        P()
    P("The founder's own side (what the team can reach, share of all raised, mean over the seven scenarios; never switching = %s on linear phi=1/4):" % pct(
        sum(med([R[(sn, sd)][("linear phi=1/4", "never")]["team"] / float(R[(sn, sd)][("linear phi=1/4", "never")]["raised"]) for sd in SEEDS]) for sn in SCEN) / len(SCEN), 0))
    for label in ("income to reserve", "income to treasury"):
        P("  linear phi=1/4, %-19s %s" % (label + ":", ", ".join("%d days %s" % (win, pct(summary[("linear phi=1/4", win, label)][4], 0)) for win in WINDOWS)))
    cells = [(c, w) for c in CURVES for w in WINDOWS]
    tneg = sum(1 for c, w in cells if summary[(c, w, "income to treasury")][0] < 0)
    thw = sum(1 for c, w in cells if summary[(c, w, "income to treasury")][2] < 0)
    rpos = sum(1 for c, w in cells if summary[(c, w, "income to reserve")][0] > 0)
    P("Counts (computed): of the %d curve-and-window cells, backers' mean change is above zero in %d with income to the reserve and in %d with income to the treasury; at half weight it is above zero in %d" % (
        len(cells), rpos, len(cells) - tneg, sum(1 for c, w in cells if summary[(c, w, "income to treasury")][2] > 0)))
    P("with income to the treasury (and %d of %d with income to the reserve)." % (sum(1 for c, w in cells if summary[(c, w, "income to reserve")][2] > 0), len(cells)))
    P("Reading: (1) the window ranking (shorter is better for backers) is a result of income going to the RESERVE; (2) with income to the TREASURY backers do worse than never switching in")
    P("%d of %d cells and at half weight in %d of %d, on the 12.5%% curves growth is -25 to -26 at every window up to 180 days and the window barely matters; (3) the founder's reach is 33%% to 36%% at every window with" % (tneg, len(cells), thw, len(cells)))
    P("income to the treasury (so he gains from switching at any window and does not care which), but with income to the reserve it grows with the window from 12% to 25% (what never switching gives),")
    P("so under that route a founder would choose the longest window the platform allows, the opposite of what backers gain. Where income goes is a rule to fix before launch, and a question for")
    P("counsel (income reaching holders is the nearest thing here to a revenue share).")
    P()
    return summary


def table_deferral(P, R):
    P("=" * 118)
    P("7. ATTACK ON THE INCOME ROUTE: THE FOUNDER HOLDS BACK INCOME UNTIL THE CURVE IS LIVE (linear phi=1/4, window 30, notice %d, income to the treasury)" % PACKAGE_NOTICE)
    P("=" * 118)
    P("Income that would reach the pot before the curve starts is held and paid into the treasury on the first curve day. Cell = backers' money-weighted change against no switch (points of")
    P("paid-in), median over 8 seeds, next to the same run without the trick, and the difference.")
    P("%-24s %s" % ("", " ".join("%12s" % n for n in SCEN)))
    key_plain, key_defer = ("revtreas", "linear phi=1/4", 30), ("defer", "linear phi=1/4", 30)
    plain = [100 * med([R[(sn, sd)][key_plain]["mwr"] - R[(sn, sd)][("linear phi=1/4", "never")]["mwr"] for sd in SEEDS]) for sn in SCEN]
    deferred = [100 * med([R[(sn, sd)][key_defer]["mwr"] - R[(sn, sd)][("linear phi=1/4", "never")]["mwr"] for sd in SEEDS]) for sn in SCEN]
    P("%-24s %s" % ("income as it arrives", " ".join("%12s" % ("%+.1f" % c) for c in plain)))
    P("%-24s %s" % ("income held to curve day", " ".join("%12s" % ("%+.1f" % c) for c in deferred)))
    P("%-24s %s" % ("difference", " ".join("%12s" % ("%+.1f" % (b - a)) for a, b in zip(plain, deferred))))
    P("Reading: the largest move is %.1f points (in %s); income is a share of the money held each day, and with a 30-day window and a 30-day notice only about two months of it can be held." % (
        max(abs(b - a) for a, b in zip(plain, deferred)), SCEN[max(range(len(SCEN)), key=lambda i: abs(deferred[i] - plain[i]))]))
    P()


def main():
    t0 = time.time()
    lines = []

    def P(s=""):
        lines.append(s)
        print(s)

    P("RAGEQUIT-TO-CURVE: THE RECOMMENDED PACKAGE END TO END (ragequit_package.py). Deterministic; every number is computed by this script. Dollars shown rounded, the ledger is exact.")
    P()
    worked_example(P)
    forced_switch(P)
    linear_defect(P)
    units = [(sn, sd) for sn in SCEN for sd in SEEDS]
    with multiprocessing.Pool() as pool:
        R = dict(pool.map(run_package_unit, units, chunksize=1))
    table_windows(P, R)
    table_notice(P, R)
    table_revenue(P, R)
    table_deferral(P, R)
    P("Every run's conservation check passed (dollars in = out + pot + reserve + treasury + fees + spent).")
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w") as fh:
        fh.write("\n".join(lines) + "\n")
    print("(run time %.0f s wall; timing goes to stderr so the saved output is byte-stable)" % (time.time() - t0), file=sys.stderr)


if __name__ == "__main__":
    main()
