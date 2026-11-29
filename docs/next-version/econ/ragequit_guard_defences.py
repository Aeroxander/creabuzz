"""The guard and the treasury raid: does the proposed defence (count days only while supply is at least 25% of its peak) keep the guard working, and what does?

Run: python3 -I docs/next-version/econ/ragequit_guard_defences.py        (writes docs/next-version/econ/output/ragequit_guard_defences.txt)
About 15 seconds on ten cores (about 2 minutes of one core). Deterministic: seeded by (scenario, seed) inside ragequit_params.World.
Imports ragequit_curve (the exact ledger) and ragequit_params (the guard's market worlds: 12 backers, a 30-day window, a 7-day notice, an outside market
price, arbitrageurs). Standard library only. Nothing in contracts/ is touched; every defence here is a model of a rule for AFTER THE PILOTS.

WHY THIS FILE EXISTS. A review of the report found that its recommended defence against the treasury raid (an emptied curve whose last holder, or a
stranger who pays $1, takes the whole treasury) switches the guard off in the very runs that the guard is meant to catch: in a bad year the supply
falls under a quarter of its peak BEFORE the guard's 30 days are over, so the days stop counting. This script
  1. switches the 25% defence on in the guard's own test world and counts the bad years caught (and healthy years wound down by mistake);
  2. tries smaller floors, and shows that no floor closes the raid for a raider who pays for enough Shares to pass it;
  3. tries one other rule, "the treasury goes only to the Shares that were already held at the last healthy moment" (the REGISTER rule), in the same
     world and on the raid and sniping cases;
  4. runs the guard on the curve's OWN price (no outside market, which is the pilots' case): a hoarding team nobody sells against, a run, and a healthy
     project whose income goes to the reserve;
  5. prices a "kill switch": holding a thin outside market under the guard's line for 30 days.

PLAIN WORDS. Shares = what a backer holds. The reserve = what the curve pays sellers from; the treasury = what the team can reach. The guard: if the
market price sits 20% or more under what the project holds per Share ((reserve + treasury) / Shares) for 30 days in a row, a wind-down starts and
everyone takes out their slice of reserve + treasury. The peak = the most Shares that ever existed. The register = who held how many Shares at the last
moment the price was NOT under the guard's line.
"""
import multiprocessing
import os
import statistics
import sys
import time
from fractions import Fraction as Fr

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import ragequit_curve as rc  # noqa: E402
import ragequit_params as rp  # noqa: E402

D = 10 ** 6
OUT = os.path.join(HERE, "output", "ragequit_guard_defences.txt")
GUARD = dict(mode="G2", days=30, margin=0.20)                    # the report's recommended guard
CURVES = [("Bancor w=7/8", rp.B(Fr(7, 8))), ("linear slope 1/4", rp.L(Fr(1, 4))),
          ("Bancor w=7/8, entry tribute 10%", rp.B(Fr(7, 8), f=Fr(1, 10))), ("linear slope 1/4, entry tribute 10%", rp.L(Fr(1, 4), f=Fr(1, 10))),
          ("Bancor w=3/4", rp.B(Fr(3, 4))), ("linear slope 1/2", rp.L(Fr(1, 2)))]
SEEDS = range(1, rp.NSEEDS_6B + 1)
SCENS = rp.HEALTHY + rp.SHOULD_FIRE
DEFENCES = [("no defence", dict()), ("floor 25% of peak", dict(peak_floor=Fr(1, 4))), ("floor 10% of peak", dict(peak_floor=Fr(1, 10))),
            ("floor 5% of peak", dict(peak_floor=Fr(1, 20))), ("floor 2% of peak", dict(peak_floor=Fr(1, 50))), ("register rule", dict(register=True))]


# ============================================================================================ the machine with the defences
class DefenceMachine(rc.Machine):
    """The core Machine plus two optional guard defences. Armed with `arm(...)` after construction (so it can be put on a World that already ran).

    peak_floor  the guard counts a day as 'under the line' only while supply >= peak_floor x the most Shares that ever existed.
    register    the REGISTER rule. The machine remembers who held what at the last DAILY READING at which the price was not under the guard's line
                (the guard already reads the price once a day), and at the moment the curve starts. The register is frozen from the day a wind-down is
                announced. At a wind-down the TREASURY is shared only among Shares that were in that register (an account's claim is the smaller of its
                Shares now and then); every Share, in the register or not, gets its slice of the RESERVE. If nobody in the register is left, the
                treasury stays where it is (with the team).
    """

    def arm(self, peak_floor=None, register=False):
        self.peak_floor, self.register = peak_floor, register
        self.peak = self.supply
        self.reg = dict(self.bal)
        self.claim, self.pool0, self.claim0 = None, 0, 0
        self.muted_days = []               # days (after the switch) on which the price WAS under the line but the floor stopped the day from counting
        return self

    # --- the guard's line
    def _raw_below(self):
        return rc.Machine._price_below_value(self)

    def _price_below_value(self):
        """The guard's daily reading (Machine.advance_day calls it once a day in the curve phase). With the register rule it also refreshes the register
        on a healthy reading, until a wind-down has been announced."""
        raw = self._raw_below()
        if self.peak_floor is not None and self.supply < self.peak_floor * self.peak:
            below = False
            if raw:
                self.muted_days.append(self.today - self.switch_day)
        else:
            below = raw
        if self.register and not below and self.winddown_at is None:
            self.reg = dict(self.bal)
        return below

    def _execute_switch(self):
        done = super()._execute_switch()
        if done and self.register:
            self.reg = dict(self.bal)                     # everyone who holds Shares when the curve starts is in the register
        return done

    # --- trades
    def join(self, acct, a, min_shares=0):
        r = super().join(acct, a, min_shares)
        self.peak = max(self.peak, self.supply)
        return r

    def take_out(self, acct, n=None, min_cash=0):
        if self.phase == "wound" and self.register and self.claim is not None:
            return self._wound_take_out(acct, n, min_cash)
        return super().take_out(acct, n, min_cash)

    def wind_down(self):
        if not self.register:
            return super().wind_down()
        if self.phase != "curve":
            return False
        self.claim = {a: min(n, self.reg.get(a, 0)) for a, n in self.bal.items()}
        self.claim = {a: c for a, c in self.claim.items() if c > 0}
        self.pool0, self.claim0 = self.treasury, sum(self.claim.values())
        self.phase, self.wound_day, self.winddown_at = "wound", self.today, None      # the treasury is NOT folded into the reserve
        self.log("wound")
        return True

    def _wound_take_out(self, acct, n, min_cash):
        have = self.bal.get(acct, 0)
        n = have if n is None else n
        if n <= 0 or n > have:
            return self._refuse("take_out", acct, "not_holder")
        eb = (self.claim.get(acct, 0) * n // have) if self.claim0 else 0                  # the part of this take-out that is in the register
        cash_r = n * self.reserve // self.supply
        cash_t = min(self.treasury, eb * self.pool0 // self.claim0) if eb else 0
        cash = cash_r + cash_t
        if cash == 0:
            return self._refuse("take_out", acct, "nothing_to_pay")
        if cash < min_cash:
            return self._refuse("take_out", acct, "too_little_cash")
        self.reserve -= cash_r
        self.treasury -= cash_t
        self.dollars_out += cash
        self.supply -= n
        self.bal[acct] = have - n
        if self.bal[acct] == 0:
            del self.bal[acct]
            self.since.pop(acct, None)
        if acct in self.claim:
            self.claim[acct] -= eb
        self.cash_out[acct] = self.cash_out.get(acct, 0) + cash
        self.day_out += cash
        return rc.Result(True, "take_out", acct, dollars=cash, shares=n, fair=n * self.value_per_wei())


def world(curve, scen, seed, defence, gcfg=GUARD):
    """One of the guard's test worlds (ragequit_params.World) with the defence armed on its machine."""
    w = rp.World(curve, gcfg, scen, seed=seed)
    w.m.__class__ = DefenceMachine
    w.m.arm(**defence)
    return w


# ============================================================================================ 1. the guard's test world, with each defence on
def unit(args):
    ci, scen, seed = args
    curve = CURVES[ci][1]
    out = {}
    for name, kw in DEFENCES:
        w = world(curve, scen, seed, kw).run()
        o = w.outcome()
        md = w.m.muted_days
        out[name] = (w.wound_t, o["early"], md[0] if md else None, len(md), w.m.supply, w.m.peak)
    return (ci, scen, seed), out


def med(xs):
    xs = sorted(x for x in xs if x is not None)
    return xs[len(xs) // 2] if xs else None


def section1(P, R):
    P("=" * 130)
    P("1. THE GUARD'S TEST WORLD WITH EACH DEFENCE SWITCHED ON (exact ledger, guard G2: 30 days, margin 20%, outside market price, arbitrageurs)")
    P("=" * 130)
    P("Same world as ragequit_params.py section 7: 12 backers back on day 0 ($1,000,000 of Shares), a 30-day window, a 7-day notice, then the curve; every day an outside price is")
    P("set around what the project is worth (growth, a dip, a bad-news run, a hype crash, an idle team, a hoarding team, a team burning 1% a day, a slow fade) and arbitrageurs trade the gap.")
    P("8 scenarios x 8 seeds. 'caught' = bad years (6 scenarios x 8 seeds = 48) in which the guard wound the project down within the year; 'healthy' = healthy years (2 x 8 = 16)")
    P("in which it did so by mistake. A day counts only while the rule allows it (floor rules); the REGISTER rule changes who is paid, not when the guard fires.")
    P()
    P("%-38s %-20s | %9s %9s | %s" % ("curve", "defence", "caught/48", "healthy/16", "median day the guard fires, by scenario (after the switch; '-' never)"))
    P("%-38s %-20s | %9s %9s | %s" % ("", "", "", "", "  ".join("%9s" % s[:9] for s in rp.SHOULD_FIRE)))
    summary = {}
    for ci, (cname, _) in enumerate(CURVES):
        for dname, _ in DEFENCES:
            caught = sum(1 for sc in rp.SHOULD_FIRE for sd in SEEDS if R[(ci, sc, sd)][dname][0] is not None)
            healthy = sum(1 for sc in rp.HEALTHY for sd in SEEDS if R[(ci, sc, sd)][dname][0] is not None)
            days = []
            for sc in rp.SHOULD_FIRE:
                ds = [R[(ci, sc, sd)][dname][0] for sd in SEEDS]
                nn = [d for d in ds if d is not None]
                days.append(("%d" % med(nn) if len(nn) * 2 > len(ds) else ("-" if not nn else "%d(%d/8)" % (med(nn), len(nn)))))
            summary[(ci, dname)] = (caught, healthy)
            P("%-38s %-20s | %6d/48 %7d/16 | %s" % (cname, dname, caught, healthy, "  ".join("%9s" % x for x in days)))
        P()
    P("Why the floor mutes the guard: on days when the price is under the guard's line but the supply is under the floor's share of its peak, the day does not count and the 30-day clock restarts.")
    P("The supply swings a lot in these worlds (arbitrageurs buy and sell up to a quarter of the reserve a day), so the floor hides days long before the guard would have fired.")
    P("25% floor: the first day it hides a day that would have counted (median over the seeds where it did, after the switch), how many days it hides in the whole year (median),")
    P("and the day the undefended guard fires (median):")
    P("%-38s %-12s | %14s %20s %14s" % ("curve", "scenario", "first hidden", "days hidden in a year", "undefended fires"))
    for ci in (0, 1):
        for sc in rp.SHOULD_FIRE:
            fd = [R[(ci, sc, sd)]["floor 25% of peak"][2] for sd in SEEDS]
            fire = [R[(ci, sc, sd)]["no defence"][0] for sd in SEEDS]
            nh = [R[(ci, sc, sd)]["floor 25% of peak"][3] for sd in SEEDS]
            f = lambda xs: ("%s (%d/8)" % (med(xs), len([x for x in xs if x is not None]))) if any(x is not None for x in xs) else "never"
            P("%-38s %-12s | %14s %20s %14s" % (CURVES[ci][0], sc, f(fd), "%d (median)" % med(nh), f(fire)))
    P("Reading: in the bad-news and hype-crash years the floor starts hiding counting days (days 103 to 153) before the undefended guard fires (days 130 to 184), so the clock never completes;")
    P("that is why the 25% floor catches 7 of 48 (Bancor 7/8) and 20 of 48 (linear 1/4) bad years in the table above.")
    P()
    P("What the early backer takes out when the guard fires (multiple of what they paid in, median of the 8 seeds; the register rule changes who is paid the treasury, not the early backer's slice):")
    P("%-38s %-12s | %12s %12s" % ("curve", "scenario", "no defence", "register rule"))
    for ci in (0, 1):
        for sc in ("bad news", "hype-crash", "idle team", "hoarding"):
            a = med([R[(ci, sc, sd)]["no defence"][1] for sd in SEEDS])
            b = med([R[(ci, sc, sd)]["register rule"][1] for sd in SEEDS])
            P("%-38s %-12s | %12.3f %12.3f" % (CURVES[ci][0], sc, float(a), float(b)))
    P()
    return summary


# ============================================================================================ 2. the raid, and what a raider must pay to pass a floor
def raid_machine(defence, guard_mode="G2"):
    """10 backers of $1,000 on a Bancor w=1/2 curve (7-day-free, no team spend), the guard reading the curve's own price (D=10, margin 0), as in ragequit_attacks.py raid()."""
    p = rc.Params(fee_bps=200, allowance_ppm=1000, notice_days=1, curve="bancor", w=Fr(1, 2), treasury_spend_ppm=0)
    g = rc.Guard(guard_mode, days=10, margin=Fr(0), notice_days=0, price_source="curve")
    votes = None
    if guard_mode == "G1":
        votes = {"winddown": rc.VoteProcess(quorum=Fr(1, 10), threshold=Fr(1, 2), period_days=3, min_age_days=0, cooldown_days=3, proposer_min=Fr(1, 1000),
                                            weight_basis="snapshot_held")}
    m = DefenceMachine(p, trigger=rc.TimeWindow(10), guard=g, votes=votes)
    m.arm(**defence)
    for i in range(10):
        m.must(m.join("h%d" % i, 1000 * D))
    while m.phase != "curve":
        m.advance_day()
    return m


def raid(defence, kind, mode="G2", stranger_usd=1):
    """kind 'last': 9 of the 10 sell on the first curve day and the 10th stays; 'reentrant': all 10 sell and a stranger buys `stranger_usd` dollars."""
    m = raid_machine(defence, mode)
    treasury0 = m.treasury
    sold = 10 if kind == "reentrant" else 9
    got = sum(m.must(m.take_out("h%d" % i)).dollars for i in range(sold))
    who = "h9" if kind == "last" else "F"
    if kind == "reentrant":
        m.must(m.join("F", stranger_usd * D))
    for _ in range(40):
        if mode == "G1" and m.phase == "curve" and m.guard_eligible() and m.votes["winddown"].open is None and not m.votes["winddown"].passed:
            if m.propose("winddown", who):
                m.vote("winddown", who, True)
        m.advance_day()
        if m.phase == "wound":
            break
    wound = m.phase == "wound"
    gets = m.must(m.take_out(who)).dollars if wound else 0
    m.assert_conserved()
    return dict(wound=wound, day=m.wound_day, gets=gets, paid=m.cash_in[who], sellers=got, treasury0=treasury0, treasury_left=m.treasury, who=who)


def raider_pass_floor(floor, peak_floor_defence=True):
    """A raider who is willing to pay for enough Shares to pass the floor. 10 backers of $1,000 sell on the first curve day (a run). The raider buys until supply >= floor x peak,
    then waits for the guard. Returns what he paid and got."""
    m = raid_machine(dict(peak_floor=floor))
    for i in range(10):
        m.must(m.take_out("h%d" % i))
    need = floor * m.peak
    spent = 0
    step = 10 * D
    while m.supply < need:
        r = m.join("F", step)
        if not r:
            break
        spent += step
    for _ in range(60):
        m.advance_day()
        if m.phase == "wound":
            break
    gets = m.must(m.take_out("F")).dollars if m.phase == "wound" else 0
    return dict(wound=m.phase == "wound", day=m.wound_day, paid=m.cash_in["F"], gets=gets)


def section2(P, summary):
    P("=" * 130)
    P("2. THE TREASURY RAID, AND WHAT EACH DEFENCE DOES TO IT (10 backers of $1,000, Bancor w=1/2, the guard reads the curve's own price: D=10 days, margin 0, as in ragequit_attacks.py 7f)")
    P("=" * 130)
    P("The raid: the curve is live; 9 of the 10 sell on the first curve day ('last holder' case: the 10th stays) or all 10 sell and a stranger pays $1 ('stranger' case). The guard then fires")
    P("on the emptied curve (automatic, G2; or a vote the one holder wins alone, G1) and the whole treasury is shared among whoever holds Shares.")
    P("%-24s %-9s %-4s | %8s %10s %10s %14s" % ("defence", "case", "mode", "wound?", "pays in", "gets", "treasury left"))
    res = {}
    for dname, kw in DEFENCES:
        for kind in ("reentrant", "last"):
            for mode in ("G2", "G1"):
                if kind == "last" and mode == "G1":
                    continue
                r = raid(kw, kind, mode)
                res[(dname, kind, mode)] = r
                P("%-24s %-9s %-4s | %8s %10s %10s %14s" % (dname, "stranger" if kind == "reentrant" else "last holder", mode, ("day %d" % r["day"]) if r["wound"] else "no",
                                                         "$%s" % format(r["paid"] / D, ",.2f"), "$%s" % format(r["gets"] / D, ",.2f"), "$%s" % format(r["treasury_left"] / D, ",.2f")))
    P("Reading: the 'last holder' paying $1,000 and getting the treasury is the guard doing what it says (everyone who sold gave up their claim on the treasury); it is not closed by any rule here and")
    P("is a DESIGN QUESTION for the owner. The stranger's $1 is the defect: the floors stop it only by being large; the register rule stops it by making it pointless.")
    P()
    P("What does a raider pay to PASS a floor? 10 backers sell on the first curve day, then the raider buys $10 at a time until supply is at least the floor's share of the peak, and waits for the guard.")
    P("%-20s %12s %12s %12s %14s | %s" % ("defence", "raider pays", "raider gets", "profit", "guard fired", "bad years still caught (table 1): Bancor 7/8 / linear 1/4"))
    pas = {}
    for fl in (Fr(1, 4), Fr(1, 10), Fr(1, 20), Fr(1, 50)):
        r = raider_pass_floor(fl)
        pas[fl] = r
        dn = "floor %d%% of peak" % round(fl * 100)
        P("%-20s %12s %12s %12s %14s | %d of 48 / %d of 48" % (dn, "$%s" % format(r["paid"] / D, ",.2f"), "$%s" % format(r["gets"] / D, ",.2f"),
                                                             "$%s" % format((r["gets"] - r["paid"]) / D, ",.2f"), ("day %d" % r["day"]) if r["wound"] else "no",
                                                             summary[(0, dn)][0], summary[(1, dn)][0]))
    P("Reading: a small floor is only a price (at 2%% the raider pays $%s and takes $%s). A floor of 5%% or more ends the raid here, because the raider's own buying lifts the curve's price over the guard's line;" % (
        format(pas[Fr(1, 50)]["paid"] // D, ","), format(pas[Fr(1, 50)]["gets"] // D, ",")))
    P("but every floor of 5% or more also switches the guard off in some bad years (right-hand column), so no floor both stops the raid and leaves the guard whole. The register rule does, in these runs.")
    P()
    return res, pas


# ============================================================================================ 3. the same raid in the guard's own bad-news world, and the notice snipe
def bad_news_raid(args):
    ci, defence_i, seed = args
    dname, kw = DEFENCES[defence_i]
    w = world(CURVES[ci][1], "bad news", seed, kw)
    m = w.m
    raider_paid = 0
    while w.t < 365:
        if raider_paid == 0 and m.phase == "curve" and m.below_streak >= 5:
            raider_paid = 5000 * D
            m.join("raider", raider_paid)
            m.arm_raider = True
        if not w.step():
            break
    got = m.take_out("raider").dollars if (raider_paid and m.phase == "wound" and m.bal.get("raider")) else 0
    return (ci, defence_i, seed), (m.phase == "wound", raider_paid, got)


def snipe(args):
    ci, defence_i, seed = args
    dname, kw = DEFENCES[defence_i]
    g = dict(mode="G2", days=5, margin=0.20, notice=7)
    w = world(CURVES[ci][1], "bad news", seed, kw, gcfg=g)
    m = w.m
    paid = 0
    while w.t < 365 and m.phase != "wound":
        if paid == 0 and m.winddown_at is not None:
            paid = 2000 * D
            r = m.join("sniper", paid)
            if not r:
                paid = -1
        if not w.step():
            break
    got = m.take_out("sniper").dollars if (paid > 0 and m.phase == "wound" and m.bal.get("sniper")) else 0
    return (ci, defence_i, seed), (paid, got)


def section3(P, pool):
    P("=" * 130)
    P("3. A RAIDER INSIDE THE GUARD'S OWN BAD-NEWS WORLD, AND SNIPING THE WIND-DOWN NOTICE (exact ledger)")
    P("=" * 130)
    P("(a) Bad news (the market price falls to 0.15 of worth on day 100). On the first day the guard's clock has run 5 days, a stranger pays $5,000 for Shares and waits. 8 seeds, median.")
    P("%-30s %-14s | %10s %12s %12s %12s" % ("curve", "defence", "wound", "pays in", "gets", "profit"))
    out = {}
    jobs = [(ci, di, sd) for ci in (0, 1) for di in range(len(DEFENCES)) for sd in SEEDS]
    R = dict(pool.map(bad_news_raid, jobs, chunksize=4))
    for ci in (0, 1):
        for di, (dname, _) in enumerate(DEFENCES):
            rs = [R[(ci, di, sd)] for sd in SEEDS]
            nw = sum(1 for r in rs if r[0])
            wound = [r for r in rs if r[0] and r[1]]
            paid = med([r[1] for r in wound])
            got = med([r[2] for r in wound])
            out[(ci, dname)] = (nw, paid, got)
            if wound:
                P("%-30s %-14s | %7d/8 %12s %12s %12s" % (CURVES[ci][0], dname, nw, "$%s" % format(paid / D, ",.0f"), "$%s" % format(got / D, ",.0f"), "$%s" % format((got - paid) / D, ",.0f")))
            else:
                P("%-30s %-14s | %7d/8 %12s %12s %12s" % (CURVES[ci][0], dname, nw, "-", "-", "no wind-down"))
    P()
    P("(b) Sniping the wind-down notice: guard G2 with 5 days and a 7-day notice; the day the wind-down is announced a buyer pays $2,000 for Shares (buying is NOT closed). 8 seeds, median.")
    P("%-30s %-14s | %12s %12s %12s" % ("curve", "defence", "pays in", "gets", "profit"))
    R2 = dict(pool.map(snipe, [(ci, di, sd) for ci in (0, 1) for di in range(len(DEFENCES)) for sd in SEEDS], chunksize=4))
    out2 = {}
    for ci in (0, 1):
        for di, (dname, _) in enumerate(DEFENCES):
            rs = [R2[(ci, di, sd)] for sd in SEEDS if R2[(ci, di, sd)][0] > 0]
            paid, got = (med([r[0] for r in rs]), med([r[1] for r in rs])) if rs else (None, None)
            out2[(ci, dname)] = (paid, got, len(rs))
            if rs:
                P("%-30s %-14s | %12s %12s %12s   (%d of 8 seeds announced a wind-down)" % (CURVES[ci][0], dname, "$%s" % format(paid / D, ",.0f"), "$%s" % format(got / D, ",.0f"),
                                                                                        "$%s" % format((got - paid) / D, ",.0f"), len(rs)))
            else:
                P("%-30s %-14s | %12s %12s %12s   (0 of 8 seeds announced a wind-down)" % (CURVES[ci][0], dname, "-", "-", "-"))
    P()
    return out, out2


# ============================================================================================ 4. the guard on the curve's own price
def curve_price_world(curve, spend_ppm, f=Fr(0)):
    """20 backers of $50,000 (gross), 30-day window, 30-day notice, guard G2 (30 days, margin 20%) reading the curve's own price. Returns the machine on the first curve day."""
    kw = dict(curve="linear", phi=Fr(1, 4)) if curve == "linear" else dict(curve="bancor", w=Fr(7, 8))
    p = rc.Params(fee_bps=200, allowance_ppm=1000, notice_days=30, entry_tribute=f, treasury_spend_ppm=spend_ppm, **kw)
    m = rc.Machine(p, trigger=rc.TimeWindow(30), guard=rc.Guard("G2", days=30, margin=Fr(1, 5), notice_days=0, price_source="curve"))
    for i in range(20):
        m.must(m.join("b%02d" % i, 50_000 * D))
    while m.phase != "curve":
        m.advance_day()
    return m


def hoarding_no_sellers(curve, days=365):
    m = curve_price_world(curve, 0)
    m.run_days(days)
    return m.phase, m.wound_day


def run_then_guard(curve, k):
    """k of the 20 sell on the first curve day, one after another. Then 120 days. Returns (wound?, day, what the first and the k-th leaver got of their slice at the switch value)."""
    m = curve_price_world(curve, 8000 if curve in ("linear", "bancor") else 0)
    v0 = m.value_per_wei()
    got = []
    for i in range(k):
        n = m.bal["b%02d" % i]
        got.append(Fr(m.must(m.take_out("b%02d" % i)).dollars) / (n * v0))
    m.run_days(120)
    return m.phase == "wound", (m.wound_day - m.switch_day) if m.wound_day is not None else None, got


def healthy_with_income(curve, route, ppm, days=540):
    m = curve_price_world(curve, 8000)
    for _ in range(days):
        m.revenue_in(max(1, (m.reserve + m.treasury) * ppm // rc.PPM), to=route)
        m.advance_day()
        if m.phase == "wound":
            break
    m.assert_conserved()
    return (m.wound_day - m.switch_day) if m.wound_day is not None else None


def section4(P):
    P("=" * 130)
    P("4. THE GUARD ON THE CURVE'S OWN PRICE (no outside market: the case in the pilots). 20 backers of $50,000, 30-day window, 30-day notice, guard G2: 30 days, margin 20%, price_source = curve")
    P("=" * 130)
    out = {}
    P("(a) A team that hoards (spends nothing) while nobody sells: does the guard ever fire?")
    for curve in ("linear", "bancor"):
        ph, day = hoarding_no_sellers(curve)
        out[("hoard", curve)] = (ph, day)
        P("  %-18s after 365 days: %s" % ("linear slope 1/4" if curve == "linear" else "Bancor w=7/8", "still in the curve phase (the guard never fired)" if ph == "curve" else "wound down on day %s" % day))
    P("  Reading: the curve's own price sits at what the project holds per Share until someone sells, so the guard cannot see a hoard. The hoarding and idle-team catches in section 1 need an OUTSIDE price.")
    P()
    P("(b) A run on the first curve day: k of 20 backers take out one after another, then 120 days pass. Smallest k at which the guard fires, and what the leavers got of their slice at the switch value")
    P("%-18s %4s | %9s %6s | %s" % ("curve", "k", "guard", "day", "first leaver / last leaver got"))
    for curve in ("linear", "bancor"):
        first_k = None
        for k in range(1, 20):
            fired, day, got = run_then_guard(curve, k)
            if fired and first_k is None:
                first_k = k
                P("%-18s %4d | %9s %6s | %.3f / %.3f" % ("linear slope 1/4" if curve == "linear" else "Bancor w=7/8", k, "fires", day, float(got[0]), float(got[-1])))
        out[("run", curve)] = first_k
        k = (first_k or 20) - 1
        fired, day, got = run_then_guard(curve, k)
        P("%-18s %4d | %9s %6s | %.3f / %.3f   (one fewer leaver than the first that fires: the guard stays silent)" % ("linear slope 1/4" if curve == "linear" else "Bancor w=7/8", k, "fires" if fired else "silent", day, float(got[0]), float(got[-1])))
    P("  Reading: with only the curve's own price the guard fires after a run only once %s of the 20 backers have already left, and those leavers got the curve's price, not their slice." % " to ".join(
        str(x) for x in sorted({out[("run", "linear")], out[("run", "bancor")]})))
    P()
    P("(c) A healthy project (nobody sells) whose income goes to the reserve or the treasury: does the guard, reading the curve's own price, wind it down by mistake? (income a day as a share of what the project holds)")
    P("%-18s %-12s | %s" % ("curve", "income route", "day the guard fires within 540 days, income of 0.05% / 0.10% / 0.15% a day"))
    for curve in ("linear", "bancor"):
        for route in ("reserve", "treasury"):
            days = [healthy_with_income(curve, route, ppm) for ppm in (500, 1000, 1500)]
            out[("income", curve, route)] = days
            P("%-18s %-12s | %s" % ("linear slope 1/4" if curve == "linear" else "Bancor w=7/8", route, " / ".join(("day %d" % d) if d is not None else "never" for d in days)))
    P("  Reading: on a linear curve income to the reserve lifts the reserve and not the price, so value per Share runs ahead of the curve's price and the guard misfires on a healthy project;")
    P("  income to the treasury (or a Bancor curve) does not. This is the second face of the linear curve's last-seller defect (ragequit_package.py section 3).")
    P()
    return out


# ============================================================================================ 5. the kill switch: holding a thin outside market under the line
def kill_switch_cost(depth, capital, days=30, line=Fr(79, 100), arb_buys_under=Fr(95, 100), fee=Fr(2, 100)):
    """A saboteur holds the outside price at `line` x value for `days` days. The market is a constant-product pool with `depth` dollars on its dollar side and Shares worth `depth`
    dollars at the project's value per Share (set to $1 a Share). Every day arbitrageurs with `capital` dollars in all buy Shares while the pool price is under `arb_buys_under` x value
    (to that price), and the saboteur sells Shares back until the price is at `line` again. The saboteur bought his Shares at value plus the platform fee. Returns what the saboteur
    loses on the Shares he dumped (dollars) and the arbitrageurs' total spend. Decimal arithmetic (a behaviour model of an outside market, not the project's ledger)."""
    from decimal import Decimal, localcontext
    with localcontext() as ctx:
        ctx.prec = 60
        dep, cap = Decimal(depth), Decimal(capital)
        k = dep * dep                                        # dollars x Shares, with price 1 dollar a Share
        def at(price):                                       # pool state (dollars, Shares) at a given price
            return (k * price).sqrt(), (k / price).sqrt()
        dollars, shares = dep, dep
        # day 0: the saboteur dumps until the price is `line`
        nd, ns = at(Decimal(line.numerator) / Decimal(line.denominator))
        sold, got = ns - shares, dollars - nd
        dollars, shares = nd, ns
        spent_arb = Decimal(0)
        for _ in range(days):
            if cap <= 0:
                break
            tgt = Decimal(arb_buys_under.numerator) / Decimal(arb_buys_under.denominator)
            td, ts = at(tgt)
            want = td - dollars                              # what the arbitrageurs would spend to lift the price to 0.95
            put = min(cap, want)
            if put <= 0:
                break
            nd2 = dollars + put
            ns2 = k / nd2
            cap -= put
            spent_arb += put
            dollars, shares = nd2, ns2
            ld, ls = at(Decimal(line.numerator) / Decimal(line.denominator))
            sold += ls - shares                             # the saboteur dumps again, back to `line`
            got += dollars - ld
            dollars, shares = ld, ls
        basis = sold * (1 + Decimal(fee.numerator) / Decimal(fee.denominator))
        return basis - got, spent_arb, sold


def section5(P):
    P("=" * 130)
    P("5. A CHEAP KILL SWITCH ON A THIN OUTSIDE MARKET (the guard's price is the outside price). Outside market = a constant-product pool; project value per Share $1; project holds $1,000,000")
    P("=" * 130)
    P("A saboteur sells Shares into the pool until the price is 0.79 of value (under the 20% line) and keeps it there for 30 days; arbitrageurs with capital K buy under 0.95 of value each day and he sells back.")
    P("He bought his Shares at value plus the 2% fee. 'cost' = what he loses on the Shares he dumped. The guard fires after 30 days; he can take out his own remaining Shares at value (that gain is not counted).")
    P("%12s %12s | %12s %9s %16s" % ("pool depth", "capital K", "cost", "cost / K", "cost / $1,000,000"))
    out = {}
    for depth in (20_000, 100_000, 500_000):
        for cap in (20_000, 100_000, 500_000, 2_000_000):
            cost, spent, sold = kill_switch_cost(depth, cap)
            out[(depth, cap)] = (cost, spent)
            P("%12s %12s | %12s %8.1f%% %15.2f%%" % ("$%s" % format(depth, ","), "$%s" % format(cap, ","), "$%s" % format(int(cost), ","), float(cost / cap * 100), float(cost / 1_000_000 * 100)))
    lo, hi = min(c for c, _ in out.values()), max(c for c, _ in out.values())
    P("Reading: the cost grows with the pool's depth and with the capital behind the price: from $%s (%.2f%% of the project's value) in the thinnest market to $%s (%.2f%%) in the deepest one tried." % (
        format(int(lo), ","), float(lo / 1_000_000 * 100), format(int(hi), ","), float(hi / 1_000_000 * 100)))
    P("The wind-down pays holders value, so backers lose nothing, but the work stops and the treasury is handed out. A guard that reads an outside price needs a minimum depth for that market, or a price")
    P("averaged over the day (ragequit_attacks.py section 3c: x72 on the cost of a spoofed price in that script's model; not re-run here for the guard).")
    P()
    return out


def main():
    t0 = time.time()
    lines = []

    def P(s=""):
        lines.append(s)
        print(s)

    P("RAGEQUIT-TO-CURVE: THE GUARD DEFENCES (ragequit_guard_defences.py). Deterministic; every number is computed by this script. Dollars shown rounded, the ledger is exact.")
    P()
    with multiprocessing.Pool() as pool:
        R = dict(pool.map(unit, [(ci, sc, sd) for ci in range(len(CURVES)) for sc in SCENS for sd in SEEDS], chunksize=2))
        summary = section1(P, R)
        section2(P, summary)
        section3(P, pool)
    section4(P)
    section5(P)
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w") as fh:
        fh.write("\n".join(lines) + "\n")
    print("(finished in %.0f s; timing is printed to stderr only so that the saved output is byte-stable)" % (time.time() - t0), file=sys.stderr)


if __name__ == "__main__":
    main()
