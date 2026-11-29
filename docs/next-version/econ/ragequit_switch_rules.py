"""Switch rules for "take out at pot value, then a curve": when should a project switch, and which rule finds that day?

Run: python3 -I docs/next-version/econ/ragequit_switch_rules.py      (writes docs/next-version/econ/output/ragequit_switch_rules.txt)
About two minutes on ten cores. Deterministic: every random choice is seeded by (scenario, seed).

WHAT IT DOES
  1. A seeded crowd of backers (each with a private belief about what a Share is worth, a budget, and a weekly habit of checking)
     trades with one project through the exact ledger in ragequit_curve.py: Phase 1 take-out at pot value, then the curve.
  2. Seven honest market scenarios: steady growth (big and small project), hype then crash, flat, slow fade, a sudden bad-news
     run, a founder who stops checking in.
  3. Every switch rule R1-R5 (windows, raised-and-held, votes, automatic signals, combinations) is watched on the SAME Phase 1
     history of each scenario to find the day it would fire. Then the world is forked on that day and run to the end with the
     curve live, so every rule's outcome is exact and paired with the others (same crowd, same market, same seed).
     (The fork is checked against a from-scratch run with the real rule as the trigger: test_ragequit_switch_rules.py.)
  4. An explicit "ideal switch day" (several definitions, to test how much the conclusions depend on the choice) scores how
     early or late each rule fires.
  5. A section of attacks: what it costs to fake each rule's trigger (a deposit that crosses the raised line, sybil backers, a
     bought vote, a faked inflow, a faked market premium).

PLAIN WORDS. Shares: what a backer holds. The pot: the money backers can take out in Phase 1. Taking out: burning your Shares for
your slice. The treasury: what the team can reach after the switch. The floor: the lowest payout fraction any backer ends with.
Dollars are exact integers (millionths); Shares are exact integers (wei); only the crowd's behaviour uses floats, and every
amount it decides is turned into an exact integer before it touches the ledger.
"""
import copy
import math
import multiprocessing
import os
import random
import statistics
import sys
import time
from fractions import Fraction as Fr

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import ragequit_curve as rc  # noqa: E402

D = 10 ** 6
H = 540                       # days simulated
SEEDS = tuple(range(1, 9))
N_AGENTS = 150
FEE = 0.02
HURDLE = 0.05                 # an agent trades only when it expects at least 5% better than the price
V0 = float(rc.micro_per_wei("0.01"))     # the launch price, $0.01 a Share, in micro-dollars per wei
MIN_TRADE = 10 * D
CHECK_EVERY = 7
CKPT_EVERY = 10


# ===================================================================================================== settings
def base_params(**kw):
    """The Phase 2 curve used for the rule comparison (the headline): Bancor w = 1/2, 10% entry tribute, 14 days of notice,
    the team's daily allowance 0.10% of the pot (Phase 1) and 0.10% of the treasury (Phase 2), joins stay open in the notice."""
    d = dict(fee_bps=200, allowance_ppm=1000, notice_days=14, join_in_notice=True, curve="bancor", w=Fr(1, 2),
             entry_tribute=Fr(1, 10), exit_tribute=0, treasury_spend_ppm=1000, jump=1)
    d.update(kw)
    return rc.Params(**d)


# The team's daily spend in Phase 2 is calibrated so that on the day after the switch it can spend the same dollars the Phase 1
# allowance (0.10% of the pot) would have given it: treasury_spend_ppm = 1000 / (share of the pot that moves to the treasury).
# Bancor: that share is 1 - w. Linear: phi / 2. (Otherwise the model would quietly cut the team's budget at the switch and call it a gain
# for backers; section 5 repeats the comparison without this calibration for the headline curve.)
VARIANTS = {
    "bancor w=1/2 f=10%": base_params(treasury_spend_ppm=2000),
    "bancor w=3/4 f=10%": base_params(w=Fr(3, 4), treasury_spend_ppm=4000),
    "bancor w=7/8 f=10%": base_params(w=Fr(7, 8), treasury_spend_ppm=8000),
    "linear phi=1/2 f=10%": base_params(curve="linear", phi=Fr(1, 2), treasury_spend_ppm=4000),
    "linear phi=1/5 f=10%": base_params(curve="linear", phi=Fr(1, 5), treasury_spend_ppm=10000),
    "bancor w=1/2 f=10%, slow spend (0.1%/day of treasury)": base_params(),
}
HEADLINE = "bancor w=1/2 f=10%"
SLOW = "bancor w=1/2 f=10%, slow spend (0.1%/day of treasury)"

VOTE_CFGS = {          # name: (quorum of Shares, yes share of votes cast must be more than, minimum project age in days)
    "v10_50": (Fr(1, 10), Fr(1, 2), 30),
    "v20_50": (Fr(1, 5), Fr(1, 2), 30),
    "v30_60": (Fr(3, 10), Fr(3, 5), 30),
    "v50_66": (Fr(1, 2), Fr(2, 3), 30),
    "v20_50_a90": (Fr(1, 5), Fr(1, 2), 90),
    "v20_50_a180": (Fr(1, 5), Fr(1, 2), 180),
}


def make_votes():
    return {n: rc.VoteProcess(quorum=q, threshold=t, period_days=7, min_age_days=age, cooldown_days=14,
                              proposer_min=Fr(1, 100), weight_basis="snapshot_held") for n, (q, t, age) in VOTE_CFGS.items()}


class RawPremium(rc.Rule):
    """R4 signal, hypothetical: what the crowd thinks a Share is worth (the sentiment) is at least (1 + premium) x the pot value
    per Share for `days` days in a row. Unlike MarketPremium this reads the sentiment itself, not a tradable price (see the
    report: in Phase 1 a tradable price cannot stay above pot value by more than the fee)."""
    name = "sentiment_premium"

    def __init__(self, premium, days):
        self.premium, self.days = float(premium), int(days)

    def evaluate(self, m):
        h = m.history
        if len(h) < self.days:
            return False
        for r in h[-self.days:]:
            if r["pvps"] is None or m.sent_hist[r["day"]] < float(r["pvps"]) * (1 + self.premium):
                return False
        return True


class FireAt(rc.Rule):
    """Used on a fork: fire at the end of exactly this day (the day the observed rule fired in the baseline)."""
    name = "fire"

    def __init__(self, day):
        self.day = day

    def evaluate(self, m):
        return m.today == self.day


class Observer(rc.Rule):
    """Watches every candidate rule on the one baseline history and records the first day each would fire. Never fires."""
    name = "observer"

    def __init__(self, rules):
        self.rules, self.fired, self.leaves_at = rules, {}, {}

    def evaluate(self, m):
        for lab, r in self.rules.items():
            if lab not in self.fired and r.evaluate(m):
                self.fired[lab] = m.today
                self.leaves_at[lab] = list(r.true_leaves(m))
        return False


def rule_table():
    """(label, group, builder) for every switch rule compared. The vote rules use the named vote processes above."""
    W, R, V = rc.TimeWindow, rc.RaisedAndHeld, rc.VoteRule
    k = 1000 * D
    rows = [
        ("R1 window 30d", "R1", lambda: W(30)), ("R1 window 90d", "R1", lambda: W(90)),
        ("R1 window 180d", "R1", lambda: W(180)), ("R1 window 365d", "R1", lambda: W(365)),
    ]
    for thr, nm in ((100 * k, "$100k"), (1000 * k, "$1M"), (10000 * k, "$10M")):
        for hold in (14, 30):
            rows.append(("R2 raised %s held %dd" % (nm, hold), "R2", (lambda t=thr, h=hold: R(t, h, "cumulative"))))
    for thr, nm in ((100 * k, "$100k"), (1000 * k, "$1M"), (10000 * k, "$10M")):
        rows.append(("R2 raised %s held 30d, cap 365d" % nm, "R2", (lambda t=thr: R(t, 30, "cumulative", cap_days=365))))
    rows.append(("R2 balance $1M held 30d", "R2", lambda: R(1000 * k, 30, "balance")))
    for nm, (q, t, age) in VOTE_CFGS.items():
        rows.append(("R3 vote q%d%% y>%d%%%s" % (q * 100, t * 100, "" if age == 30 else " age%dd" % age), "R3", (lambda n=nm: V(n))))
    rows += [
        ("R4 stable inflow 14d (tol 0)", "R4", lambda: rc.StableInflow(14, 0)),
        ("R4 stable inflow 14d (tol 2%)", "R4", lambda: rc.StableInflow(14, Fr(1, 50))),
        ("R4 stable inflow 30d (tol 5%)", "R4", lambda: rc.StableInflow(30, Fr(1, 20))),
        ("R4 backers >= 25 held 14d", "R4", lambda: rc.BackerCount(25, 0, 14)),
        ("R4 backers >= 60 of $100+ held 14d", "R4", lambda: rc.BackerCount(60, 100, 14)),
        ("R4 runway >= 365d", "R4", lambda: rc.Runway(365, 30)),
        ("R4 market premium 10% 7d (tradable)", "R4", lambda: rc.MarketPremium(Fr(1, 10), 7)),
        ("R4 sentiment premium 25% 14d", "R4", lambda: RawPremium(Fr(1, 4), 14)),
        ("R5 window365 OR raised$1M/30d", "R5", lambda: rc.AnyOf(W(365), R(1000 * k, 30))),
        ("R5 window365 OR vote q20%", "R5", lambda: rc.AnyOf(W(365), V("v20_50"))),
        ("R5 window365 OR vote q20% age90d", "R5", lambda: rc.AnyOf(W(365), V("v20_50_a90"))),
        ("R5 window365 OR vote q20% age180d", "R5", lambda: rc.AnyOf(W(365), V("v20_50_a180"))),
        ("R5 window180 OR vote q20%", "R5", lambda: rc.AnyOf(W(180), V("v20_50"))),
        ("R5 window180 OR vote q20% age90d", "R5", lambda: rc.AnyOf(W(180), V("v20_50_a90"))),
        ("R5 window90 AND vote q20%", "R5", lambda: rc.AllOf(W(90), V("v20_50"))),
        ("R5 window90 AND (vote q20% OR stable14/2%)", "R5",
         lambda: rc.AllOf(W(90), rc.AnyOf(V("v20_50"), rc.StableInflow(14, Fr(1, 50))))),
        ("R5 window365 OR (raised$1M/30d AND backers>=25)", "R5",
         lambda: rc.AnyOf(W(365), rc.AllOf(R(1000 * k, 30), rc.BackerCount(25, 0, 14)))),
    ]
    return rows


RULES = rule_table()
RULE_LABELS = [r[0] for r in RULES]
RULE_GROUP = {r[0]: r[1] for r in RULES}


# ===================================================================================================== scenarios
class Scen:
    def __init__(self, name, pool_usd, arrive, m_t, rev_ppm, text):
        self.name, self.pool, self.arrive, self.m_t, self.rev, self.text = name, pool_usd, arrive, m_t, rev_ppm, text


def _u(rng, span, power=1.0, start=0):
    return start + int(span * rng.random() ** power)


def _growth_m(t):
    return 1 + 2.7 * (1 - math.exp(-t / 200.0))


def _hype_m(t):
    if t <= 100:
        return 1 + 4.0 * t / 100.0
    if t <= 180:
        return 5.0 - 4.6 * (t - 100) / 80.0
    return 0.4


def _bad_m(t):
    if t < 220:
        return 1 + 0.8 * (1 - math.exp(-t / 80.0))
    if t < 223:
        return 1.7 - 1.4 * (t - 220) / 3.0
    return 0.3


def _stops_m(t):
    if t <= 100:
        return 1.5 * (1 - math.exp(-t / 50.0)) + 0.2
    return (1.5 * (1 - math.exp(-2.0)) + 0.2) * math.exp(-(t - 100) / 150.0)


SCENARIOS = [
    Scen("growth", 12_000_000, lambda r: _u(r, 420, 0.8), _growth_m, lambda t: 1500,
         "steady growth: belief climbs from 1x to 3.7x the launch price; revenue 0.15% of the pot a day; $12M of backer money arrives over 14 months"),
    Scen("growth_small", 1_200_000, lambda r: _u(r, 420, 0.8), _growth_m, lambda t: 1500,
         "the same story at one tenth the size ($1.2M of backer money): do the dollar thresholds still mean anything?"),
    Scen("hype", 20_000_000, lambda r: _u(r, 120, 1.5, 10), _hype_m, lambda t: 500 if t < 100 else 0,
         "hype then crash: belief climbs to 5x by day 100, falls to 0.4x by day 180; $20M arrives in the first 4 months"),
    Scen("flat", 600_000, lambda r: _u(r, 300, 1.0), lambda t: 1.0, lambda t: 1000,
         "flat: belief stays at the launch price; revenue just covers the allowance; $0.6M arrives over 10 months"),
    Scen("fade", 2_000_000, lambda r: _u(r, 150, 1.5), lambda t: 1.1 - 0.75 * min(t, 540) / 540.0, lambda t: 0,
         "slow fade: belief slides from 1.1x to 0.35x over 18 months, no revenue; $2M arrives early"),
    Scen("badnews", 4_000_000, lambda r: _u(r, 200, 1.0), _bad_m, lambda t: 800 if t < 220 else 0,
         "sudden bad news: belief rises to 1.7x, then drops to 0.3x in three days (day 220); revenue stops; $4M arrived by then"),
    Scen("stops", 1_500_000, lambda r: _u(r, 200, 1.5), _stops_m, lambda t: 600 if t < 100 else 0,
         "the founder stops checking in on day 100: revenue ends and belief decays; $1.5M arrived early"),
]
SCEN = {s.name: s for s in SCENARIOS}


# ===================================================================================================== the crowd
class World:
    """One project plus its crowd. step() = one day: market sentiment, revenue, agents act, votes, then Machine.advance_day()."""

    def __init__(self, scen_name, seed, params, trigger=None, track=True, horizon=H):
        sc = SCEN[scen_name]
        self.scen, self.seed, self.H = scen_name, seed, horizon
        self.rng = rng = random.Random("%s/%d" % (scen_name, seed))
        n = N_AGENTS
        raw = [rng.lognormvariate(0, 1.0) for _ in range(n)]
        tot = sum(raw)
        self.budget = [int(sc.pool * D * r / tot) for r in raw]
        self.belief = [rng.lognormvariate(0, 0.3) for _ in range(n)]
        self.arrive = [sc.arrive(rng) for _ in range(n)]
        self.off = [rng.randrange(CHECK_EVERY) for _ in range(n)]
        for i in range(4):                       # four seed backers on day 0
            self.arrive[i], self.budget[i], self.belief[i] = 0, 25_000 * D, 1.2
        self.cash = list(self.budget)
        self.names = ["a%03d" % i for i in range(n)]
        self.idx = {a: i for i, a in enumerate(self.names)}
        self.by_off = [[i for i in range(n) if self.off[i] == o] for o in range(CHECK_EVERY)]
        self.first_day = {}
        self.votes_on = True
        self.sched = {}
        self.turnout_whale, self.turnout_small = 0.8, 0.25
        self.prop_ratio, self.yes_ratio, self.yes_demand = 1.3, 1.12, 0.05
        self.track = track
        self.buys = []                           # (day, dollars, perceived premium ratio): Phase 1 buyers
        self.clear = []                          # weekly: (day, clearing premium x, depth need / pot)
        self.leak = [0.0]                        # leak[d] = premium given away in Phase 1 before day d, in micro-dollars
        self.leak_day = 0.0
        self.m = rc.Machine(params, trigger=trigger if trigger is not None else rc.Never(), votes=make_votes(),
                            limits=rc.Limits(min_window_days=7, max_window_days=3650))
        self.vote_names = list(VOTE_CFGS)
        self.m.sent_hist = []

    # ------------------------------------------------------------------ prices as floats (behaviour only)
    def _take_out_value(self):
        m = self.m
        if m.phase in ("open", "notice"):
            return float(Fr(m.pot, m.supply)) if m.supply else 0.0
        return float(m.curve_price())

    def act(self, i, M):
        m = self.m
        if m.phase == "wound":
            return
        acct, v = self.names[i], self.belief[i] * M
        bal = m.bal.get(acct, 0)
        if bal > 0 and m.supply > 0:
            q = self._take_out_value()
            if v < q / (1 + HURDLE):
                self._sell(i, acct, v, bal)
                return
        if self.cash[i] >= MIN_TRADE:
            p = float(m.price()) / (1 - FEE)
            if v >= p * (1 + HURDLE):
                self._buy(i, acct, v, p)

    def _sell(self, i, acct, v, bal):
        m = self.m
        if m.phase in ("open", "notice"):
            r = m.take_out(acct, bal)
        else:
            n = None
            for div in (1, 2, 4, 8, 16):
                k = bal // div
                if k <= 0:
                    continue
                q = m.quote_sell(k)
                if q["ok"] and float(q["price_after"]) >= v:
                    n = k
                    break
            if n is None:
                n = max(bal // 16, 1)
            r = m.take_out(acct, n)
        if r:
            self.cash[i] += r.dollars

    def _buy(self, i, acct, v, p):
        m = self.m
        pick = None
        for div in (1, 2, 4, 8, 16):
            a = self.cash[i] // div
            if a < MIN_TRADE:
                break
            q = m.quote_buy(a)
            if q["ok"] and float(q["price_after"]) / (1 - FEE) * (1 + HURDLE) <= v:
                pick = a
                break
        if pick is None:
            return
        phase1 = m.phase in ("open", "notice")
        r = m.join(acct, pick)
        if r:
            self.cash[i] -= pick
            self.first_day.setdefault(acct, m.today)
            if phase1 and self.track:
                ratio = v / p                      # what the buyer thinks a Share is worth over what it cost, fee included
                self.buys.append((m.today, pick, ratio))
                self.leak_day += pick * max(0.0, ratio - 1.0)

    def demand14(self):
        """Net money that came in over the last 14 days as a share of the pot (what a voter can see on the project's page)."""
        h = self.m.history[-14:]
        if not h or self.m.pot <= 0:
            return 0.0
        return sum(r["inflow"] - r["outflow"] for r in h) / self.m.pot

    # ------------------------------------------------------------------ votes (agents propose and vote by belief)
    def _votes(self, d, M):
        m = self.m
        if not self.votes_on or m.phase != "open" or m.supply == 0:
            return
        vps = float(Fr(m.pot, m.supply))
        if d % 3 == 0:
            cands = None
            for name in self.vote_names:
                vp = m.votes[name]
                if vp.open is None and not vp.passed and d >= vp.min_age_days and (
                        vp.last_failed_day is None or d >= vp.last_failed_day + vp.cooldown_days):
                    if cands is None:
                        cands = sorted((-b, a) for a, b in m.bal.items()
                                       if b * 100 >= m.supply and self.belief[self.idx[a]] * M / vps >= self.prop_ratio)
                    if cands:
                        m.propose(name, cands[0][1])
        for name in self.vote_names:
            vp = m.votes[name]
            o = vp.open
            if o is None:
                self.sched.pop(name, None)
                continue
            s = self.sched.get(name)
            if s is None or s[0] != o["start"]:
                plan = {}
                for acct, bal in o["snap"].items():
                    p = self.turnout_whale if bal * 50 >= o["supply0"] else self.turnout_small
                    if self.rng.random() < p:
                        plan.setdefault(o["start"] + self.rng.randrange(vp.period_days), []).append(acct)
                s = self.sched[name] = (o["start"], plan)
            demand = self.demand14()
            for acct in s[1].get(d, ()):
                m.vote(name, acct, self.belief[self.idx[acct]] * M / vps >= self.yes_ratio and demand >= self.yes_demand)

    # ------------------------------------------------------------------ the clearing premium (for the "ideal" day)
    def _sample_clear(self, d):
        """If the curve (Bancor w=1/2, no tribute, same 2% fee) had been live over the last 14 days, how far above pot value would
        the buyers who actually came have pushed its price, and how much of the pot would they have paid in to do it?"""
        m = self.m
        if m.supply == 0 or m.phase not in ("open", "notice"):
            return
        pot = float(m.pot)
        recent = sorted(((r, a) for (dd, a, r) in self.buys if d - dd < 14), reverse=True)
        c = 0.0
        best = (0.0, 0.0)
        for r, a in recent:
            c += a
            x = r - 1.0
            if x <= 0:
                break
            need = 0.5 * pot * ((1 + x) ** 2 - 1) / (1 - FEE)
            if c >= need:
                best = (x, need / pot if pot > 0 else 0.0)
                break
        self.clear.append((d, best[0], best[1]))

    # ------------------------------------------------------------------ one day
    def step(self):
        m, sc = self.m, SCEN[self.scen]
        d = m.today
        M = sc.m_t(d) * V0
        m.sent_hist.append(M)
        if m.supply > 0 and m.phase in ("open", "notice"):
            m.market = Fr(min(M, float(Fr(m.pot, m.supply)) / (1 - FEE)))   # a tradable price cannot stay far above what anyone can mint at
        elif m.phase == "curve":
            m.market = Fr(M)
        rev = sc.rev(d)
        if rev > 0 and m.supply > 0 and m.phase != "wound":
            base = m.pot if m.phase in ("open", "notice") else m.reserve + m.treasury
            x = base * rev // 1_000_000
            if x > 0:
                m.revenue_in(x)
        todays = [i for i in self.by_off[d % CHECK_EVERY] if self.arrive[i] <= d]
        self.rng.shuffle(todays)
        for i in todays:
            self.act(i, M)
        self._votes(d, M)
        if self.track and d % 7 == 0:
            self._sample_clear(d)
        m.advance_day()
        if self.track:
            self.leak.append(self.leak_day)

    def run_to(self, day):
        while self.m.today < day:
            self.step()


def clone(w):
    """A deep copy of a world, without dragging the observer's rule objects along."""
    t = w.m.trigger
    w.m.trigger = rc.Never()
    try:
        return copy.deepcopy(w)
    finally:
        w.m.trigger = t


# ===================================================================================================== what each run reports
def med(xs):
    return statistics.median(xs) if xs else None


def _drain_fifo(m, order):
    """Everyone takes out everything, one after another, in this order, on a copy. Returns {account: cash}."""
    f = m.fork()
    got = {}
    for a in order:
        n = f.bal.get(a, 0)
        if n:
            r = f.take_out(a, n)
            got[a] = r.dollars if r else 0
    return got


def _drain_waves(m, order, rounds=10):
    """Everyone takes out a tenth of what they hold per round, round after round, in this order, on a copy (the fair-treatment
    exit: nobody is first or last by more than a round). Returns {account: cash}."""
    f = m.fork()
    start = {a: f.bal.get(a, 0) for a in order}
    got = {a: 0 for a in order}
    for r in range(rounds):
        for a in order:
            have = f.bal.get(a, 0)
            n = have if r == rounds - 1 else start[a] // rounds
            if n > 0:
                res = f.take_out(a, n)
                if res:
                    got[a] += res.dollars
    return got


def outcomes(w):
    """What each backer, the team and the platform end with if the run stopped now.
    Two ways of leaving are priced, both on a copy: 'waves' (everyone takes out a tenth of their Shares per round: early / late are
    read from this, it treats everyone alike) and 'one after another' (earliest entrant first, so the last entrant leaves last:
    last / floor are read from this, it is the bank-run worst case for whoever is last)."""
    m = w.m
    first = sorted(m.cash_in, key=lambda a: (w.first_day.get(a, 0), a))
    holders = [a for a in first if m.bal.get(a, 0) > 0]
    fifo, waves = _drain_fifo(m, holders), _drain_waves(m, holders)
    r_w, r_f, tin, tout = [], [], 0, 0
    for a in first:
        base = m.cash_out.get(a, 0)
        r_w.append(float(Fr(base + waves.get(a, 0), m.cash_in[a])))
        r_f.append(float(Fr(base + fifo.get(a, 0), m.cash_in[a])))
        tin += m.cash_in[a]
        tout += base + fifo.get(a, 0)
    q = max(1, len(first) // 4)
    last_acct = holders[-1] if holders else first[-1]
    last = r_f[first.index(last_acct)]
    si = m.switch_info or {}
    refused = sum(v for k, v in m.refused.items() if k in ("zero_mint", "nothing_to_pay", "too_few_shares", "too_little_cash",
                                                          "closed_in_notice", "wound"))
    return dict(early=med(r_w[:q]), late=med(r_w[-q:]), last=last, floor=min(r_f), floor_waves=min(r_w), mwr=tout / tin if tin else 0.0,
                backers=len(first), raised=m.cum_in, team=m.spent + m.treasury, spent=m.spent,
                treasury_at_switch=si.get("treasury"), pot_at_switch=si.get("pot"), switch_day=m.switch_day,
                slipped=m.slipped, refused=refused, phase=m.phase, supply=m.supply,
                price_end=float(rc.usd_per_share(m.price())) if m.supply else None,
                value_end=float(m.value_per_share_usd()) if m.supply else None,
                err=m.conservation_error(), tin=tin, tout=tout, pie=(tout + m.spent + m.treasury) / tin if tin else 0.0)


IDEAL_DEFS = [(x, l, dp, pers) for x in (Fr(1, 20), Fr(1, 10), Fr(1, 4), Fr(1, 2)) for l in (7, 14)
              for dp in (Fr(1, 20), Fr(1, 5)) for pers in (0, 28)]
DEFAULT_IDEAL = (Fr(1, 4), 14, Fr(1, 20), 28)
TOLERANCES = {"tight": (7, 30), "normal": (14, 60), "loose": (30, 120)}


def ideal_days(w):
    """For each definition (X, L, depth, persistence): the first weekly sample at which (a) the clearing premium was at least X with at
    least `depth` of the pot paid in, on ceil(L/7) samples in a row, and (b) when persistence > 0, the typical backer's view of a Share
    (sentiment x (1 - fee) over pot value) stays at least X/2 above pot value on every weekly sample over the next `persistence` days
    (so a spike that is gone in a month is not an ideal day). None when it never happens."""
    hist, sent = w.m.history, w.m.sent_hist
    typical = {}
    for d in range(0, len(hist)):
        pv = hist[d]["pvps"]
        typical[d] = sent[d] * (1 - FEE) / float(pv) if pv else 0.0
    out = {}
    for (x, l, dp, pers) in IDEAL_DEFS:
        need_k = max(1, l // 7)
        run, hit = 0, None
        for (d, cx, cdep) in w.clear:
            ok = cx >= float(x) and cdep >= float(dp)
            if ok and pers:
                days = range(d, min(d + pers, len(hist) - 1) + 1, 7)
                ok = all(typical[dd] >= 1 + float(x) / 2 for dd in days)
            if ok:
                run += 1
                if run >= need_k:
                    hit = d
                    break
            else:
                run = 0
        out[(x, l, dp, pers)] = hit
    return out


# ===================================================================================================== one (scenario, seed) unit
def run_unit(args):
    scen_name, seed = args[0], args[1]
    hz = args[2] if len(args) > 2 else H
    t0 = time.time()
    rules = {lab: b() for lab, g, b in RULES}
    w = World(scen_name, seed, VARIANTS[HEADLINE], trigger=Observer(rules))
    ckpt = {}
    while w.m.today < hz:
        if w.m.today % CKPT_EVERY == 0:
            ckpt[w.m.today] = clone(w)
        w.step()
    obs = w.m.trigger
    fires, leaves = dict(obs.fired), dict(obs.leaves_at)
    never = outcomes(w)
    ideal = ideal_days(w)
    base = dict(scen=scen_name, seed=seed, fires=fires, leaves=leaves, never=never, ideal=ideal, leak=list(w.leak),
                cum_in=[r["cum_in"] for r in w.m.history], clear=list(w.clear),
                vote_record={n: list(vp.record) for n, vp in w.m.votes.items()})
    forks = {}
    for fd in sorted(set(fires.values())):
        c = (fd // CKPT_EVERY) * CKPT_EVERY
        v = clone(ckpt[c])
        v.m.trigger = rc.Never()
        v.run_to(fd)
        for vname, prm in VARIANTS.items():
            f = clone(v)
            f.m.trigger = FireAt(fd)
            f.votes_on = False
            f.track = False
            if vname != HEADLINE:
                f.m.p = prm
                f.m.pw, f.m.qw = prm.w.numerator, prm.w.denominator
            f.run_to(hz)
            f.m.assert_conserved()
            forks[(fd, vname)] = outcomes(f)
    base["forks"] = forks
    base["secs"] = time.time() - t0
    return base


# ===================================================================================================== attacks on the triggers
def usd(x, places=0):
    return "$" + format(float(x) / D, ",.%df" % places)


def pct(x, places=1):
    return "%s%%" % format(100 * float(x), ".%df" % places) if x is not None else "-"


def notice_day(m):
    for ev in m.events:
        if ev[1] == "notice":
            return ev[0]
    return None


def attack_section(P):
    P("=" * 118)
    P("8. WHAT IT COSTS TO FAKE EACH TRIGGER (exact ledger; flat project, 2% fee, daily allowance 0.10% of the pot, no revenue)")
    P("=" * 118)

    # ---- A. raised-and-held: the deposit that crosses the line and leaves
    P("\nA. 'Raised and held': one big deposit crosses a $1,000,000 line, the 'held' days pass, the deposit leaves. Honest backer: $50,000 on day 0.")
    P("   %-44s %12s %12s %12s %9s %10s" % ("rule / what the attacker does", "deposit", "attacker got", "attacker lost", "of deposit", "fires day"))
    for basis in ("cumulative", "balance"):
        for hold in (14, 30):
            for tactic in ("same-day in and out", "stays until it fires"):
                rule = rc.RaisedAndHeld(1000 * 1000 * D, hold, basis)
                m = rc.Machine(base_params(), trigger=rule)
                m.join("honest", 50_000 * D)
                target = 1000 * 1000 * D if basis == "cumulative" else int(1000 * 1000 * D * (1000 / 999.0) ** hold)
                dep = int(((target - m.cum_in) if basis == "cumulative" else (target - m.pot)) / 0.98) + 10 * D
                m.join("atk", dep)
                got = 0
                if tactic.startswith("same-day"):
                    got = m.take_out("atk").dollars
                while m.phase == "open" and m.today < 80:
                    m.advance_day()
                if m.bal.get("atk"):
                    got = m.take_out("atk").dollars
                fire = notice_day(m)
                P("   %-44s %12s %12s %12s %9s %10s" % ("%s %dd, %s" % (basis, hold, tactic), usd(dep), usd(got), usd(dep - got),
                                                         pct(Fr(dep - got, dep), 2), fire if fire is not None else "never"))
    P("   Reading: on the 'cumulative' basis the deposit can leave the same day it arrived and the line is still crossed, so 'held' holds nothing: the cost is")
    P("   the 2% fee and no capital stays at risk. On the 'balance' basis the money must sit in the pot for the hold days (the fee plus the allowance's daily")
    P("   bite on a deposit that big, and it is exposed to everyone else's take-outs); a same-day in-and-out never fires it.")

    # ---- B. backer count: sybils
    P("\nB. 'Backers >= K': sybil accounts. Honest: $50,000 on day 0. Each sybil joins the least that counts, stays 14 days, then leaves.")
    P("   %-30s %6s %14s %14s %14s %9s" % ("signal", "K", "paid per sybil", "attacker cost", "cost / sybil", "fires day"))
    for k, min_usd in ((25, 0), (25, 100), (60, 100), (60, 1000)):
        rule = rc.BackerCount(k, min_usd, 14)
        m = rc.Machine(base_params(), trigger=rule)
        m.join("honest", 50_000 * D)
        a = int(min_usd * D / 0.98) + 2 * D if min_usd else 2
        paid = got = 0
        for i in range(k):
            r = m.join("s%03d" % i, a)
            paid += a if r else 0
        while m.phase == "open" and m.today < 60:
            m.advance_day()
        fire = notice_day(m)
        for i in range(k):
            r = m.take_out("s%03d" % i)
            got += r.dollars if r else 0
        P("   %-30s %6d %14s %14s %14s %9s" % ("backers>=%d of $%d+ for 14d" % (k, min_usd), k, "%d millionths of $1" % a if a < D else usd(a, 2),
                                               usd(paid - got, 4), usd(Fr(paid - got, k), 4), fire if fire is not None else "never"))
    P("   Reading: with no minimum a sybil costs two millionths of a dollar. With a $100 minimum it costs the 2% fee plus the allowance's bite (a few dollars")
    P("   each); the capital is only parked, and it comes back.")

    # ---- C. stable inflow: faking a flat value per Share
    P("\nC. 'Stable inflow 14d': value per Share must not fall more than the tolerance over 14 days AND net money in must be positive. With no revenue the")
    P("   allowance erodes the pot 0.10% a day (1.4% a fortnight). The attacker adds a gift to the pot to hide the erosion (the gift goes to the holders).")
    P("   %-12s %-10s %14s %12s %9s" % ("pot", "tolerance", "gift needed", "of the pot", "fires day"))
    for pot_usd in (100_000, 1_000_000, 10_000_000):
        for tol in (Fr(0), Fr(1, 50)):
            rule = rc.StableInflow(14, tol)
            m = rc.Machine(base_params(), trigger=rule)
            m.join("honest", int(pot_usd / 0.98) * D)
            gift = 0
            while m.phase == "open" and m.today < 60:
                if tol == 0:                 # put back, before the day closes, exactly what the allowance will take
                    g = m.pot * 1000 // (1_000_000 - 1000) + 2
                    m.revenue_in(g)
                    gift += g
                if m.today % 5 == 0:
                    m.join("atk_dust", 3 * D)    # a few dollars of net inflow
                m.advance_day()
            fire = notice_day(m)
            P("   %-12s %-10s %14s %12s %9s" % (usd(pot_usd * D // D * 1 if False else pot_usd * D), "none" if tol == 0 else pct(tol, 0), usd(gift), pct(Fr(gift, pot_usd * D), 2),
                                                fire if fire is not None else "never"))
    P("   Reading: with a zero tolerance the attacker must keep gifting what the allowance takes, every day until it fires (it grows with the pot). With a")
    P("   tolerance at or above the erosion the signal fires with a few dollars of net inflow: free to fake.")

    # ---- D. runway
    P("\nD. 'Runway >= 365 days': the allowance is a fixed share of the pot (0.10% a day), so runway = pot / daily spend = 1,000 days whatever the pot is.")
    days = []
    for pot_usd in (50_000, 5_000_000):
        m = rc.Machine(base_params(), trigger=rc.Runway(365, 30))
        m.join("honest", pot_usd * D)
        while m.phase == "open" and m.today < 60:
            m.advance_day()
        days.append(notice_day(m))
    P("   fires on day %s of a $50,000 project and on day %s of a $5,000,000 one: it measures the allowance setting, not the project." % tuple(days))

    # ---- E. market premium
    P("\nE. 'Market premium 10% for 7 days': in Phase 1 anyone can mint Shares at pot value (join, 2% fee) and sell them on the market. So a tradable price is")
    P("   capped at pot value / 0.98 = %s of pot value by arbitrageurs with capital. To hold it higher the attacker must buy everything they mint:" % pct(Fr(100, 98), 2))
    P("   %-20s %-9s %16s %16s %16s" % ("arbitrage capital", "premium", "attacker pays", "Shares worth", "attacker loses"))
    for cap in (100_000, 1_000_000):
        for prem in (Fr(1, 10), Fr(1, 4)):
            worth = Fr(cap) * Fr(98, 100)
            pays = worth * (1 + prem)
            P("   %-20s %-9s %16s %16s %16s" % (usd(cap * D), pct(prem, 0), usd(pays * D), usd(worth * D), usd((pays - worth) * D)))
    P("   Reading: a tradable premium cannot be faked cheaply, and it cannot honestly appear either (the same arbitrage removes it): it fires in no scenario above.")

    # ---- F. vote buying
    P("\nF. Vote buying: the attacker buys Shares at pot value (2% fee) on the day it proposes (the weights are 'held at the snapshot and still held at the")
    P("   close', so buying after the proposal gives nothing), votes yes, and takes out when the vote has closed. Honest holders: 100 backers with $10,000 each")
    P("   ($1,000,000 pot), project age 30 days. Honest turnout t, all voting NO (worst case). The attacker needs the larger of: weight for the quorum, and")
    P("   yes > threshold of the votes cast.")
    P("   %-12s %-8s %14s %14s %14s %12s  %s" % ("vote", "honest t", "owns after", "money parked", "attacker lost", "of the pot", "result"))
    pot = 1_000_000
    for (q, y) in ((Fr(1, 10), Fr(1, 2)), (Fr(1, 5), Fr(1, 2)), (Fr(3, 10), Fr(3, 5)), (Fr(1, 2), Fr(2, 3))):
        for t in (Fr(1, 10), Fr(1, 4), Fr(1, 2)):
            need_q = max(Fr(0), (q - t) / (1 - q))
            need_y = y / (1 - y) * t
            a = max(need_q, need_y)
            m = rc.Machine(base_params(allowance_ppm=1000), trigger=rc.Never(), votes={"switch": rc.VoteProcess(
                quorum=q, threshold=y, period_days=7, min_age_days=30, cooldown_days=14, proposer_min=Fr(1, 100), weight_basis="snapshot_held")})
            for i in range(100):
                m.join("h%03d" % i, 10_000 * D)
            m.run_days(30)
            honest_sup = m.supply
            buy_sh = int(a * honest_sup) + honest_sup // 10 ** 6 + 1
            cash = int(Fr(buy_sh, honest_sup) * m.pot / Fr(98, 100)) + 1 * D
            m.join("atk", cash)
            m.propose("switch", "atk")
            m.vote("switch", "atk", True)
            for i in range(int(t * 100)):
                m.vote("switch", "h%03d" % i, False)
            m.run_days(7)
            passed = m.votes["switch"].passed
            got = m.take_out("atk").dollars
            P("   q%-3s y>%-5s %-8s %14s %14s %14s %12s  %s" % (pct(q, 0)[:-1], pct(y, 0), pct(t, 0), pct(a / (1 + a), 1), usd(cash), usd(cash - got),
                                                                   pct(Fr(cash - got, pot * D), 2), "vote passed" if passed else "vote did NOT pass"))
    P("   Reading: whatever the settings, the price of a vote is the 2% fee plus the allowance's bite for the week of voting (about 2.7% of the money parked);")
    P("   the settings only change how much money has to be parked. Phase 1 sells Shares at pot value and takes them back at pot value, so a vote costs almost nothing.")

    # ---- G. what forcing the switch is worth to the team
    P("\nG. WHAT FORCING THE SWITCH IS WORTH: the switch moves part of the pot into the treasury, which the team can reach. For each trigger the table runs the cheapest")
    P("   attack above end to end on a project whose honest backers hold a pot of the size shown, lets the notice run, and reads the treasury the switch creates.")
    P("   Headline curve (Bancor w=1/2: half of the pot moves). With w=3/4 or the linear curve (phi=1/2) a quarter moves: divide the 'unlocked' column by two.")
    P("   %-36s %12s %14s %14s %10s" % ("trigger (attack)", "honest pot", "attacker cost", "unlocked", "unlocked/cost"))

    def run_to_switch(m, limit=120):
        while m.phase != "curve" and m.today < limit:
            m.advance_day()
        return m.switch_info["treasury"] if m.switch_info else 0

    for hp in (100_000, 500_000, 900_000):
        # cumulative raised $1M held 14d: join the gap, leave the same day
        m = rc.Machine(base_params(), trigger=rc.RaisedAndHeld(1000 * 1000 * D, 14, "cumulative"))
        m.join("honest", hp * D)
        dep = int((1000 * 1000 * D - m.cum_in) / 0.98) + 10 * D
        m.join("atk", dep)
        got = m.take_out("atk").dollars
        un = run_to_switch(m)
        P("   %-36s %12s %14s %14s %10s" % ("raised $1M/14d (deposit in and out)", usd(hp * D), usd(dep - got), usd(un), "%.1fx" % (un / (dep - got)) if dep > got else "-"))
    for hp in (100_000, 500_000, 900_000):
        m = rc.Machine(base_params(), trigger=rc.BackerCount(25, 0, 14))
        m.join("honest", hp * D)
        paid = 0
        for i in range(25):
            r = m.join("s%03d" % i, 2)
            paid += 2 if r else 0
        got = 0
        while m.phase == "open" and m.today < 60:
            m.advance_day()
        for i in range(25):
            r = m.take_out("s%03d" % i)
            got += r.dollars if r else 0
        un = run_to_switch(m)
        P("   %-36s %12s %14s %14s %10s" % ("backers >= 25, no minimum (sybils)", usd(hp * D), usd(paid - got, 6), usd(un), "unbounded"))
    for hp in (100_000, 500_000, 900_000):
        m = rc.Machine(base_params(), trigger=rc.StableInflow(14, Fr(1, 50)))
        m.join("honest", hp * D)
        paid = got = 0
        while m.phase == "open" and m.today < 60:
            if m.today % 5 == 0:
                if m.join("atk%d" % m.today, 3 * D):
                    paid += 3 * D
            m.advance_day()
        for a in [x for x in list(m.bal) if x.startswith("atk")]:
            got += m.take_out(a).dollars
        un = run_to_switch(m)
        P("   %-36s %12s %14s %14s %10s" % ("stable inflow 14d, tolerance 2% ($3 joins)", usd(hp * D), usd(paid - got, 2), usd(un), "%.0fx" % (un / (paid - got))))
    for hp in (100_000, 500_000, 900_000):
        m = rc.Machine(base_params(), trigger=rc.StableInflow(14, 0))
        m.join("honest", hp * D)
        gift = 0
        paid = got = 0
        while m.phase == "open" and m.today < 60:
            g = m.pot * 1000 // (1_000_000 - 1000) + 2
            m.revenue_in(g)
            gift += g
            if m.today % 5 == 0:
                if m.join("atk%d" % m.today, 3 * D):
                    paid += 3 * D
            m.advance_day()
        for a in [x for x in list(m.bal) if x.startswith("atk")]:
            got += m.take_out(a).dollars
        un = run_to_switch(m)
        P("   %-36s %12s %14s %14s %10s" % ("stable inflow 14d, tolerance 0 (gifts)", usd(hp * D), usd(gift + paid - got), usd(un), "%.0fx" % (un / (gift + paid - got))))
    for hp in (100_000, 500_000, 900_000):
        vp = rc.VoteProcess(quorum=Fr(1, 5), threshold=Fr(1, 2), period_days=7, min_age_days=30, cooldown_days=14, proposer_min=Fr(1, 100), weight_basis="snapshot_held")
        m = rc.Machine(base_params(), trigger=rc.VoteRule("switch"), votes={"switch": vp})
        for i in range(100):
            m.join("h%03d" % i, hp * D // 100)
        m.run_days(30)
        hs = m.supply
        a = Fr(1, 4) / (1 - Fr(1, 4)) * 0 + max(Fr(0), (Fr(1, 5) - Fr(1, 4)) / (1 - Fr(1, 5)), Fr(1, 2) / (1 - Fr(1, 2)) * Fr(1, 4))
        buy_sh = int(a * hs) + hs // 10 ** 6 + 1
        cash = int(Fr(buy_sh, hs) * m.pot / Fr(98, 100)) + 1 * D
        m.join("atk", cash)
        m.propose("switch", "atk")
        m.vote("switch", "atk", True)
        for i in range(25):
            m.vote("switch", "h%03d" % i, False)
        m.run_days(7)
        got = m.take_out("atk").dollars
        un = run_to_switch(m)
        P("   %-36s %12s %14s %14s %10s" % ("vote q20% y>50% (bought, honest t=25%)", usd(hp * D), usd(cash - got), usd(un), "%.0fx" % (un / (cash - got))))
    P("   Reading: every trigger the team can pay for is cheap next to what it unlocks; a time window the founder fixes before anyone backs has no such cost,")
    P("   because backers read it before they join. The trigger must therefore be something the team cannot pay for (a vote that counts only Shares the team did not")
    P("   fund and does not control, held through the vote), or the handover must be small.")


# ===================================================================================================== the report
def fmtd(vals, n):
    """Fire days across seeds: median, with a note when some seeds never fire."""
    got = [v for v in vals if v is not None]
    if not got:
        return "-"
    s = "%d" % med(got)
    return s if len(got) == n else "%s(%d/%d)" % (s, len(got), n)


def classify(F, I, tol):
    lo, hi = tol
    if I is None:
        return "false-fire" if F is not None else "right-no-fire"
    if F is None:
        return "missed"
    if F < I - lo:
        return "early"
    if F > I + hi:
        return "late"
    return "on-time"


def main():
    t_start = time.time()
    out_lines = []

    def P(s=""):
        out_lines.append(s)
        print(s)

    NS = len(SEEDS)
    P("=" * 118)
    P("SWITCH RULES FOR 'TAKE OUT AT POT VALUE, THEN A CURVE' (ragequit_switch_rules.py)")
    P("=" * 118)
    P("Inputs. Horizon %d days. Seeds %s. %d agents per run (4 seed backers of $25,000 on day 0 + a crowd with lognormal budgets and beliefs)." % (H, list(SEEDS), N_AGENTS))
    P("Crowd: an agent checks weekly; buys when its belief about a Share is at least %d%% above the price it would pay (fee included); sells when its" % (HURDLE * 100))
    P("belief is more than %d%% under what it would be paid. Votes: a proposer is a holder of >= 1%% who believes a Share is worth >= 1.3x pot value;" % (HURDLE * 100))
    P("voters: holders of >= 2% turn out 80%, the rest 25%; they vote yes when they believe >= 1.12x pot value AND net money in over the last 14 days is >= 5% of the pot.")
    P("Votes last 7 days, 14 days' cooldown after a failed one, minimum project age 30 days unless the rule says otherwise, snapshot-held weights.")
    P("Curve (headline): Bancor w=1/2, 10% entry tribute, no exit tribute, 14 days of notice, joins open in the notice, 2% platform fee, team allowance 0.10%/day of the")
    P("pot (Phase 1) and, in Phase 2, of the treasury at the rate that gives the team the same dollars the day after the switch (see VARIANTS), continuous switch (curve starts at pot value). Curve variants: %s." % ", ".join(VARIANTS))
    P("Leaving, priced two ways at the end of the horizon (day %d), both on a copy: WAVES = everybody takes out a tenth of their Shares per round for ten rounds" % H)
    P("(treats everyone alike: 'early' and 'late' are read from it); ONE AFTER ANOTHER = earliest entrant first, so the last entrant leaves last ('last' and 'floor' are read")
    P("from it: the bank-run worst case). Results are shares of what each backer paid in (gross, fee included). In Phase 1 both are the same: pot value for everyone.")
    P("Scenarios:")
    for s in SCENARIOS:
        P("  %-13s %s" % (s.name, s.text))
    P("Vote processes (quorum of all Shares; yes must be more than; minimum project age): " + ", ".join(
        "%s q%d%% y>%d%% age%dd" % (n, q * 100, t * 100, age) for n, (q, t, age) in VOTE_CFGS.items()))
    P("Default 'ideal' = first weekly sample with clearing premium >= %s on %d days, >= %s of the pot paid in, and the typical backer's premium holding for %d more days (section 3);" %
      (pct(DEFAULT_IDEAL[0], 0), DEFAULT_IDEAL[1], pct(DEFAULT_IDEAL[2], 0), DEFAULT_IDEAL[3]))
    P("sensitivity over %d definitions x %d tolerances, plus a yardstick with no ideal day at all (regret against the best day in hindsight)." % (len(IDEAL_DEFS), len(TOLERANCES)))
    P()

    tasks = [(s.name, sd) for s in SCENARIOS for sd in SEEDS]
    with multiprocessing.Pool(min(10, os.cpu_count() or 1)) as pool:
        units = pool.map(run_unit, tasks, chunksize=1)
    U = {(u["scen"], u["seed"]): u for u in units}
    scen_names = [s.name for s in SCENARIOS]
    for u in units:
        assert u["never"]["err"] == 0
        for fk, fr in u["forks"].items():
            assert fr["err"] == 0
    units_list = [(sn, sd) for sn in scen_names for sd in SEEDS]

    def forkres(u, lab, variant=HEADLINE):
        F = u["fires"].get(lab) if lab != "never" else None
        return u["never"] if F is None else u["forks"][(F, variant)]

    # --------------------------------------------------------------------------------- 1. the Phase 1 world
    P("=" * 118)
    P("1. THE WORLD WITHOUT A SWITCH (take out at pot value forever): the reference every rule is compared with. Median over %d seeds." % NS)
    P("=" * 118)
    P("%-13s %11s %8s %8s %8s %8s %11s %14s" % ("scenario", "raised", "backers", "early", "late", "last", "team can", "ideal day"))
    P("%-13s %11s %8s %8s %8s %8s %11s %14s" % ("", "(net of fee)", "", "gets", "gets", "gets", "reach", "(k of %d seeds)" % NS))
    for sn in scen_names:
        ns = [U[(sn, sd)]["never"] for sd in SEEDS]
        ids = [U[(sn, sd)]["ideal"][DEFAULT_IDEAL] for sd in SEEDS]
        P("%-13s %11s %8d %8s %8s %8s %11s %14s" % (sn, usd(med([n["raised"] for n in ns])), med([n["backers"] for n in ns]), pct(med([n["early"] for n in ns]), 0),
                                                    pct(med([n["late"] for n in ns]), 0), pct(med([n["last"] for n in ns]), 0), usd(med([n["team"] for n in ns])),
                                                    ("day %d (%d)" % (med([i for i in ids if i is not None]), sum(1 for i in ids if i is not None))) if any(i is not None for i in ids) else "none (0)"))
    P("(early / late = what the first / last quarter of backers by entry day end with, as a share of what they paid in, if everyone takes out at the end; paid-in is the")
    P(" gross payment including the 2% fee, so 98% is the most a backer who never traded can have; above 100% means the pot grew from revenue)")

    # --------------------------------------------------------------------------------- 2. when each rule fires
    P()
    P("=" * 118)
    P("2. WHEN EACH RULE FIRES (day the notice starts; the curve is live 15 days later). Median over %d seeds; '-' = never in %d days; (k/%d) = only k seeds fired" % (NS, H, NS))
    P("=" * 118)
    P("%-52s " % "rule" + " ".join("%12s" % s for s in scen_names))
    for lab in RULE_LABELS:
        P("%-52s " % lab + " ".join("%12s" % fmtd([U[(sn, sd)]["fires"].get(lab) for sd in SEEDS], NS) for sn in scen_names))
    P("%-52s " % "[ideal day, default definition]" + " ".join("%12s" % fmtd([U[(sn, sd)]["ideal"][DEFAULT_IDEAL] for sd in SEEDS], NS) for sn in scen_names))
    P("%-52s " % "[raised first reached $1M, cumulative]" + " ".join("%12s" % fmtd([next((i for i, c in enumerate(U[(sn, sd)]["cum_in"]) if c >= 1000 * 1000 * D), None) for sd in SEEDS], NS) for sn in scen_names))

    # --------------------------------------------------------------------------------- 3. timing against the ideal
    P()
    P("=" * 118)
    P("3. HOW EARLY OR LATE: the ideal switch day, defined")
    P("=" * 118)
    P("Why a switch is worth it at all: in Phase 1 every buyer pays pot value, so a buyer who values a Share higher keeps the whole gap, and the people who backed")
    P("earlier cannot sell into that demand except by taking out at pot value. A curve lets the price rise with demand, so early backers are paid by later ones")
    P("and (through the entry tribute) the team is funded by it. The cost is real: the part of the pot that is not reserve (here half) moves to the treasury, and a")
    P("bank run on the curve pays less than pot value (sections 4 and 5). So the right day is when the curve would capture a real, lasting premium, and not before.")
    P("IDEAL DAY (X, L, depth, persistence) = the first weekly sample at which BOTH hold: (a) take the buyers who actually came in the previous 14 days and imagine a")
    P("curve (Bancor w=1/2, same 2% fee, no tribute) live over those 14 days: their payments would have pushed its price at least X above pot value AND they would have")
    P("paid in at least 'depth' of the pot to do it, on L/7 samples in a row; (b) the typical backer's view of a Share (sentiment x 0.98 over pot value) stays at least X/2 above")
    P("pot value on every weekly sample for the next 'persistence' days, so a spike gone within a month is not an ideal day. Computed on the no-switch history.")
    P("ON TIME = the rule fires from 14 days before to 60 days after the ideal day (tight: -7/+30, loose: -30/+120 in the sensitivity).")
    P("Classes: on-time | early | late | missed (an ideal day exists, the rule never fires) | false-fire (no ideal day exists in that run, yet the rule fires) | right-no-fire.")
    P()
    P("Ideal day (default definition X=%s, L=%d, depth=%s, persistence=%d) per scenario, over %d seeds: %s" % (
        pct(DEFAULT_IDEAL[0], 0), DEFAULT_IDEAL[1], pct(DEFAULT_IDEAL[2], 0), DEFAULT_IDEAL[3], NS,
        "; ".join("%s %s" % (sn, [U[(sn, sd)]["ideal"][DEFAULT_IDEAL] for sd in SEEDS]) for sn in scen_names)))
    P()
    P("%-52s %6s %7s %6s %6s %7s %11s %13s %9s" % ("rule", "good", "ontime", "early", "late", "missed", "false-fire", "right-nofire", "med|err|"))

    def score_rules(ideal_key, tol):
        res = {}
        for lab in RULE_LABELS:
            cnt, errs = {}, []
            for (sn, sd) in units_list:
                u = U[(sn, sd)]
                F, I = u["fires"].get(lab), u["ideal"][ideal_key]
                c = classify(F, I, tol)
                cnt[c] = cnt.get(c, 0) + 1
                if F is not None and I is not None:
                    errs.append(abs(F - I))
            good = cnt.get("on-time", 0) + cnt.get("right-no-fire", 0)
            res[lab] = (good / len(units_list), cnt, med(errs))
        return res

    sc0 = score_rules(DEFAULT_IDEAL, TOLERANCES["normal"])
    for lab in RULE_LABELS:
        g, cnt, me = sc0[lab]
        P("%-52s %6s %7d %6d %6d %7d %11d %13d %9s" % (lab, pct(g, 0), cnt.get("on-time", 0), cnt.get("early", 0), cnt.get("late", 0), cnt.get("missed", 0),
                                                       cnt.get("false-fire", 0), cnt.get("right-no-fire", 0), "-" if me is None else "%d" % me))
    P("(%d runs per rule = %d scenarios x %d seeds. good = on-time + right-no-fire; med|err| = median days between fire and ideal where both exist)" % (len(units_list), len(scen_names), NS))

    P()
    P("Premium given away: money buyers got for free by paying pot value while believing a Share was worth more (sum over Phase 1 buys of amount x perceived")
    P("premium), counted until the curve is live (fire day + 15), as a share of everything raised by then. Median over seeds. 'never' = no switch, to day %d." % H)
    P("%-52s " % "rule" + " ".join("%12s" % s for s in scen_names))
    for lab in RULE_LABELS + ["never (no switch)"]:
        row = []
        for sn in scen_names:
            vals = []
            for sd in SEEDS:
                u = U[(sn, sd)]
                F = u["fires"].get(lab) if lab != "never (no switch)" else None
                live = min(H, F + 15) if F is not None else H
                leak = u["leak"][min(live, len(u["leak"]) - 1)]
                raised = u["cum_in"][min(live - 1, len(u["cum_in"]) - 1)]
                vals.append(leak / float(raised) if raised else 0.0)
            row.append("%12s" % pct(med(vals), 1))
        P("%-52s " % lab + " ".join(row))

    # --------------------------------------------------------------------------------- 4. outcomes
    P()
    P("=" * 118)
    P("4. WHAT BACKERS AND THE TEAM END WITH, RULE BY RULE (headline curve %s; everyone takes out at day %d; median over %d seeds)" % (HEADLINE, H, NS))
    P("=" * 118)
    P("fire = day the notice starts; early / late = median share of paid-in the first / last quarter of backers end with if everyone takes out in waves;")
    P("last = the last entrant, taking out last of all one after another; floor = the worst backer in that bank run; money-wt = all money out / all money in;")
    P("team = what the team can reach (spent + treasury) as a share of all raised; slip = take-outs paid less than the project's value per Share at that moment;")
    P("refus = take-outs / joins refused (zero payout, zero Shares); d.* = this rule minus the same run with no switch, in points of paid-in (positive = better with the switch).")
    P()
    hdr = "%-52s %5s %7s %7s %7s %7s %8s %6s %6s %6s %8s %7s %7s"
    for sn in scen_names:
        P("--- scenario: %s ---" % sn)
        P(hdr % ("rule", "fire", "early", "late", "last", "floor", "money-wt", "team", "slip", "refus", "d.early", "d.late", "d.mwr"))
        for lab in ["never"] + RULE_LABELS:
            rs = [forkres(U[(sn, sd)], lab) for sd in SEEDS]
            ns = [U[(sn, sd)]["never"] for sd in SEEDS]
            fire = fmtd([U[(sn, sd)]["fires"].get(lab) for sd in SEEDS], NS) if lab != "never" else "-"

            def mm(key, rr=rs):
                return med([r[key] for r in rr])

            def dd(key, rr=rs, nn=ns):
                return med([r[key] - n[key] for r, n in zip(rr, nn)])
            teamfrac = med([r["team"] / float(r["raised"]) if r["raised"] else 0 for r in rs])
            P(hdr % (lab[:52], fire, pct(mm("early"), 0), pct(mm("late"), 0), pct(mm("last"), 0), pct(mm("floor"), 0), pct(mm("mwr"), 0), pct(teamfrac, 0),
                     "%d" % mm("slipped"), "%d" % mm("refused"), "%+.0f" % (100 * dd("early")), "%+.0f" % (100 * dd("late")), "%+.0f" % (100 * dd("mwr"))))
        P()

    # --------------------------------------------------------------------------------- 5. what the curve does in each world
    P("=" * 118)
    P("5. WHAT THE CURVE ITSELF DOES IN EACH WORLD (window 90 days as the trigger; every curve; median over %d seeds)" % NS)
    P("=" * 118)
    P("Money-weighted return with the switch minus without it, in points of paid-in. This is the gain or cost of being on a curve at all, which any rule that fires")
    P("has to be judged against. (The no-switch world already includes the team's allowance and the 2% fee.)")
    for what, key in (("all backers together (money-weighted)", "mwr"), ("backers plus what the team can reach (the whole pie, lambda = 1)", "pie"), ("the last quarter of backers, in waves", "late"), ("the first quarter of backers, in waves", "early"),
                      ("the last backer, one after another", "last")):
        P("%s:" % what)
        P("  %-24s " % "curve" + " ".join("%12s" % s for s in scen_names))
        for variant in VARIANTS:
            row = []
            for sn in scen_names:
                vals = [100 * (U[(sn, sd)]["forks"][(U[(sn, sd)]["fires"]["R1 window 90d"], variant)][key] - U[(sn, sd)]["never"][key]) for sd in SEEDS]
                row.append("%12s" % ("%+.0f" % med(vals)))
            P("  %-24s " % variant + " ".join(row))
    P("Team's reach at day %d, as a share of all raised (window 90d, median over all scenarios and seeds): %s; with no switch %s" % (H, "; ".join(
        "%s %s" % (v, pct(med([U[(sn, sd)]["forks"][(U[(sn, sd)]["fires"]["R1 window 90d"], v)]["team"] / float(U[(sn, sd)]["forks"][(U[(sn, sd)]["fires"]["R1 window 90d"], v)]["raised"])
                               for sn in scen_names for sd in SEEDS]), 0)) for v in VARIANTS),
        pct(med([U[(sn, sd)]["never"]["team"] / float(U[(sn, sd)]["never"]["raised"]) for sn in scen_names for sd in SEEDS]), 0)))

    # --------------------------------------------------------------------------------- 6. regret against hindsight
    P()
    P("=" * 118)
    P("6. A YARDSTICK WITH NO 'IDEAL' DAY: REGRET AGAINST THE BEST DAY IN HINDSIGHT")
    P("=" * 118)
    P("In each run (scenario x seed) every distinct day any rule fired was also run as a switch day (plus 'never switch'). The best of those by a WELFARE number is the")
    P("hindsight best; a rule's REGRET in a run = hindsight best minus its own, in points of paid-in. Welfare(lambda) = (what backers take out + lambda x what the team can")
    P("reach) / what backers paid in, everyone leaving at day %d. lambda = 0 counts only the backers (every dollar the team reaches is a loss to them); lambda = 0.5 counts a" % H)
    P("dollar the team reaches as worth half a dollar (it funds work the backers want); lambda = 1 would count the pie only, which no rule can change much.")
    P("'within 3' = runs within 3 points of the best; 'worse than never' = runs in which the switch left the backers (lambda = 0) more than 1 point worse than no switch.")
    P("LIMIT OF THIS YARDSTICK: the candidate days are only the days on which some rule fired (mostly days 14 to 45), so a 30-day window looks close to the best by construction and days earlier")
    P("than 14 are never candidates. No conclusion rests on this table alone: the direct 'change against never switching' tables (here and in ragequit_package.py) give the same order.")
    P("%-52s %9s %7s %8s | %9s %7s %8s | %6s %14s %10s" % ("rule", "reg l=0", "worst", "within 3", "reg l=.5", "worst", "within 3", "fired", "worse than never", "med d.mwr"))

    def welfare(r, lam):
        return (r["tout"] + lam * r["team"]) / r["tin"] if r["tin"] else 0.0

    regret = {0.0: {}, 0.5: {}}
    best_day = {}
    for (sn, sd) in units_list:
        u = U[(sn, sd)]
        for lam in (0.0, 0.5):
            cands = {None: welfare(u["never"], lam)}
            for (fd, v), r in u["forks"].items():
                if v == HEADLINE:
                    cands[fd] = welfare(r, lam)
            bst = max(cands.values())
            if lam == 0.0:
                best_day[(sn, sd)] = min(k if k is not None else 10 ** 6 for k, v in cands.items() if v == bst)
            for lab in RULE_LABELS:
                regret[lam].setdefault(lab, []).append(100 * (bst - welfare(forkres(u, lab), lam)))
    reg_rows = []
    for lab in RULE_LABELS:
        r0, r5 = regret[0.0][lab], regret[0.5][lab]
        fired = [k for k in units_list if U[k]["fires"].get(lab) is not None]
        dm = [100 * (forkres(U[k], lab)["mwr"] - U[k]["never"]["mwr"]) for k in fired]
        worse = sum(1 for x in dm if x < -1)
        reg_rows.append((lab, statistics.mean(r0), max(r0), sum(1 for x in r0 if x <= 3), statistics.mean(r5), max(r5), sum(1 for x in r5 if x <= 3), len(fired), worse, med(dm)))
        P("%-52s %9.1f %7.1f %8d | %9.1f %7.1f %8d | %6d %14d %10s" % (lab, statistics.mean(r0), max(r0), sum(1 for x in r0 if x <= 3),
                                                                      statistics.mean(r5), max(r5), sum(1 for x in r5 if x <= 3), len(fired), worse,
                                                                      "%+.1f" % med(dm) if dm else "-"))
    P("Hindsight-best switch day for backers only (lambda = 0), by scenario ('-' = never switching was best in every seed; (k/%d) = k seeds had a switch day as best): %s" % (
        NS, "; ".join("%s %s" % (sn, fmtd([None if best_day[(sn, sd)] == 10 ** 6 else best_day[(sn, sd)] for sd in SEEDS], NS)) for sn in scen_names)))
    P("  seeds in which never switching was best (of %d): %s" % (NS, "; ".join("%s %d" % (sn, sum(1 for sd in SEEDS if best_day[(sn, sd)] == 10 ** 6)) for sn in scen_names)))

    # ---- the transfer at the switch
    P()
    P("What the switch hands to the treasury on the day it happens (headline curve: half of the pot; the other curves in the next table), median over the seeds in which it fires:")
    P("%-52s " % "rule" + " ".join("%12s" % s for s in scen_names))
    for lab in RULE_LABELS:
        row = []
        for sn in scen_names:
            vals = [forkres(U[(sn, sd)], lab)["treasury_at_switch"] for sd in SEEDS if U[(sn, sd)]["fires"].get(lab) is not None
                    and forkres(U[(sn, sd)], lab)["treasury_at_switch"] is not None]
            row.append("%12s" % (usd(med(vals)) if vals else "-"))
        P("%-52s " % lab + " ".join(row))

    # ---- the curve decides how much a rule matters
    P()
    P("The size of the handover decides how much the rule matters: backers' money-weighted change vs no switch (points of paid-in), by curve, for key rules.")
    P("median over the runs in which the rule fires | worst run | handed to the treasury at the switch as a share of the pot.")
    key_rules = ["R1 window 30d", "R1 window 90d", "R1 window 180d", "R1 window 365d", "R2 raised $100k held 14d", "R2 raised $1M held 30d, cap 365d",
                 "R3 vote q20% y>50%", "R3 vote q20% y>50% age90d", "R3 vote q20% y>50% age180d", "R4 stable inflow 14d (tol 2%)", "R4 stable inflow 14d (tol 0)",
                 "R5 window365 OR vote q20% age90d"]
    P("%-42s " % "rule" + " | ".join("%-34s" % v for v in VARIANTS))
    for lab in key_rules:
        cells = []
        for variant in VARIANTS:
            fired = [k for k in units_list if U[k]["fires"].get(lab) is not None and forkres(U[k], lab, variant)["treasury_at_switch"] is not None]
            dm = [100 * (forkres(U[k], lab, variant)["mwr"] - U[k]["never"]["mwr"]) for k in fired]
            hand = [forkres(U[k], lab, variant)["treasury_at_switch"] / forkres(U[k], lab, variant)["pot_at_switch"] for k in fired]
            cells.append("%-34s" % ("median %+.0f  worst %+.0f  hand %s" % (med(dm), min(dm), pct(med(hand), 0)) if dm else "never fires"))
        P("%-42s " % lab + " | ".join(cells))
    P()
    P("Mean regret (lambda = 0.5, points of paid-in; the hindsight best is taken within each curve) by curve, for the same rules; lower is better:")
    P("%-42s " % "rule" + " ".join("%12s" % v.replace(" f=10%", "") for v in VARIANTS))
    reg_var = {}
    for variant in VARIANTS:
        for (sn, sd) in units_list:
            u = U[(sn, sd)]
            cands = {None: welfare(u["never"], 0.5)}
            for (fd, v), r in u["forks"].items():
                if v == variant:
                    cands[fd] = welfare(r, 0.5)
            bst = max(cands.values())
            for lab in RULE_LABELS:
                reg_var.setdefault((variant, lab), []).append(100 * (bst - welfare(forkres(u, lab, variant), 0.5)))
    for lab in key_rules:
        P("%-42s " % lab + " ".join("%12.1f" % statistics.mean(reg_var[(v, lab)]) for v in VARIANTS))
    P("%-42s " % "[never switch]" + " ".join("%12.1f" % statistics.mean([100 * (max([welfare(U[k]["never"], 0.5)] + [welfare(r, 0.5) for (fd, vv), r in U[k]["forks"].items() if vv == v]) - welfare(U[k]["never"], 0.5)) for k in units_list]) for v in VARIANTS))
    P("(linear curve: its 'last backer' column in section 5 is not comparable: the model's linear curve pays the last seller everything left in the reserve,")
    P(" including outside money that arrived after the switch and never raised the price; that is a defect of the core's linear curve, listed in the report)")

    # --------------------------------------------------------------------------------- 7. sensitivity to the ideal
    P()
    P("=" * 118)
    P("7. HOW MUCH DO THE CONCLUSIONS DEPEND ON THE DEFINITION OF 'IDEAL'? (%d definitions x %d tolerances = %d scorings)" % (len(IDEAL_DEFS), len(TOLERANCES), len(IDEAL_DEFS) * len(TOLERANCES)))
    P("=" * 118)
    scorings = {}
    for key in IDEAL_DEFS:
        for tn, tol in TOLERANCES.items():
            scorings[(key, tn)] = score_rules(key, tol)
    P("Runs (of %d) that have an ideal day at all, by definition (X, L, depth, persistence); scenarios with at least one such seed in brackets:" % len(units_list))
    for key in IDEAL_DEFS:
        have = sum(1 for k in units_list if U[k]["ideal"][key] is not None)
        which = sorted({sn for (sn, sd) in units_list if U[(sn, sd)]["ideal"][key] is not None})
        P("  X=%-4s L=%-2d depth=%-4s persist=%-2d  %2d of %d runs   (%s)" % (pct(key[0], 0), key[1], pct(key[2], 0), key[3], have, len(units_list), ", ".join(which)))
    P()
    allkeys = list(scorings)
    P("'good' share (on-time + right-no-fire) across all %d scorings, and the rule's rank among %d rules:" % (len(allkeys), len(RULE_LABELS)))
    P("%-52s %8s %8s %8s %10s" % ("rule", "good min", "good med", "good max", "rank range"))
    ranks = {lab: [] for lab in RULE_LABELS}
    for k in allkeys:
        sc = scorings[k]
        order = sorted(RULE_LABELS, key=lambda l: (-sc[l][0], sc[l][2] if sc[l][2] is not None else 9999))
        for r, lab in enumerate(order, 1):
            ranks[lab].append(r)
    for lab in RULE_LABELS:
        gs = [scorings[k][lab][0] for k in allkeys]
        P("%-52s %8s %8s %8s %10s" % (lab, pct(min(gs), 0), pct(med(gs), 0), pct(max(gs), 0), "%d-%d" % (min(ranks[lab]), max(ranks[lab]))))
    top5 = {}
    for k in allkeys:
        sc = scorings[k]
        order = sorted(RULE_LABELS, key=lambda l: (-sc[l][0], sc[l][2] if sc[l][2] is not None else 9999))
        for lab in order[:5]:
            top5[lab] = top5.get(lab, 0) + 1
    P()
    P("Times a rule is in the top 5 out of %d scorings:" % len(allkeys))
    for lab, c in sorted(top5.items(), key=lambda kv: -kv[1])[:12]:
        P("  %3d  %s" % (c, lab))
    P()
    P("Best rule of each group, by how often it is the group's best across the %d scorings:" % len(allkeys))
    for g in ("R1", "R2", "R3", "R4", "R5"):
        labs = [l for l in RULE_LABELS if RULE_GROUP[l] == g]
        cnt = {}
        for k in allkeys:
            best = max(labs, key=lambda l: (scorings[k][l][0], -(scorings[k][l][2] or 9999)))
            cnt[best] = cnt.get(best, 0) + 1
        P("  %s: " % g + "; ".join("%s (%d)" % (l, c) for l, c in sorted(cnt.items(), key=lambda kv: -kv[1])[:3]))
    # does the regret ranking agree with the ideal-day ranking?
    def rank_of(vals):
        order = sorted(vals, key=lambda k: vals[k])
        return {k: i for i, k in enumerate(order)}
    rr = rank_of({r[0]: r[1] for r in reg_rows})
    P()
    P("Agreement between the two yardsticks: Spearman rank correlation between a rule's mean regret (low = good) and its 'good' share under each scoring")
    corrs = []
    for k in allkeys:
        gr = rank_of({lab: -scorings[k][lab][0] for lab in RULE_LABELS})
        n = len(RULE_LABELS)
        d2 = sum((rr[l] - gr[l]) ** 2 for l in RULE_LABELS)
        corrs.append(1 - 6 * d2 / (n * (n * n - 1)))
    P("  min %.2f, median %.2f, max %.2f over %d scorings (1 = the same order, 0 = unrelated, negative = opposite)" % (min(corrs), med(corrs), max(corrs), len(corrs)))

    # --------------------------------------------------------------------------------- scorecard
    P()
    P("=" * 118)
    P("7b. SCORECARD (what survives): mean regret (lambda = 0.5), worst change for backers vs no switch, and what it costs to force the rule")
    P("=" * 118)
    P("Curves with a handover of at most a quarter of the pot: bancor w=3/4, w=7/8, linear phi=1/2, linear phi=1/5. 'never' is the regret of not switching at all.")
    cheap = {
        "R1": "nothing to fake: fixed before anyone backs",
        "R2c": "deposit in and out the same day: 2% of the gap to the line, no capital at risk",
        "R2b": "deposit parked for the hold days: 3.4% (14d) to 4.9% (30d) of it, capital at risk; a same-day in-and-out never fires it",
        "R3": "buy Shares at pot value, vote, leave: about 2.7% of the money parked",
        "stab0": "gift the pot what the allowance takes: about 1.5% of the pot over 14 days",
        "stab2": "net inflow of a few dollars: $0.06 a join",
        "bk0": "sybil accounts of 2 millionths of a dollar each",
        "bk100": "sybils of $104 each: about $3.6 each, capital returns",
        "run": "nothing: fires by itself on day 29",
        "mp": "cannot fire: arbitrage caps a tradable price 2.04% over pot value",
        "sp": "depends on an outside market the project does not control",
        "R5": "the cheapest leg of an OR; every leg of an AND (a window sets the earliest day)",
    }
    notes = {
        "R1 window 30d": "R1", "R1 window 90d": "R1", "R1 window 180d": "R1", "R1 window 365d": "R1",
        "R2 raised $100k held 14d": "R2c", "R2 raised $1M held 30d, cap 365d": "R2c", "R2 balance $1M held 30d": "R2b",
        "R3 vote q20% y>50%": "R3", "R3 vote q20% y>50% age90d": "R3", "R3 vote q20% y>50% age180d": "R3",
        "R4 stable inflow 14d (tol 0)": "stab0", "R4 stable inflow 14d (tol 2%)": "stab2", "R4 backers >= 25 held 14d": "bk0",
        "R4 backers >= 60 of $100+ held 14d": "bk100", "R4 runway >= 365d": "run", "R4 market premium 10% 7d (tradable)": "mp",
        "R4 sentiment premium 25% 14d": "sp", "R5 window365 OR vote q20% age90d": "R5", "R5 window180 OR vote q20% age90d": "R5",
        "R5 window90 AND vote q20%": "R5", "R5 window365 OR raised$1M/30d": "R5",
    }
    small = [v for v in VARIANTS if v in ("bancor w=3/4 f=10%", "bancor w=7/8 f=10%", "linear phi=1/2 f=10%", "linear phi=1/5 f=10%")]
    P("%-44s %9s %9s %9s %9s %9s | %8s %8s | %s" % ("rule", "w=1/2", "w=3/4", "w=7/8", "phi=1/2", "phi=1/5", "worst34", "worst78", "cost to force it"))
    P("%-44s %9.1f %9.1f %9.1f %9.1f %9.1f | %8s %8s | %s" % (
        "[never switch]", *[statistics.mean([100 * (max([welfare(U[k]["never"], 0.5)] + [welfare(r, 0.5) for (fd, vv), r in U[k]["forks"].items() if vv == v]) - welfare(U[k]["never"], 0.5))
                                              for k in units_list]) for v in ("bancor w=1/2 f=10%", "bancor w=3/4 f=10%", "bancor w=7/8 f=10%", "linear phi=1/2 f=10%", "linear phi=1/5 f=10%")], "-", "-", ""))
    for lab, nk in notes.items():
        regs = [statistics.mean(reg_var[(v, lab)]) for v in ("bancor w=1/2 f=10%", "bancor w=3/4 f=10%", "bancor w=7/8 f=10%", "linear phi=1/2 f=10%", "linear phi=1/5 f=10%")]
        worst = {}
        for v in ("bancor w=3/4 f=10%", "bancor w=7/8 f=10%"):
            ds = [100 * (forkres(U[k], lab, v)["mwr"] - U[k]["never"]["mwr"]) for k in units_list if U[k]["fires"].get(lab) is not None
                  and forkres(U[k], lab, v)["treasury_at_switch"] is not None]
            worst[v] = "%+.0f" % min(ds) if ds else "-"
        P("%-44s %9.1f %9.1f %9.1f %9.1f %9.1f | %8s %8s | %s" % (lab[:44], *regs, worst["bancor w=3/4 f=10%"], worst["bancor w=7/8 f=10%"], cheap[nk]))

    # --------------------------------------------------------------------------------- 7c. scenario mix
    P()
    P("=" * 118)
    P("7c. HOW MUCH DOES THE RESULT DEPEND ON THE MIX OF SCENARIOS I CHOSE?")
    P("=" * 118)
    P("(i) Backers' change vs no switch (points of paid-in, median over seeds) by scenario, for the window rules, on two curves:")
    for v in ("bancor w=3/4 f=10%", "bancor w=7/8 f=10%"):
        P("  %s" % v)
        P("  %-30s " % "rule" + " ".join("%12s" % s_ for s_ in scen_names))
        for lab in ("R1 window 30d", "R1 window 90d", "R1 window 180d", "R1 window 365d", "R3 vote q20% y>50%", "R3 vote q20% y>50% age180d", "R4 stable inflow 14d (tol 0)"):
            cells = []
            for sn in scen_names:
                ds = [100 * (forkres(U[(sn, sd)], lab, v)["mwr"] - U[(sn, sd)]["never"]["mwr"]) for sd in SEEDS
                      if U[(sn, sd)]["fires"].get(lab) is not None and forkres(U[(sn, sd)], lab, v)["treasury_at_switch"] is not None]
                cells.append("%12s" % (("%+.0f" % med(ds)) + ("" if len(ds) == NS else " (%d/%d)" % (len(ds), NS)) if ds else "-"))
            P("  %-30s " % lab + " ".join(cells))
    P("(ii) Leave one scenario out: mean regret (lambda = 0.5) over the other six scenarios, so no single story decides the order. 'all' = every scenario.")
    for v in ("bancor w=1/2 f=10%", "bancor w=3/4 f=10%"):
        P("  %s" % v)
        P("  %-30s %8s " % ("rule", "all") + " ".join("%12s" % ("-" + s_[:10]) for s_ in scen_names))
        rows = [("[never switch]", None)] + [(lab, lab) for lab in ("R1 window 30d", "R1 window 90d", "R1 window 180d", "R1 window 365d", "R3 vote q20% y>50%",
                                                                    "R3 vote q20% y>50% age180d", "R4 stable inflow 14d (tol 0)")]
        for name, lab in rows:
            if lab is None:
                vals = []
                for k in units_list:
                    u = U[k]
                    cands = [welfare(u["never"], 0.5)] + [welfare(r, 0.5) for (fd, vv), r in u["forks"].items() if vv == v]
                    vals.append(100 * (max(cands) - welfare(u["never"], 0.5)))
            else:
                vals = reg_var[(v, lab)]
            cells = []
            for i in range(len(scen_names)):
                keep = [x for j, x in enumerate(vals) if j // NS != i]
                cells.append("%12.1f" % statistics.mean(keep))
            P("  %-30s %8.1f " % (name[:30], statistics.mean(vals)) + " ".join(cells))

    attack_section(P)

    P()
    P("=" * 118)
    P("Every run's conservation check passed (dollars_in == out + pot + reserve + treasury + fees + spent; Shares sum to supply; the curve's rounding rule).")
    print("(run time %.0f s wall, %.0f s of CPU in the slowest unit; timing goes to stderr so the saved output is byte-stable)" % (time.time() - t_start, max(u["secs"] for u in units)),
          file=sys.stderr)
    outdir = os.path.join(HERE, "output")
    os.makedirs(outdir, exist_ok=True)
    with open(os.path.join(outdir, "ragequit_switch_rules.txt"), "w") as fh:
        fh.write("\n".join(out_lines) + "\n")


if __name__ == "__main__":
    main()
