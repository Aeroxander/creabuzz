"""Attacks on the ragequit-to-curve design: every adversary in the brief as an explicit, exact, seeded scenario, with and without
the defence proposed for it, plus attacks the brief did not list. Run: python3 -I ragequit_attacks.py  (about 1-2 minutes).
Output goes to stdout; `output/ragequit_attacks.txt` is that output.

Imports the core model ragequit_curve.py unchanged. Extra defences the core has no hook for are built HERE as a subclass
(`XMachine`) and as extra switch rules; each is labelled "needs a core change" in the printout (all of them: after the pilots).

UNITS: dollars are int millionths ("units"), Shares are int wei; every ledger number is exact. Seeded random is used only for
behaviour (which backer acts when), converted to exact amounts before it touches the ledger. Dollars are shown with $ for reading.

PLAIN WORDS. Shares = what a backer holds. The pot = money backers can take out at pot value in Phase 1. The reserve = what the
curve pays sellers from in Phase 2. The treasury = what the team can spend, through a daily allowance. "Taking out" = burning your
Shares for your slice. The "prize" of an attack = the money the attack moves out of backers' reach (into the treasury) or takes.
"""
import os
import random
import sys
from decimal import Decimal
from fractions import Fraction as Fr

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import ragequit_curve as rc  # noqa: E402

D = 10 ** 6
PPM = 10 ** 6


# ------------------------------------------------------------------------------------------------ small printing helpers
def usd(x, places=2):
    x = Fr(x)
    return ("-" if x < 0 else "") + "$" + format(abs(Decimal(x.numerator) / Decimal(x.denominator) / D), ",.%df" % places)


def pct(x, places=2):
    x = Fr(x)
    return format(Decimal(x.numerator) / Decimal(x.denominator) * 100, ".%df" % places) + "%"


def sp(p, places=6):
    """micro-per-wei price -> dollars per Share text."""
    u = rc.usd_per_share(p)
    return "$" + format(Decimal(u.numerator) / Decimal(u.denominator), ".%df" % places)


RES = {}      # key numbers, filled by the sections and printed again in the summary


def head(t):
    print("\n" + "=" * 118 + "\n" + t + "\n" + "=" * 118)


def sub(t):
    print("\n--- " + t)


# ------------------------------------------------------------------------------------------------ the machine + extra defences
class XMachine(rc.Machine):
    """The core Machine plus defences the core has no hook for. Every one is a candidate for the contract AFTER THE PILOTS.

    day_cap_ppm            cap on one day's take-outs: at most this many millionths of the day-start supply may be burned a day
                           (a take-out is filled up to the cap and the rest waits for tomorrow). cap_phases says where.
    peak_floor             the guard only counts a day as 'below value' while supply >= peak_floor x the highest supply ever.
    close_buys_in_winddown buying is closed from the day a wind-down is announced (the core keeps the curve open until it happens).
    reconfirm              a function(m) -> bool, called when the notice ends: False cancels the switch (back to Phase 1).
    tranches               every deposit remembers its day (FIFO in, newest out first), so a rule can ask how many Shares are
                           SEASONED (older than n days); a top-up of an old account does not inherit the old account's age."""

    def __init__(self, *a, day_cap_ppm=None, cap_phases=("open", "notice", "curve"), peak_floor=None,
                 close_buys_in_winddown=False, reconfirm=None, **kw):
        super().__init__(*a, **kw)
        self.day_cap_ppm, self.cap_phases, self.peak_floor = day_cap_ppm, cap_phases, peak_floor
        self.close_wd, self.reconfirm = close_buys_in_winddown, reconfirm
        self.peak = 0
        self._day_supply0 = None
        self._day_burned = 0
        self.cancelled = 0
        self.cap_partials = 0
        self.tranches = {}

    # --- seasoning
    def seasoned_wei(self, age):
        return sum(n for ts in self.tranches.values() for d, n in ts if self.today - d >= age)

    def join(self, acct, a, min_shares=0):
        r = super().join(acct, a, min_shares)
        if r:
            self.peak = max(self.peak, self.supply)
            self.tranches.setdefault(acct, []).append([self.today, r.shares])
        return r

    def take_out(self, acct, n=None, min_cash=0):
        have = self.bal.get(acct, 0)
        k = have if n is None else n
        if self.day_cap_ppm is not None and self.phase in self.cap_phases and 0 < k <= have:
            base = self._day_supply0 if self._day_supply0 is not None else self.supply
            allowed = base * self.day_cap_ppm // PPM - self._day_burned
            if allowed <= 0:
                return self._refuse("take_out", acct, "daily_cap")
            if k > allowed:                       # a partial fill: the rest waits for tomorrow
                n = allowed
                self.cap_partials += 1
        r = super().take_out(acct, n, min_cash)
        if r:
            self._day_burned += r.shares
            left = r.shares
            ts = self.tranches.get(acct, [])
            while left and ts:                       # newest deposits leave first
                if ts[-1][1] <= left:
                    left -= ts.pop()[1]
                else:
                    ts[-1][1] -= left
                    left = 0
        return r

    def transfer(self, src, dst, n):
        r = super().transfer(src, dst, n)
        if r:
            left = n
            ts = self.tranches.get(src, [])
            while left and ts:
                if ts[-1][1] <= left:
                    left -= ts.pop()[1]
                else:
                    ts[-1][1] -= left
                    left = 0
            self.tranches.setdefault(dst, []).append([self.today, n])
        return r

    def quote_buy(self, a):
        if self.close_wd and self.winddown_at is not None:
            return dict(ok=False, reason="winddown_announced")
        return super().quote_buy(a)

    def _price_below_value(self):
        if self.peak_floor is not None and self.supply < self.peak_floor * self.peak:
            return False
        return super()._price_below_value()

    def _execute_switch(self):
        if self.reconfirm is not None and not self.reconfirm(self):
            self.phase, self.switch_at = "open", None
            self.cancelled += 1
            self.log("cancelled")
            return False
        return super()._execute_switch()

    def advance_day(self):
        super().advance_day()
        self._day_supply0, self._day_burned = self.supply, 0


class SeasonedBalance(rc.Rule):
    """A switch signal that cannot be bought in a day: the money counted is only the Shares that have been held for at least
    `season_days` (per DEPOSIT, see XMachine.tranches), valued at the pot; it must stay at or above `threshold` for `hold_days`
    days in a row. Needs XMachine."""
    name = "seasoned"

    def __init__(self, threshold, hold_days=7, season_days=30):
        self.threshold, self.hold_days, self.season_days = int(threshold), int(hold_days), int(season_days)
        self.run, self._day = 0, None

    def evaluate(self, m):
        if self._day != m.today:
            self._day = m.today
            seasoned = m.seasoned_wei(self.season_days) * m.value_per_wei()
            self.run = self.run + 1 if seasoned >= self.threshold else 0
        return self.run >= self.hold_days


class StableInflowMin(rc.StableInflow):
    """R4 StableInflow but the net inflow must also be at least `min_net_frac` of the pot (a $1 deposit no longer counts)."""
    name = "stable_inflow_min"

    def __init__(self, days=14, tol=Fr(0), min_net_frac=Fr(1, 20)):
        super().__init__(days, tol)
        self.min_net_frac = Fr(min_net_frac)

    def evaluate(self, m):
        if not super().evaluate(m):
            return False
        h = m.history
        net = sum(r["inflow"] - r["outflow"] for r in h[-self.days:])
        return net >= self.min_net_frac * h[-1]["value"]


def mk(curve="bancor", w=Fr(1, 2), phi=Fr(1, 2), f=0, e=0, notice=7, fee=200, allowance=1000, spend=1000, jump=1,
       trigger=None, guard=None, votes=None, window=30, join_in_notice=True, limits=None, **xkw):
    p = rc.Params(fee_bps=fee, allowance_ppm=allowance, notice_days=notice, curve=curve, w=w, phi=phi, entry_tribute=f,
                  exit_tribute=e, treasury_spend_ppm=spend, jump=jump, join_in_notice=join_in_notice)
    return XMachine(p, trigger=trigger if trigger is not None else rc.TimeWindow(window), guard=guard, votes=votes,
                    limits=limits, **xkw)


def seed(m, n, each, prefix="h"):
    for i in range(n):
        m.must(m.join("%s%d" % (prefix, i), each))
    return ["%s%d" % (prefix, i) for i in range(n)]


def to_last_notice_day(m, cap=2000):
    for _ in range(cap):
        if m.phase == "notice" and m.today + 1 >= m.switch_at:
            return m
        m.advance_day()
    raise RuntimeError("no switch")


def to_day(m, day):
    while m.today < day:
        m.advance_day()
    return m


def to_curve(m, cap=2000):
    for _ in range(cap):
        if m.phase == "curve":
            return m
        m.advance_day()
    raise RuntimeError("no curve")


def alone_value(m, accts):
    """What each account could take out RIGHT NOW on its own (individual quote), plus cash already taken. Units (int)."""
    tot = 0
    for a in accts:
        tot += m.cash_out.get(a, 0)
        n = m.bal.get(a, 0)
        if n:
            q = m.quote_sell(n)
            tot += q["cash"] if q["ok"] else 0
    return tot


def paid(m, accts):
    return sum(m.cash_in.get(a, 0) for a in accts)


CURVES = [("bancor w=1/2", dict(curve="bancor", w=Fr(1, 2))), ("bancor w=1/3", dict(curve="bancor", w=Fr(1, 3))),
          ("linear phi=1/2", dict(curve="linear", phi=Fr(1, 2)))]
BASE = "BASE PROJECT: 20 backers x $1,000 join on day 0 (2% platform fee, so the pot is $19,600); allowance 0.10% of the pot a day; " \
       "treasury spend 0.10% of the treasury a day; 30-day window, 7-day notice, join open in the notice, no tributes."


# ================================================================================================================ 1. FRONT-RUN
def frontrun(kind, B, jump, demand, curve_kw, jn=True, notice=7):
    """kind 'front': A backs B at pot value just before the curve (last day of the notice if joins stay open in the notice, else
    the last day before the trigger); 'control': A backs B as the first trade ON the curve. Then `demand` dollars of honest
    buyers arrive on the curve (5 buyers), then A sells everything. Returns A's profit (units)."""
    m = mk(jump=jump, join_in_notice=jn, window=30, notice=notice, **curve_kw)
    seed(m, 20, 1000 * D)
    if kind == "front":
        if jn:
            to_last_notice_day(m)
        else:
            to_day(m, 29)               # the trigger fires at the end of day 29 (TimeWindow 30): the last day to join
        m.must(m.join("A", B))
    to_curve(m)
    if kind == "control":
        m.must(m.join("A", B))
    for i in range(5):
        if demand:
            m.must(m.join("b%d" % i, demand // 5))
    out = m.must(m.take_out("A"))
    m.assert_conserved()
    return out.dollars - B, m


def breakeven_jump(B, demand, curve_kw, jn=True):
    """Smallest curve start (as a multiple of the pot value, to 1/1000) at which front-running makes money for sure
    (profit >= 0 with demand = 0)."""
    lo, hi = Fr(1), Fr(3)
    for _ in range(14):
        mid = (lo + hi) / 2
        pr, _m = frontrun("front", B, mid, demand, curve_kw, jn)
        if pr >= 0:
            hi = mid
        else:
            lo = mid
    return hi


def s1():
    head("1. FRONT-RUNNING THE SWITCH: back at pot value just before the curve, sell on the curve just after")
    print(BASE)
    print("Attacker A backs B at pot value on the last notice day (join open in the notice) and sells everything on the curve after\n"
          "`demand` dollars of honest buyers have bought on it. 'control' = the same B bought as the FIRST trade on the curve instead.\n"
          "Profit = cash back - B. 'jump' = where the curve starts, as a multiple of pot value (1 = the design: continuous).")
    print("\n%-15s %9s %9s | %12s %12s %12s %12s" % ("curve", "A backs", "demand", "front jump=1", "control", "front 6/5", "front 4/5"))
    for name, kw in CURVES:
        for B in (1000 * D, 10000 * D, 100000 * D):
            for X in (0, 20000 * D):
                a, _ = frontrun("front", B, Fr(1), X, kw)
                c, _ = frontrun("control", B, Fr(1), X, kw)
                RES.setdefault("s1_front_le_control", True)
                RES["s1_front_le_control"] &= a <= c
                if X == 0:
                    RES["s1_max_front_profit_no_demand"] = max(RES.get("s1_max_front_profit_no_demand", -10 ** 18), a)
                u, _ = frontrun("front", B, Fr(6, 5), X, kw)
                if name == "bancor w=1/2" and B == 1000 * D and X == 0:
                    RES["s1_jump_up_profit"] = u
                d, _ = frontrun("front", B, Fr(4, 5), X, kw)
                print("%-15s %9s %9s | %12s %12s %12s %12s" % (name, usd(B, 0), usd(X, 0), usd(a), usd(c), usd(u), usd(d)))
    print("\nWHAT IT SHOWS: with a continuous switch (jump=1) A never makes money when no honest buyer comes (demand $0): the 2% fee and the curve's\n"
          "slope eat it. With demand, A gains only what any early backer gains from other people buying (the 'control' column is a plain\n"
          "early buyer; the gap front minus control is the slope A skipped by entering at pot value, which grows with B). A jump UP of 20%\n"
          "pays A at demand $0: that is the first-mover transfer, and it comes out of the treasury (the team's side), not out of backers.")
    sub("Smallest curve start (multiple of pot value) at which front-running is a sure win (no honest demand)")
    print("%-15s %10s %s" % ("curve", "A backs", "break-even jump (curve start / pot value)"))
    for name, kw in CURVES:
        for B in (1000 * D, 10000 * D):
            j = breakeven_jump(B, 0, kw)
            RES[("s1_be", name, B)] = j
            print("%-15s %10s %s  (a curve start %s above pot value or more pays a front-runner for sure)" % (name, usd(B, 0), format(float(j), ".3f"), pct(j - 1, 1)))
    sub("Notice length: does a longer or shorter last call change what a front-runner earns? (bancor w=1/2, B=$10,000, demand $20,000, jump 1; with no notice the attacker joins on the last day before the trigger)")
    print("%-12s %s" % ("notice (days)", "   ".join("%d: %s" % (n, usd(frontrun("front", 10000 * D, Fr(1), 20000 * D, CURVES[0][1], jn=n > 0, notice=n)[0])) for n in (0, 1, 7, 30, 90))))
    sub("Defence check: join closed during the notice. The attacker joins on day 29 instead (the window is public), so nothing changes")
    for name, kw in CURVES[:1]:
        a, _ = frontrun("front", 10000 * D, Fr(1), 20000 * D, kw, jn=True)
        b, _ = frontrun("front", 10000 * D, Fr(1), 20000 * D, kw, jn=False)
        print("%-15s B=$10,000 demand=$20,000: profit with joins open in notice %s; joins closed (joins on the last day before the trigger) %s" % (name, usd(a), usd(b)))
    print("A closed join door does not help against a time window: the trigger day is known. What stops a SURE win is continuity (jump=1),\n"
          "not the notice length. Smallest setting: curve start = pot value exactly (the model's rounding puts it within 1/(w x supply) above).")


# ================================================================================================================ 2. THRESHOLD GAMING
def real_project(rule, hold_note=""):
    m = mk(trigger=rule, notice=7, window=30)
    seed(m, 30, 10000 * D)             # 30 real backers x $10,000 = $300,000 paid in, $294,000 pot
    return m


def to_notice_start(m, cap=800):
    """Advance until the trigger has fired (phase leaves 'open'). Returns False if it never fires within `cap` days."""
    for _ in range(cap):
        if m.phase != "open":
            return True
        m.advance_day()
    return False


def deposit_for(m, thr, days):
    """Gross amount F must back so that the pot is still >= thr after `days` daily allowance cuts (0.10% of the pot a day)."""
    keep = Fr(1000 - m.p.allowance_ppm // 1000, 1000) ** days if m.p.allowance_ppm else Fr(1)
    pot_needed = -(-Fr(thr) // keep) if False else Fr(thr) / keep
    net = max(0, int(pot_needed) + 1 - m.pot)
    return net * 10000 // 9800 + 2


def wash_to(m, amount, who="F", chunk=100000 * D):
    """F backs `chunk` and takes it all out again, same day, repeatedly, until cumulative raised >= threshold. Returns cycles."""
    cyc = 0
    while m.cum_in < amount:
        m.must(m.join(who, chunk))
        m.must(m.take_out(who))
        cyc += 1
    return cyc


def s2():
    head("2. THRESHOLD GAMING: make a 'raised enough' switch fire early on a small real raise")
    print("REAL PROJECT: 30 backers x $10,000 on day 0 ($294,000 in the pot after the 2% fee). Rule R2: switch when the raised amount\n"
          "reaches the threshold and stays there for 7 days. Attacker F (the founder's friend) wants the curve now: the part of the pot\n"
          "that is not reserve becomes the treasury, out of backers' reach. Prize = that treasury (bancor w=1/2: half the pot).")
    print("\n%-12s %-34s %9s %8s %10s %10s %10s %7s" % ("threshold", "rule", "cycles", "fires", "F's cost", "treasury", "prize/cost", "pot"))
    rows = []
    for thr in (100000 * D, 1000000 * D, 10000000 * D):
        # (a) cumulative: wash in and out, $100,000 a time, same day
        m = real_project(rc.RaisedAndHeld(thr, 7, "cumulative"))
        cyc = wash_to(m, thr)
        to_notice_start(m)
        fday = m.today
        cost = paid(m, ["F"]) - m.cash_out.get("F", 0)
        to_curve(m)
        t = m.treasury
        rows.append(("cumulative", thr, cyc, fday, cost, t, m))
        RES[("s2_cum", thr)] = (cost, t)
        print("%-12s %-34s %9d %8s %10s %10s %10s %7s" % (usd(thr, 0), "cumulative raised (core), hold 7", cyc, "day %d" % fday, usd(cost), usd(t), "%.1fx" % (t / cost if cost else 0), usd(m.switch_info["pot"], 0)))
    m = real_project(rc.RaisedAndHeld(1000000 * D, 7, "cumulative"))
    cyc = wash_to(m, 1000000 * D, chunk=725000 * D)
    to_notice_start(m)
    fday = m.today
    cost = paid(m, ["F"]) - m.cash_out.get("F", 0)
    to_curve(m)
    print("%-12s %-34s %9d %8s %10s %10s %10s %7s" % (usd(1000000 * D, 0), "one $725,000 deposit, out the same day", cyc, "day %d" % fday, usd(cost), usd(m.treasury), "%.1fx" % (m.treasury / cost), usd(m.switch_info["pot"], 0)))
    print("($100,000 row: the real raise alone is already above it, so nothing is faked. $10,000,000 row: faking it costs more than the prize.)")
    sub("Same attack against 'balance' (the pot itself must be above the threshold for D days): F must LEAVE the money in")
    print("%-12s %-30s %10s %10s %10s %10s %9s" % ("threshold", "rule", "F deposits", "F's cost", "of which fee", "treasury", "prize/cost"))
    for thr in (1000000 * D,):
        for hold in (7, 30, 90, 180):
            m = real_project(rc.RaisedAndHeld(thr, hold, "balance"))
            need = deposit_for(m, thr, hold + 1)
            m.must(m.join("F", need))
            to_notice_start(m)
            fday = m.today
            # F leaves during the notice (last call, free)
            m.must(m.take_out("F"))
            cost = paid(m, ["F"]) - m.cash_out["F"]
            fee = rc.ceil_div(need * 200, 10 ** 4)
            to_curve(m)
            t = m.treasury
            print("%-12s %-30s %10s %10s %10s %10s %9s" % (usd(thr, 0), "balance, hold %d days" % hold, usd(need, 0), usd(cost), usd(fee), usd(t), "%.2fx" % (t / cost)))
            if hold == 7:
                RES["s2_bal7"] = (cost, t)
    sub("Defence: count only SEASONED money (each deposit must have been held 30 days before it counts) - needs a core change")
    print("%-12s %-36s %10s %10s %9s  %s" % ("threshold", "rule", "F deposits", "F's cost", "prize/cost", "note"))
    thr = 1000000 * D
    for season, hold in ((30, 7), (90, 7), (180, 30)):
        m = real_project(SeasonedBalance(thr, hold, season))
        need = deposit_for(m, thr, season + hold + 1)
        m.must(m.join("F", need))
        to_notice_start(m, 400)
        fday = m.today
        if m.phase == "open":
            print("%-12s %-36s %10s %10s %9s  %s" % (usd(thr, 0), "seasoned %dd, hold %dd" % (season, hold), usd(need, 0), "-", "-", "never fired in 400 days"))
            continue
        m.must(m.take_out("F"))
        cost = paid(m, ["F"]) - m.cash_out["F"]
        to_curve(m)
        print("%-12s %-36s %10s %10s %9s  fired day %d" % (usd(thr, 0), "seasoned %dd, hold %dd" % (season, hold), usd(need, 0), usd(cost), "%.2fx" % (m.treasury / cost), fday))
    sub("A hole found in the first draft of that defence: a TOP-UP of an old account")
    m = real_project(SeasonedBalance(thr, 7, 30))
    m.must(m.join("F", 10 * D))
    to_day(m, 31)
    need = deposit_for(m, thr, 8)
    # whole-account ageing (the core's `since`): F is 31 days old, so the new $720k would count at once. Per-deposit ageing: it does not.
    f_old = lambda: m.bal["F"] if m.today - m.since.get("F", m.today) >= 30 else 0
    f_new = lambda: sum(n for d, n in m.tranches["F"] if m.today - d >= 30)
    before_old, before_new = f_old(), f_new()
    m.must(m.join("F", need))
    print("F holds $10 from day 0; on day 31 F tops up $%s. F's seasoned Shares counted by ACCOUNT age (the core's `since`): %s wei before the top-up, %s wei after (the whole top-up counts at once)." % (format(need // D, ","), format(before_old, ","), format(f_old(), ",")))
    print("F's seasoned Shares counted by DEPOSIT age (XMachine.tranches): %s wei before, %s wei after (only the day-0 $10 counts). So the rule MUST age every deposit, not every account." % (format(before_new, ","), format(f_new(), ",")))
    sub("Smallest hold (balance rule) / season (seasoned rule, hold 7) at which the attack costs more than the prize (treasury)")
    thr = 1000000 * D
    found = None
    for hold in range(7, 401, 3):
        m = real_project(rc.RaisedAndHeld(thr, hold, "balance"))
        need = deposit_for(m, thr, hold + 1)
        m.must(m.join("F", need))
        to_notice_start(m, 500)
        m.must(m.take_out("F"))
        cost = paid(m, ["F"]) - m.cash_out["F"]
        to_curve(m)
        if m.treasury <= cost:
            found = (hold, cost, m.treasury)
            break
    RES["s2_bal_break"] = found
    print("balance rule: smallest hold (days) with prize <= cost: %s" % ("%d days (cost %s, prize %s)" % (found[0], usd(found[1]), usd(found[2])) if found else "none up to 400"))
    found = None
    for season in range(7, 401, 3):
        m = real_project(SeasonedBalance(thr, 7, season))
        need = deposit_for(m, thr, season + 8)
        m.must(m.join("F", need))
        to_notice_start(m, 600)
        m.must(m.take_out("F"))
        cost = paid(m, ["F"]) - m.cash_out["F"]
        to_curve(m)
        if m.treasury <= cost:
            found = (season, cost, m.treasury)
            break
    RES["s2_season_break"] = found
    print("seasoned rule: smallest season (days) with prize <= cost: %s" % ("%d days (cost %s, prize %s)" % (found[0], usd(found[1]), usd(found[2])) if found else "none up to 400"))
    m = real_project(rc.RaisedAndHeld(thr, 7, "cumulative"))
    wash_to(m, thr)
    to_curve(m)
    pot0 = m.switch_info["pot"]
    tot = sum(c for _a, _n, c, _pi, _f in m.exit_all())
    print("Who loses if backers do NOT use the last call: the 30 real backers' pot was %s; after the switch, everybody taking out one after another gets %s in total (the treasury %s stays)." % (usd(pot0), usd(tot), usd(m.treasury)))
    print("""
WHAT IT SHOWS: a cumulative threshold costs only the 2% fee on the faked amount (one wash cycle of $100,000 costs $2,000, ten cycles $20,000)
and needs no capital to stay. A balance threshold needs the money to sit in the pot, which costs the fee plus the allowance that leaks out of the
whole pot each day (0.10% x days held). Seasoning makes the attacker wait AND carry that leak for the whole season. The prize is real money out
of backers' reach, so a long season is the only setting that gets prize/cost under 1 - but honest backers can also leave in the last call, so the
harm is the forced decision, not a loss, for backers who watch. Smallest setting here that gets prize/cost under 1: see the table.""")



# ================================================================================================================ 3. SIGNAL SPOOFING
FLAT = "FLAT PROJECT: 20 backers x $1,000 on day 0, nobody else ever comes (the case where no switch should fire)."


def signals_project(rule, **kw):
    m = mk(trigger=rule, notice=7, **kw)
    seed(m, 20, 1000 * D)
    return m


def first_fire(m, days, kind="flat", seed_=7):
    """Day on which the rule starts a notice for an honest project, or None. kind: flat | growth ($500 from a new backer a day)
    | fade (each day, with chance 1/3, one backer takes out a tenth of their Shares)."""
    rnd = random.Random(seed_)
    for d in range(days):
        if kind == "growth" and m.phase == "open":
            m.join("g%d" % d, 500 * D)
        if kind == "fade" and m.phase == "open" and rnd.random() < Fr(1, 3) and m.bal:
            a = rnd.choice(sorted(m.bal))
            m.take_out(a, max(1, m.bal[a] // 10))
        m.advance_day()
        if m.phase != "open":
            return d
    return None


def s3():
    head("3. WASH-TRADING / SPOOFING THE AUTOMATIC SIGNALS (R4): how cheaply can each be faked, and does it fire on honest projects?")
    print(FLAT + "\nPrize = the treasury the switch creates (bancor w=1/2: half of the pot). Cost = what the spoofer is out after leaving in the last call.")
    sub("a) What each signal does on HONEST projects (seeded; 'never' = no notice in 200 days)")
    sigs = [("StableInflow 14d tol 0%", lambda: rc.StableInflow(14, Fr(0))), ("StableInflow 14d tol 2%", lambda: rc.StableInflow(14, Fr(2, 100))),
            ("BackerCount 25, >=$100, 7d", lambda: rc.BackerCount(25, 100, 7)), ("Runway 365d (30d avg spend)", lambda: rc.Runway(365, 30))]
    print("%-30s %12s %12s %12s" % ("signal", "flat", "growth", "fade"))
    for name, mkrule in sigs:
        row = []
        for kind in ("flat", "growth", "fade"):
            f = first_fire(signals_project(mkrule()), 200, kind)
            row.append("day %d" % f if f is not None else "never")
        print("%-30s %12s %12s %12s" % ((name,) + tuple(row)))
    print("StableInflow with tolerance 0 can never fire in Phase 1, even on healthy growth: the daily allowance lowers value per Share 0.10% a day\n"
          "(1.4% over 14 days), so 'stable or rising' is false unless the pot gets outside money. It needs a tolerance of at least days x allowance.\n"
          "Runway fires on the 30th day (the first day it has 30 days of spending to average) on EVERY project, flat or fading: the allowance is a fixed slice of the pot, so runway = 1 / 0.10% = 1,000 days\n"
          "whatever the project does. As defined it carries no information (unless the allowance is above 1/365 = 0.27% a day).")
    sub("b) The cheapest way to fake each signal on the flat project (spoofer leaves in the last call, free)")
    print("%-52s %12s %12s %9s %s" % ("signal / defence", "spoofer cost", "prize", "prize/cost", "how"))
    prize = None
    # StableInflow tol 2%: a $10 deposit
    def run_spoof(rule, deposits, reconfirm=None, stay=False, prefix="s"):
        m = signals_project(rule, **({} if reconfirm is None else {}))
        if reconfirm is not None:
            m.reconfirm = lambda mm: reconfirm(mm)
        to_day(m, 40)
        names = []
        for i, a in enumerate(deposits):
            nm = "%s%d" % (prefix, i)
            m.must(m.join(nm, a))
            names.append(nm)
        fire = to_notice_start(m, 120)
        fday = m.today
        if not fire:
            return None
        if not stay:
            for nm in names:
                m.take_out(nm)
        try:
            to_curve(m, 120)
        except RuntimeError:
            return dict(fday=fday, cost=None, treasury=None, cancelled=m.cancelled)
        mine = sum(m.bal.get(n, 0) for n in names)
        prize = m.switch_info["treasury"] * (m.supply - mine) // m.supply        # the part of the treasury that is NOT the spoofers' own money
        if stay:
            for nm in names:
                m.take_out(nm)
        cost = sum(m.cash_in[n] - m.cash_out.get(n, 0) for n in names)
        return dict(fday=fday, cost=cost, treasury=prize, cancelled=m.cancelled)
    base_rules = []
    r = run_spoof(rc.StableInflow(14, Fr(2, 100)), [10 * D])
    RES["s3_stable"] = (r["cost"], r["treasury"])
    print("%-52s %12s %12s %9s %s" % ("StableInflow 14d tol 2% (core)", usd(r["cost"]), usd(r["treasury"]), "%.0fx" % (r["treasury"] / r["cost"]), "one $10 deposit on day 40, fires day %d" % r["fday"]))
    rule = StableInflowMin(14, Fr(2, 100), Fr(5, 100))
    r = run_spoof(rule, [1100 * D])
    RES["s3_stablemin"] = (r["cost"], r["treasury"])
    print("%-52s %12s %12s %9s %s" % ("  + net inflow >= 5% of pot", usd(r["cost"]), usd(r["treasury"]), "%.0fx" % (r["treasury"] / r["cost"]), "one $1,100 deposit, fires day %d" % r["fday"]))
    rule2 = StableInflowMin(14, Fr(2, 100), Fr(5, 100))
    r = run_spoof(rule2, [1100 * D], reconfirm=lambda mm: rule2.evaluate_quiet(mm), stay=True)
    RES["s3_stablere"] = (r["cost"], r["treasury"])
    print("%-52s %12s %12s %9s %s" % ("  + net inflow >= 5% AND re-checked at notice end", usd(r["cost"]), usd(r["treasury"]), "%.0fx" % (r["treasury"] / r["cost"]), "must stay the whole 7-day notice; fires day %d" % r["fday"]))
    # BackerCount
    for k, mn, hold, label in ((100, 50, 7, "BackerCount 100, >=$50, hold 7d (core)"), (100, 500, 30, "  BackerCount 100, >=$500, hold 30d")):
        dep = int(Fr(mn * D) / Fr(98, 100) / (Fr(999, 1000) ** (hold + 9))) + 3 * D
        rule = rc.BackerCount(k, mn, hold)
        r = run_spoof(rule, [dep] * (k - 20), prefix="sy")
        RES[("s3_bc", mn, hold, False)] = (r["cost"], r["treasury"])
        print("%-52s %12s %12s %9s %s" % (label, usd(r["cost"]), usd(r["treasury"]), "%.1fx" % (r["treasury"] / r["cost"]), "%d fake backers x %s, fires day %d" % (k - 20, usd(dep, 0), r["fday"])))
        rule = rc.BackerCount(k, mn, hold)
        r = run_spoof(rule, [dep] * (k - 20), reconfirm=lambda mm, rule=rule: rule.evaluate_quiet(mm), stay=True, prefix="sy")
        RES[("s3_bc", mn, hold, True)] = (r["cost"], r["treasury"])
        if r["cost"] is None:
            print("%-52s %12s %12s %9s %s" % ("  " + label.strip() + " + re-check", "-", "-", "-", "switch cancelled again and again (value of the fakes decays under the minimum)"))
        else:
            print("%-52s %12s %12s %9s %s" % ("  " + label.strip() + " + re-check", usd(r["cost"]), usd(r["treasury"]), "%.1fx" % (r["treasury"] / r["cost"]), "fake backers must stay through the notice; fires day %d" % r["fday"]))
    # Runway
    f = first_fire(signals_project(rc.Runway(365, 30)), 100, "flat")
    print("%-52s %12s %12s %9s %s" % ("Runway 365d", usd(0), "-", "any", "needs nothing: fires on day %s by itself" % (f,)))
    sub("c) MarketPremium: market price >= 110% of value per Share for 7 days. Outside market = constant-product pool; arbitrageurs mint at pot value (2% fee) and sell into it")
    print("%-12s %-34s %14s %14s %12s" % ("pool depth", "reading of the market price", "spoofer cost", "arbitrageurs", "fires?"))
    for depth in (20000, 200000, 2000000):
        for label, rounds, twap in (("closing price (1 push a day, last trade)", 1, False), ("day average (24 pushes a day)", 24, True)):
            res = amm_attack(depth * D, rounds, twap)
            RES[("s3_amm", depth, rounds)] = res["cost"]
            print("%-12s %-34s %14s %14s %12s" % (usd(depth * D, 0), label, usd(res["cost"]), usd(res["arb_profit"]), "yes day %d" % res["fday"] if res["fday"] is not None else "no"))
    print("(cost = dollars the spoofer pays into the pool minus what the Shares fetch when taken out at pot value; arbitrageurs = what they earn)\nA premium above the 2% fee cannot last: anyone can mint at pot value and sell into the pool, so the spoofer buys back what the arbitrageurs sell,\n"
          "every round, and ends up holding Shares bought dear. Cost grows with pool depth and with how often the price is read; the pool of a small\n"
          "project is shallow, so a closing-price reading is cheap to fake (the prize here is the treasury of a $19,600 pot: $9,800).")


class AMM:
    """A constant-product pool of Shares (int wei, held by account 'amm' in the machine) against dollars (Fraction units, off-ledger)."""

    def __init__(self, m, depth_units):
        r = m.must(m.join("amm", rc.ceil_div(depth_units * 10000, 9800)))
        self.m, self.x = m, m.bal["amm"]
        self.y = Fr(depth_units)

    def price(self):
        return self.y / self.x

    def move_to(self, target):
        """Trade against the pool until its price is `target` (micro per wei). Returns (shares moved in(+)/out(-), dollars paid in(+)/out(-))."""
        k = self.x * self.y
        x2 = rc.iroot_floor(int(k / target), 2)
        x2 = max(1, x2)
        return x2 - self.x, k / x2 - self.y


def amm_attack(depth_units, rounds, twap, premium=Fr(1, 10), days=7):
    m = mk(trigger=rc.MarketPremium(premium, days), notice=7)
    seed(m, 20, 1000 * D)
    amm = AMM(m, depth_units)
    spent = Fr(0)
    arb = Fr(0)
    fday = None
    to_day(m, 5)
    for day in range(5, 80):
        v = Fr(m.pot, m.supply)                      # value per Share (micro/wei) in Phase 1
        seen = []
        for _r in range(rounds):
            # arbitrageurs: the pool price may not stay above the cost of minting a Share (pot price / 0.98)
            ceil_p = m.pot_price() / Fr(98, 100)
            if amm.price() > ceil_p:
                x2 = rc.iroot_floor(int(amm.x * amm.y / ceil_p), 2)
                need = x2 - amm.x
                a = int(need * m.pot_price() / Fr(98, 100)) + 2
                rr = m.join("arb", a)
                got = min(rr.shares, m.bal["arb"])
                m.transfer("arb", "amm", got)
                newy = amm.x * amm.y / (amm.x + got)
                arb += (amm.y - newy) - a
                amm.x += got
                amm.y = newy
            seen.append(amm.price())
            tgt = (1 + premium) * v
            tgt = 2 * tgt - amm.price() if twap else tgt
            if amm.price() < tgt:
                dx, dy = amm.move_to(tgt)
                n = -dx
                if n > 0 and m.bal.get("amm", 0) >= n:
                    m.transfer("amm", "A", int(n))
                    spent += dy
                    amm.x -= int(n)
                    amm.y += dy
            seen.append(amm.price())
        seen.append(amm.price())
        reading = sum(seen) / len(seen) if twap else amm.price()         # a day's reading: the mean of the day's prices, or the closing price
        m.set_market_price(rc.usd_per_share(reading))
        m.advance_day()
        if m.phase != "open":
            fday = day
            break
    cash = 0
    if m.bal.get("A"):
        cash = m.take_out("A").dollars
    return dict(cost=spent - cash, arb_profit=arb, fday=fday)


# ================================================================================================================ 4. VOTE BUYING
class SeasonedVote(rc.VoteProcess):
    """A vote whose weight comes only from Shares held for at least `season_days` (per deposit) at the proposal, and that must
    still be held when the vote closes. Quorum is measured against the seasoned Shares only. Needs XMachine."""

    def __init__(self, season_days, **kw):
        super().__init__(weight_basis="snapshot_held", **kw)
        self.season = season_days

    def propose(self, m, name, acct):
        r = super().propose(m, name, acct)
        if r:
            snap = {}
            for a, ts in m.tranches.items():
                n = sum(x for d, x in ts if m.today - d >= self.season)
                if n:
                    snap[a] = n
            self.open["snap"] = snap
            self.open["supply0"] = sum(snap.values())
        return r


def vote_world(basis, period, quorum, honest_no=3, lender=False):
    if str(basis).startswith("seasoned"):
        vp = SeasonedVote(int(basis[8:]), quorum=quorum, threshold=Fr(1, 2), period_days=period, min_age_days=0, cooldown_days=7,
                          proposer_min=Fr(1, 100))
        votes = {"switch": vp}
    else:
        votes = {"switch": rc.VoteProcess(quorum=quorum, threshold=Fr(1, 2), period_days=period, min_age_days=0, cooldown_days=7,
                                          proposer_min=Fr(1, 100), weight_basis=basis)}
    m = mk(trigger=rc.VoteRule(), votes=votes, notice=7)
    seed(m, 20, 1000 * D)
    if lender:
        m.must(m.join("W", 10000 * D))
    return m


def vote_attack(basis, period, quorum, X=None, borrow=False, honest_no=3):
    """A backs X (or borrows W's Shares), proposes, votes yes; three honest backers vote no. A leaves as early as the basis lets
    A. Returns dict(passed, cost, treasury)."""
    m = vote_world(basis, period, quorum, lender=borrow)
    wait = int(basis[8:]) + 1 if str(basis).startswith("seasoned") else 0
    if borrow:
        to_day(m, wait)
        n = m.bal["W"]
        m.must(m.transfer("W", "A", n))
    else:
        m.must(m.join("A", X))
        to_day(m, wait)
    m.must(m.propose("switch", "A"))
    m.vote("switch", "A", True)                          # refused (no weight) when the weighting ignores fresh Shares
    for i in range(honest_no):
        m.vote("switch", "h%d" % i, False)
    if borrow:
        m.must(m.transfer("A", "W", m.bal["A"]))        # the Shares go back at once
    elif basis not in ("snapshot_held",) and not str(basis).startswith("seasoned"):
        m.must(m.take_out("A"))                         # vote-and-dump
    for _ in range(period + 2):
        m.advance_day()
        if m.phase != "open":
            break
    held_to_close = m.bal.get("A", 0) > 0
    if m.phase != "open" and m.bal.get("A", 0) > 0:
        m.must(m.take_out("A"))
    passed = m.phase != "open"
    cost = (m.cash_in.get("A", 0) - m.cash_out.get("A", 0)) if not borrow else 0
    t = None
    if passed:
        to_curve(m)
        t = m.switch_info["treasury"]
    return dict(passed=passed, cost=cost, treasury=t, m=m)


def min_attack(basis, period, quorum):
    lo, hi = 1 * D, 5 * 10 ** 10
    if not vote_attack(basis, period, quorum, hi)["passed"]:
        return None
    while hi - lo > D:
        mid = (lo + hi) // 2
        if vote_attack(basis, period, quorum, mid)["passed"]:
            hi = mid
        else:
            lo = mid
    return hi


def s4():
    head("4. VOTE BUYING: buy Shares, pass the vote, leave (switch vote R3 and wind-down vote G1)")
    print(BASE + "\nSwitch vote: quorum 20% of Shares, yes must beat half of the votes cast, 7 days open. Three honest backers vote NO; the rest do not vote.\n"
          "Attacker A backs X at pot value, proposes, votes yes, and leaves as early as the vote's weighting allows. Prize = the treasury created.")
    sub("a) Smallest X that passes, A's cost, and the prize, by how a vote is weighted")
    print("%-16s %9s %12s %12s %12s %10s  %s" % ("weighting", "min X", "A's cost", "cost / X", "prize", "prize/cost", "how A gets out"))
    for basis, how in (("live_cast", "votes, then leaves the same day (weight kept)"), ("snapshot", "buys before the proposal, votes, leaves the same day"),
                       ("snapshot_held", "must hold until the vote closes, leaves in the notice"),
                       ("seasoned30", "must have held 30 days BEFORE the proposal and until it closes (needs a core change)")):
        X = min_attack(basis, 7, Fr(1, 5))
        r = vote_attack(basis, 7, Fr(1, 5), X)
        RES[("s4", basis)] = (X, r["cost"], r["treasury"])
        print("%-16s %9s %12s %12s %12s %9.1fx  %s" % (basis, usd(X, 0), usd(r["cost"]), pct(Fr(r["cost"], X)), usd(r["treasury"]), r["treasury"] / r["cost"], how))
    sub("b) Borrowing instead of buying: an apathetic whale W (a third of the Shares) lends all of them for the proposal, then gets them back")
    for basis in rc_BASES:
        r = vote_attack(basis, 7, Fr(1, 5), borrow=True)
        RES[("s4_borrow", basis)] = r["passed"]
        print("%-16s vote %s  A's cost %s   (the loan itself is free: no fee, nothing paid to the pot)" % (basis, "PASSES" if r["passed"] else "fails ", usd(r["cost"])))
    sub("c) How long the vote must stay open (and A must hold) before buying it costs more than the prize (weighting snapshot_held, quorum 20%)")
    print("%-9s %12s %12s %10s" % ("period", "A's cost", "prize", "prize/cost"))
    best = None
    for period in (7, 14, 30, 60, 90, 120, 180, 240):
        X = min_attack("snapshot_held", period, Fr(1, 5))
        r = vote_attack("snapshot_held", period, Fr(1, 5), X)
        print("%-9s %12s %12s %9.2fx" % ("%d days" % period, usd(r["cost"]), usd(r["treasury"]), r["treasury"] / r["cost"]))
        if best is None and r["cost"] >= r["treasury"]:
            best = period
    RES["s4_break"] = best
    print("smallest period in this list with cost >= prize: %s" % (("%d days" % best) if best else "none"))
    print("(The cost grows only by the 0.10% a day the pot leaks on A's money while A waits, so break-even is years away: a longer vote is not a defence.)")
    sub("d) Quorum (snapshot_held, 7 days): the bigger the quorum, the more A must buy")
    print("%-8s %10s %12s %12s %10s" % ("quorum", "min X", "A's cost", "prize", "prize/cost"))
    for q in (Fr(1, 10), Fr(1, 5), Fr(2, 5), Fr(3, 5)):
        X = min_attack("snapshot_held", 7, q)
        r = vote_attack("snapshot_held", 7, q, X)
        print("%-8s %10s %12s %12s %9.1fx" % (pct(q, 0), usd(X, 0), usd(r["cost"]), usd(r["treasury"]), r["treasury"] / r["cost"]))
    print("\n(The wind-down vote, G1, bought on a falling curve: section 7c, second table.)")


rc_BASES = rc.VoteProcess.BASES + ("seasoned30",)

# ================================================================================================================ 5. THE NOTICE PERIOD
KINDS = [("bancor w=1", dict(curve="bancor", w=Fr(1))), ("bancor w=2/3", dict(curve="bancor", w=Fr(2, 3))), ("bancor w=1/2", dict(curve="bancor", w=Fr(1, 2))),
         ("bancor w=1/3", dict(curve="bancor", w=Fr(1, 3))), ("linear phi=1/2", dict(curve="linear", phi=Fr(1, 2))), ("linear phi=9/10", dict(curve="linear", phi=Fr(9, 10)))]


def whale_world(x, kw, window=30, notice=7, **extra):
    """19 small backers of $1,000 and one holder X with fraction x of the Shares (backed on day 0, same price)."""
    m = mk(window=window, notice=notice, **kw, **extra)
    seed(m, 19, 1000 * D)
    big = int(Fr(19 * 1000 * D) * x / (1 - x))
    m.must(m.join("X", big))
    return m


def s5():
    head("5. SANDWICHING THE NOTICE PERIOD, THE CLIFF AT THE SWITCH, AND REVENUE TIMING")
    print("19 backers of $1,000 plus one holder X with a given fraction of all Shares (all backed on day 0). 30-day window, 7-day notice.")
    sub("a) The cliff: what X gets taking everything out on the LAST DAY OF THE NOTICE (at pot value) vs the FIRST MORNING OF THE CURVE")
    print("%-16s %6s | %12s %12s %9s | %s" % ("curve", "X holds", "last call", "first curve", "cliff", "one of the 19 small backers, by waiting"))
    for name, kw in KINDS:
        for x in (Fr(1, 100), Fr(5, 100), Fr(20, 100), Fr(50, 100), Fr(90, 100)):
            m = whale_world(x, kw)
            to_last_notice_day(m)
            n = m.bal["X"]
            before = m.quote_sell(n)["cash"]
            small_before = m.quote_sell(m.bal["h0"])["cash"]
            m.advance_day()
            after = m.quote_sell(n)["cash"]
            small_after = m.quote_sell(m.bal["h0"])["cash"]
            RES[("s5_cliff", name, x)] = Fr(before - after, before)
            print("%-16s %6s | %12s %12s %9s | %s" % (name, pct(x, 0), usd(before), usd(after), pct(Fr(before - after, before), 1), pct(Fr(small_before - small_after, small_before), 2)))
    print("A holder is hit in proportion to how much of the supply they hold (it is the curve's slope, plus the part of the pot that became treasury).\n"
          "Small holders lose almost nothing by waiting, large holders lose a lot. So the notice is a last call FOR WHALES: every large holder who is\n"
          "not happy with the switch leaves in the notice, at pot value, first come first served only in time, not in price (Phase 1 pays pro rata).")
    sub("b) A switch forced on a project whose big holder objects: the whale leaves in the notice, the small holders stay")
    m = whale_world(Fr(50, 100), dict(curve="bancor", w=Fr(1, 2)))
    to_last_notice_day(m)
    pot_before = m.pot
    out = m.must(m.take_out("X"))
    to_curve(m)
    print("X (50%% of the Shares) takes out %s on the last notice day; the pot was %s, so the project now has %s and the 19 small backers hold all Shares;\n"
          "the curve starts at value per Share %s; reserve %s, treasury %s. Nobody lost money to X's exit (Phase 1 pays pro rata); the project lost its largest backer."
          % (usd(out.dollars), usd(pot_before), usd(m.switch_info["pot"]), sp(m.switch_info["v0"]), usd(m.reserve), usd(m.treasury)))
    sub("c) Join INSIDE the notice at pot value, to be in the pot when the (1 - w) part becomes treasury: does it pay?")
    print("%-16s %9s | %s" % ("curve", "joins", "joins B at pot value on the last notice day, sells on the curve next morning with no demand: result"))
    for name, kw in KINDS[1:4]:
        for B in (1000 * D, 20000 * D):
            m = whale_world(Fr(1, 20), kw)
            to_last_notice_day(m)
            m.must(m.join("A", B))
            m.advance_day()
            out = m.take_out("A")
            print("%-16s %9s | A gets back %s (%s of B) and the treasury gains the rest" % (name, usd(B, 0), usd(out.dollars), pct(Fr(out.dollars, B), 1)))
    print("A joiner in the notice is taxed exactly like everyone else in the pot at the switch (the (1 - w) part), so the late joiner loses more the bigger B is.")
    sub("d) Revenue timing: $20,000 of outside money for the project arrives (the model delivers it at once; the contract streams it over 7 days)")
    print("%-52s %12s %12s %12s" % ("case (bancor w=1/2, 20 backers, pot $19,600)", "reserve", "treasury", "all-leave"))
    for label, when, to in (("revenue 1 day BEFORE the switch (into the pot)", "before", None), ("revenue 1 day AFTER, into the reserve", "after", "reserve"),
                            ("revenue 1 day AFTER, into the treasury", "after", "treasury")):
        m = whale_world(Fr(1, 20), dict(curve="bancor", w=Fr(1, 2)))
        to_last_notice_day(m)
        if when == "before":
            m.must(m.revenue_in(20000 * D))
        m.advance_day()
        if when == "after":
            m.must(m.revenue_in(20000 * D, to))
        tot = sum(c for _a, _n, c, _pi, _f in m.exit_all())
        print("%-52s %12s %12s %12s" % (label, usd(m.reserve), usd(m.treasury), usd(tot)))
    print("Where revenue goes after the switch is a design choice with a 3x swing for backers: whoever books the revenue (the team) decides whether it\n"
          "lands before the switch (half goes to backers' reach), after into the reserve (all of it), or after into the treasury (none of it). It must be a rule, not a choice.")
    sub("e) Insider front-runs the revenue: backs X at pot value (or on the curve) just before the $20,000 lands, takes out just after")
    print("%-34s %12s %12s %12s" % ("where", "insider backs", "gets back", "profit"))
    for label, kw, phase1 in (("Phase 1 (pot value)", dict(curve="bancor", w=Fr(1, 2)), True), ("Phase 2 bancor w=1/2 (revenue to reserve)", dict(curve="bancor", w=Fr(1, 2)), False)):
        for X in (20000 * D,):
            m = whale_world(Fr(1, 20), kw)
            if phase1:
                m = mk(trigger=rc.Never())
                seed(m, 20, 1000 * D)
            else:
                to_curve(m)
            m.must(m.join("I", X))
            m.must(m.revenue_in(20000 * D))
            out = m.must(m.take_out("I"))
            print("%-34s %12s %12s %12s" % (label, usd(X, 0), usd(out.dollars), usd(out.dollars - X)))
    print("The core model delivers revenue at once, so a join-around-the-payment trick is open here (the contract blocks it by streaming over 7 days).\n"
          "This must stay true after the pilots: the curve must NOT receive revenue at once, or insiders who know the date can front-run it.")


# ================================================================================================================ 6. BANK RUNS
RUN = {}


def run_payouts(m, order):
    """Everyone takes out everything, in this order. Returns list of (account, payout, fraction of what the Shares were worth at pot value)."""
    out = []
    v0 = Fr(m.switch_info["pot"], m.switch_info["supply"]) if m.switch_info else m.value_per_wei()
    for a in order:
        n = m.bal.get(a, 0)
        if not n:
            continue
        r = m.take_out(a, n)
        out.append((a, r.dollars if r else 0, Fr(r.dollars if r else 0, 1) / (n * v0)))
    return out


def s6():
    head("6. BANK RUNS: in Phase 1 (take out at pot value) and on the curve (reserve exhaustion, first and last seller)")
    print(BASE + "\nEveryone takes out everything, one after another in a seeded random order. Payout fraction = cash / what those Shares were worth at pot value\n"
          "just before the switch (value per Share = pot / Shares). 1.00 = full pot value.")
    order = ["h%d" % i for i in range(20)]
    random.Random(11).shuffle(order)
    sub("a) The run, by curve and exit tribute e (a share of every sale's proceeds that stays behind in the treasury)")
    print("%-16s %5s | %7s %7s %7s %7s %7s | %12s %12s %12s" % ("curve", "e", "first", "median", "last", "floor", "mean", "paid out", "treasury", "team spent"))
    m = mk(trigger=rc.Never())
    seed(m, 20, 1000 * D)
    m.switch_info = None
    v = Fr(m.pot, m.supply)
    pays = []
    for a in order:
        n = m.bal[a]
        r = m.take_out(a, n)
        pays.append(Fr(r.dollars) / (n * v))
    print("%-16s %5s | %7.3f %7.3f %7.3f %7.3f %7.3f | %12s %12s %12s" % ("Phase 1, no switch", "-", float(pays[0]), float(sorted(pays)[10]), float(pays[-1]), float(min(pays)), float(sum(pays) / 20), usd(m.dollars_out), usd(0), usd(m.spent)))
    for name, kw in KINDS:
        for e in (Fr(0), Fr(1, 20), Fr(1, 10)):
            m = mk(window=30, notice=7, e=e, **kw)
            seed(m, 20, 1000 * D)
            to_curve(m)
            res = run_payouts(m, order)
            fr = [x[2] for x in res]
            m.assert_conserved()
            RUN[(name, e)] = fr
            print("%-16s %5s | %7.3f %7.3f %7.3f %7.3f %7.3f | %12s %12s %12s" % (name, pct(e, 0), float(fr[0]), float(sorted(fr)[10]), float(fr[-1]), float(min(fr)), float(sum(fr) / 20),
                                                                                  usd(m.dollars_out), usd(m.treasury), usd(m.spent)))
    print("Phase 1 pays everyone the same whatever the order (no first-mover edge; the floor is 1.00 less the daily allowance). On the curve the first\n"
          "seller gets the most and the floor is the LAST seller: with w=1/2 the last seller gets %.3f of value, with w=1/3 %.4f, linear phi=1/2 %.3f.\n"
          "The part of the pot that is not reserve (half with w=1/2, two thirds with w=1/3) was never reachable by sellers; it stays as treasury\n"
          "(and, if the team spends it, is gone)." % (float(RUN[("bancor w=1/2", Fr(0))][-1]), float(RUN[("bancor w=1/3", Fr(0))][-1]), float(RUN[("linear phi=1/2", Fr(0))][-1])))
    sub("b) Daily cap on take-outs (at most 10% of the day-start supply a day), run on the curve, w=1/2, e=0, with and without a bargain hunter on day 3")
    print("%-34s %7s %7s %7s | %5s %9s" % ("case", "first", "last", "floor", "days(<=60)", "part-fills"))
    for cap in (None, 100000):
        for hunter in (False, True):
            m = mk(window=30, notice=7, curve="bancor", w=Fr(1, 2), day_cap_ppm=cap)
            seed(m, 20, 1000 * D)
            to_curve(m)
            v0 = Fr(m.switch_info["pot"], m.switch_info["supply"])
            start = {a: m.bal[a] for a in order}
            days = 0
            while any(a in m.bal for a in order) and days < 60:
                if hunter and days == 3:
                    m.join("hunter", 8000 * D)
                for a in order:
                    if a in m.bal:
                        m.take_out(a, m.bal[a])
                m.advance_day()
                days += 1
            vals = [Fr(m.cash_out.get(a, 0)) / (start[a] * v0) for a in order]
            RUN[("cap", cap, hunter)] = vals
            print("%-34s %7.3f %7.3f %7.3f | %5d %9d" % ("cap %s, %s" % ("none" if cap is None else "10%/day", "bargain hunter ($8,000) on day 3" if hunter else "no buyer"),
                                                         float(vals[0]), float(vals[-1]), float(min(vals)), days, m.cap_partials))
    print("With no buyer a cap changes nothing for the payouts (the curve is path independent: whoever sells at the end gets what is left). It buys TIME:\n"
          "if buyers show up while the queue is still draining, the last sellers get a better price than they would have in one afternoon.")
    sub("c) Phase 1 run with and without the cap: how fast does the project lose its pot? (everyone tries to leave on day 40)")
    print("%-20s %8s | %s" % ("cap", "day", "pot left / team spent so far"))
    for cap in (None, 100000, 30000):
        m = mk(trigger=rc.Never(), day_cap_ppm=cap)
        seed(m, 20, 1000 * D)
        to_day(m, 40)
        marks = []
        for d in range(0, 31):
            for a in order:
                if a in m.bal:
                    m.take_out(a, m.bal[a])
            if d in (0, 1, 5, 10, 30):
                marks.append("day+%d: %s / %s" % (d, usd(m.pot, 0), usd(m.spent, 0)))
            m.advance_day()
        print("%-20s %8s | %s" % ("none" if cap is None else "%s/day" % pct(Fr(cap, PPM), 0), "", "; ".join(marks)))
    print("(A cap does not protect the money of those who stay in Phase 1: everyone who wants out gets out at pot value, just a few days later. What it\n"
          "protects is the project's chance to react (a plan, a message, a vote) before the pot is empty.)")



# ================================================================================================================ 7. THE GUARD
def ratio_after_sells(kw, x_backers, f=0, e=0):
    """20 backers; `x_backers` of them take everything out on the first curve day. Returns (price / value per Share, machine)."""
    m = mk(window=30, notice=7, f=f, e=e, **kw)
    seed(m, 20, 1000 * D)
    to_curve(m)
    for i in range(x_backers):
        m.must(m.take_out("h%d" % i))
    return m.curve_price() / m.value_per_wei(), m


def below_streak_fires(series, margin, days):
    """The guard's streak rule on a series of market price / value ratios: True when `days` days in a row sit under 1 - margin."""
    run = 0
    for r in series:
        run = run + 1 if r < 1 - margin else 0
        if run >= days:
            return True
    return False


def sentiment_series(seed_, n=365, rho=Fr(9, 10), sd=Fr(3, 100)):
    """Market price / value per Share, daily: log-ratio is an AR(1) around 0 (seeded), rounded to thousandths (exact Fractions)."""
    rnd = random.Random(seed_)
    x = 0.0
    out = []
    import math
    for _ in range(n):
        x = float(rho) * x + rnd.gauss(0, float(sd))
        out.append(Fr(round(math.exp(x) * 1000), 1000))
    return out


def discount_attack(delta, mu=Fr(0), D_days=5, notice_days=0, budget=None, close_buys=False, mode="G2", quorum=Fr(1, 5)):
    """The state: curve live, a panic seller P has sold until price / value is `delta` under 1. Attacker A then buys on the curve (as much
    as keeps the price under value x (1 - mu), or `budget`), waits for the guard (G2) to wind down, and takes out. Returns a dict."""
    g = rc.Guard(mode, days=D_days, margin=mu, notice_days=notice_days, price_source="curve")
    votes = None
    if mode == "G1":
        votes = {"winddown": rc.VoteProcess(quorum=quorum, threshold=Fr(1, 2), period_days=3, min_age_days=0, cooldown_days=3, proposer_min=Fr(1, 100),
                                            weight_basis="snapshot_held")}
    m = mk(window=10, notice=1, guard=g, spend=0, close_buys_in_winddown=close_buys, votes=votes)
    seed(m, 20, 1000 * D)
    m.must(m.join("P", 20000 * D))
    to_curve(m)
    target = 1 - Fr(delta)
    lo, hi = 1, m.bal["P"]
    while lo < hi:
        mid = (lo + hi) // 2
        q = m.quote_sell(mid)
        v2 = Fr(m.reserve - q["gross"] + m.treasury, m.supply - mid)
        if q["price_after"] / v2 <= target:
            hi = mid
        else:
            lo = mid + 1
    m.must(m.take_out("P", lo))
    v_before = m.value_per_wei()
    ratio0 = m.curve_price() / v_before
    return m, v_before, ratio0


def snipe_g1(dl, quorum):
    """The same attack with a wind-down VOTE (G1, 3 days, snapshot_held) instead of the automatic guard. A buys the most that keeps the price
    under value, then proposes and votes yes once the guard allows a vote. Returns (A's share of Shares, wound down?, profit)."""
    m, vb, r0 = discount_attack(dl, mode="G1", quorum=quorum)
    lo, hi = 0, 10 ** 11
    while lo < hi:
        mid = (lo + hi + 1) // 2
        q = m.quote_buy(mid)
        ok = False
        if q["ok"]:
            v2 = Fr(m.reserve + q["to_reserve"] + m.treasury + q["tribute"], m.supply + q["shares"])
            ok = q["price_after"] < v2
        if ok:
            lo = mid
        else:
            hi = mid - 1
    m.must(m.join("A", lo))
    share = Fr(m.bal["A"], m.supply)
    for _ in range(40):
        vp = m.votes["winddown"]
        if m.phase == "curve" and m.guard_eligible() and vp.open is None and not vp.passed:
            if m.propose("winddown", "A"):
                m.vote("winddown", "A", True)
        m.advance_day()
        if m.phase == "wound":
            break
    wound = m.phase == "wound"
    out = m.must(m.take_out("A"))
    return share, wound, out.dollars - lo


def snipe(dl):
    """discount_attack state, then A buys the largest amount that keeps the price under value, waits, is wound down, takes out.
    Returns (bought, gets, value per wei before, value per wei after) or None."""
    m, vb, r0 = discount_attack(dl)
    lo, hi = 0, 10 ** 11
    while lo < hi:
        mid = (lo + hi + 1) // 2
        q = m.quote_buy(mid)
        ok = False
        if q["ok"]:
            v2 = Fr(m.reserve + q["to_reserve"] + m.treasury + q["tribute"], m.supply + q["shares"])
            ok = q["price_after"] < v2
        if ok:
            lo = mid
        else:
            hi = mid - 1
    if lo == 0:
        return None
    m.must(m.join("A", lo))
    for _ in range(30):
        m.advance_day()
        if m.phase == "wound":
            break
    out = m.must(m.take_out("A"))
    return lo, out.dollars, vb, m.value_per_wei() if m.supply else Fr(0)


def snipe_profit(dl):
    r = snipe(dl)
    return r[1] - r[0] if r else 0


def s7():
    head("7. THE WIND-DOWN GUARD: wind down when the price stays under what the project holds per Share. False triggers, cheap attacks, hoarding")
    print(BASE + "\nGuard G2 = automatic: after the price sits under value x (1 - margin) for D days in a row, everyone may take out their slice of reserve + treasury.\n"
          "'value' = (reserve + treasury) / Shares. price = the curve's marginal price (no outside market) unless stated.")
    sub("a) The guard starts counting after ORDINARY net selling: x of the 20 backers take out everything on the first curve day, then nothing happens")
    print("%-16s %6s | %12s | %-34s | %s" % ("curve", "sold", "price / value", "G2 margin 0, D=14", "smallest margin that never fires"))
    for name, kw in KINDS[2:6]:
        for xb in (1, 2, 4):
            r, m = ratio_after_sells(kw, xb)
            g = rc.Guard("G2", days=14, margin=Fr(0), price_source="curve")
            m2 = mk(window=30, notice=7, guard=g, **kw)
            seed(m2, 20, 1000 * D)
            to_curve(m2)
            for i in range(xb):
                m2.must(m2.take_out("h%d" % i))
            for _ in range(20):
                m2.advance_day()
            res = "WOUND DOWN on day %d" % m2.wound_day if m2.phase == "wound" else "no wind-down"
            print("%-16s %6s | %12.4f | %-34s | %s" % (name, pct(Fr(xb, 20), 0), float(r), res, "margin >= %s" % pct(1 - r, 2)))
    print("Every sale on a curve whose treasury stays put drops the price under value (value does not move when someone sells at the marginal price).\n"
          "With margin 0 the 14-day clock starts as soon as ONE backer takes out and nobody buys. The margin must exceed the biggest net sell-off the\n"
          "project should survive: for w=1/2 price / value is about 1 - (share of Shares that left); for w=1/3 about (1 - share)^2.")
    sub("b) False triggers from an honest, noisy outside market (market price / value follows a seeded AR(1): persistence 0.9, daily noise 3% => about 7% sd)")
    print("Share of 200 seeded one-year paths with a wind-down trigger (no real problem in any of them), by margin (down) and D days (across):")
    Ds = (3, 7, 14, 30, 60)
    print("%-8s " % "margin" + " ".join("%8s" % ("D=%d" % d) for d in Ds))
    paths = [sentiment_series(sd) for sd in range(200)]
    for mu in (Fr(0), Fr(5, 100), Fr(10, 100), Fr(15, 100), Fr(20, 100), Fr(30, 100)):
        for d in Ds:
            RES[("s7_false", mu, d)] = Fr(sum(below_streak_fires(p, mu, d) for p in paths), 200)
        print("%-8s " % pct(mu, 0) + " ".join("%8s" % pct(RES[("s7_false", mu, d)], 1) for d in Ds))
    # cross-check the streak rule against the real machine on a handful of paths
    agree = 0
    for sd in range(12):
        ser = sentiment_series(sd)
        g = rc.Guard("G2", days=7, margin=Fr(5, 100), notice_days=0, price_source="market")
        m = mk(window=10, notice=1, guard=g, spend=0)
        seed(m, 20, 1000 * D)
        to_curve(m)
        fired = False
        for r in ser:
            m.set_market_price(rc.usd_per_share(m.value_per_wei() * r))
            m.advance_day()
            if m.phase == "wound":
                fired = True
                break
        agree += fired == below_streak_fires(ser, Fr(5, 100), 7)
    print("(cross-check: the streak rule above agrees with the real machine's guard on %d of 12 paths, margin 5%%, D=7)" % agree)
    sub("c) Buy the discount, let the guard wind down, take out at value: the attacker's profit by how far under value the price has fallen")
    print("State: 20 backers + a panic seller P (50% of the Shares at the start) sells until price / value = 1 - delta. G2 D=5, margin 0. Attacker A buys on the\n"
          "curve (2% fee included) as much as keeps the price under value (otherwise the clock resets), waits 5 days, wound down, A takes out.")
    print("%-7s %12s %12s %12s %9s | %-26s" % ("delta", "A buys", "A gets", "profit", "profit %", "value per Share: before -> after (stayers)"))
    for dl in (Fr(2, 100), Fr(3, 100), Fr(5, 100), Fr(10, 100), Fr(20, 100), Fr(40, 100)):
        r = snipe(dl)
        if r is None:
            print("%-7s %12s" % (pct(dl, 0), "nothing can be bought without ending the discount"))
            continue
        a_, got, vb, va = r
        print("%-7s %12s %12s %12s %9s | %s -> %s" % (pct(dl, 0), usd(a_), usd(got), usd(got - a_), pct(Fr(got - a_, a_), 1), sp(vb), sp(va)))
    lo, hi = Fr(2, 100), Fr(10, 100)
    for _ in range(10):
        mid = (lo + hi) / 2
        if snipe_profit(mid) > 0:
            hi = mid
        else:
            lo = mid
    RES["s7_dstar"] = hi
    print("Break-even discount (profit turns positive): about %s under value." % pct(hi, 2))
    print("Profit appears once the discount is bigger than the 2% fee plus the slope. The attacker's gain is the stayers' loss (their value per Share falls\n"
          "from before to after) and the platform's fee. This is the guard working as designed (an arbitrage that pulls the price back up to value): it\n"
          "is NOT cheaper with a bigger margin, but a bigger margin only lets the discount grow before anyone may act. Its price is the project's end.")
    print("\nThe same with a wind-down VOTE (G1: vote open 3 days, weights held at the proposal and still held at the close) instead of the automatic guard, discount 20%:")
    print("%-10s %16s %10s %12s" % ("quorum", "A's share bought", "vote wins", "A's profit"))
    for q in (Fr(1, 10), Fr(1, 5), Fr(3, 10), Fr(2, 5)):
        sh_, wound, pr = snipe_g1(Fr(20, 100), q)
        RES[("s7_g1", q)] = (sh_, wound, pr)
        print("%-10s %16s %10s %12s" % (pct(q, 0), pct(sh_, 1), "yes" if wound else "no", usd(pr)))
    print("A buys only as much as keeps the price under value, so a vote quorum above the share A can buy that way stops the vote-bought version (A is left holding\n"
          "Shares bought at the curve's price). That is a smallest defence in numbers: quorum above the share in the table.")
    sub("d) Entry tribute vs the guard: a HEALTHY growing project with a team that spends nothing (90 days, $500 from a new backer a day, w as shown, G2 D=7 margin 0)")
    print("%-9s | %s" % ("w", "entry tribute f:  " + "   ".join("%6s" % pct(f, 0) for f in (Fr(1, 5), Fr(2, 5), Fr(1, 2), Fr(3, 5), Fr(7, 10)))))
    for w in (Fr(1, 2), Fr(1, 3), Fr(2, 3)):
        row = []
        for f in (Fr(1, 5), Fr(2, 5), Fr(1, 2), Fr(3, 5), Fr(7, 10)):
            g = rc.Guard("G2", days=7, margin=Fr(0), price_source="curve")
            m = mk(window=10, notice=1, guard=g, spend=0, f=f, w=w, curve="bancor")
            seed(m, 20, 1000 * D)
            to_curve(m)
            for d in range(90):
                m.join("g%d" % d, 500 * D)
                m.advance_day()
                if m.phase == "wound":
                    break
            row.append("day %2d" % m.today if m.phase == "wound" else " never")
        print("%-9s | %s" % (w, "                  " + "   ".join("%6s" % x for x in row)))
    print("The treasury grows faster than the reserve once f is above 1 - w, price falls under value, and the guard calls it hoarding. Entry tribute f\n"
          "must stay under 1 - w (or the guard needs a margin that covers T/R); a team that spends nothing but takes less than that is NOT caught by the guard.")
    sub("e) Exit tribute vs the guard margin: arbitrageurs selling to the curve get (1 - e) x price, so the outside market can sit at (1 - e) x value on a healthy project")
    print("e        | fires within 60 days? (G2 D=14, market price = (1 - e) x value). Columns = guard margin:  " + "  ".join("%5s" % pct(mu, 0) for mu in (Fr(0), Fr(2, 100), Fr(5, 100), Fr(10, 100))))
    for e in (Fr(0), Fr(2, 100), Fr(5, 100), Fr(10, 100)):
        row = []
        for mu in (Fr(0), Fr(2, 100), Fr(5, 100), Fr(10, 100)):
            g = rc.Guard("G2", days=14, margin=mu, notice_days=0, price_source="market")
            m = mk(window=10, notice=1, guard=g, spend=0, e=e)
            seed(m, 20, 1000 * D)
            to_curve(m)
            for d in range(60):
                m.set_market_price(rc.usd_per_share(m.value_per_wei() * (1 - e)))
                m.advance_day()
                if m.phase == "wound":
                    break
            row.append("FIRES" if m.phase == "wound" else "  no ")
        print("%-8s | %s" % (pct(e, 0), " " * 85 + "  ".join("%5s" % x for x in row)))
    print("Rule: guard margin >= exit tribute (+ the 2% fee on the buy side). Otherwise a perfectly healthy project is wound down 14 days after its market settles.")


def raid(peak_floor=None, kind="last", mode="G2", margin=Fr(0), q=Fr(1, 10)):
    """The treasury raid. 10 backers x $1,000; curve live; 9 of them sell on day 1 (kind 'last': one backer stays) or all 10 do and a
    stranger buys $1 at the restart price (kind 'reentrant'). Guard G2 (D=10, margin) or G1 (vote with quorum q)."""
    g = rc.Guard(mode, days=10, margin=margin, notice_days=0, price_source="curve")
    votes = None
    if mode == "G1":
        votes = {"winddown": rc.VoteProcess(quorum=q, threshold=Fr(1, 2), period_days=3, min_age_days=0, cooldown_days=3, proposer_min=Fr(1, 1000), weight_basis="snapshot_held")}
    m = mk(window=10, notice=1, guard=g, spend=0, peak_floor=peak_floor, votes=votes)
    seed(m, 10, 1000 * D)
    to_curve(m)
    treasury0 = m.treasury
    sold = 10 if kind == "reentrant" else 9
    got = 0
    for i in range(sold):
        got += m.must(m.take_out("h%d" % i)).dollars
    who = "h9" if kind == "last" else "F"
    if kind == "reentrant":
        m.must(m.join("F", 1 * D))
    for d in range(40):
        if mode == "G1" and m.phase == "curve" and m.guard_eligible() and m.votes["winddown"].open is None and not m.votes["winddown"].passed:
            if m.propose("winddown", who):
                m.vote("winddown", who, True)
        m.advance_day()
        if m.phase == "wound":
            break
    res = dict(wound=m.phase == "wound", day=m.wound_day, sellers_got=got, treasury0=treasury0, who=who)
    if m.phase == "wound":
        res["gets"] = m.must(m.take_out(who)).dollars
    else:
        res["gets"] = 0
    res["paid"] = m.cash_in[who]
    return res


def wind_snipe(budget, close_buys):
    """Wind-down announced (G2, D=5, notice 7 days) with price 20% under value; A buys during the notice; trading stays open unless closed."""
    m, vb, r0 = discount_attack(Fr(20, 100), D_days=5, notice_days=7, close_buys=close_buys)
    for _ in range(12):
        if m.winddown_at is not None:
            break
        m.advance_day()
    announced = m.winddown_at is not None
    r = m.join("A", budget)
    paid_ = budget if r else 0
    while m.phase != "wound" and m.today < 100:
        m.advance_day()
    out = m.take_out("A") if m.bal.get("A") else None
    return announced, bool(r), paid_, (out.dollars if out else 0), m.value_per_wei(), vb


def s7b():
    sub("f) FOUND ATTACK: the treasury raid. After a run the Shares left over are worth (reserve + treasury) / Shares, far above the curve price; the guard then pays the treasury to whoever is left")
    print("10 backers of $1,000; curve live (w=1/2, 7-day notice behind it); 9 sell on the first curve day (the 'last holder' case) or all 10 sell and a stranger F buys $1 at the\n"
          "restart price (the 're-entrant' case). Guard: G2 (D=10 days, margin 0) or G1 (the holder proposes and votes, quorum 10%).")
    print("%-34s %9s %10s %10s %10s  %s" % ("case", "wound?", "who", "paid in", "gets", "(the 9-10 sellers got in total / treasury before the run)"))
    for label, kw in (("last holder, G2", dict(kind="last")), ("re-entrant stranger, G2", dict(kind="reentrant")), ("re-entrant stranger, G1 vote", dict(kind="reentrant", mode="G1")),
                      ("last holder, G2 + guard margin 30%", dict(kind="last", margin=Fr(3, 10))),
                      ("DEFENCE: guard off below 25% of peak supply", dict(kind="reentrant", peak_floor=Fr(1, 4))), ("DEFENCE: same, last holder", dict(kind="last", peak_floor=Fr(1, 4)))):
        r = raid(**kw)
        RES[("s7_raid", label)] = r
        print("%-34s %9s %10s %10s %10s  (%s / %s)" % (label, ("day %d" % r["day"]) if r["wound"] else "no", r["who"], usd(r["paid"]), usd(r["gets"]), usd(r["sellers_got"]), usd(r["treasury0"])))
    print("A stranger who pays one dollar becomes the only holder of an emptied curve; value per Share is (reserve + treasury) / Shares, which is huge, and the guard\n"
          "(automatic, or a vote he wins alone because quorum is a share of a tiny supply) shares the whole treasury out to him. A peak-supply floor (the guard counts days only while supply is at least a share of the peak) ends THIS raid\n"
          "but switches the guard off in most bad years of the guard's own test world (ragequit_guard_defences.py section 1: 7 of 48 caught at 25%, 40 of 48 at 2%); the rule that\n"
          "worked there is the REGISTER rule (the treasury goes only to Shares held at the last healthy daily reading; ragequit_guard_defences.py). Both need a core change, after the pilots.")
    sub("g) FOUND ATTACK: sniping the wind-down notice. The guard announced a wind-down (7 days of notice) and the curve stays open, price still 20% under value")
    print("%-34s %12s %12s %12s   %s" % ("case", "A buys", "A gets", "profit", "value per Share before / after"))
    for budget in (2000 * D, 10000 * D, 30000 * D):
        for close in (False, True):
            ann, bought, paid_, got, va, vb = wind_snipe(budget, close)
            RES[("s7_snipe", budget, close)] = (paid_, got, bought)
            print("%-34s %12s %12s %12s   %s / %s" % ("%s, buys open in notice" % usd(budget, 0) if not close else "same, buys CLOSED in notice", usd(paid_), usd(got), usd(got - paid_) if bought else "refused", sp(vb), sp(va)))
    print("Open buys in the notice let anyone buy under value and be paid value; the stayers' value per Share falls by what the buyer gains. Closing buys from the day a\n"
          "wind-down is announced removes it. Needs a core change (the core keeps the curve open until the wound-down day).")



# ================================================================================================================ 8. DUST
def s8():
    head("8. DUST AND ROUNDING AT TINY SUPPLY: can anyone farm the rounding, or trick the first joiner?")
    sub("a) The first joins of a new pot (Phase 1, empty): Shares minted for the smallest amounts, and the cash back on an immediate take-out")
    print("%-14s %8s %8s %24s %12s" % ("backs (units)", "fee", "to pot", "Shares minted (wei)", "take-out"))
    for a in (1, 2, 3, 10, 100, 1000, 10 ** 6):
        m = mk(trigger=rc.Never(), allowance=0)
        r = m.join("a", a)
        if not r:
            print("%-14s refused: %s" % (a, r.reason))
            continue
        out = m.take_out("a")
        print("%-14s %8d %8d %24s %12s" % (a, r.fee, a - r.fee, format(r.shares, ","), out.dollars if out else "refused: %s" % out.reason))
    sub("b) Round-trip farming in Phase 1 with NO fee (so only rounding is left): 6,000 seeded join / take-out cycles by 1-3 actors, tiny amounts, tiny pots")
    rnd = random.Random(21)
    worst_gain = -10 ** 18
    pos = 0
    total = 0
    for trial in range(300):
        m = mk(trigger=rc.Never(), allowance=0, fee=0)
        for _ in range(20):
            names = ["x", "y", "z"][: rnd.randint(1, 3)]
            amts = {n: rnd.choice([1, 2, 3, 7, 50, 999, 10 ** 5]) for n in names}
            paid_ = {}
            for n in names:
                r = m.join(n, amts[n])
                paid_[n] = amts[n] if r else 0
            order = names[:]
            rnd.shuffle(order)
            for n in order:
                out = m.take_out(n) if m.bal.get(n) else None
                got = out.dollars if out else 0
                total += 1
                worst_gain = max(worst_gain, got - paid_[n])
                pos += got > paid_[n]
            # whatever dust is left stays in the pot (nobody can take it)
    RES["s8_pos"] = pos
    print("%d cycles: cycles that returned MORE than was paid: %d; best single cycle: %+d units (0 = got back exactly what was paid; the rounding dust stays in the pot)." % (total, pos, worst_gain))
    sub("c) The same on the curve at tiny supply (fee 0, no tributes): buy x, sell the same Shares at once, 4,000 cycles per curve")
    print("%-16s %8s %14s %s" % ("curve", "cycles", "gain>0 cycles", "best single cycle (units)"))
    for name, kw in KINDS[1:6]:
        rnd = random.Random(33)
        best = -10 ** 18
        pos = 0
        cyc = 0
        m = mk(window=3, notice=1, fee=0, allowance=0, spend=0, limits=rc.Limits(min_window_days=1), **kw)
        for a_ in (3, 7, 5):
            m.join("h%d" % a_, a_ * 40)
        to_curve(m)
        for _ in range(4000):
            a_ = rnd.choice([1, 2, 5, 40, 999, 10 ** 4, 10 ** 7])
            r = m.join("t", a_)
            if not r:
                continue
            out = m.take_out("t")
            cyc += 1
            got = out.dollars if out else 0
            best = max(best, got - a_)
            pos += got > a_
            m.assert_conserved()
        RES[("s8_curve", name)] = (cyc, pos, best)
        print("%-16s %8d %14d %+d" % (name, cyc, pos, best))
    sub("d) The empty-pot trick (donation / inflation attack): A backs the smallest amount, donates X to the pot, then a victim backs $100")
    print("%-14s %12s %14s %14s" % ("A donates", "victim gets", "victim paid", "A's net"))
    for X in (1 * D, 100 * D, 10000 * D, 1000000 * D):
        m = mk(trigger=rc.Never(), allowance=0)
        ra = m.must(m.join("A", 2))                  # fee 1, pot 1, 1e14 wei
        m.must(m.revenue_in(X))
        m.must(m.join("V", 100 * D))
        v_out = m.must(m.take_out("V")).dollars
        a_out = m.must(m.take_out("A")).dollars if m.bal.get("A") else 0
        print("%-14s %12s %14s %14s" % (usd(X, 0), usd(v_out), usd(100 * D), usd(a_out - 2 - X)))
    print("The 1e14 wei of virtual Shares (the quote offset) makes the victim's price HALF the true price, so the donation is a gift to the victim, not a theft.")
    sub("e) A dust run: 40 backers of 3-9 units each, everyone leaves in random order: refused and slipped take-outs")
    rnd = random.Random(5)
    m = mk(trigger=rc.Never(), allowance=1000)
    for i in range(40):
        m.join("d%d" % i, rnd.randint(3, 9))
    to_day(m, 30)
    order = ["d%d" % i for i in range(40)]
    rnd.shuffle(order)
    got = 0
    for a_ in order:
        if m.bal.get(a_):
            out = m.take_out(a_)
            got += out.dollars if out else 0
    print("paid in %d units, got back %d, left in the pot as dust %d; refused take-outs %s; slipped %d (total slip %s units)." %
          (m.dollars_in, got, m.pot, dict(m.refused) or "none", m.slipped, m.slip_total))
    m.assert_conserved()


# ================================================================================================================ 9. WINDOW LENGTH
def window_run(W, kw, run_day=100, share=14, e=Fr(0)):
    m = mk(window=W, notice=7, e=e, **kw)
    seed(m, 20, 1000 * D)
    to_day(m, run_day)
    phase = m.phase
    pot_before = m.pot if m.phase in ("open", "notice") else m.reserve + m.treasury
    names = ["h%d" % i for i in range(20)]
    random.Random(3).shuffle(names)
    leavers = names[:share]
    v = m.value_per_wei()
    fr = []
    for a in leavers:
        n = m.bal[a]
        r = m.take_out(a, n)
        fr.append(Fr(r.dollars) / (n * v) if r else Fr(0))
    kept = (m.pot if m.phase in ("open", "notice") else m.reserve + m.treasury)
    to_day(m, 365)
    return dict(phase=phase, mean=sum(fr) / len(fr), last=fr[-1], kept=Fr(kept, pot_before), spent=m.spent,
                left=(m.pot if m.phase in ("open", "notice") else m.treasury + m.reserve), treasury=m.treasury, m=m)


def s9():
    head("9. THE FOUNDER'S WINDOW: very short (a curve almost at once) vs very long (stuck at pot value, a run can starve the project)")
    print(BASE.split(";")[0] + "; 7-day notice. A run on day 100: 14 of the 20 backers (70% of the Shares) take out everything, one after another, in a seeded order.\n"
          "Then nothing else happens until day 365. 'kept' = what the project holds right after the run as a share of what it held before; 'spent' = what the team\n"
          "has drawn by day 365 (daily allowance on the pot in Phase 1, daily spend on the treasury in Phase 2).")
    print("\n%-16s %-8s %7s | %8s %8s | %8s | %12s %12s" % ("curve", "window", "phase", "leavers", "last", "kept", "team spent", "held day 365"))
    for name, kw in KINDS[2:3] + KINDS[3:4] + KINDS[4:5]:
        for W in (7, 30, 90, 365, 3650):
            r = window_run(W, kw)
            RES[("s9", name, W)] = r
            print("%-16s %-8s %7s | %8.3f %8.3f | %8s | %12s %12s" % (name, "%dd" % W, r["phase"], float(r["mean"]), float(r["last"]), pct(r["kept"], 1), usd(r["spent"]), usd(r["left"])))
    print("leavers = average payout of the 14 leavers vs pot value per Share; last = the last of them.")
    sub("A single small backer leaving alone on day 40, by window (one of 20 equal backers, nobody else moves)")
    print("%-16s %-8s %10s" % ("curve", "window", "payout vs pot value"))
    for name, kw in KINDS[2:3]:
        for W in (7, 30, 365):
            m = mk(window=W, notice=7, **kw)
            seed(m, 20, 1000 * D)
            to_day(m, 40)
            n = m.bal["h0"]
            q = m.quote_sell(n)
            print("%-16s %-8s %10.4f" % (name, "%dd" % W, float(Fr(q["cash"]) / (n * m.value_per_wei()))))
    a_, b_ = RES[("s9", "bancor w=1/2", 7)], RES[("s9", "bancor w=1/2", 3650)]
    print("After the same run the project holds %s with a 7-day window and %s with a 3,650-day window on day 365 (team spent %s vs %s); the 14 leavers got %.3f vs %.3f of pot value." %
          (usd(a_["left"], 0), usd(b_["left"], 0), usd(a_["spent"], 0), usd(b_["spent"], 0), float(a_["mean"]), float(b_["mean"])))
    print("A very short window turns the project into a curve within two weeks: the leavers of a big run lose a lot and the project keeps more. A very long\n"
          "window means the 14 leavers get everything and the project is left with 30% of its pot, and the team's spending shrinks with it.")


# ================================================================================================================ 10. THINGS TRIED
def s10():
    head("10. OTHER THINGS TRIED (short): tributes as free money, the vote's clock, cancelling a switch, the empty switch")
    sub("a) Tributes as free money: the team washes $10,000 through the curve (buy, then sell all) to move its own money into the treasury")
    for e in (Fr(0), Fr(1, 20)):
        m = mk(window=30, notice=7, curve="bancor", w=Fr(1, 2), f=Fr(1, 2), e=e)
        seed(m, 20, 1000 * D)
        to_curve(m)
        t0 = m.treasury
        r = m.must(m.join("team", 10000 * D))
        out = m.must(m.take_out("team"))
        print("e=%s: team pays %s, treasury +%s, team gets back %s; team is out %s of which the platform fee is %s; money the team now holds in the treasury %s more." %
              (pct(e, 0), usd(10000 * D), usd(m.treasury - t0), usd(out.dollars), usd(10000 * D - out.dollars - (m.treasury - t0)), usd(r.fee), usd(m.treasury - t0)))
    print("The wash moves money into the team's own treasury at a net cost of the fee (2%) alone. It is not free money, but note it can be used to pump the\n"
          "treasury ahead of a guard check (see section 7d: more treasury = price under value).")
    sub("b) Cancelling by re-check: a backer leaves on the last notice day, so the re-check fails and the switch is cancelled (StableInflowMin with re-check)")
    rule = StableInflowMin(14, Fr(2, 100), Fr(5, 100))
    m = signals_project(rule)
    m.reconfirm = lambda mm: rule.evaluate_quiet(mm)
    to_day(m, 40)
    m.must(m.join("honest1", 1500 * D))                 # a real $1,500 backer arrives: the signal fires honestly
    to_notice_start(m, 60)
    to_last_notice_day(m)
    out = m.must(m.take_out("honest1"))
    m.advance_day()
    print("An honest backer joins on day 40 (signal fires, notice starts); the same backer leaves on the last notice day: phase after the day = %s, cancelled switches = %d." % (m.phase, m.cancelled))
    print("With a re-check, ANY holder can cancel a switch by leaving at the end of the notice, and the rule fires again next day: a delay attack that costs the canceller nothing.\n"
          "(Without a re-check a leaver only leaves; the switch goes ahead.) A re-check should therefore compare against the notice-START value, not today's.")
    sub("c) The empty switch: everyone leaves during the notice")
    m = mk(window=10, notice=5)
    seed(m, 3, 1000 * D)
    to_last_notice_day(m)
    for a_ in list(m.bal):
        m.take_out(a_)
    m.advance_day()
    print("supply %d after everyone left in the notice; phase %s; switch deferred for %d day(s)" % (m.supply, m.phase, m.deferred_days))
    m.must(m.join("late", 50 * D))
    m.advance_day()
    print("a $50 stranger joins at pot price (empty pot, 1 unit offset) and the next day-close switches: phase %s, reserve %s, treasury %s, price %s" %
          (m.phase, usd(m.reserve), usd(m.treasury), sp(m.curve_price())))




# ================================================================================================================ 11. COMBINATIONS
def combo_day(trigger_factory, attack, window=90):
    """First day a notice starts on the flat project when the attacker plays `attack`: None, 'vote' (buys $6,000 on day 0 and passes the
    switch vote, snapshot_held, 7 days), 'spoof' (a $10 deposit on day 40 to fake StableInflow), 'both'."""
    votes = {"switch": rc.VoteProcess(quorum=Fr(1, 5), threshold=Fr(1, 2), period_days=7, min_age_days=0, cooldown_days=7, proposer_min=Fr(1, 100), weight_basis="snapshot_held")}
    m = mk(trigger=trigger_factory(), votes=votes, notice=7)
    seed(m, 20, 1000 * D)
    if attack in ("vote", "both"):
        m.must(m.join("A", 6000 * D))
        m.must(m.propose("switch", "A"))
        m.must(m.vote("switch", "A", True))
    for d in range(200):
        if d == 8 and m.bal.get("A") and m.phase == "open":
            pass
        if d == 7 and attack in ("vote", "both") and m.bal.get("A") and m.phase == "open":
            m.take_out("A")
        if d in (40, 88) and attack in ("spoof", "both"):
            m.must(m.join("S%d" % d, 10 * D))
        m.advance_day()
        if m.phase != "open":
            return d
    return None


def s11():
    head("11. COMBINING THE RULES (R5): what the cheapest attacker can force, and when")
    print(FLAT + "\nAttacker plays: nothing / buys the switch vote ($6,000, day 0; the quorum is 20%) / fakes StableInflow ($10 on day 40 and again on day 88) / both. Cells = day the notice starts ('-' = none in 200 days).")
    print("\n%-52s %8s %8s %8s %8s" % ("rule", "no attack", "vote", "spoof", "both"))
    combos = [("R1 window 90 days", lambda: rc.TimeWindow(90)), ("AnyOf(window 90, vote)", lambda: rc.AnyOf(rc.TimeWindow(90), rc.VoteRule())),
              ("AnyOf(window 90, StableInflow 14d 2%)", lambda: rc.AnyOf(rc.TimeWindow(90), rc.StableInflow(14, Fr(2, 100)))),
              ("AllOf(window 90, AnyOf(vote, StableInflow))", lambda: rc.AllOf(rc.TimeWindow(90), rc.AnyOf(rc.VoteRule(), rc.StableInflow(14, Fr(2, 100))))),
              ("AllOf(window 90, Latch(AnyOf(vote, StableInflow)))", lambda: rc.AllOf(rc.TimeWindow(90), rc.Latch(rc.AnyOf(rc.VoteRule(), rc.StableInflow(14, Fr(2, 100))))))]
    for name, f in combos:
        cells = []
        for att in (None, "vote", "spoof", "both"):
            d = combo_day(f, att)
            RES[("s11", name, att)] = d
            cells.append("-" if d is None else "day %d" % d)
        print("%-52s %8s %8s %8s %8s" % (name, *cells))
    print("AnyOf is as weak as its weakest child: a bought vote or a faked signal brings the switch from day 89 to day %s (vote) or %s (signal). AllOf(window, ...) can never be\n"
          "earlier than the window, so a cheap attack only decides WHETHER it fires at the window's end (the plain R1 day) - an attacker cannot force it sooner. The Latch\n"
          "variant lets a signal that was true once (faked for one day, even long before) count at the window's end, so use it only for signals that are hard to fake." %
          (RES[("s11", "AnyOf(window 90, vote)", "vote")], RES[("s11", "AnyOf(window 90, StableInflow 14d 2%)", "spoof")]))


# ================================================================================================================ SUMMARY
def summary():
    head("SUMMARY: each attack, what it costs, what it earns, who loses, and the smallest defence setting found")
    R = RES
    be = R[("s1_be", "bancor w=1/2", 1000 * D)]
    be10 = R[("s1_be", "bancor w=1/2", 10000 * D)]
    cum_cost, cum_t = R[("s2_cum", 1000000 * D)]
    b7c, b7t = R["s2_bal7"]
    bb, sb = R["s2_bal_break"], R["s2_season_break"]
    st = R["s3_stable"]
    s4 = R[("s4", "snapshot_held")]
    s4l = R[("s4", "live_cast")]
    s4s = R[("s4", "seasoned30")]
    rows = [
        ("1 Front-run the switch",
         "2%% fee + curve slope: %s on a $1,000 buy with no honest demand" % usd(-frontrun("front", 1000 * D, Fr(1), 0, CURVES[0][1])[0]),
         "none at a continuous switch (best no-demand result in the whole grid: %s). Front-running is never better than buying on the curve first (%s). A jump UP pays %s per $1,000 for sure" % (usd(R["s1_max_front_profit_no_demand"]), "true in every row" if R["s1_front_le_control"] else "FALSE somewhere", usd(R["s1_jump_up_profit"])),
         "with a jump up: the treasury (the team's side), not backers",
         "continuity: curve starts at pot value (jump 1). A start %s above pays a front-runner for sure at $1,000, %s above at $10,000. Notice length and closing joins do not matter" % (pct(be - 1, 1), pct(be10 - 1, 1))),
        ("2 Threshold gaming ($1M raised, $294k real pot)",
         "cumulative basis: %s (2%% fee on the faked $706k, no capital stays). Balance basis, hold 7 days: %s" % (usd(cum_cost), usd(b7c)),
         "the switch comes %s of treasury out of backers' collective reach (prize/cost %.1fx cumulative, %.1fx balance)" % (usd(cum_t, 0), cum_t / cum_cost, b7t / b7c),
         "backers who do not use the last call (mass exit then pays the reserve only); the platform gets the fee",
         "count BALANCE not cumulative; hold D: prize <= cost only at %s; seasoned deposits (30-day-old money): prize <= cost at a season of %s" %
         (("%d days" % bb[0]) if bb else "more than 400 days", ("%d days" % sb[0]) if sb else "more than 400 days")),
        ("3 Fake an automatic signal",
         "StableInflow %s (one $10 deposit); BackerCount 100 x $50 for 7 days %s; Runway nothing (fires alone); MarketPremium %s at a $20k pool (closing price), %s read 24 times a day" %
         (usd(st[0]), usd(R[("s3_bc", 50, 7, False)][0]), usd(R[("s3_amm", 20000, 1)]), usd(R[("s3_amm", 20000, 24)])),
         "the same treasury (about %s on this pot): prize/cost %.0fx for StableInflow, %.0fx for BackerCount" % (usd(st[1], 0), st[1] / st[0], R[("s3_bc", 50, 7, False)][1] / R[("s3_bc", 50, 7, False)][0]),
         "backers who miss the notice",
         "re-check the signal at notice end (the faker must stay: BackerCount cost x%.1f) and min size; BackerCount $500 x 30 days + re-check gets prize/cost to %.1fx; read a market price as a day average, never a closing price" %
         (R[("s3_bc", 50, 7, True)][0] / R[("s3_bc", 50, 7, False)][0], R[("s3_bc", 500, 30, True)][1] / R[("s3_bc", 500, 30, True)][0])),
        ("4 Buy a vote (switch)",
         "%s of what is backed (X = %s, 3 honest NO votes, quorum 20%%) with weights counted as snapshot_held; live_cast %s" % (pct(Fr(s4[1], s4[0]), 2), usd(s4[0], 0), pct(Fr(s4l[1], s4l[0]), 2)),
         "prize/cost %.0fx; borrowing an apathetic whale's Shares passes a live_cast or snapshot vote for $0" % (s4[2] / s4[1]),
         "backers who do not use the last call; the whale who lent",
         "weight = snapshot_held (kills the borrow), and Shares must be 30 days old at the proposal (seasoned): cost x%.1f. A longer vote period does NOT fix it (break-even: %s)" % (s4s[1] / s4[1], R["s4_break"] or "none up to 240 days")),
        ("5 Sandwich the notice / the cliff",
         "nothing to buy: a joiner in the notice is taxed like everyone else at the switch",
         "none; but a 50%% holder gets %s less by waiting than by leaving in the notice (w=1/2), a 5%% holder %s" % (pct(R[("s5_cliff", "bancor w=1/2", Fr(1, 2))], 1), pct(R[("s5_cliff", "bancor w=1/2", Fr(5, 100))], 1)),
         "large holders who miss the last call",
         "keep the notice, keep take-outs at pot value in it; w close to 1 shrinks the cliff (w=2/3: %s for a 50%% holder)" % pct(R[("s5_cliff", "bancor w=2/3", Fr(1, 2))], 1)),
        ("6 Bank run on the curve",
         "free: anyone can sell",
         "first seller gets %.3f of pot value, the last %.3f (w=1/2); w=1/3: last %.4f; linear phi=1/2: last %.3f; Phase 1: everyone 1.000" %
         (float(RUN[("bancor w=1/2", Fr(0))][0]), float(RUN[("bancor w=1/2", Fr(0))][-1]), float(RUN[("bancor w=1/3", Fr(0))][-1]), float(RUN[("linear phi=1/2", Fr(0))][-1])),
         "the LAST sellers, and the treasury is what is left behind",
         "no setting removes the first-mover edge; exit tribute only lowers everybody. A daily cap buys time only (last seller %.3f with a late buyer vs %.3f in one afternoon). Prefer w near 1 or a linear curve with small phi" % (float(RUN[("cap", 100000, True)][-1]), float(RUN[("cap", None, False)][-1]))),
        ("7 Guard false triggers",
         "free: ordinary net selling or a noisy market",
         "margin 0, any D <= 14: false trigger in %s of honest one-year paths; margin 10%%, D=14: %s; margin 20%%, D=7: %s" % (pct(R[("s7_false", Fr(0), 14)], 0), pct(R[("s7_false", Fr(1, 10), 14)], 0), pct(R[("s7_false", Fr(1, 5), 7)], 0)),
         "every holder (the project ends), the team",
         "margin >= the biggest net sell-off it should survive (about the share of Shares that left, w=1/2) and >= exit tribute; D >= 30 with margin 10%; entry tribute f < 1 - w"),
        ("8 Buy the discount then wind down",
         "2% fee plus slope",
         "profit turns positive at a discount of about %s under value; at 20%% it is %s on %s" % (pct(R["s7_dstar"], 1), usd(snipe_profit(Fr(20, 100))), usd(snipe(Fr(20, 100))[0], 0)),
         "stayers: their value per Share falls by what the buyer gains",
         "no setting removes it for the automatic guard (it IS the guard's arbitrage); a bigger margin only lets the discount grow first. The VOTE version is stopped by a quorum above %s (the most the buyer can hold while the price stays under value)" % pct(R[("s7_g1", Fr(1, 10))][0], 1)),
        ("9 Treasury raid on an emptied curve (NOT in the brief)",
         "$1 (a stranger buys at the restart price after a run) or nothing (the last holder)",
         "$1 returns %s (all of the %s treasury); the last holder's $1,000 returns %s" % (usd(R[("s7_raid", "re-entrant stranger, G2")]["gets"]), usd(R[("s7_raid", "re-entrant stranger, G2")]["treasury0"]), usd(R[("s7_raid", "last holder, G2")]["gets"])),
         "the 9 sellers (they got %s of their $9,000) and the treasury / the team" % usd(R[("s7_raid", "last holder, G2")]["sellers_got"]),
         "a 25%% peak-supply floor ends the raid (gets $%s) but mutes the guard in bad years (ragequit_guard_defences.py: 7 of 48 caught); the REGISTER rule is the candidate. A margin of 30%% does NOT help" % ("0" if not R[("s7_raid", "DEFENCE: guard off below 25% of peak supply")]["wound"] else "?")),
        ("10 Snipe the wind-down notice (NOT in the brief)",
         "2% fee",
         "buying $2,000 after the wind-down is announced earns %s; $10,000 earns %s" % (usd(R[("s7_snipe", 2000 * D, False)][1] - R[("s7_snipe", 2000 * D, False)][0]), usd(R[("s7_snipe", 10000 * D, False)][1] - R[("s7_snipe", 10000 * D, False)][0])),
         "stayers", "close buying from the day the wind-down is announced (profit 0, buy refused)"),
        ("11 Dust and rounding",
         "-", "%d cycles out of 12,010 returned more than paid (Phase 1); curve cycles with a gain: %s" % (R["s8_pos"], ", ".join("%s %d" % (k[1], v[1]) for k, v in R.items() if isinstance(k, tuple) and k[0] == "s8_curve")),
         "nobody", "none needed (the quote offset and round-down/round-to-reserve rules hold). A donation to an empty pot is a gift to the next joiner"),
    ]
    for name, cost, profit, loser, defence in rows:
        print("\n%s\n   cost to the attacker : %s\n   profit / prize       : %s\n   who loses            : %s\n   smallest defence     : %s" % (name, cost, profit, loser, defence))


def verdicts():
    head("WHAT THE ATTACKS SAY ABOUT THE OWNER'S QUESTION (switch rules)")
    ww = RES[("s3_bc", 500, 30, True)]
    print("""R1 a window of any length: nothing here attacks it (the trigger day is public; front-running it earns nothing at a continuous switch). Its
   cost is the founder's choice of window (section 9): short = leavers lose more in a run, long = the project can be emptied. Keep a platform minimum.
R2 raised-and-held: cumulative is spoofable for the 2% fee (section 2). Use BALANCE, and age every deposit (seasoned); even then prize/cost stays above 1
   until the money has sat for months. The threshold is a choice about WHEN, not a security boundary: do not treat it as one.
R3 vote: buyable for about 2% of the Shares needed (4); snapshot_held + seasoned Shares remove the cheap versions (borrow, vote-and-dump) but nothing
   makes a vote unbuyable by price. Pair it with 'a vote can only bring the switch FORWARD' (AnyOf with a window) so a bought vote cannot delay.
R4 automatic signals: StableInflow, BackerCount and MarketPremium (closing price) are spoofable for the cost of the fee; Runway carries no information
   at a 0.10% allowance. A re-check at notice end plus a minimum size raise the cost, but only a BackerCount of $500 holders for 30 days with a re-check gets
   prize/cost under 1 (""" + "%.1fx" % (ww[1] / ww[0]) + """), and that minimum shuts out small backers. A market price read as a day average costs """ + usd(RES[("s3_amm", 20000, 24)], 0) + """ at a $20k pool.
R5 combinations (section 11): AnyOf(window, X) is as weak as X. AllOf(window, ...) cannot be forced earlier than the window by anyone: that is the only
   shape where a cheap attack cannot bring the switch forward.
The notice period ("last call") is the real defence in every case: a switch nobody wants lets anyone leave at pot value first. What it does not protect is
the large holder who is not watching (section 5a: a 50% holder loses a quarter of their value by waiting).
THE WIND-DOWN GUARD: with margin 0 it fires after ordinary net selling (7a) and on """ + pct(RES[("s7_false", Fr(0), 14)], 0) + """ of noisy-market years at D=14 (7b); it needs margin >= the
sell-off to survive, margin >= exit tribute, and f < 1 - w. It has two attack surfaces the brief did not name: the treasury raid on an emptied curve (7f)
and sniping the wind-down notice (7g); the first has no one-line defence (a peak-supply floor mutes the guard: see ragequit_guard_defences.py), the second is closed by closing buying from the announcement or by the register rule.""")


# ================================================================================================================ main

if __name__ == "__main__":
    import time
    t0 = time.time()
    print("RAGEQUIT-TO-CURVE ATTACKS. Deterministic; every number is computed by this script. Dollars shown rounded for reading, the ledger is exact.")
    print("Defences marked 'needs a core change' are built in this file (XMachine, SeasonedBalance, SeasonedVote, StableInflowMin); the core is untouched.")
    s1()
    s2()
    s3()
    s4()
    s5()
    s6()
    s7()
    s7b()
    s8()
    s9()
    s10()
    s11()
    summary()
    verdicts()
    print("(total run time %.1f s; timing goes to stderr so the saved output is byte-stable)" % (time.time() - t0), file=sys.stderr)
