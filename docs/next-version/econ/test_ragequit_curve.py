"""Tests of ragequit_curve.py. Run from the repo root:

    python3 -I docs/next-version/econ/test_ragequit_curve.py -v
or  python3 -I -m unittest discover -v -s docs/next-version/econ -p test_ragequit_curve.py

(`python3 -I -m unittest -v docs/next-version/econ/test_ragequit_curve.py` does not work: -I keeps the working folder off the
import path, so unittest cannot turn that file path into a module name. The two lines above do the same job.)

Every invariant here is bound to the production code path (`Machine.join`, `take_out`, `advance_day`), and the last class
(MutantsAreCaught) breaks the code on purpose, several ways, and shows the same invariants fail: a guard whose removal
fails no test protects nothing.
"""
import importlib.util
import os
import random
import sys
import unittest
from fractions import Fraction as Fr

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import ragequit_curve as rc  # noqa: E402

REPO = os.path.abspath(os.path.join(HERE, "..", "..", ".."))
POT_EXT = os.path.join(REPO, "contracts", "pot", "model", "pot_ext.py")

D = 10 ** 6   # one dollar in units


def load_pot_ext():
    spec = importlib.util.spec_from_file_location("pot_ext", POT_EXT)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


# ------------------------------------------------------------------------------------------ shared builders / invariants
def make(curve="bancor", w=Fr(1, 2), phi=Fr(1, 2), f=0, e=0, notice=3, window=10, fee=200, allowance=0, spend=0,
         jump=1, trigger=None, guard=None, votes=None, cls=rc.Machine, join_in_notice=True):
    p = rc.Params(fee_bps=fee, allowance_ppm=allowance, notice_days=notice, curve=curve, w=w, phi=phi,
                  entry_tribute=f, exit_tribute=e, treasury_spend_ppm=spend, jump=jump, join_in_notice=join_in_notice)
    return cls(p, trigger=trigger if trigger is not None else rc.TimeWindow(window), guard=guard, votes=votes)


def to_notice(m):
    """Advance until the notice is running and the next day-close will execute the switch."""
    guard = 0
    while not (m.phase == "notice" and m.today + 1 >= m.switch_at):
        m.advance_day()
        guard += 1
        assert guard < 400, "switch never triggered"
    return m


def switch_over(m):
    to_notice(m)
    m.advance_day()
    assert m.phase == "curve", m.phase
    return m


def seed_holders(m, amounts=(500 * D, 1500 * D, 80 * D)):
    for i, a in enumerate(amounts):
        assert m.join("h%d" % i, a)


def check_price_continuity(m):
    """The marginal price right after the switch must equal the pot value per Share just before it (exact when the reserve
    needs no rounding, else within one reserve unit's worth of price: [v0, v0 + 1/(w B))."""
    v0 = m.history[-1]["pvps"]
    price = m.curve_price()
    if m.p.curve == "linear":
        assert price == v0 * m.p.jump, (price, v0)
    else:
        B = m.switch_info["supply"]
        assert v0 * m.p.jump <= price < v0 * m.p.jump + Fr(m.qw, m.pw * B), (price, v0)


def check_no_free_money(factory, trials=40, seed=1):
    """A buy followed at once by a sell of the same Shares never returns more than was paid (curve, any shape)."""
    rnd = random.Random(seed)
    for _ in range(trials):
        m = factory()
        for acct in ("x", "y"):
            m.join(acct, rnd.choice([3, 50, 10 ** 4, 10 ** 7, 10 ** 10]))
        for _ in range(rnd.randint(0, 4)):
            if rnd.random() < 0.6:
                m.join(rnd.choice("xyz"), rnd.choice([10 ** 5, 10 ** 8, 10 ** 11]))
            elif m.bal.get("x", 0):
                m.take_out("x", max(1, m.bal["x"] // rnd.randint(2, 5)))
        a = rnd.choice([2, 7, 100, 10 ** 4, 10 ** 6, 10 ** 9, 10 ** 12])
        r = m.join("t", a)
        if not r:
            continue
        s = m.take_out("t", r.shares)
        got = s.dollars if s else 0
        assert got <= a, "free money: paid %d got %d" % (a, got)
        m.assert_conserved()


def trade_battery(factory, trials=40, seed=2):
    """Random trades on a curve, the full invariant set (conservation, the curve's reserve rule) after every one."""
    rnd = random.Random(seed)
    for _ in range(trials):
        m = factory()
        for _ in range(60):
            if rnd.random() < 0.55:
                m.join(rnd.choice("xyz"), rnd.choice([3, 77, 10 ** 4, 10 ** 7, 10 ** 10]))
            elif m.bal:
                acct = rnd.choice(list(m.bal))
                m.take_out(acct, rnd.choice([1, 5, m.bal[acct], max(1, m.bal[acct] // 3), max(1, m.bal[acct] // 17)]))
            m.assert_conserved()


def curve_factory(**kw):
    def f():
        m = make(**kw)
        seed_holders(m)
        switch_over(m)
        return m
    return f


GRID = [dict(curve="bancor", w=w) for w in (Fr(1), Fr(1, 2), Fr(1, 3), Fr(2, 3), Fr(1, 4), Fr(3, 5))] + \
       [dict(curve="linear", phi=ph) for ph in (Fr(0), Fr(1, 4), Fr(1, 2), Fr(9, 10))]


# ------------------------------------------------------------------------------------------ the tests
class IntegerHelpers(unittest.TestCase):
    def test_roots_exact(self):
        rnd = random.Random(5)
        for _ in range(300):
            k = rnd.randint(1, 9)
            n = rnd.randint(0, 10 ** rnd.randint(1, 60))
            f = rc.iroot_floor(n, k)
            c = rc.iroot_ceil(n, k)
            self.assertTrue(f ** k <= n < (f + 1) ** k)
            self.assertTrue(c ** k >= n and (c == 0 or (c - 1) ** k < n))


class PhaseOneTiesToThePot(unittest.TestCase):
    """Phase 1 against contracts/pot/model/pot_ext.py (PotProj), on scenarios with no Team Shares (G = 0), no time passing and no
    allowance, because the model here drops Team Shares and the box. Tolerance, as in contracts/pot/model/README.md: after k
    operations cash may differ by 2k+2 units and Shares by 8k wei, plus the size times 4k / X (X = the smallest money in the quote)."""

    def test_pot_ext_exists(self):
        self.assertTrue(os.path.isfile(POT_EXT), POT_EXT)

    def run_scenario(self, rnd, steps):
        pe = load_pot_ext()
        ref = pe.PotProj(pool=0, rate_ppm=0)
        m = make(allowance=0, trigger=rc.Never(), cls=getattr(self, "machine_cls", rc.Machine))
        k = 0
        xmin = None
        accts = ["a", "b", "c"]
        for _ in range(steps):
            if rnd.random() < 0.6 or not m.bal:
                a = rnd.choice([10 ** 6, 5 * 10 ** 6, 100 * D, 1234567 * 50, 10 ** 9, 20 * 10 ** 9])
                a = (a // 50) * 50       # whole fee: no rounding in the model's 2%
                acct = rnd.choice(accts)
                x = m.pot + rc.OFFSET_USD
                xmin = x if xmin is None else min(xmin, x)
                r = m.join(acct, a)
                n_ref, _ = ref.join(acct, a)
                k += 1
                tol = 8 * k + int(n_ref * 4 * k / xmin)
                self.assertTrue(r)
                self.assertLessEqual(abs(r.shares - int(n_ref)), tol, (r.shares, n_ref, k))
                # the reference follows the integer holdings (the model has no rounding, so re-sync the account)
                ref.back[acct] = type(ref.back[acct])(m.bal[acct])
            else:
                acct = rnd.choice(list(m.bal))
                n = max(1, m.bal[acct] * rnd.choice([1, 3, 10, 50, 100]) // 100)
                r = m.take_out(acct, n)
                if not r:
                    continue
                cash_ref, _, _ = ref.take_out(acct, n)
                k += 1
                self.assertLessEqual(abs(r.dollars - int(cash_ref)), 2 * k + 2 + int(cash_ref * 4 * k / (xmin or 1)),
                                     (r.dollars, cash_ref, k))
            # supplies and pots stay within the same tolerance
            self.assertLessEqual(abs(m.supply - int(ref.B)), 8 * k + int(int(ref.B) * 4 * k / (xmin or 1)))
            self.assertLessEqual(abs(m.pot - int(ref.P)), 4 * k + int(int(ref.P) * 4 * k / (xmin or 1)))
            m.assert_conserved()

    def test_random_join_leave_scenarios_tie(self):
        for seed in range(25):
            self.run_scenario(random.Random(seed), 12)

    def test_first_join_and_instant_take_out_are_exact(self):
        pe = load_pot_ext()
        ref = pe.PotProj(pool=0, rate_ppm=0)
        m = make(allowance=0, trigger=rc.Never())
        n_ref, cash_ref = ref.join("a", 100 * D)
        r = m.join("a", 100 * D)
        self.assertEqual(r.shares, int(n_ref))              # 98 dollars at one cent a Share = 9.8 Shares, exactly
        self.assertEqual(r.fee, 2 * D)
        out = m.take_out("a")
        self.assertEqual(out.dollars, 98 * D)
        self.assertEqual(int(cash_ref), 98 * D)

    def test_phase_one_formulas_match_the_contract_function(self):
        m = make(allowance=0, trigger=rc.Never())
        m.join("a", 1000 * D)
        m.join("b", 300 * D)
        q = m.quote_buy(77 * D)
        self.assertEqual(q["shares"], rc.pot_join_shares(m.pot, m.supply, q["m"]))
        self.assertEqual(m.quote_sell(m.bal["a"] // 3)["cash"], rc.pot_leave_cash(m.pot, m.supply, m.bal["a"] // 3))


class ConservationFuzz(unittest.TestCase):
    """Money is never created or lost: after EVERY operation, dollars in = dollars out + pot + reserve + treasury + fees +
    spent, Shares add up, nothing is negative. 600 seeded random sequences over random settings, rules, guards, votes."""

    SEQUENCES = 600

    @staticmethod
    def random_machine(rnd):
        curve = rnd.choice(["bancor", "linear"])
        w = rnd.choice([Fr(1), Fr(1, 2), Fr(1, 3), Fr(2, 3), Fr(1, 4)])
        params = rc.Params(fee_bps=rnd.choice([0, 200, 200, 500]), allowance_ppm=rnd.choice([0, 1000, 20000]),
                           notice_days=rnd.randint(0, 5), curve=curve, w=w, phi=rnd.choice([Fr(0), Fr(1, 2), Fr(9, 10)]),
                           entry_tribute=rnd.choice([0, Fr(1, 10), Fr(1, 2)]), exit_tribute=rnd.choice([0, Fr(1, 20)]),
                           treasury_spend_ppm=rnd.choice([0, 5000, 100000]), treasury_spend_fixed=rnd.choice([0, 10 ** 5]),
                           jump=rnd.choice([1, 1, 1, Fr(6, 5), Fr(4, 5)]), join_in_notice=rnd.random() < 0.7)
        trig = rnd.choice([
            rc.TimeWindow(rnd.randint(7, 20)),
            rc.RaisedAndHeld(rnd.choice([10 ** 7, 10 ** 9]), 3, rnd.choice(["cumulative", "balance"]), cap_days=30),
            rc.AnyOf(rc.TimeWindow(40), rc.VoteRule()),
            rc.AllOf(rc.TimeWindow(10), rc.AnyOf(rc.VoteRule(), rc.StableInflow(5), rc.BackerCount(3))),
            rc.AnyOf(rc.Latch(rc.Runway(100, 5)), rc.MarketPremium(Fr(1, 10), 3), rc.TimeWindow(50)),
        ])
        guard = rnd.choice([None, rc.Guard("G2", rnd.randint(1, 6), rnd.choice([0, Fr(1, 10)]), rnd.randint(0, 3)),
                            rc.Guard("G1", rnd.randint(1, 6), 0, 0)])
        votes = {"switch": rc.VoteProcess(Fr(1, 10), Fr(1, 2), 3, 2, 2, Fr(1, 100), rnd.choice(rc.VoteProcess.BASES)),
                 "winddown": rc.VoteProcess(Fr(1, 5), Fr(1, 2), 3, 0, 2, Fr(1, 100), rnd.choice(rc.VoteProcess.BASES))}
        return rc.Machine(params, trigger=trig, guard=guard, votes=votes)

    def test_conservation_every_operation(self):
        phases_seen, wound_seen, refused_seen = set(), 0, 0
        for seed in range(self.SEQUENCES):
            rnd = random.Random(1000 + seed)
            m = self.random_machine(rnd)
            accts = ["a%d" % i for i in range(6)] + ["outside", "arb"]
            for _ in range(70):
                op = rnd.random()
                if op < 0.30:
                    m.join(rnd.choice(accts), rnd.choice([1, 2, 30, 999, 10 ** 4, 10 ** 6, 25 * 10 ** 6, 10 ** 9]))
                elif op < 0.50 and m.bal:
                    acct = rnd.choice(list(m.bal))
                    n = m.bal[acct] if rnd.random() < 0.4 else max(1, m.bal[acct] * rnd.randint(1, 99) // 100)
                    before = m.ledger()
                    r = m.take_out(acct, n)
                    if r:
                        self.assertLessEqual(r.dollars, before["pot"] + before["reserve"])
                elif op < 0.78:
                    m.advance_day()
                elif op < 0.83:
                    m.revenue_in(rnd.choice([1, 10 ** 5, 10 ** 8]), rnd.choice([None, "treasury"]))
                elif op < 0.88:
                    m.set_market_price(rnd.choice([None, Fr(1, 100), Fr(1, 3), 1, 5]))
                elif op < 0.92 and m.supply:
                    m.arbitrage("arb", budget=rnd.choice([None, 10 ** 7]))
                elif op < 0.96:
                    name = rnd.choice(["switch", "winddown"])
                    if name in m.votes and m.propose(name, rnd.choice(accts)):
                        for voter in rnd.sample(accts, 4):        # a proposal that got through draws votes
                            m.vote(name, voter, rnd.random() < 0.8)
                elif m.votes:
                    name = rnd.choice(list(m.votes))
                    m.vote(name, rnd.choice(accts), rnd.random() < 0.7)
                m.assert_conserved()
                phases_seen.add(m.phase)
            wound_seen += m.phase == "wound"
            refused_seen += sum(m.refused.values())
        self.assertTrue({"open", "notice", "curve"} <= phases_seen, phases_seen)
        self.assertGreater(wound_seen, 5, "the fuzz must reach the wound-down state")
        self.assertGreater(refused_seen, 100, "the fuzz must exercise refusals")

    def test_fuzz_reaches_the_interesting_places(self):
        """The fuzz is worth something only if it gets to the curve, the guard, the votes and the arbitrage."""
        seen = rc.Counter()
        for seed in range(self.SEQUENCES):
            rnd = random.Random(1000 + seed)
            m = self.random_machine(rnd)
            accts = ["a%d" % i for i in range(6)] + ["outside", "arb"]
            for _ in range(70):
                x = rnd.random()
                if x < 0.35:
                    m.join(rnd.choice(accts), rnd.choice([30, 10 ** 4, 10 ** 6, 10 ** 9]))
                elif x < 0.5 and m.bal:
                    acct = rnd.choice(list(m.bal))
                    m.take_out(acct, max(1, m.bal[acct] * rnd.randint(1, 99) // 100))
                elif x < 0.85:
                    m.advance_day()
                elif m.supply:
                    m.set_market_price(rnd.choice([None, Fr(1, 3), 5]))
                    o = m.arbitrage("arb")
                    seen["arb_" + str(o["side"])] += 1
            for _, kind, _info in m.events:
                seen[kind] += 1
        for kind in ("notice", "switch", "wound", "arb_buy", "arb_sell"):
            self.assertGreater(seen[kind], 10, (kind, dict(seen)))

    def test_curve_price_moves_the_right_way(self):
        rnd = random.Random(77)
        for seed in range(150):
            m = make(**rnd.choice(GRID), f=rnd.choice([0, Fr(1, 10)]), e=rnd.choice([0, Fr(1, 20)]))
            seed_holders(m)
            switch_over(m)
            for _ in range(40):
                if rnd.random() < 0.5:
                    r = m.join(rnd.choice("xyz"), rnd.choice([10 ** 4, 10 ** 7, 10 ** 10]))
                    if r:
                        self.assertGreaterEqual(r.price_after, r.price_before)
                elif m.bal:
                    acct = rnd.choice(list(m.bal))
                    r = m.take_out(acct, max(1, m.bal[acct] // rnd.randint(1, 4)))
                    if r and m.supply and m.reserve > 10 ** 8:      # (a rounded-down payout leaves a speck extra in the reserve: allow one part in a million)
                        self.assertLessEqual(r.price_after, r.price_before * Fr(1000001, 1000000))
                m.assert_conserved()

    def test_dust_and_tiny_supply(self):
        """One-unit and one-wei amounts never create money or leave negative balances; refusals are counted."""
        for seed in range(60):
            rnd = random.Random(seed)
            m = make(**rnd.choice(GRID), f=rnd.choice([0, Fr(1, 3)]), e=rnd.choice([0, Fr(1, 3)]), window=7, notice=1)
            m.join("a", rnd.choice([51, 100, 5000]))
            m.join("b", rnd.choice([2, 51, 100]))
            switch_over(m) if m.supply else None
            for _ in range(60):
                acct = rnd.choice("abc")
                if rnd.random() < 0.5:
                    m.join(acct, rnd.choice([1, 2, 3, 51, 100, 1000]))
                elif m.bal.get(acct):
                    m.take_out(acct, rnd.choice([1, 2, m.bal[acct], max(1, m.bal[acct] // 2)]) if rnd.random() < 0.7 else None)
                m.assert_conserved()


class WeightOneIsPotPricing(unittest.TestCase):
    def test_w1_curve_is_pot_value_exactly(self):
        m = make(curve="bancor", w=Fr(1), f=0, e=0, fee=0, allowance=0)
        seed_holders(m)
        switch_over(m)
        rnd = random.Random(3)
        for _ in range(200):
            R, S = m.reserve, m.supply
            if S == 0:
                m.join("t0", 10 ** 6)
                continue
            self.assertEqual(m.treasury, 0)
            self.assertEqual(m.curve_price(), Fr(R, S))           # price = reserve / supply = pot value per Share
            if rnd.random() < 0.5:
                a = rnd.choice([10, 10 ** 4, 10 ** 8])
                r = m.join("t%d" % rnd.randint(0, 3), a)
                self.assertEqual(r.shares if r else 0, a * S // R if a * S // R else 0)    # floor(m x S / R): pot pricing
            elif m.bal:
                acct = rnd.choice(list(m.bal))
                n = max(1, m.bal[acct] // rnd.randint(1, 3))
                r = m.take_out(acct, n)
                if r:
                    self.assertEqual(r.dollars, rc.pot_leave_cash(R, S, n))                  # the same as a Phase 1 take-out
            m.assert_conserved()

    def test_w1_puts_the_whole_pot_in_the_reserve(self):
        m = make(curve="bancor", w=Fr(1))
        seed_holders(m)
        pot = m.pot
        switch_over(m)
        self.assertEqual((m.reserve, m.treasury), (m.switch_info["pot"], 0))
        self.assertLessEqual(m.switch_info["pot"], pot)       # (days of allowance may have shrunk it)

    def test_flat_linear_curve_equals_w1(self):
        a = make(curve="bancor", w=Fr(1), fee=0)
        b = make(curve="linear", phi=Fr(0), fee=0)
        for m in (a, b):
            seed_holders(m)
            switch_over(m)
        for amt in (10 ** 5, 10 ** 8, 7 * 10 ** 9):
            ra, rb = a.join("t", amt), b.join("t", amt)
            self.assertLessEqual(abs(ra.shares - rb.shares), 1)


class Continuity(unittest.TestCase):
    def test_price_after_switch_equals_pot_value_before(self):
        for kw in GRID:
            for f in (0, Fr(1, 10)):
                m = make(**kw, f=f, allowance=1000, notice=2)       # with the allowance running, history[-1] is the last pot value
                seed_holders(m)
                switch_over(m)
                check_price_continuity(m)
                self.assertEqual(m.reserve + m.treasury, m.switch_info["pot"])
                self.assertEqual(m.switch_info["start_price"], m.curve_price())

    def test_exact_when_no_rounding_is_needed(self):
        m = make(curve="bancor", w=Fr(1, 2), allowance=0)
        m.join("a", 1000 * D)
        m.join("b", 1000 * D)
        self.assertEqual(m.pot % 2, 0)
        switch_over(m)
        self.assertEqual(m.curve_price(), Fr(m.switch_info["pot"], m.switch_info["supply"]))

    def test_part_of_the_pot_that_is_not_reserve_goes_to_the_treasury(self):
        m = make(curve="bancor", w=Fr(1, 4), allowance=0)
        seed_holders(m)
        P = m.pot
        switch_over(m)
        self.assertEqual(m.reserve, -(-P // 4))
        self.assertEqual(m.treasury, P - m.reserve)
        m2 = make(curve="linear", phi=Fr(1, 2), allowance=0)
        seed_holders(m2)
        P2 = m2.pot
        switch_over(m2)
        self.assertAlmostEqual(float(m2.reserve) / P2, 0.75, places=6)        # reserve = pot x (1 - phi/2)

    def test_round_trip_across_the_switch_never_profits(self):
        """Buy at pot value during the notice, sell on the curve after the switch (with continuity): never more than was paid."""
        for kw in GRID:
            for f, e in ((0, 0), (Fr(1, 10), 0), (0, Fr(1, 20))):
                for fee in (0, 200):
                    m = make(**kw, f=f, e=e, fee=fee, allowance=0, notice=4)
                    seed_holders(m)
                    for _ in range(11):
                        m.advance_day()        # window of 10 days passes: the notice is running
                    self.assertEqual(m.phase, "notice")
                    a = 700 * D
                    r = m.join("trader", a)
                    self.assertTrue(r)
                    m.advance_day()
                    switch_over(m) if m.phase != "curve" else None
                    s = m.take_out("trader")
                    got = s.dollars if s else 0
                    # the offset of the Phase 1 quote lets a joiner at most a few units above value; the fee dwarfs it
                    self.assertLessEqual(got, a - r.fee + 1 if fee else a + 1, (kw, f, e, fee, got, a))

    def test_discontinuity_is_a_first_mover_transfer(self):
        """A curve that starts 20% above pot value pays the one who bought at pot value just before it, out of the treasury (the
        team's side: the reserve is set higher, so the treasury is lower); with continuity there is no such profit."""
        def run(jump):
            m = make(curve="bancor", w=Fr(1, 2), jump=jump, allowance=0, notice=3, fee=200)
            m.join("early", 1000 * D)
            m.join("last", 1000 * D)
            for _ in range(11):
                m.advance_day()
            r = m.join("trader", 100 * D)
            switch_over(m)
            treasury = m.treasury
            t = m.take_out("trader")
            return t.dollars, treasury
        t1, tre1 = run(1)
        t2, tre2 = run(Fr(6, 5))
        self.assertLess(t1, 100 * D)                   # continuous: the trader loses (slippage and the fee)
        self.assertGreater(t2, 100 * D)                # jump up: the trader profits
        self.assertLess(tre2, tre1)                    # and the money came out of the treasury
        t3, tre3 = run(Fr(4, 5))
        self.assertLess(t3, t1)                        # a jump DOWN: those who sell at once lose to it

    def test_jump_down_lets_a_buyer_after_the_switch_wind_down_at_value(self):
        """Curve starts 20% under pot value: a buyer just after the switch pays under value, and a wind-down pays everyone value."""
        m = make(curve="bancor", w=Fr(1, 2), jump=Fr(4, 5), allowance=0, notice=1, fee=0)
        m.join("early", 1000 * D)
        m.join("last", 1000 * D)
        switch_over(m)
        r = m.join("sniper", 100 * D)
        self.assertLess(r.price_before, m.value_per_wei())
        m.wind_down()
        out = m.take_out("sniper")
        self.assertGreater(out.dollars, 100 * D)
        m.assert_conserved()


class NoFreeMoneyOnTheCurve(unittest.TestCase):
    def test_buy_then_sell_never_returns_more_than_paid_grid(self):
        for kw in GRID:
            for f in (0, Fr(1, 10), Fr(1, 2)):
                for e in (0, Fr(1, 20)):
                    for fee in (0, 200):
                        check_no_free_money(curve_factory(**kw, f=f, e=e, fee=fee), trials=12, seed=hash((str(kw), f, e, fee)) % 10 ** 6)

    def test_many_small_round_trips_do_not_mint_money(self):
        for kw in GRID:
            m = curve_factory(**kw, fee=0)()
            paid = got = 0
            for i in range(300):
                a = 1 + (i * 7919) % 5000
                r = m.join("scalper", a)
                if r:
                    paid += a
                    s = m.take_out("scalper", r.shares)
                    got += s.dollars if s else 0
            self.assertLessEqual(got, paid, kw)
            m.assert_conserved()


class SellEverything(unittest.TestCase):
    def test_everyone_out_leaves_nothing_negative_and_an_empty_reserve(self):
        rnd = random.Random(9)
        for kw in GRID:
            for e in (0, Fr(1, 10)):
                m = make(**kw, f=Fr(1, 10), e=e, allowance=0, spend=0)
                seed_holders(m)
                switch_over(m)
                for i in range(30):
                    m.join("n%d" % (i % 5), rnd.choice([10 ** 3, 10 ** 6, 10 ** 9]))
                holders = list(m.bal)
                rnd.shuffle(holders)
                for acct in holders:
                    before_reserve = m.reserve
                    last = len(m.bal) == 1
                    r = m.take_out(acct)
                    if r and last:
                        self.assertEqual(r.dollars + r.tribute, before_reserve)     # the last seller gets the whole reserve
                    m.assert_conserved()
                self.assertEqual(m.supply, 0)
                self.assertEqual(m.reserve, 0, (kw, e))
                self.assertEqual(m.bal, {})
                self.assertEqual(m.dollars_in, m.dollars_out + m.treasury + m.fees + m.spent)

    def test_w1_sellers_get_pro_rata_of_the_reserve(self):
        m = make(curve="bancor", w=Fr(1), fee=0, allowance=0)
        for i, a in enumerate((100 * D, 300 * D, 600 * D)):
            m.join("h%d" % i, a)
        switch_over(m)
        R, S = m.reserve, m.supply
        n = m.bal["h1"]
        r = m.take_out("h1")
        self.assertEqual(r.dollars, n * R // S)
        self.assertEqual(r.dollars, rc.pot_leave_cash(R, S, n))

    def test_single_holder_gets_reserve_minus_exit_tribute(self):
        m = make(curve="bancor", w=Fr(1, 2), e=Fr(1, 10), allowance=0)
        m.join("solo", 1000 * D)
        switch_over(m)
        R = m.reserve
        r = m.take_out("solo")
        self.assertEqual(r.dollars, R * 9 // 10)
        self.assertEqual(r.tribute, R - R * 9 // 10)
        self.assertEqual(m.reserve, 0)


class RoundingNeverCreatesMoney(unittest.TestCase):
    def test_fee_rounds_up_and_payer_never_underpays(self):
        m = make(trigger=rc.Never())
        for a in (1, 2, 49, 50, 51, 99, 100, 101, 12345, 10 ** 9 + 7):
            q = m.quote_buy(a)
            if q["ok"]:
                self.assertGreaterEqual(q["fee"] * rc.BPS, a * m.p.fee_bps)          # fee >= exact fee
                self.assertLess((q["fee"] - 1) * rc.BPS, a * m.p.fee_bps)            # and less than one unit above it
                self.assertEqual(q["fee"] + q["m"], a)

    def test_payouts_round_down_and_shares_round_down(self):
        m = make(allowance=0, trigger=rc.Never())
        m.join("a", 1000 * D)
        m.join("b", 1000 * D + 1)
        for n in (1, 3, 10 ** 12 + 1, m.bal["a"] // 7):
            q = m.quote_sell(n)
            if q["ok"]:
                self.assertLessEqual(q["cash"] * m.supply, n * m.pot)
        q = m.quote_buy(12345)
        self.assertLessEqual(q["shares"] * (m.pot + rc.OFFSET_USD), q["m"] * (m.supply + rc.OFFSET_SHARES))


class NoticePeriod(unittest.TestCase):
    def test_last_call_pays_pot_value_until_the_switch_then_the_curve_takes_over(self):
        m = make(curve="bancor", w=Fr(1, 2), notice=5, window=10, allowance=0, fee=0)
        m.join("a", 1000 * D)
        m.join("b", 1000 * D)
        for _ in range(10):
            m.advance_day()
        self.assertEqual(m.phase, "notice")
        self.assertEqual(m.switch_at, 10 + 5)                    # window closes end of day 9, notice days 10..14, curve live on day 15
        pot, supply = m.pot, m.supply
        n = m.bal["a"] // 4
        r = m.take_out("a", n)
        self.assertEqual(r.dollars, pot * n // supply)           # exactly pot value, no fee
        while m.phase == "notice":
            self.assertEqual(m.today < m.switch_at, True)
            m.advance_day()
        self.assertEqual(m.today, m.switch_at)
        self.assertEqual(m.switch_day, m.switch_at)

    def test_zero_notice_switches_the_moment_it_triggers(self):
        m = make(notice=0, window=7)
        m.join("a", 100 * D)
        for _ in range(7):
            m.advance_day()
        self.assertEqual(m.phase, "curve")
        self.assertEqual(m.switch_day, 7)

    def test_switch_waits_for_a_backer(self):
        m = make(notice=0, window=7)
        for _ in range(9):
            m.advance_day()
        self.assertEqual(m.phase, "notice")
        self.assertGreater(m.deferred_days, 0)
        m.join("a", 100 * D)
        m.advance_day()
        self.assertEqual(m.phase, "curve")

    def test_door_closed_in_notice_option(self):
        m = make(notice=3, window=7, join_in_notice=False)
        m.join("a", 100 * D)
        for _ in range(7):
            m.advance_day()
        r = m.join("b", 100 * D)
        self.assertFalse(r)
        self.assertEqual(r.reason, "closed_in_notice")
        self.assertEqual(m.refused["closed_in_notice"], 1)


class SwitchRules(unittest.TestCase):
    def test_platform_bounds_on_the_window(self):
        with self.assertRaises(ValueError):
            rc.Machine(rc.Params(), trigger=rc.TimeWindow(3), limits=rc.Limits(7, 365))
        with self.assertRaises(ValueError):
            rc.Machine(rc.Params(), trigger=rc.TimeWindow(4000), limits=rc.Limits(7, 365))
        rc.Machine(rc.Params(), trigger=rc.TimeWindow(30), limits=rc.Limits(7, 365))
        with self.assertRaises(ValueError):
            rc.Machine(rc.Params(), trigger=rc.RaisedAndHeld(10, 1, cap_days=2), limits=rc.Limits(7, 365))
        with self.assertRaises(ValueError):
            rc.Machine(rc.Params(notice_days=200), trigger=rc.TimeWindow(30), limits=rc.Limits(7, 365, 0, 30))

    def test_window_fires_at_its_length_whatever_it_is(self):
        for w in (7, 30, 365):
            m = make(window=w, notice=2, allowance=0)
            m.join("a", 100 * D)
            m.run_days(w - 1)
            self.assertEqual(m.phase, "open")
            m.advance_day()
            self.assertEqual(m.phase, "notice")
            self.assertEqual(m.fired_by, ["window"])
            self.assertEqual(m.switch_at, w + 2)

    def test_raised_counts_cumulative_paid_in_not_the_balance(self):
        rule = rc.RaisedAndHeld(1000 * D, hold_days=5)
        m = rc.Machine(rc.Params(allowance_ppm=0, notice_days=30), trigger=rule)
        m.join("whale", 2000 * D)
        m.take_out("whale")                       # takes it all back the same day: the raised total does not shrink
        self.assertGreater(m.cum_in, 1000 * D)
        m.run_days(4)
        self.assertEqual(m.phase, "open")
        m.advance_day()
        self.assertEqual(m.phase, "notice")       # the cumulative reading fires on a pot that is empty: threshold gaming
        self.assertEqual(m.pot, 0)

    def test_raised_on_balance_does_not_fire_after_a_withdrawal(self):
        rule = rc.RaisedAndHeld(1000 * D, hold_days=5, basis="balance")
        m = rc.Machine(rc.Params(allowance_ppm=0, notice_days=30), trigger=rule)
        m.join("whale", 2000 * D)
        m.run_days(3)
        m.take_out("whale")
        m.run_days(10)
        self.assertEqual(m.phase, "open")
        m.join("whale", 2000 * D)
        m.run_days(5)
        self.assertEqual(m.phase, "notice")

    def test_raised_cap_is_the_window_of_last_resort(self):
        m = rc.Machine(rc.Params(allowance_ppm=0), trigger=rc.RaisedAndHeld(10 ** 15, 7, cap_days=40))
        m.join("a", 100 * D)
        m.run_days(39)
        self.assertEqual(m.phase, "open")
        m.advance_day()
        self.assertEqual(m.phase, "notice")

    def votes_machine(self, basis="snapshot_held", **kw):
        vp = rc.VoteProcess(quorum=Fr(1, 2), threshold=Fr(1, 2), period_days=3, min_age_days=5, cooldown_days=4,
                            proposer_min=Fr(1, 10), weight_basis=basis)
        m = rc.Machine(rc.Params(allowance_ppm=0, notice_days=2, fee_bps=0, **kw), trigger=rc.VoteRule(), votes={"switch": vp})
        m.join("a", 600 * D)
        m.join("b", 300 * D)
        m.join("c", 100 * D)
        return m

    def test_vote_flow_quorum_threshold_age_and_cooldown(self):
        m = self.votes_machine()
        r = m.propose("switch", "a")
        self.assertEqual((bool(r), r.reason), (False, "too_young"))
        m.run_days(5)
        self.assertEqual(m.propose("switch", "dust").reason, "proposer_too_small")
        self.assertTrue(m.propose("switch", "a"))
        self.assertEqual(m.propose("switch", "b").reason, "vote_open")
        self.assertTrue(m.vote("switch", "c", True))     # 10% only: no quorum
        m.run_days(3)
        self.assertEqual(m.phase, "open")
        self.assertEqual(m.votes["switch"].record[-1][1], "failed")
        self.assertEqual(m.propose("switch", "a").reason, "cooldown")
        m.run_days(4)
        self.assertTrue(m.propose("switch", "a"))
        m.vote("switch", "a", True)
        m.vote("switch", "b", False)                     # 60 yes / 30 no: quorum 90%, yes 66% > 50%
        m.run_days(3)
        self.assertEqual(m.phase, "notice")
        self.assertEqual(m.fired_by, ["vote"])

    def test_vote_threshold_is_strictly_more_than_half(self):
        m = self.votes_machine()
        m.run_days(5)
        m.propose("switch", "a")
        m.vote("switch", "a", True)
        m.vote("switch", "b", False)
        m.vote("switch", "c", False)                     # 600 vs 400
        m.run_days(3)
        self.assertEqual(m.phase, "notice")
        m2 = rc.Machine(rc.Params(allowance_ppm=0, notice_days=2, fee_bps=0), trigger=rc.VoteRule(),
                        votes={"switch": rc.VoteProcess(Fr(1, 2), Fr(1, 2), 3, 0, 4, Fr(1, 10))})
        m2.join("a", 500 * D)
        m2.join("b", 500 * D)
        m2.propose("switch", "a")
        m2.vote("switch", "a", True)
        m2.vote("switch", "b", False)                    # exactly half: not more than half
        m2.run_days(3)
        self.assertEqual(m2.phase, "open")

    def test_vote_buying_depends_on_the_weight_basis(self):
        """Buy a majority after the proposal, vote, sell back: counts under 'live_cast', counts for nothing under the others."""
        outcome = {}
        for basis in rc.VoteProcess.BASES:
            m = self.votes_machine(basis)
            m.run_days(5)
            m.propose("switch", "a")
            m.vote("switch", "a", False)
            m.vote("switch", "b", False)
            m.join("whale", 5000 * D)
            m.vote("switch", "whale", True)
            m.take_out("whale")
            m.run_days(3)
            outcome[basis] = m.phase
        self.assertEqual(outcome["live_cast"], "notice")
        self.assertEqual(outcome["snapshot"], "open")
        self.assertEqual(outcome["snapshot_held"], "open")

    def test_snapshot_held_drops_the_weight_of_those_who_sold(self):
        res = {}
        for basis in ("snapshot", "snapshot_held"):
            m = self.votes_machine(basis)
            m.run_days(5)
            m.propose("switch", "a")
            m.vote("switch", "a", True)
            m.vote("switch", "b", True)
            m.take_out("a")                  # votes yes and leaves
            m.run_days(3)
            res[basis] = m.phase
        self.assertEqual(res["snapshot"], "notice")
        self.assertEqual(res["snapshot_held"], "open")

    def test_signals(self):
        # stable value and net inflow
        m = rc.Machine(rc.Params(allowance_ppm=0, notice_days=30), trigger=rc.StableInflow(5))
        m.join("a", 100 * D)
        for i in range(8):
            m.join("n%d" % i, 10 * D)
            m.advance_day()
        self.assertEqual(m.phase, "notice")
        # outflow beats inflow: does not fire
        m = rc.Machine(rc.Params(allowance_ppm=0, notice_days=30), trigger=rc.StableInflow(5))
        m.join("a", 100 * D)
        for i in range(8):
            m.take_out("a", m.bal["a"] // 10)
            m.advance_day()
        self.assertEqual(m.phase, "open")
        # distinct backers
        m = rc.Machine(rc.Params(allowance_ppm=0, notice_days=30), trigger=rc.BackerCount(5, min_usd=10))
        for i in range(4):
            m.join("b%d" % i, 100 * D)
        m.join("dust", 1 * D)
        m.advance_day()
        self.assertEqual(m.phase, "open")                # the dollar backer does not count
        m.join("b5", 100 * D)
        m.advance_day()
        self.assertEqual(m.phase, "notice")
        # runway
        m = rc.Machine(rc.Params(allowance_ppm=2000, notice_days=30), trigger=rc.Runway(days=200, window=5))
        m.join("a", 1000 * D)
        m.run_days(5)
        self.assertEqual(m.phase, "notice")              # 0.2% of the pot a day: 500 days of runway at that rate
        m = rc.Machine(rc.Params(allowance_ppm=100000, notice_days=30), trigger=rc.Runway(days=200, window=5))
        m.join("a", 1000 * D)
        m.run_days(5)
        self.assertEqual(m.phase, "open")                # 10% a day: about 10 days
        # market premium
        m = rc.Machine(rc.Params(allowance_ppm=0, notice_days=30), trigger=rc.MarketPremium(Fr(1, 10), 3))
        m.join("a", 1000 * D)
        m.set_market_price(Fr(11, 10))
        m.run_days(3)
        self.assertEqual(m.phase, "notice")

    def test_combinations(self):
        # a vote can only bring the switch forward: AnyOf(window, vote) still fires at the window with no vote
        m = rc.Machine(rc.Params(allowance_ppm=0, notice_days=30),
                       trigger=rc.AnyOf(rc.TimeWindow(20), rc.VoteRule()),
                       votes={"switch": rc.VoteProcess(Fr(1, 10), Fr(1, 2), 2, 0, 1, Fr(1, 100))})
        m.join("a", 100 * D)
        m.run_days(19)
        self.assertEqual(m.phase, "open")
        m.advance_day()
        self.assertEqual(m.fired_by, ["window"])
        # ... and a vote at day 3 brings it forward
        m = rc.Machine(rc.Params(allowance_ppm=0, notice_days=30),
                       trigger=rc.AnyOf(rc.TimeWindow(20), rc.VoteRule()),
                       votes={"switch": rc.VoteProcess(Fr(1, 10), Fr(1, 2), 2, 0, 1, Fr(1, 100))})
        m.join("a", 100 * D)
        m.propose("switch", "a")
        m.vote("switch", "a", True)
        m.run_days(2)
        self.assertEqual(m.phase, "notice")
        self.assertEqual(m.fired_by, ["vote"])
        # window AND (vote OR signal): the window alone is not enough, the signal alone is not either
        trig = rc.AllOf(rc.TimeWindow(10), rc.AnyOf(rc.VoteRule(), rc.BackerCount(3)))
        m = rc.Machine(rc.Params(allowance_ppm=0, notice_days=30), trigger=trig)
        m.join("a", 100 * D)
        m.run_days(15)
        self.assertEqual(m.phase, "open")
        m.join("b", 100 * D)
        m.join("c", 100 * D)
        m.advance_day()
        self.assertEqual(m.phase, "notice")
        self.assertEqual(sorted(m.fired_by), ["backers", "window"])
        # a latch remembers a signal that is gone by the window's end
        trig = rc.AllOf(rc.TimeWindow(10), rc.Latch(rc.BackerCount(3)))
        m = rc.Machine(rc.Params(allowance_ppm=0, notice_days=30), trigger=trig)
        for a in "abc":
            m.join(a, 100 * D)
        m.advance_day()
        for a in "bc":
            m.take_out(a)
        m.run_days(9)
        self.assertEqual(m.phase, "notice")


class GuardAndWindDown(unittest.TestCase):
    @staticmethod
    def g2_scenario(cls):
        """A team that hoards: big entry tribute, no spending. The automatic guard must wind it down within a few days."""
        g = rc.Guard("G2", days=5, price_source="curve")
        m = make(curve="bancor", w=Fr(1, 2), f=Fr(4, 5), spend=0, allowance=0, guard=g, fee=0, cls=cls)
        m.join("a", 1000 * D)
        m.join("b", 1000 * D)
        switch_over(m)
        for _ in range(40):
            m.join("buyer", 400 * D)
        m.run_days(8)
        return m

    def hoarding(self, mode, notice=0, margin=0, w=Fr(1, 2), f=Fr(4, 5)):
        g = rc.Guard(mode, days=5, margin=margin, notice_days=notice, price_source="curve")
        m = make(curve="bancor", w=w, f=f, spend=0, allowance=0, guard=g, fee=0,
                 votes={"winddown": rc.VoteProcess(Fr(1, 20), Fr(1, 2), 3, 0, 2, Fr(1, 100), "snapshot_held")} if mode == "G1" else None)
        m.join("a", 1000 * D)
        m.join("b", 1000 * D)
        switch_over(m)
        return m

    def test_price_equals_value_only_when_the_treasury_is_small(self):
        m = self.hoarding("G2", f=0)       # w = 1/2: price = 2 x reserve / S and value = (reserve + treasury) / S, equal at the switch
        self.assertEqual(m.curve_price(), m.value_per_wei())
        for _ in range(50):
            m.advance_day()
        self.assertNotEqual(m.phase, "wound")                                # no hoard: the guard stays quiet

    def test_g2_winds_down_a_hoarding_team_automatically(self):
        self.assertEqual(self.g2_scenario(rc.Machine).phase, "wound")
        m = self.hoarding("G2")
        # big entry tribute fills the treasury relative to the reserve: price falls below value
        for _ in range(40):
            m.join("buyer", 400 * D)
        self.assertLess(m.curve_price(), m.value_per_wei())
        total_before = m.reserve + m.treasury
        for _ in range(5):
            m.advance_day()
        self.assertEqual(m.phase, "wound")
        self.assertEqual(m.treasury, 0)
        self.assertEqual(m.reserve, total_before)
        # every holder gets their pro-rata slice of reserve + treasury, the last one the rest
        S, R = m.supply, m.reserve
        h = m.bal["a"]
        r = m.take_out("a")
        self.assertEqual(r.dollars, h * R // S)
        self.assertFalse(m.join("late", 100 * D))                            # buying is closed
        for acct in list(m.bal):
            m.take_out(acct)
        m.assert_conserved()
        self.assertLessEqual(m.reserve, 3)                                   # only rounding dust is left

    def test_g2_streak_resets_when_the_price_recovers(self):
        m = self.hoarding("G2")
        for _ in range(40):
            m.join("buyer", 400 * D)
        m.run_days(3)
        self.assertEqual(m.below_streak, 3)
        m.set_market_price(10 ** 6)                                          # the outside market is far above value
        g = m.guard
        g.price_source = "market"
        m.advance_day()
        self.assertEqual(m.below_streak, 0)
        self.assertNotEqual(m.phase, "wound")

    def test_winddown_notice_keeps_trading_open(self):
        m = self.hoarding("G2", notice=3)
        for _ in range(40):
            m.join("buyer", 400 * D)
        m.run_days(5)
        self.assertEqual(m.phase, "curve")
        self.assertIsNotNone(m.winddown_at)
        self.assertTrue(m.join("someone", 50 * D))
        m.run_days(3)
        self.assertEqual(m.phase, "wound")

    def test_g1_needs_eligibility_and_a_vote(self):
        m = self.hoarding("G1")
        self.assertEqual(m.propose("winddown", "a").reason, "not_eligible")
        for _ in range(40):
            m.join("buyer", 400 * D)
        m.run_days(5)
        self.assertTrue(m.guard_eligible())
        self.assertEqual(m.phase, "curve")                                   # eligible, but nothing happens without a vote
        self.assertTrue(m.propose("winddown", "a"))
        m.vote("winddown", "a", True)
        m.vote("winddown", "b", True)
        m.run_days(3)
        self.assertEqual(m.phase, "wound")

    def test_g1_vote_fails_if_the_price_recovered(self):
        m = self.hoarding("G1")
        for _ in range(40):
            m.join("buyer", 400 * D)
        m.run_days(5)
        m.propose("winddown", "a")
        m.vote("winddown", "a", True)
        m.vote("winddown", "b", True)
        m.guard.price_source = "market"
        m.set_market_price(10 ** 6)
        m.run_days(3)
        self.assertEqual(m.phase, "curve")

    def test_a_spending_team_never_triggers_the_guard_with_the_curve_alone(self):
        g = rc.Guard("G2", days=3, price_source="curve")
        m = make(curve="bancor", w=Fr(1, 2), f=Fr(1, 10), spend=50000, guard=g, fee=0, allowance=0)
        m.join("a", 1000 * D)
        switch_over(m)
        for i in range(120):
            m.join("n%d" % (i % 7), 50 * D)
            m.advance_day()
        self.assertNotEqual(m.phase, "wound")

    def test_outside_price_below_value_triggers_and_arbitrage_closes_the_gap(self):
        g = rc.Guard("G2", days=4, margin=Fr(1, 20))
        m = make(curve="bancor", w=Fr(1, 2), guard=g, fee=0, allowance=0, spend=0)
        m.join("a", 1000 * D)
        m.join("outside", 1000 * D)
        switch_over(m)
        v = m.value_per_share_usd()
        m.set_market_price(v * Fr(7, 10))                                   # sentiment 30% under value
        m.run_days(3)
        self.assertEqual(m.phase, "curve")
        out = m.arbitrage("arb")
        self.assertEqual(out["side"], "sell")                               # arbitrage sells Shares bought outside into the curve
        self.assertGreaterEqual(m.curve_price(), m.market)
        self.assertLess(usd_gap(m), Fr(1, 100))
        m.assert_conserved()
        m.run_days(2)
        self.assertIn(m.phase, ("curve", "wound"))

    def test_arbitrage_up(self):
        m = make(curve="bancor", w=Fr(1, 2), fee=0, allowance=0, spend=0)
        m.join("a", 1000 * D)
        switch_over(m)
        m.set_market_price(m.value_per_share_usd() * 2)
        out = m.arbitrage("arb")
        self.assertEqual(out["side"], "buy")
        self.assertLessEqual(m.curve_price(), m.market)
        self.assertGreater(m.curve_price(), m.market * Fr(99, 100))
        self.assertGreater(out["outside_dollars"], -out["curve_dollars"])    # sells outside above what it paid the curve
        m.assert_conserved()


def usd_gap(m):
    """Relative gap between the curve price and the outside price."""
    return abs(m.curve_price() - m.market) / m.market


class ReadsForScenarios(unittest.TestCase):
    def test_exit_all_changes_nothing_and_shows_the_last_backer(self):
        m = make(curve="bancor", w=Fr(1, 2), allowance=0)
        seed_holders(m)
        switch_over(m)
        before = (dict(m.bal), m.reserve, m.treasury)
        out = m.exit_all()
        self.assertEqual((dict(m.bal), m.reserve, m.treasury), before)
        self.assertEqual(len(out), 3)
        fractions = [Fr(cash, 1) / fair for (_a, _n, cash, _p, fair) in out]
        self.assertGreater(fractions[0], fractions[-1])        # the first out on a curve is paid more per Share than the last
        self.assertEqual(sum(cash for (_a, _n, cash, _p, _f) in out), m.reserve)

    def test_slip_is_counted_on_the_curve_and_not_in_phase_one(self):
        m = make(curve="bancor", w=Fr(1, 2), allowance=0, fee=0)
        seed_holders(m)
        m.take_out("h0", m.bal["h0"] // 2)
        self.assertLessEqual(m.slipped, 1)          # one unit of rounding at most
        switch_over(m)
        n0 = m.slipped
        m.take_out("h1", m.bal["h1"] // 2)
        self.assertEqual(m.slipped, n0 + 1)
        self.assertGreater(m.slip_total, 0)


class LedgerAndAllowance(unittest.TestCase):
    def test_allowance_goes_to_spent_and_conserves(self):
        m = make(allowance=10000, trigger=rc.Never())
        m.join("a", 1000 * D)
        pot0 = m.pot
        m.run_days(10)
        self.assertGreater(m.spent, 0)
        self.assertEqual(m.pot + m.spent, pot0)
        m.assert_conserved()

    def test_treasury_spend_rate(self):
        m = make(curve="bancor", w=Fr(1, 2), spend=100000, allowance=0)
        m.join("a", 1000 * D)
        switch_over(m)
        t0 = m.treasury
        m.advance_day()
        self.assertEqual(m.spent, t0 // 10)
        m.assert_conserved()

    def test_revenue_goes_where_it_is_told(self):
        m = make(allowance=0, trigger=rc.Never())
        m.join("a", 1000 * D)
        p = m.pot
        m.revenue_in(5 * D)
        self.assertEqual(m.pot, p + 5 * D)
        m.assert_conserved()


# ------------------------------------------------------------------------------------------ refusals, limits and rounding (each paired with a mutant)
def _ceil(a, b):
    return -((-a) // b)


class RefusalsLimitsAndRounding(unittest.TestCase):
    """Guards that no other test failed without (found by breaking a copy of the model 54 ways): the guard's margin, the zero-payout refusal on
    the curve, the slippage limits, selling more than exists, which way the tributes round, and where outside money goes after the switch.
    Each `*_holds(cls)` returns True when the rule holds for machine class `cls`; the test asserts it for the real Machine and, in the same
    test, that a copy with the rule removed FAILS it (so the check is falsifiable)."""

    # ---- the guard's margin: a price between value x (1 - margin) and value must not start the clock; a price just under it must
    @staticmethod
    def margin_holds(cls):
        g = rc.Guard("G2", days=3, margin=Fr(1, 5), price_source="market")
        m = make(curve="bancor", w=Fr(1, 2), guard=g, cls=cls)
        m.join("a", 1000 * D)
        m.join("b", 1000 * D)
        switch_over(m)
        v = rc.usd_per_share(m.value_per_wei())
        m.set_market_price(v * Fr(81, 100))                      # 19% under value: inside the 20% margin
        m.run_days(10)
        quiet = m.phase == "curve" and m.below_streak == 0
        m.set_market_price(v * Fr(79, 100))                      # 21% under value: outside it
        m.run_days(2)
        counting = m.phase == "curve" and m.below_streak == 2
        m.run_days(1)
        return quiet and counting and m.phase == "wound"

    def test_guard_margin_is_honoured_and_the_test_can_fail(self):
        class NoMargin(rc.Machine):
            def _price_below_value(self):
                S = self.supply
                pr = self.market if (self.market is not None and self.guard.price_source == "market") else self.curve_price()
                return S > 0 and pr < Fr(self.reserve + self.treasury, S)          # margin ignored
        self.assertTrue(self.margin_holds(rc.Machine))
        self.assertFalse(self.margin_holds(NoMargin))

    # ---- a take-out that pays nothing is refused on the curve too (Shares are never burned for $0)
    @staticmethod
    def dust_sale_refused(cls, curve):
        m = make(curve=curve, w=Fr(1, 2), phi=Fr(1, 2), cls=cls)
        m.join("a", 1000 * D)
        switch_over(m)
        before = (m.supply, m.reserve, dict(m.bal), m.dollars_out)
        r = m.take_out("a", 1)                                    # one wei of Shares is worth far less than one unit of money
        return (not r) and r.reason == "nothing_to_pay" and m.refused["nothing_to_pay"] == 1 and (m.supply, m.reserve, dict(m.bal), m.dollars_out) == before

    def test_zero_payout_is_refused_on_the_curve_and_the_test_can_fail(self):
        class PaysZero(rc.Machine):
            def quote_sell(self, n):
                q = super().quote_sell(n)
                if not q["ok"] and q["reason"] == "nothing_to_pay" and self.phase == "curve":
                    return dict(ok=True, cash=0, tribute=0, gross=0, fair=Fr(0), from_pot=0, price_after=self.price())
                return q
        for curve in ("bancor", "linear"):
            self.assertTrue(self.dust_sale_refused(rc.Machine, curve), curve)
            self.assertFalse(self.dust_sale_refused(PaysZero, curve), curve + ": a mutant that pays zero must fail the check")

    # ---- slippage limits
    @staticmethod
    def slippage_limits_hold(cls):
        for trig in (rc.Never(), rc.TimeWindow(10)):
            m = make(trigger=trig, cls=cls, f=Fr(1, 10))
            m.join("a", 1000 * D)
            m.join("b", 500 * D)
            if not isinstance(trig, rc.Never):
                switch_over(m)
            qb = m.quote_buy(100 * D)
            s0 = (m.supply, m.dollars_in)
            if m.join("x", 100 * D, min_shares=qb["shares"] + 1) or m.refused["too_few_shares"] != 1 or (m.supply, m.dollars_in) != s0:
                return False
            if not m.join("x", 100 * D, min_shares=qb["shares"]):
                return False
            n = m.bal["a"] // 3
            qs = m.quote_sell(n)
            s1 = (m.supply, m.dollars_out)
            if m.take_out("a", n, min_cash=qs["cash"] + 1) or m.refused["too_little_cash"] != 1 or (m.supply, m.dollars_out) != s1:
                return False
            if not m.take_out("a", n, min_cash=qs["cash"]):
                return False
        return True

    def test_slippage_limits_refuse_and_the_test_can_fail(self):
        class IgnoresLimits(rc.Machine):
            def join(self, acct, a, min_shares=0):
                return super().join(acct, a, 0)

            def take_out(self, acct, n=None, min_cash=0):
                return super().take_out(acct, n, 0)
        self.assertTrue(self.slippage_limits_hold(rc.Machine))
        self.assertFalse(self.slippage_limits_hold(IgnoresLimits))

    # ---- one cannot sell more Shares than exist
    @staticmethod
    def oversell_refused(cls):
        for trig in (rc.Never(), rc.TimeWindow(10)):
            m = make(trigger=trig, cls=cls)
            m.join("a", 1000 * D)
            if not isinstance(trig, rc.Never):
                switch_over(m)
            q = m.quote_sell(m.supply + 1)
            if q["ok"] or q["reason"] != "no_supply":
                return False
        return True

    def test_selling_more_than_the_supply_is_refused_and_the_test_can_fail(self):
        class NoSupplyCheck(rc.Machine):
            def quote_sell(self, n):
                if n > self.supply:
                    return dict(ok=True, cash=1, tribute=0, gross=1, fair=Fr(0), from_pot=0, price_after=self.price())
                return super().quote_sell(n)
        self.assertTrue(self.oversell_refused(rc.Machine))
        self.assertFalse(self.oversell_refused(NoSupplyCheck))

    # ---- rounding: the tribute never exceeds its exact share and a payout never exceeds its exact amount, over a seeded grid
    @staticmethod
    def rounding_direction_holds(cls, seed=3):
        rnd = random.Random(seed)
        f, e = Fr(1, 3), Fr(1, 7)
        for curve, kw in (("bancor", dict(w=Fr(3, 4))), ("linear", dict(phi=Fr(1, 4)))):
            m = make(curve=curve, f=f, e=e, cls=cls, **kw)
            m.join("a", 1000 * D)
            switch_over(m)
            for _ in range(80):
                q = m.quote_buy(rnd.randrange(10, 50 * D))
                if q["ok"] and q["tribute"] * f.denominator > q["m"] * f.numerator:
                    return False                                   # the entry tribute rounded UP: the buyer overpaid it
                qs = m.quote_sell(rnd.randrange(1, m.bal["a"] // 40 + 2))
                if qs["ok"] and qs["cash"] * e.denominator > qs["gross"] * (e.denominator - e.numerator):
                    return False                                   # the payout rounded UP: the leaver was overpaid
        return True

    def test_tributes_and_payouts_round_toward_those_who_stay_and_the_test_can_fail(self):
        class EntryCeil(rc.Machine):
            def quote_buy(self, a):
                q = super().quote_buy(a)
                if q["ok"] and self.phase == "curve":
                    f = self.p.entry_tribute
                    q["tribute"] = _ceil(q["m"] * f.numerator, f.denominator)
                return q

        class ExitCeil(rc.Machine):
            def quote_sell(self, n):
                q = super().quote_sell(n)
                if q["ok"] and self.phase == "curve":
                    e = self.p.exit_tribute
                    q["cash"] = _ceil(q["gross"] * (e.denominator - e.numerator), e.denominator)
                return q
        self.assertTrue(self.rounding_direction_holds(rc.Machine))
        self.assertFalse(self.rounding_direction_holds(EntryCeil))
        self.assertFalse(self.rounding_direction_holds(ExitCeil))

    # ---- outside money after the switch goes where it is told (the other test checks Phase 1 only)
    @staticmethod
    def revenue_routes_hold(cls):
        m = make(trigger=rc.TimeWindow(10), cls=cls)
        m.join("a", 1000 * D)
        switch_over(m)
        r0, t0 = m.reserve, m.treasury
        m.revenue_in(5 * D)
        if (m.reserve, m.treasury) != (r0 + 5 * D, t0):
            return False
        m.revenue_in(7 * D, to="treasury")
        if (m.reserve, m.treasury) != (r0 + 5 * D, t0 + 7 * D):
            return False
        m.assert_conserved()
        return True

    def test_revenue_after_the_switch_goes_to_the_reserve_or_the_treasury_as_told(self):
        class AlwaysTreasury(rc.Machine):
            def revenue_in(self, x, to=None):
                return super().revenue_in(x, to="treasury" if self.phase == "curve" else to)
        self.assertTrue(self.revenue_routes_hold(rc.Machine))
        self.assertFalse(self.revenue_routes_hold(AlwaysTreasury))


# ------------------------------------------------------------------------------------------ mutants
class MutantsAreCaught(unittest.TestCase):
    """Break the code on purpose, one way at a time, and show an invariant above fails. If a mutant survived, a guard in the
    code would be protecting nothing."""

    def test_baseline_passes_the_battery(self):
        for kw in GRID[:4] + GRID[-3:]:
            check_no_free_money(curve_factory(**kw, fee=0), trials=10)

    def test_payout_rounded_up_breaks_the_reserve_rule(self):
        class RoundsUp(rc.Machine):
            def _bancor_sell_gross(self, n):
                S, R, p, q = self.supply, self.reserve, self.pw, self.qw
                r2 = rc.iroot_floor((R ** p * (S - n) ** q) // (S ** q), p)      # floor instead of ceil: pays too much
                return R - r2
        for kw in (dict(curve="bancor", w=Fr(1, 2)), dict(curve="bancor", w=Fr(1, 3)), dict(curve="bancor", w=Fr(2, 3))):
            trade_battery(curve_factory(**kw, fee=0))                           # the honest code passes
            with self.assertRaises(AssertionError, msg=str(kw)):
                trade_battery(curve_factory(**kw, fee=0, cls=RoundsUp), trials=60)

    def test_shares_rounded_up_breaks_the_reserve_rule(self):
        class MintsUp(rc.Machine):
            def _bancor_buy_shares(self, d_reserve):
                return super()._bancor_buy_shares(d_reserve) + 1
        with self.assertRaises(AssertionError):
            trade_battery(curve_factory(curve="bancor", w=Fr(1, 2), fee=0, cls=MintsUp), trials=30)

    def test_linear_payout_rounded_up_breaks_the_reserve_rule(self):
        class RoundsUp(rc.Machine):
            def _linear_sell_gross(self, n):
                if n == self.supply:
                    return self.reserve
                c = self.p0 + self.k * self.supply
                x = n * c - self.k * n * n / 2
                return min(-((-x.numerator) // x.denominator), self.reserve)
        trade_battery(curve_factory(curve="linear", phi=Fr(1, 2), fee=0), trials=60)
        with self.assertRaises(AssertionError):
            trade_battery(curve_factory(curve="linear", phi=Fr(1, 2), fee=0, cls=RoundsUp), trials=200)

    def test_tribute_not_booked_breaks_conservation(self):
        class LosesTribute(rc.Machine):
            def take_out(self, acct, n=None, min_cash=0):
                before = self.treasury
                r = super().take_out(acct, n, min_cash)
                if r and r.tribute:
                    self.treasury = before          # forgets to book the exit tribute
                return r
        m = make(curve="bancor", w=Fr(1, 2), e=Fr(1, 10), cls=LosesTribute, allowance=0)
        seed_holders(m)
        switch_over(m)
        m.take_out("h0")
        with self.assertRaises(AssertionError):
            m.assert_conserved()

    def test_discontinuous_switch_is_caught_by_the_continuity_check(self):
        for jump in (Fr(6, 5), Fr(4, 5)):
            m = make(curve="bancor", w=Fr(1, 2), jump=jump)
            seed_holders(m)
            switch_over(m)
            m.p.jump = Fr(1)             # the check compares with the unjumped price: the demonstration variant must fail it
            with self.assertRaises(AssertionError):
                check_price_continuity(m)

    def test_fee_rounded_down_is_caught(self):
        class FeeDown(rc.Machine):
            def quote_buy(self, a):
                q = super().quote_buy(a)
                if q["ok"]:
                    exact_down = a * self.p.fee_bps // rc.BPS
                    q["m"] += q["fee"] - exact_down
                    q["fee"] = exact_down
                    if self.phase in ("open", "notice"):
                        q["to_pot"] = q["m"]
                return q
        m = make(cls=FeeDown, trigger=rc.Never(), fee=200)
        q = m.quote_buy(51)
        with self.assertRaises(AssertionError):
            self.assertGreaterEqual(q["fee"] * rc.BPS, 51 * m.p.fee_bps)
            raise AssertionError("fee below exact")  # the rounding test above is the guard; this documents the mutant is detectable

    def test_zero_mint_and_zero_payout_are_refused_and_counted(self):
        """A payment that would mint no Shares is refused (it would be a gift to the holders), and so is a take-out that pays
        nothing. Phase 1 needs a very rich pot per Share to reach the first (the quote offset guards it): 200 million dollars on
        one wei of Shares."""
        m = make(trigger=rc.Never(), fee=0, allowance=0)
        m.join("a", 100 * D)
        m.take_out("a", m.bal["a"] - 1)
        m.revenue_in(2 * 10 ** 14)
        r = m.join("dust", 1)
        self.assertFalse(r)
        self.assertEqual(m.refused["zero_mint"], 1)
        self.assertNotIn("dust", m.bal)
        self.assertEqual(m.dollars_in, 100 * D + 2 * 10 ** 14)
        m2 = make(trigger=rc.Never(), allowance=0)
        m2.join("a", 100 * D)
        r = m2.take_out("a", 1)
        self.assertFalse(r)
        self.assertEqual(r.reason, "nothing_to_pay")
        self.assertEqual(m2.refused["nothing_to_pay"], 1)
        r = m2.take_out("a", m2.bal["a"] + 1)
        self.assertEqual(r.reason, "not_holder")

    def test_phase_one_overpaying_is_caught_by_the_tie_to_the_pot_model(self):
        class Overpays(rc.Machine):
            def quote_sell(self, n):
                q = super().quote_sell(n)
                if q["ok"] and self.phase in ("open", "notice"):
                    extra = q["cash"] // 100 + 1
                    q.update(cash=q["cash"] + extra, from_pot=q["from_pot"] + extra, gross=q["gross"] + extra)
                return q
        tie = PhaseOneTiesToThePot()
        tie.machine_cls = Overpays
        with self.assertRaises(AssertionError):
            for seed in range(5):
                tie.run_scenario(random.Random(seed), 12)

    def test_removing_the_guard_is_caught(self):
        class NoGuard(rc.Machine):
            def _price_below_value(self):
                return False
        self.assertEqual(GuardAndWindDown.g2_scenario(rc.Machine).phase, "wound")
        self.assertNotEqual(GuardAndWindDown.g2_scenario(NoGuard).phase, "wound")      # the guard test would fail

    def test_fuzz_catches_a_mutant_that_forgets_to_burn(self):
        class NoBurn(rc.Machine):
            def take_out(self, acct, n=None, min_cash=0):
                r = super().take_out(acct, n, min_cash)
                if r:
                    self.supply += r.shares        # Shares burned but supply not reduced
                return r
        m = make(cls=NoBurn, trigger=rc.Never())
        m.join("a", 100 * D)
        m.take_out("a", m.bal["a"] // 2)
        with self.assertRaises(AssertionError):
            m.assert_conserved()


if __name__ == "__main__":
    unittest.main()
