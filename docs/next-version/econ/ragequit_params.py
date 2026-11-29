"""Ragequit-to-curve, part 3: which curve settings and which guard settings. Imports the core model (ragequit_curve.py) and
changes nothing in it. Run:  python3 -I ragequit_params.py            (all sections, under 2 minutes)
                              python3 -I ragequit_params.py 3 5 12    (only those sections)
Output is saved with:  python3 -I ragequit_params.py | tee output/ragequit_params.txt

Plain words. Shares = what a backer holds. The pot (Phase 1) = money backers can take out at pot value. After the switch the
money is split: the RESERVE pays sellers on the curve, the TREASURY is what the team can spend (through a daily rate).
w (Bancor) = share of the pot that becomes reserve. phi (linear) = how steep the line is; phi = 0 is flat (same as w = 1).
f = entry tribute (share of every buy that goes to the treasury). e = exit tribute (share of every sell left in the treasury).
The guard: if the market price sits under what the project holds per Share for D days in a row, a wind-down starts and
everyone takes out their slice of reserve + treasury at that value. G2 = automatic; G1 = backers vote.

Money is exact (dollars in millionths, Shares in wei, Fractions for prices; every machine run ends with assert_conserved()).
Randomness is only for behaviour (seeded `random.Random`, floats): market sentiment, who votes; it is turned into exact
amounts before it touches a ledger. Sections:
  1 the floor and a bank run, by w and slope           2 what the team can reach; the notice length    3 slippage by trade and pot size
  4 tribute limits, what a round trip costs            5 the guard on a seeded market: false triggers and detection delay;
    5b (section 13 on the command line): what a mistaken wind-down in a sentiment dip costs
  6 market scenarios on the exact ledger (outside market, arbitrageurs, each guard)     7 the same guards over six seeds
  8 a market that does not trust the guard              9 how a growing project funds itself (tribute)   10 buying a vote
  11 Bancor against linear, side by side                12 ranges to carry forward, and notes on the core model
"""
import math
import os
import random
import sys
import time
from decimal import Decimal
from fractions import Fraction as Fr

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import ragequit_curve as rc  # noqa: E402

D = 10 ** 6          # one dollar in units
YEAR = 365


# ------------------------------------------------------------------------------------------------ formatting
def usd(x, places=0):
    x = Fr(x)
    return "$" + format(Decimal(x.numerator) / Decimal(x.denominator) / D, ",.%df" % places)


def pc(x, places=1):
    x = Fr(x) if not isinstance(x, float) else x
    v = Decimal(x.numerator) / Decimal(x.denominator) if isinstance(x, Fr) else Decimal(x)
    return format(v * 100, ".%df" % places) + "%"


def head(t):
    print("\n" + "=" * 118 + "\n" + t + "\n" + "=" * 118)


def sub(t):
    print("\n--- " + t)


def B(w, f=0, e=0):
    return dict(curve="bancor", w=Fr(w), phi=Fr(1, 2), f=Fr(f), e=Fr(e))


def L(phi, f=0, e=0):
    return dict(curve="linear", w=Fr(1, 2), phi=Fr(phi), f=Fr(f), e=Fr(e))


def lab(s):
    if s["curve"] == "bancor":
        b = "Bancor w=%s" % s["w"] if s["w"] != 1 else "pot pricing w=1"
    else:
        b = "Linear phi=%s" % s["phi"]
    if s["f"]:
        b += " f=%s%%" % (float(s["f"]) * 100)
    if s["e"]:
        b += " e=%s%%" % (float(s["e"]) * 100)
    return b


def reserve_share(s):
    """The part of the pot that becomes reserve at the switch (the rest is the treasury)."""
    return s["w"] if s["curve"] == "bancor" else 1 - s["phi"] / 2


def params(s, notice=0, spend_ppm=1000, allowance_ppm=0, join_in_notice=True, jump=1):
    return rc.Params(fee_bps=200, allowance_ppm=allowance_ppm, notice_days=notice, join_in_notice=join_in_notice,
                     curve=s["curve"], w=s["w"], phi=s["phi"], entry_tribute=s["f"], exit_tribute=s["e"],
                     treasury_spend_ppm=spend_ppm, jump=jump)


def at_switch(s, holders, notice=0, guard=None, votes=None, spend_ppm=1000, window=7, allowance_ppm=0):
    """A project whose holders backed on day 0 and which has just moved to the curve."""
    m = rc.Machine(params(s, notice=notice, spend_ppm=spend_ppm, allowance_ppm=allowance_ppm), trigger=rc.TimeWindow(window),
                   guard=guard, votes=votes)
    for name, amt in holders:
        m.must(m.join(name, amt))
    while m.phase != "curve":
        m.advance_day()
    return m


def equal_holders(n, gross):
    return [("h%d" % i, gross) for i in range(n)]


def sequential_exit(m, names):
    """Everyone in `names` takes out everything, one after another, on a copy. Returns [(name, shares, cash, fraction)],
    fraction = cash / (shares x value per Share at the START), so 1 means 'the full slice of what the project held'."""
    f = m.fork()
    v0 = f.value_per_wei()
    out = []
    for a in names:
        n = f.bal.get(a, 0)
        if n == 0:
            continue
        r = f.take_out(a, n)
        cash = r.dollars if r else 0
        out.append((a, n, cash, Fr(cash) / (n * v0)))
    f.assert_conserved()
    return out, f


def med(xs):
    xs = sorted(xs)
    return xs[len(xs) // 2] if xs else None


# ------------------------------------------------------------------------------------------------ section 1
def s1_floor():
    head("1. THE FLOOR: what the worst-off backer gets in a bank run on the curve, by reserve ratio w and by slope phi")
    N, gross = 100, 10_000 * D
    print("Setup: 100 equal backers of $10,000 each (2% fee, pot about $980,000) back on day 0; 7-day window, no notice; the curve goes\n"
          "live. Then ALL of them take out everything on the same day, one after another. 'fraction' = cash / (the backer's slice of what\n"
          "the project held at the switch). 1.00 = full slice. In Phase 1 (no switch) every one of them gets 1.00 in any order.")
    sets = [B(1), B(Fr(7, 8)), B(Fr(3, 4)), B(Fr(2, 3)), B(Fr(5, 8)), B(Fr(1, 2)), B(Fr(1, 3)), B(Fr(1, 4)),
            L(Fr(1, 4)), L(Fr(1, 2)), L(Fr(2, 3)), L(Fr(3, 4)), L(Fr(9, 10))]
    print("\n%-20s %9s | %7s %7s %7s %7s | %9s %11s | %s" % ("setting", "reserve/", "1st", "50th", "90th", "100th", "all-leave", "team keeps", "last backer, from the formula"))
    print("%-20s %9s | %7s %7s %7s %7s | %9s %11s |" % ("", "pot", "", "", "", "", "returned", "(treasury)"))
    rows = {}
    for s in sets:
        m = at_switch(s, equal_holders(N, gross))
        pot0 = m.switch_info["pot"]
        res, f = sequential_exit(m, ["h%d" % i for i in range(N)])
        fr = [r[3] for r in res]
        back = sum(r[2] for r in res)
        if s["curve"] == "bancor":
            w = s["w"]
            formula = float(w) * N ** (1 - 1 / float(w)) if w != 1 else 1.0
        else:
            phi = s["phi"]
            formula = float(1 - phi + phi / (2 * N))
        assert abs(float(fr[-1]) - formula) <= 0.03 * formula + 1e-9, (lab(s), float(fr[-1]), formula)
        rows[lab(s)] = dict(first=fr[0], mid=fr[49], p90=fr[89], last=fr[-1], returned=Fr(back, pot0), team=f.treasury)
        print("%-20s %9s | %7.3f %7.3f %7.3f %7.3f | %9s %11s | %.3f" % (lab(s), pc(reserve_share(s), 0), float(fr[0]), float(fr[49]),
                                                                    float(fr[89]), float(fr[-1]), pc(Fr(back, pot0), 1), usd(f.treasury), formula))
    print("\nReading: with w below 1 the last backers out get far less than their slice (w=1/2: %.3f, w=1/4: %.4f). With a linear curve the price\n"
          "never goes under p0 = (1 - phi) x the starting price, so the 100th backer still gets about (1 - phi) of the slice. That is a real\n"
          "floor; a Bancor curve with w < 1 has none (its price falls to zero as Shares run out). In every row the team keeps what is not\n"
          "reserve: that part of the backers' pot is NOT recoverable by a take-out on the curve, only by a wind-down at value (section 6)."
          % (float(rows["Bancor w=1/2"]["last"]), float(rows["Bancor w=1/4"]["last"])))

    sub("A panic of a share s of backers on one day, then the rest wait for the guard (G2 on the curve's own price, 7 days, spending 0.5% of the treasury a day)")
    print("'sell now' = what a stayer would get leaving right after the panic (curve price / starting value). 'wait' = what each stayer gets\n"
          "from the wind-down when the guard fires 7 days later. 'leavers' = average fraction the panicking backers got. Values in units of\n"
          "the starting value per Share (1.000 = no loss). '1st out' = the first panicking backer's payout.")
    print("%-18s %5s | %9s %9s | %9s %9s | %s" % ("setting", "s", "1st out", "leavers", "sell now", "wait", "days to wound-down"))
    for s in (B(Fr(3, 4)), B(Fr(1, 2)), L(Fr(1, 2)), L(Fr(3, 4))):
        for sh in (Fr(1, 10), Fr(3, 10), Fr(1, 2), Fr(4, 5)):
            g = rc.Guard("G2", days=7, margin=0, notice_days=0, price_source="curve")
            m = at_switch(s, equal_holders(N, gross), guard=g, spend_ppm=5000)
            v0 = m.value_per_wei()
            k = int(sh * N)
            res, _ = sequential_exit(m, ["h%d" % i for i in range(k)])
            f = m.fork()
            for i in range(k):
                f.take_out("h%d" % i)
            now = f.curve_price() / v0
            d0 = f.today
            while f.phase != "wound" and f.today - d0 < 60:
                f.advance_day()
            wait = f.value_per_wei() / v0 if f.phase == "wound" else None
            f.assert_conserved()
            print("%-18s %5s | %9.3f %9.3f | %9.3f %9s | %s" % (lab(s), pc(sh, 0), float(res[0][3]), float(sum(r[3] for r in res) / len(res)), float(now),
                                                         ("%.3f" % float(wait)) if wait is not None else "n/a", (f.today - d0) if wait is not None else "never"))
    print("\nReading: after a panic the stayers do better by waiting for the wind-down than by selling into the curve, as long as the guard is\n"
          "on the curve's own price; the leavers took the loss (they sold below value) and the stayers got part of it. Only when the panic is small\n"
          "does the very first seller beat waiting (the wait is cut by the team's spending in the 7 days: here 0.5% a day of the treasury, a harsh rate).")


# ------------------------------------------------------------------------------------------------ section 2
def s2_reach():
    head("2. WHAT THE TEAM CAN REACH, AND HOW LONG THE LAST CALL IS")
    P = 1_000_000 * D
    gross = P * 100 // 98
    print("Setup: one backer puts in %s (pot %s after the 2%% fee). Phase 1 spending (allowance) is 0.10%% of the pot a day." % (usd(gross), usd(P)))
    base = 1 - (1 - Fr(1000, 10 ** 6)) ** YEAR
    print("In Phase 1 the team could reach %s of the pot in a year at that allowance (compounding: 1 - (1 - 0.001)^365)." % pc(base))
    sub("Money the team can reach after the switch, no more money coming in (spent in year 1 as % of the pot at the switch), by spend rate")
    print("%-22s %9s %10s | %s" % ("setting", "reserve", "treasury", "year-1 spend at a daily rate on the treasury of: 0 | 0.1% | 0.2% | 0.5% | 1% | parity rate"))
    for s in (B(1), B(Fr(7, 8)), B(Fr(3, 4)), B(Fr(2, 3)), B(Fr(1, 2)), B(Fr(1, 3)), L(Fr(1, 4)), L(Fr(1, 2)), L(Fr(3, 4))):
        cells = []
        T0 = None
        for ppm in (0, 1000, 2000, 5000, 10000):
            m = at_switch(s, [("a", gross)], spend_ppm=ppm)
            T0 = m.treasury
            pot0 = m.switch_info["pot"]
            m.run_days(YEAR)
            m.assert_conserved()
            cells.append(Fr(m.spent, pot0))
        tshare = Fr(T0, pot0)
        parity = "none (no treasury)" if tshare == 0 else "%.2f%%" % (100 * 0.001 / float(tshare))
        print("%-22s %9s %10s | %s | %s" % (lab(s), pc(1 - tshare, 0), pc(tshare, 0), "  ".join("%6s" % pc(c, 1) for c in cells), parity))
    print("\nReading: after the switch the team's reach is (1 - reserve share) of the pot, at whatever pace the treasury rate allows. With the SAME\n"
          "0.1%%-a-day rate as Phase 1 applied to the smaller treasury, the team's yearly money falls well below Phase 1's %s. 'Parity rate' is the\n"
          "daily treasury rate that gives the team the same money per day as Phase 1 on day one." % pc(base))

    sub("Notice length (last call): who can still take out at pot value, and what the team spends meanwhile")
    print("Chance a backer sees the notice in time, if they look at the project once every c days (uniform): min(1, N / c).")
    print("%-8s | %9s %9s %9s | %-26s | %s" % ("notice N", "c=14", "c=30", "c=90", "team allowance spent in notice", "trader who backs on the last notice day and sells on day 1 (w=3/4, f=0, e=0)"))
    for N in (0, 7, 14, 30, 60, 90):
        base_m = rc.Machine(params(B(Fr(3, 4)), notice=N, allowance_ppm=1000), trigger=rc.TimeWindow(7))
        base_m.join("a", gross)
        base_m.run_days(7)                               # days 0..6 close; the notice (if any) starts
        pot7, spent7 = base_m.pot, base_m.spent
        base_m.run_days(N)
        spent_notice = Fr(base_m.spent - spent7, pot7) if N else None
        m = rc.Machine(params(B(Fr(3, 4)), notice=N, allowance_ppm=1000), trigger=rc.TimeWindow(7))
        m.join("a", gross)
        m.run_days(6 + N)                                # the day the switch will happen at its close
        r = m.join("trader", 1000 * D)
        m.advance_day()
        assert m.phase == "curve"
        o = m.take_out("trader")
        m.assert_conserved()
        print("%-8d | %9s %9s %9s | %-26s | paid %s, got back %s (%s)" % (
            N, pc(min(Fr(1), Fr(N, 14)), 0), pc(min(Fr(1), Fr(N, 30)), 0), pc(min(Fr(1), Fr(N, 90)), 0),
            (pc(spent_notice, 2) + " of the pot") if N else "n/a", usd(1000 * D), usd(o.dollars), pc(Fr(o.dollars, 1000 * D) - 1, 1)))
    print("\nReading: the notice gives backers who dislike the curve a last exit at pot value for N days; a backer who looks every 30 days is\n"
          "sure to see it only if N >= 30. The trader row shows the front-run is not helped or hurt by N: it costs the 2% fee plus the curve's\n"
          "slope however long the notice is (continuity). A longer notice only delays the team's access to the treasury by N days.")


# ------------------------------------------------------------------------------------------------ section 3
def build_pot(s, pot, extra=None, notice=0):
    gross = pot * 100 // 98
    return at_switch(s, [("a", gross)], notice=notice)


def s3_slippage():
    head("3. SLIPPAGE: what a $1,000 / $10,000 / $100,000 trade costs, by pot size at the switch")
    print("'buy cost' = what the buyer pays over the Shares' worth at the price before the trade: X / (Shares x price before) - 1 (this includes\n"
          "the 2% fee and any entry tribute). 'sell cost' = same for selling Shares worth X at the price before: 1 - cash / (X).\n"
          "'price moves' = how far a buy of X pushes the marginal price up. n/a = more than every Share in existence. (A buy followed at once by a\n"
          "sell of the same Shares returns the payment less the 2% fee and any tribute only: the curve itself loses nothing on a round trip, checked below.)")
    sets = [B(1), B(Fr(7, 8)), B(Fr(3, 4)), B(Fr(2, 3)), B(Fr(1, 2)), B(Fr(1, 3)), L(Fr(1, 4)), L(Fr(1, 2)), L(Fr(3, 4)), L(Fr(9, 10))]
    trades = [1000, 10_000, 100_000]
    for pot in (50_000, 1_000_000, 10_000_000):
        sub("Pot of %s at the switch" % usd(pot * D))
        print("%-18s | %s | %s | %s" % ("setting", "buy cost: $1k  $10k  $100k".ljust(30), "sell cost: $1k  $10k  $100k".ljust(30), "price moves: $1k  $10k  $100k"))
        for s in sets:
            m = build_pot(s, pot * D)
            price0 = m.curve_price()
            buys, sells, rts = [], [], []
            for x in trades:
                X = x * D
                q = m.quote_buy(X)
                buys.append(("%6.1f%%" % (100 * float(Fr(X) / (q["shares"] * price0) - 1))) if q["ok"] else "   n/a ")
                ns = int(Fr(X) / price0)
                if ns >= m.supply:
                    sells.append("   n/a ")
                else:
                    qs = m.quote_sell(ns)
                    sells.append(("%6.1f%%" % (100 * float(1 - Fr(qs["cash"]) / X))) if qs["ok"] else "   n/a ")
                rts.append(("%6.1f%%" % (100 * float(q["price_after"] / price0 - 1))) if q["ok"] else "   n/a ")
                f = m.fork()
                r = f.join("t", X)
                o = f.take_out("t")
                assert Fr(o.dollars, X) >= Fr(98, 100) - Fr(1, 10 ** 6) and o.dollars <= X * 98 // 100 + 2, (lab(s), pot, x, o.dollars)
                f.assert_conserved()
            print("%-18s | %s | %s | %s" % (lab(s), " ".join("%8s" % b for b in buys), " ".join("%8s" % b for b in sells), " ".join("%8s" % b for b in rts)))
    print("\nReading: pot pricing (w=1) never moves the price (cost is only the 2%% fee), and every other setting makes a trade cost more the bigger\n"
          "it is against the RESERVE (not the pot): a $100,000 buy into a $1M pot costs about %s at w=1/2 and %s at w=3/4, against 2.0%% at w=1."
          % ("%.0f%%" % (100 * float(_buy_cost(B(Fr(1, 2)), 1_000_000, 100_000))), "%.0f%%" % (100 * float(_buy_cost(B(Fr(3, 4)), 1_000_000, 100_000)))))


def _buy_cost(s, pot, x):
    m = build_pot(s, pot * D)
    q = m.quote_buy(x * D)
    return Fr(x * D) / (q["shares"] * m.curve_price()) - 1


# ------------------------------------------------------------------------------------------------ section 4
def s4_tribute():
    head("4. TRIBUTE LIMITS: how big the entry tribute f can be before the guard sees a healthy project as 'under value'")
    print("The guard compares the price with (reserve + treasury) / Shares. A tribute f puts part of each buy in the treasury (counted in the\n"
          "value) but not in the reserve (which is what the price follows). Derived: with a Bancor curve a growing project keeps price >= value\n"
          "only while f <= 1 - w; a linear curve keeps it only while f <= phi / (1 + phi) at first (and up to 1/2 once supply has grown a lot).\n"
          "Check by machine: $1M pot, then 40 buys of $50,000 (total $2M, supply grows); lowest price / value ratio seen (1.000 = at value).")
    print("%-20s %6s | %8s | %-30s | %s" % ("setting", "f", "limit", "lowest price/value in the run", "guard (curve price) would see 'under value'?"))
    for s0 in (B(Fr(3, 4)), B(Fr(2, 3)), B(Fr(1, 2)), L(Fr(1, 2)), L(Fr(3, 4))):
        limit = (1 - s0["w"]) if s0["curve"] == "bancor" else s0["phi"] / (1 + s0["phi"])
        for f in (Fr(0), Fr(1, 20), Fr(1, 10), Fr(1, 4), Fr(1, 3), Fr(1, 2)):
            s = dict(s0)
            s["f"] = f
            m = build_pot(s, 1_000_000 * D)
            lows = []
            for i in range(40):
                m.must(m.join("b%d" % i, 50_000 * D))
                lows.append(m.curve_price() / m.value_per_wei())
            m.assert_conserved()
            lo = min(lows)
            print("%-20s %6s | %8s | %-30s | %s" % (lab(s0), pc(f, 0), pc(limit, 1), "%.4f (after buy #%d)" % (float(lo), lows.index(lo) + 1),
                                                    "YES, on any day after" if lo < Fr(9999, 10000) else "no"))
    sub("What each tribute costs a round-trip trader ($10,000 into a $1M pot, bought then sold at once)")
    print("%-26s %12s %12s" % ("setting", "buy then sell", "lost"))
    for s in (B(Fr(3, 4)), B(Fr(3, 4), Fr(1, 10)), B(Fr(3, 4), 0, Fr(1, 20)), B(Fr(3, 4), Fr(1, 10), Fr(1, 20)), L(Fr(1, 2)), L(Fr(1, 2), Fr(1, 10)),
              L(Fr(1, 2), 0, Fr(1, 20)), L(Fr(1, 2), Fr(1, 10), Fr(1, 20))):
        m = build_pot(s, 1_000_000 * D)
        r = m.join("t", 10_000 * D)
        o = m.take_out("t")
        m.assert_conserved()
        print("%-26s %12s %12s" % (lab(s), usd(o.dollars, 2), pc(1 - Fr(o.dollars, 10_000 * D), 2)))
    print("\nReading: the 2% platform fee, plus f (if any), plus e (if any), plus the curve's own slope, is what a round trip costs. A tribute of\n"
          "10% on top of the 2% fee is a tax on every trade; any f above the limit column makes a healthy, growing project look 'under value'\n"
          "to a guard that reads the curve's price, so f must stay inside the limit or the guard must read an outside price (section 6).")


# ------------------------------------------------------------------------------------------------ section 5
REGIMES = {"calm": (0.02, 0.15), "typical": (0.05, 0.10), "wild": (0.10, 0.07)}   # daily sentiment size, daily pull back to fair
DAYS_G = (7, 14, 30, 60, 90)
MARGINS = (0.0, 0.05, 0.10, 0.20)
NSEED = 1000


def sentiment_paths(regime, n, days):
    """Seeded Ornstein-Uhlenbeck log-sentiment x_t: x <- x (1 - theta) + sigma eps. Behaviour only, never a ledger number."""
    sig, th = REGIMES[regime]
    sd = sig / math.sqrt(1 - (1 - th) ** 2)
    out = []
    for i in range(n):
        r = random.Random("%s-%d" % (regime, i))
        x = r.gauss(0, sd)
        path = []
        for _ in range(days):
            x = x * (1 - th) + sig * r.gauss(0, 1)
            path.append(x)
        out.append(path)
    return out


def mu_fair(t):
    return 0.0


def mu_premium(t):
    return 0.15


def mu_dip(length, depth=-0.40, start=100):
    return lambda t: 0.10 + (depth if start <= t < start + length else 0.0)


def mu_bad(t):
    return 0.10 if t < 100 else -0.60


def mu_idle(t):
    return 0.0 if t < 30 else -0.004 * (t - 30)


def first_fires(logs, margin, ds):
    """First day (0-based, end of day) each D in `ds` is reached by a streak of 'market under (1 - margin) x value'."""
    thr = math.log(1 - margin) if margin else 0.0
    dset = set(ds)
    first = {d: None for d in ds}
    streak = 0
    for t, v in enumerate(logs):
        if v < thr:
            streak += 1
            if streak in dset and first[streak] is None:
                first[streak] = t
        else:
            streak = 0
    return first


def fire_table(paths, mu, margins=MARGINS, ds=DAYS_G):
    """{(margin, D): [first fire day or None per path]}"""
    res = {(m, d): [] for m in margins for d in ds}
    series = [mu(t) for t in range(len(paths[0]))]
    for x in paths:
        logs = [series[t] + x[t] for t in range(len(x))]
        for m in margins:
            ff = first_fires(logs, m, ds)
            for d in ds:
                res[(m, d)].append(ff[d])
    return res


def print_grid(title, grid, fmt):
    print(title)
    print("  margin \\ D   " + "".join("%9d" % d for d in DAYS_G))
    for m in MARGINS:
        print("  %10s   " % ("%d%%" % round(m * 100)) + "".join("%9s" % fmt(grid[(m, d)]) for d in DAYS_G))


def rate(xs, lo=0, hi=YEAR):
    return sum(1 for v in xs if v is not None and lo <= v < hi) / len(xs)


def s5_guard():
    head("5. THE GUARD ON A SEEDED MARKET: false triggers and detection delay")
    print("Model of the gap: market price / value the project holds per Share = exp(mu_t + x_t). mu_t is the project's real standing (0 = the market\n"
          "thinks the Shares are worth exactly what the project holds; +0.15 = 16% above). x_t is sentiment noise that pulls back toward zero:\n"
          "x <- x (1 - theta) + sigma eps, one step a day. 'Under value' = ratio below (1 - margin). The guard fires when that holds D days in a\n"
          "row. Regimes (sigma, theta): " + ", ".join("%s %s" % (k, v) for k, v in REGIMES.items()) + ". %d seeded paths of %d days each; the same\n"
          "noise is reused across rules. Percentages are shares of paths. (Behaviour is drawn in floats; no money is touched here: section 6 puts the\n"
          "guard on the exact ledger.)" % (NSEED, YEAR))
    paths = {r: sentiment_paths(r, NSEED, YEAR) for r in REGIMES}
    out = {}
    for r in REGIMES:
        out[r] = {
            "fair": fire_table(paths[r], mu_fair), "premium": fire_table(paths[r], mu_premium),
            "dip10": fire_table(paths[r], mu_dip(10)), "dip25": fire_table(paths[r], mu_dip(25)), "dip60": fire_table(paths[r], mu_dip(60)),
            "bad": fire_table(paths[r], mu_bad), "idle": fire_table(paths[r], mu_idle)}
    sub("A. FALSE TRIGGERS: the project is healthy for a whole year (market sits at value, or 16% above it); % of years in which the guard fires anyway")
    for r in REGIMES:
        print("\nsentiment %s (sigma %.2f, theta %.2f)" % (r, *REGIMES[r]))
        print_grid("  market centred ON value (mu = 0)", out[r]["fair"], lambda xs: "%.1f%%" % (100 * rate(xs)))
        print_grid("  market centred 16% ABOVE value (mu = +0.15)", out[r]["premium"], lambda xs: "%.1f%%" % (100 * rate(xs)))
    sub("B. A SENTIMENT DIP ON A HEALTHY PROJECT: market 26% under value (mu 0.10 minus 0.40) for L days from day 100, then back. Typical sentiment.\n"
        "   % of years with a wind-down caused by the dip (fire between day 100 and 10 days after the dip ends)")
    for L in (10, 25, 60):
        grid = out["typical"]["dip%d" % L]
        print_grid("\n  dip of %d days" % L, grid, lambda xs, L=L: "%.1f%%" % (100 * rate(xs, 100, 100 + L + 10)))
    sub("C. DETECTION DELAY: the project goes bad. Typical sentiment. Days from the true change to the guard firing (wind-down starts the day after + notice).")
    print("   'bad news': mu drops from +0.10 to -0.60 on day 100 (market at 55% of value).   'idle team': mu = 0 until day 30 then falls 0.4% a day")
    print("   (the market loses 0.4% against the project's holdings every day). Delay for idle is counted from the day mu crosses the margin.")
    print("   each cell: median / 90th-percentile delay in days, then the share of paths where the guard fired within the year")
    for name, onset in (("bad", lambda m: 100), ("idle", lambda m: 30 + math.ceil((-math.log(1 - m) if m else 0.0) / 0.004))):
        for mrg in (0.0, 0.10, 0.20):
            row = []
            for d in DAYS_G:
                xs = out["typical"][name][(mrg, d)]
                dl = sorted(v - onset(mrg) for v in xs if v is not None and v >= onset(mrg) - 1)
                caught = len(dl) / len(xs)
                row.append("%3d/%3d d (%3.0f%%)" % (dl[len(dl) // 2], dl[int(0.9 * (len(dl) - 1))], 100 * caught) if dl else "never")
            print("   %-9s margin %3d%%:  " % ("bad news" if name == "bad" else "idle team", round(mrg * 100)) + " ".join("D=%-2d %s" % (d, c) for d, c in zip(DAYS_G, row)))
    sub("D. WHICH (margin, D) PAIRS ARE QUIET ON HEALTHY PROJECTS AND STILL CATCH A BAD ONE?")
    print("   A healthy project here = the market sits 16% above value (mu +0.15). Quiet = it is wound down by mistake in at most 1% of years in calm\n"
          "   and typical sentiment and at most 5% in wild sentiment, and a 25-day dip to 26% under value brings a wind-down in at most 10% of years.\n"
          "   'borderline' = the market sits exactly ON value (mu 0): there a wind-down is not really a mistake, shown for contrast. Delay on bad news = typical sentiment.")
    print("   %-8s %4s | healthy: %-7s %-7s %-7s | %-10s | %-10s | %s" % ("margin", "D", "calm", "typical", "wild", "dip 25d", "borderline", "bad news median delay"))
    good = []
    for mrg in MARGINS:
        for d in DAYS_G:
            fc, ft, fw = (rate(out[r]["premium"][(mrg, d)]) for r in ("calm", "typical", "wild"))
            dp = rate(out["typical"]["dip25"][(mrg, d)], 100, 135)
            bd = rate(out["typical"]["fair"][(mrg, d)])
            ok = fc <= 0.01 and ft <= 0.01 and fw <= 0.05 and dp <= 0.10
            dl = sorted(v - 100 for v in out["typical"]["bad"][(mrg, d)] if v is not None and v >= 99)
            md = dl[len(dl) // 2] if dl else None
            print("   %-8s %4d | %-8s %-7s %-7s %-7s | %-10s | %-10s | %s%s" % ("%d%%" % round(mrg * 100), d, "", pc(fc, 1), pc(ft, 1), pc(fw, 1), pc(dp, 1), pc(bd, 0),
                                                                              ("%d days" % md) if md is not None else "never", "   <- quiet" if ok else ""))
            if ok:
                good.append((mrg, d, md))
    print("\n   Quiet pairs: " + ("; ".join("margin %d%% D=%d (bad news caught in a median %s days)" % (round(m * 100), d, md) for m, d, md in good) or "none"))
    out["_quiet"] = good
    return out




# ------------------------------------------------------------------------------------------------ section 6
K_FLOAT = 10                      # the outside holders are ten accounts out0..out9 (so a vote has voters)
EARLY_GROSS = 20_000 * D
PROP_GROSS = 30_000 * D
CROWD_GROSS = 98_000 * D          # each of the ten
LATE_DAY = 120
LATE_GROSS = 20_000 * D
SIGMA_X, THETA_X = 0.04, 0.10     # the outside market's daily sentiment
ARB_DAILY_CAP = Fr(1, 4)          # arbitrageurs can move at most this share of the reserve in a day (capital and depth)

SCEN = {
    "growth":     dict(g=lambda t: math.exp(0.003 * t), shift=lambda t: 0.0, spend=1000,
                       what="project delivers: worth x3 over the year (+0.3% a day)"),
    "hype-crash": dict(g=lambda t: (1 + 3 * t / 100) if t < 100 else (4 - 3.65 * (t - 100) / 60 if t < 160 else 0.35), shift=lambda t: 0.0, spend=1000,
                       what="worth x4 by day 100, back to 0.35 by day 160, stays"),
    "flat":       dict(g=lambda t: 1.0, shift=lambda t: 0.0, spend=1000, what="market thinks the Shares are worth what the project held at the switch"),
    "slow fade":  dict(g=lambda t: 1 - 0.6 * t / YEAR, shift=lambda t: 0.0, spend=1000, what="worth falls steadily to 0.40 by day 365"),
    "bad news":   dict(g=lambda t: 1.2 if t < 100 else 0.15, shift=lambda t: 0.0, spend=1000, what="worth 1.2 until day 100, then 0.15 at once (a bank run)"),
    "dip":        dict(g=lambda t: 1.2, shift=lambda t: -0.40 if 100 <= t < 125 else 0.0, spend=1000,
                       what="healthy (worth 1.2), but sentiment sinks 33% for 25 days from day 100"),
    "idle team":  dict(g=lambda t: 1.0 if t < 30 else math.exp(-0.01 * (t - 30)), shift=lambda t: 0.0, spend=1000,
                       what="team goes quiet at day 30, worth -1% a day; it spends the normal 0.1% of the treasury a day"),
    "hoarding":   dict(g=lambda t: 1.0 if t < 30 else math.exp(-0.01 * (t - 30)), shift=lambda t: 0.0, spend=0,
                       what="same fade, team spends nothing (treasury sits)"),
    "burning":    dict(g=lambda t: 1.0 if t < 30 else math.exp(-0.01 * (t - 30)), shift=lambda t: 0.0, spend=10000,
                       what="same fade, team spends 1% of the treasury a day"),
}
SCEN_ORDER = list(SCEN)


def fr_float(x, den=10 ** 6):
    """Behaviour float -> exact Fraction (so that the ledger only ever sees exact numbers)."""
    return Fr(round(x * den), den)


def guard_from(cfg):
    if cfg is None:
        return None, None
    g = rc.Guard(cfg["mode"], days=cfg["days"], margin=Fr(cfg["margin"]), notice_days=cfg.get("notice", 0), price_source=cfg.get("source", "market"))
    votes = None
    if cfg["mode"] == "G1":
        votes = {"winddown": rc.VoteProcess(quorum=cfg["quorum"], threshold=cfg["thr"], period_days=7, min_age_days=0, cooldown_days=7,
                                            proposer_min=Fr(1, 100), weight_basis="snapshot_held")}
    return g, votes


def glab(cfg):
    if cfg is None:
        return "no guard"
    if cfg["mode"] == "G2":
        return "G2 D=%d m=%d%%%s" % (cfg["days"], round(cfg["margin"] * 100), " (curve price)" if cfg.get("source") == "curve" else "")
    return "G1 D=%d m=%d%% q=%s y=%s" % (cfg["days"], round(cfg["margin"] * 100), pc(cfg["quorum"], 0), pc(cfg["thr"], 0))


class World:
    """One project in an outside market. Day 0: 12 backers (the crowd split over ten accounts, 'early' $20k, 'prop' $30k) back
    at pot value; a 30-day window and a 7-day notice; then the curve. Every day: the outside price is set, arbitrageurs close the
    gap that pays after the 2% fee, the guard (and the vote) runs, the day closes."""

    def __init__(self, s, gcfg, scen, seed=1, spend_override=None, with_late=True, anticipate=True, arb_capital=None):
        self.s, self.gcfg, self.scen, self.seed = s, gcfg, SCEN[scen], seed
        self.anticipate = anticipate
        self.arb_capital = arb_capital          # total new money the buying side can bring over the year (None = no limit)
        self.name = scen
        guard, votes = guard_from(gcfg)
        spend = self.scen["spend"] if spend_override is None else spend_override
        self.m = rc.Machine(params(s, notice=7, spend_ppm=spend, allowance_ppm=1000), trigger=rc.TimeWindow(30), guard=guard, votes=votes)
        rnd = random.Random("world-%s-%d" % (scen, seed))
        self.rnd = rnd
        self.vrnd = random.Random("votes-%s-%d" % (scen, seed))      # a separate stream: votes must not move the market
        m = self.m
        for i in range(K_FLOAT):
            m.must(m.join("out%d" % i, CROWD_GROSS))
        m.must(m.join("early", EARLY_GROSS))
        m.must(m.join("prop", PROP_GROSS))
        self.paid_in0 = m.dollars_in
        m.run_days(30 + 7)
        assert m.phase == "curve", m.phase
        self.v0 = m.value_per_share_usd()
        self.start_pot = m.switch_info["pot"]
        self.t = 0
        self.x = 0.0
        self.arb_profit = Fr(0)
        self.late_paid = 0
        self.last_treasury = m.treasury
        self.beliefs = {a: math.exp(rnd.gauss(0, 0.30)) for a in ["out%d" % i for i in range(K_FLOAT)] + ["prop", "early"]}
        self.with_late = with_late
        self.market_usd = None
        self.wound_t = None
        self.fired_via = None

    # ---- the float (outside holders): one pool, spread equally over ten accounts
    def float_names(self):
        return ["out%d" % i for i in range(K_FLOAT)]

    def float_total(self):
        return sum(self.m.bal.get(a, 0) for a in self.float_names())

    def float_take(self, n):
        """Take n Shares out of the float, proportionally, into the account 'arb'."""
        m = self.m
        tot = self.float_total()
        left = n
        for a in self.float_names():
            b = m.bal.get(a, 0)
            part = min(b, n * b // tot) if tot else 0
            if part:
                m.transfer(a, "arb", part)
                left -= part
        for a in self.float_names():
            if left <= 0:
                break
            part = min(m.bal.get(a, 0), left)
            if part:
                m.transfer(a, "arb", part)
                left -= part
        assert left == 0

    def float_give(self, n):
        m = self.m
        each = n // K_FLOAT
        for a in self.float_names():
            if each:
                m.transfer("arb", a, each)
        rest = n - each * K_FLOAT
        if rest:
            m.transfer("arb", "out0", rest)

    # ---- arbitrageurs: fee-aware (they only trade when the gap pays after the 2% fee and any tribute)
    def arbitrage(self, tau=Fr(3, 1000)):
        m = self.m
        if m.phase != "curve" or m.market is None or m.supply == 0:
            return
        M = m.market
        fee = Fr(m.p.fee_bps, 10 ** 4)
        f, e = m.p.entry_tribute, m.p.exit_tribute
        cp = m.curve_price()
        buy_cap = M * (1 - fee) * (1 - f) / (1 + tau)          # buy while the next Share costs less than M (all in)
        sell_floor = M * (1 + tau) / (1 - e)                      # sell on the curve while it pays more than M (after the tribute)
        if cp < buy_cap:
            hi, lo = max(1, int(m.reserve * ARB_DAILY_CAP)), 0           # arbitrageurs move at most a quarter of the reserve a day
            if self.arb_capital is not None:
                hi = min(hi, self.arb_capital)
            while hi - lo > max(1, lo >> 20):             # to one part in a million; the trade itself is exact
                mid = (lo + hi + 1) // 2
                q = m.quote_buy(mid)
                if q["ok"] and q["price_after"] <= buy_cap:
                    lo = mid
                else:
                    hi = mid - 1
            if lo > 0:
                r = m.join("arb", lo)
                if r:
                    if self.arb_capital is not None:
                        self.arb_capital -= lo
                    self.arb_profit += r.shares * M - lo
                    self.float_give(r.shares)
        elif cp > sell_floor:
            avail = self.float_total()
            lo, hi = 0, avail
            while hi - lo > max(1, lo >> 20):
                mid = (lo + hi + 1) // 2
                q = m.quote_sell(mid)
                if q["ok"] and q["price_after"] >= sell_floor and q["gross"] <= m.reserve * ARB_DAILY_CAP:
                    lo = mid
                else:
                    hi = mid - 1
            if lo > 0:
                self.float_take(lo)
                r = m.take_out("arb", lo)
                if r:
                    self.arb_profit += r.dollars - lo * M
                else:
                    self.float_give(lo)

    # ---- the vote (G1): voters decide by what they believe a Share is worth against what the project holds per Share
    def vote_round(self):
        m, gc = self.m, self.gcfg
        if not (gc and gc["mode"] == "G1") or m.phase != "curve":
            return
        vp = m.votes["winddown"]
        if vp.open is None and not vp.passed and m.guard_eligible():
            if m.propose("winddown", "prop"):
                V = m.value_per_share_usd()
                worth0 = self.v0 * Fr(fr_float(self.scen["g"](self.t)))
                for a, b in self.beliefs.items():
                    if self.vrnd.random() < 0.6 and m.bal.get(a, 0) > 0:        # 60% of holders turn out
                        m.vote("winddown", a, V >= worth0 * fr_float(b))
                self.voted = True

    def step(self):
        m, t = self.m, self.t
        sc = self.scen
        self.x = self.x * (1 - THETA_X) + SIGMA_X * self.rnd.gauss(0, 1)
        mult = sc["g"](t) * math.exp(self.x + sc["shift"](t))
        self.market_usd = self.v0 * fr_float(mult)
        gc = self.gcfg
        if gc and self.anticipate and m.supply:
            # The market prices the guard in: nobody sells for less than the wind-down would pay, less a waiting discount of 0.1% a day
            # (D days, the notice) and, for a vote, a flat 5% chance the vote fails.
            wait = gc["days"] + gc.get("notice", 0) + (7 if gc["mode"] == "G1" else 0)
            disc = Fr(wait, 1000) + (Fr(5, 100) if gc["mode"] == "G1" else 0)
            floor = m.value_per_share_usd() * (1 - Fr(gc["margin"]).limit_denominator(1000)) * (1 - disc)
            self.market_usd = max(self.market_usd, floor)
        m.set_market_price(self.market_usd)
        if self.with_late and t == LATE_DAY and m.phase == "curve":
            r = m.join("late", LATE_GROSS)
            if r:
                self.late_paid = LATE_GROSS
        self.arbitrage()
        self.vote_round()
        self.last_treasury = m.treasury
        m.advance_day()
        self.t += 1
        if m.phase == "wound" and self.wound_t is None:
            self.wound_t = self.t
        return m.phase != "wound"

    def run(self, days=YEAR):
        while self.t < days and self.step():
            pass
        self.m.assert_conserved()
        return self

    def outcome(self):
        """The result at the end (or at the wind-down): what each tracked backer takes out now, in paid-in multiples, and so on."""
        m = self.m
        f = m.fork()
        res = {}
        for a, paid in (("early", EARLY_GROSS), ("late", self.late_paid)):
            if f.bal.get(a, 0) and paid:
                r = f.take_out(a)
                res[a] = Fr(r.dollars, paid) if r else Fr(0)
            else:
                res[a] = None
        fl = m.fork()
        ex = fl.exit_all()
        fl.assert_conserved()
        floor = min((Fr(c, fa) for (_, n, c, _, fa) in ex if fa > 0), default=Fr(1))
        wound = m.phase == "wound"
        treasury_end = self.last_treasury if wound else m.treasury
        return dict(early=res["early"], late=res["late"], floor=floor, spent=m.spent, treasury=treasury_end, wound_t=self.wound_t,
                    arb=self.arb_profit, slipped=m.slipped, refused=sum(m.refused.values()), phase=m.phase,
                    early_mkt=Fr(m.bal.get("early", 0)) * (m.market or 0) / EARLY_GROSS if m.market else None)


def baseline_outcome(scen):
    """The same project that never switches: it stays at pot value (take out any day at the pot's value per Share)."""
    sc = SCEN[scen]
    m = rc.Machine(params(B(1), notice=0, allowance_ppm=1000), trigger=rc.Never())
    for i in range(K_FLOAT):
        m.join("out%d" % i, CROWD_GROSS)
    m.join("early", EARLY_GROSS)
    m.join("prop", PROP_GROSS)
    m.run_days(30 + 7 + LATE_DAY)
    m.join("late", LATE_GROSS)
    m.run_days(YEAR - LATE_DAY)
    m.assert_conserved()
    f = m.fork()
    early = Fr(f.take_out("early").dollars, EARLY_GROSS)
    late = Fr(f.take_out("late").dollars, LATE_GROSS)
    ex = m.fork().exit_all()
    floor = min(Fr(c, fa) for (_, n, c, _, fa) in ex if fa > 0)
    return dict(early=early, late=late, floor=floor, spent=m.spent, treasury=0, wound_t=None, arb=Fr(0), slipped=m.slipped, refused=0, phase="open")


def fx(x, w=5):
    return ("%*.2f" % (w, float(x))) if x is not None else "%*s" % (w, "-")


def row(label, o):
    return "%-34s %6s | %5s %5s %5s | %8s %8s | %8s | %3d/%-3d" % (
        label, ("d%d" % o["wound_t"]) if o["wound_t"] else "-", fx(o["early"]), fx(o["late"]), fx(o["floor"]), usd(o["spent"]), usd(o["treasury"]),
        usd(o["arb"]), o["slipped"], o["refused"])


def s6_scenarios():
    head("6. MARKET SCENARIOS ON THE EXACT LEDGER: an outside market, arbitrageurs, and each guard")
    print("Project: ten crowd accounts of $98,000, 'early' $20,000 and 'prop' $30,000 back on day 0 at pot value (pot about $1.0M; the team's\n"
          "Phase 1 allowance is 0.10%% of the pot a day); 30-day window, 7-day notice, then the curve. A new backer 'late' puts in $20,000 on curve\n"
          "day 120. An outside market sets a price (value at the switch x the scenario's worth x exp(sentiment); sentiment: sigma %.2f, pulls back\n"
          "%.0f%% a day). Arbitrageurs buy on the curve when it is cheaper than the market after the 2%% fee and sell into it when it pays more.\n"
          "Columns: 'wound' = the day (after the switch) the wind-down happened; early/late = cash each would take out at the end (or at the\n"
          "wind-down) divided by what they paid in; floor = the worst payout fraction of ANY holder if everyone then left one after another (1.00 = no\n"
          "holder loses to order); team = money the team has reached (all spending, Phase 1 included); treasury = money left in the treasury at the\n"
          "end (or just before the wind-down); arbs = what arbitrageurs made (the outside traders on the other side pay it, not the project's reserve);\n"
          "slip/ref = take-outs paid under value / refused actions. 'stay at pot value' = the same project that never switches (Phase 1 for good, the\n"
          "team's allowance 0.10%% of the whole pot a day, no outside market can touch it). One seed per row (seed 1); section 7 repeats the guards over\n"
          "eight seeds." % (SIGMA_X, THETA_X * 100))
    curves = [B(Fr(3, 4)), B(Fr(1, 2)), L(Fr(1, 2)), L(Fr(1, 4))]
    guards = [None, dict(mode="G2", days=30, margin=0.20), dict(mode="G2", days=60, margin=0.10),
              dict(mode="G1", days=14, margin=0.10, quorum=Fr(1, 5), thr=Fr(3, 5))]
    results = {}
    for scen in SCEN_ORDER:
        sub("scenario '%s': %s" % (scen, SCEN[scen]["what"]))
        print("%-34s %6s | %5s %5s %5s | %8s %8s | %8s | %s" % ("setting | guard", "wound", "early", "late", "floor", "team", "treasury", "arbs", "slip/ref"))
        o = baseline_outcome(scen)
        results[(scen, "baseline", "-")] = o
        print(row("stay at pot value (no switch)", o))
        for s in curves:
            for gc in guards:
                w = World(s, gc, scen).run()
                o = w.outcome()
                results[(scen, lab(s), glab(gc))] = o
                print(row("%s | %s" % (lab(s), glab(gc)), o))
    return results


# ------------------------------------------------------------------------------------------------ section 6b, 6c
GUARDS_MAIN = [None, dict(mode="G2", days=30, margin=0.20), dict(mode="G2", days=60, margin=0.10),
               dict(mode="G1", days=14, margin=0.10, quorum=Fr(1, 5), thr=Fr(3, 5)),
               dict(mode="G1", days=30, margin=0.10, quorum=Fr(1, 3), thr=Fr(2, 3))]
HEALTHY = ("growth", "dip")
SHOULD_FIRE = ("bad news", "hype-crash", "idle team", "hoarding", "burning", "slow fade")
NSEEDS_6B = 8


def med_f(xs):
    xs = sorted(x for x in xs if x is not None)
    return xs[len(xs) // 2] if xs else None


def s6b_seeds():
    head("7. THE SAME GUARDS OVER %d SEEDS (exact ledger): how often each wind-down happens, and how soon" % NSEEDS_6B)
    print("Each cell: wound-down in n of %d seeded years (median day after the switch) | median early backer cash / paid-in | median team money reached.\n"
          "Healthy scenarios (a wind-down is a MISTAKE): growth, dip. Scenarios where a wind-down is the point: bad news, hype-crash, idle team,\n"
          "hoarding, burning, slow fade. 'flat' is borderline (the market thinks the Shares are worth exactly what the project held at the switch)." % NSEEDS_6B)
    summary = {}
    for s in (B(Fr(3, 4)), L(Fr(1, 2))):
        sub("curve: %s" % lab(s))
        print("%-12s | " % "scenario" + " | ".join("%-27s" % glab(g) for g in GUARDS_MAIN[1:]))
        for scen in SCEN_ORDER:
            cells = []
            for g in GUARDS_MAIN[1:]:
                outs = [World(s, g, scen, seed=sd).run().outcome() for sd in range(1, NSEEDS_6B + 1)]
                nw = sum(1 for o in outs if o["wound_t"])
                mw = med_f([o["wound_t"] for o in outs])
                me = med_f([o["early"] for o in outs])
                ms = med_f([o["spent"] for o in outs])
                summary[(lab(s), scen, glab(g))] = (nw, mw, me, ms)
                cells.append("%2d/%d %-5s | %4s | %7s" % (nw, NSEEDS_6B, ("d%d" % mw) if mw else "-", fx(me, 4), usd(ms)))
            print("%-12s | " % scen + " | ".join("%-27s" % c for c in cells))
    sub("Wind-downs by mistake vs. wind-downs that were needed (both curves, all %d seeds)" % NSEEDS_6B)
    print("%-26s | %-34s | %s" % ("guard", "healthy years wound down by mistake", "bad years caught within the year (of %d x %d)" % (len(SHOULD_FIRE), NSEEDS_6B)))
    for g in GUARDS_MAIN[1:]:
        for sl in (lab(B(Fr(3, 4))), lab(L(Fr(1, 2)))):
            fm = sum(summary[(sl, sc, glab(g))][0] for sc in HEALTHY)
            ca = sum(summary[(sl, sc, glab(g))][0] for sc in SHOULD_FIRE)
            print("%-26s | %2d of %d  (%-14s)           | %d of %d" % (glab(g), fm, len(HEALTHY) * NSEEDS_6B, sl, ca, len(SHOULD_FIRE) * NSEEDS_6B))
    return summary


def s6c_naive():
    head("8. IF THE MARKET DOES NOT TRUST THE GUARD (nobody prices the wind-down in): who gets the treasury?")
    print("Same project and scenarios, curve Bancor w=3/4 and linear phi=1/2, guard G2 D=30 margin 20%. Two markets: 'prices it in' (nobody sells\n"
          "below what the wind-down would pay, less a waiting discount) and 'ignores it' (the outside price follows the project's worth only).\n"
          "With the guard ignored, arbitrageurs keep selling outside holders' Shares into the curve while the project is under value, so the\n"
          "Shares that are left (and the treasury they claim) belong to the few who did not sell: that is a transfer from the sellers.")
    print("%-12s %-22s %-10s | %6s %5s %5s | %9s" % ("scenario", "curve", "market", "wound", "early", "late", "outside holders' share of the pool at the wind-down"))
    for scen in ("bad news", "hype-crash", "hoarding", "idle team"):
        for s in (B(Fr(3, 4)), L(Fr(1, 2))):
            for ant in (True, False):
                w = World(s, dict(mode="G2", days=30, margin=0.20), scen, anticipate=ant).run()
                o = w.outcome()
                m = w.m
                out_sh = sum(m.bal.get(a, 0) for a in w.float_names())
                share = Fr(out_sh, m.supply) if m.supply else Fr(0)
                print("%-12s %-22s %-10s | %6s %5s %5s | %s of Shares left (%s tracked backers: early+prop+late hold the rest)" % (
                    scen, lab(s), "prices in" if ant else "ignores", ("d%d" % o["wound_t"]) if o["wound_t"] else "-", fx(o["early"]), fx(o["late"]), pc(share, 1),
                    pc(1 - share, 1)))


# ------------------------------------------------------------------------------------------------ section 9
def s9_tribute_funding():
    head("9. HOW A GROWING PROJECT FUNDS ITSELF AFTER THE SWITCH: the entry tribute f (and exit tribute e)")
    CAP = 2_000_000 * D
    print("After the switch the team can reach only the treasury. At the switch that is (1 - reserve share) of the pot, and it then shrinks by the\n"
          "spend rate; the reserve (the rest of the pot plus every later buy, less the tribute) cannot be spent. So with f = 0 a project whose Shares\n"
          "the market values at x3 still has only its first treasury to spend. Tribute is what makes new money reachable. Same project as section 6,\n"
          "guard G2 D=30 margin 20% (outside price), seed 1. 'growth' and 'hype-crash' here have only $2,000,000 of new buying money in the year (a\n"
          "market that wants x3 a Share but has $2M to spend), so the price may stay under the market's. 'team reach' = money the team reached in the\n"
          "year (spent + still in the treasury); 'reserve' = what is in the reserve at the end.")
    print("%-30s %-11s | %-12s %-11s %-12s | %5s %5s | %s" % ("setting", "scenario", "team reach", "(spent)", "reserve", "early", "late", "wound"))
    gc = dict(mode="G2", days=30, margin=0.20)
    for s in (B(Fr(3, 4)), B(Fr(3, 4), Fr(1, 10)), B(Fr(3, 4), Fr(1, 5)), B(Fr(3, 4), Fr(1, 4)), B(Fr(3, 4), Fr(1, 10), Fr(1, 50)),
              L(Fr(1, 2)), L(Fr(1, 2), Fr(1, 10)), L(Fr(1, 2), Fr(3, 10))):
        for scen in ("growth", "flat", "hype-crash"):
            w = World(s, gc, scen, arb_capital=None if scen == "flat" else CAP).run()
            o = w.outcome()
            m = w.m
            reach = o["spent"] + o["treasury"]
            print("%-30s %-11s | %-12s %-11s %-12s | %5s %5s | %s" % (lab(s), scen, usd(reach), usd(o["spent"]), usd(m.reserve) if m.phase != "wound" else "(wound)",
                                                                      fx(o["early"]), fx(o["late"]), ("d%d" % o["wound_t"]) if o["wound_t"] else "-"))
    sub("A tribute above the limit makes a healthy growing project look 'under value' to a guard that reads the CURVE's own price")
    print("Bancor w=3/4, growth with no limit on buying money (x3 a Share). Limit for large growth: price / value tends to (1 - f) / w, so the guard\n"
          "(margin 10%%) sees 'under value' for good once (1 - f) / w < 0.90, that is f > 1 - 0.9 w = %s." % pc(1 - Fr(9, 10) * Fr(3, 4), 1))
    for f in (Fr(1, 4), Fr(2, 5), Fr(1, 2)):
        s = B(Fr(3, 4), f)
        for src in ("market", "curve"):
            g2 = dict(mode="G2", days=30, margin=0.10, source=src)
            w = World(s, g2, "growth").run()
            o = w.outcome()
            print("  %-26s guard reads %-18s | %s" % (lab(s), "the outside price" if src == "market" else "the curve's own price",
                                                    ("WOUND DOWN on day %d: a healthy project (early backer takes out %sx)" % (o["wound_t"], fx(o["early"]).strip())) if o["wound_t"] else "not wound down"))
    print("\nReading: the entry tribute is what pays the team after the switch (10% of every buy at f = 10%); it is paid by buyers, so it lowers\n"
          "what a late buyer gets back (rows 'late'), and above its limit it makes the guard misfire if it reads the curve's price.")


# ------------------------------------------------------------------------------------------------ section 7
def vote_passes(a, q, y, voters, yes_voters, total=10):
    """Exact: does the vote pass? Attacker holds share `a` of supply and votes yes; the other (1 - a) is `total` equal accounts, `voters`
    of them vote, `yes_voters` of those vote yes. Weights are as of the proposal (snapshot)."""
    a = Fr(a)
    honest_each = (1 - a) / total
    yes = a + honest_each * yes_voters
    no = honest_each * (voters - yes_voters)
    cast = yes + no
    return cast >= q and yes / cast > y


def s7_votes():
    head("10. BUYING A VOTE TO WIND A PROJECT DOWN (G1): what share an attacker must own, and when it pays")
    print("State: a project on the curve whose market price has sat under (1 - margin) x value for D days, so a wind-down vote may be raised. An\n"
          "attacker buys Shares from the outside market at the low price, raises the vote, wins it, and takes out at value (no fee, no tribute\n"
          "on a wind-down). Votes count the Shares held when the vote was raised ('snapshot_held'), so buying AFTER the proposal gives nothing;\n"
          "buying BEFORE it (during the D days) is the attack. The other holders are ten equal accounts; 'turnout' of them vote and a third of\n"
          "those vote yes (they want out). The attack pays only if the market price does not rise by more than the dip when he buys: a dip to\n"
          "70% of value is a 43% room, so if buying a* of all Shares would lift the price more than 43% the attacker loses.")
    sets = [("q 10% y 50%", Fr(1, 10), Fr(1, 2)), ("q 20% y 60%", Fr(1, 5), Fr(3, 5)), ("q 33% y 66%", Fr(1, 3), Fr(2, 3)), ("q 40% y 75%", Fr(2, 5), Fr(3, 4))]
    print("\n%-14s | %-30s | %-30s" % ("rule", "honest turnout 3 of 10 (yes: 1)", "honest turnout 6 of 10 (yes: 2)"))
    print("%-14s | %-30s | %-30s" % ("", "attacker must own", "attacker must own"))
    star = {}
    for name, q, y in sets:
        cells = []
        for voters, yes_v in ((3, 1), (6, 2)):
            found = None
            for k in range(0, 1001):
                a = Fr(k, 1000)
                if a > 0 and vote_passes(a, q, y, voters, yes_v):
                    found = a
                    break
            star[(name, voters)] = found
            cells.append("%s of all Shares" % (pc(found, 1) if found is not None else "more than 100%"))
        print("%-14s | %-30s | %-30s" % (name, cells[0], cells[1]))
    # verify one threshold per rule against the machine's own vote (exact Shares, real VoteProcess)
    for name, q, y in sets:
        for voters, yes_v in ((3, 1), (6, 2)):
            a = star[(name, voters)]
            if a is None:
                continue
            for aa, expect in ((a, True), (a - Fr(1, 1000), False)):
                if aa <= 0:
                    continue
                g = rc.Guard("G1", days=14, margin=Fr(1, 10), price_source="market")
                vp = rc.VoteProcess(quorum=q, threshold=y, period_days=7, min_age_days=0, cooldown_days=7, proposer_min=Fr(1, 100), weight_basis="snapshot_held")
                m = at_switch(B(Fr(3, 4)), [("h%d" % i, 100_000 * D) for i in range(10)], guard=g, votes={"winddown": vp})
                S = m.supply
                for i in range(10):                                            # the attacker bought `aa` of all Shares from them, in equal parts
                    n = int(aa * S) // 10
                    m.transfer("h%d" % i, "atk", n)
                m.set_market_price(m.value_per_share_usd() * Fr(7, 10))
                m.run_days(14)
                assert m.guard_eligible()
                assert m.propose("winddown", "atk")
                m.vote("winddown", "atk", True)
                hs = ["h%d" % i for i in range(10)]
                for i in range(voters):
                    m.vote("winddown", hs[i], i < yes_v)
                m.run_days(7)
                rec = m.votes["winddown"].record
                passed = bool(rec and rec[-1][1] == "passed")
                assert passed == expect or abs(int(aa * S) // 10 * 10 / S - float(aa)) > 1e-6, (name, voters, aa, passed, expect)
    print("\n(Checked against the machine's own VoteProcess at the threshold and one thousandth below it.)")
    sub("When does buying that much pay? A $1,000,000 project, the market at 70% of value (a 30% dip), 10 days of price lift not counted")
    print("The attacker pays the market price, which rises as he buys; he takes out at value ($1,000,000 in all). Break-even: he loses money if his\n"
          "buying lifts the average price he pays by more than value / market - 1 = %s." % pc(Fr(10, 7) - 1, 0))
    print("%-14s %-9s | %-9s | %-12s %-12s %-14s | %s" % ("rule", "turnout", "needs", "pays (no lift)", "takes out", "profit (no lift)", "profit if his buying lifts the price 20%"))
    for name, q, y in sets:
        for voters in (3, 6):
            a = star[(name, voters)]
            pot = 1_000_000 * D
            pay = a * pot * Fr(7, 10)
            out = a * pot
            print("%-14s %-9s | %-9s | %-14s %-12s %-16s | %s" % (name, "%d of 10" % voters, pc(a, 1), usd(pay), usd(out), usd(out - pay), usd(out - pay * Fr(6, 5))))
    print("\nWho loses: holders who vote no because they think their Shares are worth more than the wind-down pays are taken out at value anyway.\n"
          "For a project the market values at 1.2 x what it holds, that is a 20%% loss on each such Share: up to %s per $1M of project if every holder\n"
          "disagreed. The honest holders cannot stop a vote they lose; they can only vote, so the bars (quorum, yes share) are the defence." % usd(Fr(1, 5) * 1_000_000 * D))


# ------------------------------------------------------------------------------------------------ section 8
def last_fraction(s, n=100):
    m = at_switch(s, equal_holders(n, 10_000 * D))
    res, _ = sequential_exit(m, ["h%d" % i for i in range(n)])
    return res[-1][3], res[n // 2 - 1][3]


def raise_to_multiple(s, mult, pot=1_000_000):
    """Buy until the supply is `mult` times its value at the switch. Returns (money paid in, price/value-at-switch, reserve / (price x supply),
    treasury share of the pot)."""
    m = build_pot(s, pot * D)
    S0, v0 = m.supply, m.value_per_wei()
    target = (mult - 1) * S0
    lo, hi = 1, 10 ** 6 * m.reserve + 10 ** 12
    while lo < hi:
        mid = (lo + hi) // 2
        q = m.quote_buy(mid)
        if q["ok"] and q["shares"] >= target:
            hi = mid
        else:
            lo = mid + 1
    r = m.must(m.join("g", lo))
    m.assert_conserved()
    return lo, m.curve_price() / v0, Fr(m.reserve) / (m.curve_price() * m.supply), m


def raise_to_price(s, mult, pot=1_000_000):
    """Buy until the marginal price is `mult` times the price at the switch. Returns (money paid in, supply multiple)."""
    m = build_pot(s, pot * D)
    S0, p0 = m.supply, m.curve_price()
    lo, hi = 1, 10 ** 6 * m.reserve + 10 ** 12
    while lo < hi:
        mid = (lo + hi) // 2
        q = m.quote_buy(mid)
        if q["ok"] and q["price_after"] >= mult * p0:
            hi = mid
        else:
            lo = mid + 1
    r = m.must(m.join("g", lo))
    m.assert_conserved()
    return lo, Fr(m.supply, S0)


def s8_compare():
    head("11. BANCOR AGAINST LINEAR, SIDE BY SIDE (pairs with the same reserve share, so the same team money at the switch)")
    print("A linear curve with slope phi and a Bancor curve with w = 1 - phi/2 put the same share of the pot in the reserve (so the same money in the\n"
          "treasury). Everything below is computed by machine on a $1M pot, f = e = 0, 2% fee.")
    pairs = [(B(Fr(7, 8)), L(Fr(1, 4))), (B(Fr(3, 4)), L(Fr(1, 2))), (B(Fr(2, 3)), L(Fr(2, 3))), (B(Fr(5, 8)), L(Fr(3, 4))), (B(Fr(9, 16)), L(Fr(9, 10)))]
    print("\n%-16s %-16s | %-32s | %-26s | %-40s" % ("Bancor", "Linear", "100 backers leave (50th / last)", "$10k / $100k buy cost", "price x2: money paid in (supply multiple)"))
    for b, l in pairs:
        cells = []
        for s in (b, l):
            last, mid = last_fraction(s)
            c10, c100 = _buy_cost(s, 1_000_000, 10_000), _buy_cost(s, 1_000_000, 100_000)
            paid, mult = raise_to_price(s, 2)
            cells.append(("%.3f / %.3f" % (float(mid), float(last)), "%s / %s" % (pc(c10, 1), pc(c100, 1)), "%s (x%.1f)" % (usd(paid), float(mult))))
        print("%-16s %-16s | %-32s | %-26s | %s" % (lab(b), lab(l), cells[0][0] + "  |  " + cells[1][0],
                                                     cells[0][1] + "  |  " + cells[1][1], cells[0][2] + "  |  " + cells[1][2]))
    sub("What a growing project looks like (money paid in to get there; price against the start; reserve / (price x Shares) = how much of the price is backed)")
    print("%-18s | %-10s | %-14s %-10s %-9s | %-14s %-10s %-9s" % ("setting", "", "supply x3: paid", "price x", "backed", "supply x10: paid", "price x", "backed"))
    for s in (B(Fr(3, 4)), L(Fr(1, 2)), B(Fr(1, 2)), L(Fr(9, 10))):
        a3, p3, c3, _ = raise_to_multiple(s, 3)
        a10, p10, c10, _ = raise_to_multiple(s, 10)
        print("%-18s | %-10s | %-14s %-10.2f %-9s | %-14s %-10.2f %-9s" % (lab(s), "", usd(a3), float(p3), pc(c3, 0), usd(a10), float(p10), pc(c10, 0)))
    sub("The same hype-and-crash year, no guard and with the guard G2 (D=30, margin 20%): a backer who joins on curve day 120 near the top")
    print("%-18s %-14s | %5s %5s | %s" % ("setting", "guard", "early", "late", "team reached / treasury left"))
    for b, l in pairs[1:2] + pairs[3:4]:
        for s in (b, l):
            for gc in (None, dict(mode="G2", days=30, margin=0.20)):
                w = World(s, gc, "hype-crash").run()
                o = w.outcome()
                print("%-18s %-14s | %5s %5s | %s / %s" % (lab(s), glab(gc), fx(o["early"]), fx(o["late"]), usd(o["spent"]), usd(o["treasury"])))
    print("\nReading: at the same reserve share the two curves agree to within a point or two on slippage; the one clear difference is the last backer\n"
          "out (linear: about 1 - phi of their slice; Bancor: near zero) and, as the project grows, what the price does. For the same RISE IN PRICE\n"
          "Bancor takes in several times more money than linear (it needs far more Shares to lift the price); for the same rise in Shares, linear\n"
          "lifts the price faster and backs less of it (63% at x3, 55% at x10; Bancor keeps w). Linear needs a square root; Bancor with w = 3/4\n"
          "needs a 4th-power root and w = 5/8 an 8th (the model limits w to sixteenths for that reason).")


def s12_recommend():
    import contextlib
    import io
    head("12. RANGES TO CARRY FORWARD (every number below is recomputed here; 'JUDGEMENT' = for the outside expert or the owner, not for a model)")
    with contextlib.redirect_stdout(io.StringIO()):
        g5 = s5_guard()
    l14, _ = last_fraction(L(Fr(1, 4)))
    l12, _ = last_fraction(L(Fr(1, 2)))
    b78, _ = last_fraction(B(Fr(7, 8)))
    b34, _ = last_fraction(B(Fr(3, 4)))
    b12, _ = last_fraction(B(Fr(1, 2)))
    cc = {}
    for pot in (1_000_000, 10_000_000):
        for nm, s in (("L14", L(Fr(1, 4))), ("L12", L(Fr(1, 2))), ("B78", B(Fr(7, 8))), ("B34", B(Fr(3, 4)))):
            cc[(nm, pot)] = _buy_cost(s, pot, 100_000)
    cov3 = raise_to_multiple(L(Fr(1, 2)), 3)[2]
    cov10 = raise_to_multiple(L(Fr(1, 2)), 10)[2]
    p10b = raise_to_multiple(B(Fr(3, 4)), 10)[1]
    p10l = raise_to_multiple(L(Fr(1, 2)), 10)[1]
    ft, fw = rate(g5["typical"]["premium"][(0.2, 30)]), rate(g5["wild"]["premium"][(0.2, 30)])
    dip = rate(g5["typical"]["dip25"][(0.2, 30)], 100, 135)
    bad = sorted(v - 100 for v in g5["typical"]["bad"][(0.2, 30)] if v is not None and v >= 99)
    onset_idle = 30 + math.ceil(-math.log(0.8) / 0.004)
    idle = sorted(v - onset_idle for v in g5["typical"]["idle"][(0.2, 30)] if v is not None and v >= onset_idle - 1)
    ft60, fw60 = rate(g5["typical"]["premium"][(0.1, 60)]), rate(g5["wild"]["premium"][(0.1, 60)])
    g2 = dict(mode="G2", days=30, margin=0.20)
    g1 = dict(mode="G1", days=14, margin=0.10, quorum=Fr(1, 5), thr=Fr(3, 5))
    led = {}
    for tag, gc in (("g2", g2), ("g1", g1)):
        for scen in ("growth", "dip", "bad news", "idle team", "hoarding", "burning"):
            outs = [World(L(Fr(1, 2)), gc, scen, seed=sd).run().outcome() for sd in range(1, 7)]
            led[(tag, scen)] = (sum(1 for o in outs if o["wound_t"]), med_f([o["wound_t"] for o in outs]), med_f([o["early"] for o in outs]), med_f([o["treasury"] for o in outs]))
    g1_mistakes = {lab(s): sum(sum(1 for sd in range(1, 7) if World(s, g1, sc, seed=sd).run().m.phase == "wound") for sc in ("growth", "dip"))
                   for s in (B(Fr(3, 4)), L(Fr(1, 2)))}
    hc = {lab(s): World(s, None, "hype-crash").run().outcome() for s in (B(Fr(3, 4)), L(Fr(1, 2)))}
    a1 = next(Fr(k, 1000) for k in range(1, 1001) if vote_passes(Fr(k, 1000), Fr(1, 5), Fr(3, 5), 3, 1))
    a2 = next(Fr(k, 1000) for k in range(1, 1001) if vote_passes(Fr(k, 1000), Fr(1, 3), Fr(2, 3), 6, 2))
    notice = {n: 1 - (1 - Fr(1, 1000)) ** n for n in (7, 30, 60)}
    tw = World(L(Fr(1, 2)), dict(mode="G2", days=14, margin=0.10), "dip", anticipate=False).run().outcome()
    tw0 = World(L(Fr(1, 2)), None, "dip", anticipate=False).run().outcome()
    lb, ll = hc[lab(B(Fr(3, 4)))], hc[lab(L(Fr(1, 2)))]
    print("""
CURVE
  * Linear curve, slope phi between 1/4 and 1/2: reserve %s to %s of the pot at the switch, treasury %s to %s. It is the only one of the two with
    a floor: 100 backers leaving one after another, the last gets %.3f of their slice at phi = 1/4 and %.3f at phi = 1/2; Bancor gets %.3f at w = 7/8,
    %.3f at w = 3/4 and %.3f at w = 1/2. At the same reserve share slippage agrees to within a point or two: a $100,000 buy costs %s (phi=1/4),
    %s (phi=1/2) against %s (w=7/8) and %s (w=3/4) in a $1M pot, and %s / %s / %s / %s in a $10M pot (2.0%% is the platform fee alone).
    Linear needs only a square root. What linear gives up: as the project grows its price rises faster (supply x10: price x%.2f against Bancor
    3/4's x%.2f) and less of the price is backed (%s at supply x3, %s at x10; Bancor keeps w). In the hype-and-crash year that cost nothing: with
    no guard the early backer takes out %.2f and the late one %.2f (linear 1/2) against %.2f and %.2f (Bancor 3/4). JUDGEMENT: floor against growth.
  * JUDGEMENT: how much of the backers' pot may become the team's treasury at the switch. Every point is money a backer cannot take out on the
    curve (section 1): %s at phi = 1/4, %s at phi = 1/2. A founder who needs more spending room should get it from the entry tribute (only new
    buyers pay it), not from existing backers' money.
TRIBUTE AND SPENDING
  * Entry tribute f: 0 to 10%%, and never above phi / (1 + phi) at the start (%s at phi = 1/4, %s at phi = 1/2) if the guard reads the curve's
    own price. It is the only thing that makes new money reachable (section 9) and a point of cost on every round trip (2%% fee + f + e). JUDGEMENT.
  * Exit tribute e: 0 to 2%% (it taxes leavers and slows a run). JUDGEMENT.
  * Treasury spend rate: money per day equal to Phase 1's 0.10%% of the pot needs %s a day of the treasury at phi = 1/4 and %s at phi = 1/2
    (section 2). A rate of 1%% a day burns the treasury inside the guard's wait: in the 'burning' year the wind-down finds %s left of %s and
    the early backer takes out %.2f of what they paid (against %.2f for a team that hoards).
NOTICE
  * 30 days or more: a backer who looks once a month is sure to see it only then (7 days reaches %s of them, 30 days all; section 2); at most
    60. The backers' pot keeps paying the Phase 1 allowance meanwhile (%s of the pot in 7 days, %s in 30, %s in 60). The notice length does
    not change the front-run (it costs the fee plus the curve's slope).
GUARD
  * Automatic (G2) on the outside price, margin 20%%, D = 30 days: in the seeded market it winds down %s of healthy years in typical sentiment and %s
    in wild sentiment, and %s of years with a 25-day 26%% dip. It catches a bad-news crash after a median of %d days and an idle team %d days after
    the market first sits 20%% under value (section 5). On the exact ledger (linear 1/2, six seeds): healthy years wound down: growth %d of 6, dip %d
    of 6; wound down: bad news %d of 6 (median day %s), idle team %d of 6 (day %s), hoarding %d of 6 (day %s, %s back to backers from the
    treasury), burning %d of 6 (day %s, the early backer gets %.2f).
  * A twitchier guard is a real cost (section 5b): G2 with D = 14 and margin 10%% winds down the healthy project in the 25-day dip on day %d, hands back
    the treasury (%s) and stops the work; the early backer takes out %.2f instead of %.2f.
  * More cautious: margin 10%%, D = 60: wrongly winds down %s (typical) and %s (wild) of healthy years in the seeded market, and is a month slower.
  * A vote (G1) with D = 14, margin 10%%, quorum 20%%, yes above 60%% is about ten days faster than that G2 (bad news: day %s, idle team day %s)
    and the voters' own beliefs filter dips (mistaken wind-downs in 12 healthy years: %s), but it can be bought: an attacker needs %s of all Shares
    if only 3 in 10 holders turn out, and %s with quorum 33%%, yes above 66%% and 6 in 10 turning out (section 10). JUDGEMENT: vote or automatic.
  * The guard needs a price to read: an outside market, or the curve's own price after net selling (with arbitrageurs the two sit within the
    2%% fee band). With neither it never fires.
  * The guard works best when the market believes it: a market that ignores it lets arbitrageurs drain the reserve into the few who stay (section 8).
FLAGGED FOR AFTER THE PILOTS (no contract is touched here)
  * The treasury counts as part of the wind-down value. That makes a wind-down a transfer from whoever paid the tribute to whoever holds Shares
    that day. If that is not wanted the guard and the payout should use the reserve alone (the treasury returning to the buyers who funded it).
  * A guard needs an outside price that cannot be pushed around cheaply (section 5 assumes noise only; manipulation of the outside price is not
    modelled here).

NOTES ON THE CORE MODEL (ragequit_curve.py; not edited)
  * A Machine deep-copies the `votes` and `guard` it is given: read results from m.votes[name], not from the VoteProcess you passed in.
  * `Machine.arbitrage` pushes the curve to the market price ignoring the 2%% fee and any tribute (the last stretch loses money) and has no size limit;
    this file uses its own fee-aware arbitrage (built on quote_buy / quote_sell) limited to a quarter of the reserve a day. Without the limit,
    an arbitrageur following a value-per-Share floor on a shallow curve swung the supply between 7e24 and 1.6e26 wei in a day and booked $100M on a $1M project.
  * With notice_days = 0 the switch happens at the same day close as the trigger, so phase 'notice' is never visible (a loop waiting for it never ends).
  * `exit_all()` measures `fair` at the value when each holder leaves, which rises as earlier leavers sold under value; this file's sequential_exit
    measures against the value at the start.
  * `Guard(price_source='market')` falls back to the curve price on days when no market price is set (silently).
""" % (pc(Fr(7, 8), 1), pc(Fr(3, 4), 1), pc(Fr(1, 8), 1), pc(Fr(1, 4), 1), float(l14), float(l12), float(b78), float(b34), float(b12),
       pc(cc[("L14", 1_000_000)], 1), pc(cc[("L12", 1_000_000)], 1), pc(cc[("B78", 1_000_000)], 1), pc(cc[("B34", 1_000_000)], 1),
       pc(cc[("L14", 10_000_000)], 1), pc(cc[("L12", 10_000_000)], 1), pc(cc[("B78", 10_000_000)], 1), pc(cc[("B34", 10_000_000)], 1),
       float(p10l), float(p10b), pc(cov3, 0), pc(cov10, 0), float(ll["early"]), float(ll["late"]), float(lb["early"]), float(lb["late"]),
       pc(Fr(1, 8), 1), pc(Fr(1, 4), 1), pc(Fr(1, 5), 1), pc(Fr(1, 3), 1),
       "%.2f%%" % (0.1 / 0.125), "%.2f%%" % (0.1 / 0.25),
       usd(led[("g2", "burning")][3]), usd(World(L(Fr(1, 2)), None, "flat").m.switch_info["treasury"]), float(led[("g2", "burning")][2]), float(led[("g2", "hoarding")][2]),
       pc(Fr(7, 30), 0), pc(notice[7], 2), pc(notice[30], 2), pc(notice[60], 2),
       pc(ft, 1), pc(fw, 1), pc(dip, 1), bad[len(bad) // 2], idle[len(idle) // 2],
       led[("g2", "growth")][0], led[("g2", "dip")][0], led[("g2", "bad news")][0], led[("g2", "bad news")][1], led[("g2", "idle team")][0], led[("g2", "idle team")][1],
       led[("g2", "hoarding")][0], led[("g2", "hoarding")][1], usd(led[("g2", "hoarding")][3]), led[("g2", "burning")][0], led[("g2", "burning")][1], float(led[("g2", "burning")][2]),
       tw["wound_t"], usd(tw["treasury"]), float(tw["early"]), float(tw0["early"]),
       pc(ft60, 1), pc(fw60, 1), led[("g1", "bad news")][1], led[("g1", "idle team")][1],
       ", ".join("%d on %s" % (v, k) for k, v in g1_mistakes.items()), pc(a1, 1), pc(a2, 1)))


# ------------------------------------------------------------------------------------------------ section 5b
def s5b_dip_harm():
    head("5b. WHAT A MISTAKEN WIND-DOWN COSTS: a healthy project in a sentiment dip, with guards that are too twitchy")
    print("Same project as section 6 (Bancor w=3/4 and linear phi=1/2), scenario 'dip': healthy (the market thinks a Share is worth 1.2 x what the\n"
          "project holds) but sentiment sinks 33% for 25 days from day 100. The market here does NOT price the guard in (worst case: it follows the\n"
          "dip all the way down). 'premium given up' = what the early backer would have had at the end with no guard minus what the wind-down pays\n"
          "(both as a multiple of what they paid in); nobody loses principal in a wind-down (it pays value) but the project stops.")
    print("%-18s %-22s | %6s | %5s %9s %6s | %-34s" % ("curve", "guard", "wound", "early", "no-guard", "late", "project's treasury handed back (the work stops)"))
    twitchy = [dict(mode="G2", days=7, margin=0.0), dict(mode="G2", days=7, margin=0.10), dict(mode="G2", days=14, margin=0.10),
               dict(mode="G2", days=14, margin=0.20), dict(mode="G2", days=30, margin=0.10), dict(mode="G2", days=30, margin=0.20),
               dict(mode="G1", days=14, margin=0.10, quorum=Fr(1, 5), thr=Fr(3, 5))]
    for s in (B(Fr(3, 4)), L(Fr(1, 2))):
        base = World(s, None, "dip", anticipate=False).run().outcome()
        for gc in twitchy:
            w = World(s, gc, "dip", anticipate=False).run()
            o = w.outcome()
            if o["wound_t"]:
                print("%-18s %-22s | %6s | %5s %9s %6s | %s returned; premium given up: %.2f of what the early backer paid" % (
                    lab(s), glab(gc), "d%d" % o["wound_t"], fx(o["early"]), fx(base["early"]), fx(o["late"]), usd(o["treasury"]), float(base["early"] - o["early"])))
            else:
                print("%-18s %-22s | %6s | %5s %9s %6s | -" % (lab(s), glab(gc), "-", fx(o["early"]), fx(base["early"]), fx(o["late"])))
    print("\nReading: a guard that fires in a dip hands back the whole treasury and ends the project but pays everyone value; what is lost is the\n"
          "premium the market put on the Shares and the team's runway. The cure is a long enough D and a wide enough margin (section 5 D): with\n"
          "D = 30 and margin 20% the 25-day dip does not fire.")


# ------------------------------------------------------------------------------------------------ driver
ORDER = [1, 2, 3, 4, 5, 13, 6, 7, 8, 9, 10, 11, 12]
SECTIONS = {1: s1_floor, 2: s2_reach, 3: s3_slippage, 4: s4_tribute, 5: s5_guard, 6: s6_scenarios, 7: s6b_seeds, 8: s6c_naive, 9: s9_tribute_funding, 10: s7_votes, 11: s8_compare, 12: s12_recommend, 13: s5b_dip_harm}


def main(argv):
    want = [int(a) for a in argv] or ORDER
    t0 = time.time()
    for k in want:
        t = time.time()
        SECTIONS[k]()
        print("[section %d took %.1f s]" % (k, time.time() - t), file=sys.stderr)
    print("[total %.1f s]" % (time.time() - t0), file=sys.stderr)


if __name__ == "__main__":
    main(sys.argv[1:])
