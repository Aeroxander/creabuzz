"""Tests of ragequit_guard_defences.py. Run from the repo root:

    python3 -I docs/next-version/econ/test_ragequit_guard_defences.py -v

What they bind: (1) with no defence armed, the defence machine is the core Machine (same wind-down day and payout in a guard world), so every
other number in the report is untouched; (2) the report's finding that the 25%-of-peak floor switches the guard off in a bad-news year in which the
undefended guard fires; (3) the register rule leaves the day the guard fires and the early backer's slice unchanged, but pays a stranger who buys
after the price fell under the line only his reserve slice (not the treasury), and the same raid with the register ignored pays him the whole treasury;
(4) the register rule's wind-down pays out exactly what the ledger holds (conservation, nothing lost, nothing created); (5) a buyer who arrives after the
wind-down is announced does not profit under the register rule; (6) the kill-switch price model behaves (deeper pool or more capital costs more).
Each guard on a claim has a mutant in `TheTestsCanFail` showing the test fails when the guard is removed.
"""
import os
import sys
import unittest
from fractions import Fraction as Fr

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import ragequit_curve as rc  # noqa: E402
import ragequit_guard_defences as gd  # noqa: E402
import ragequit_params as rp  # noqa: E402

D = 10 ** 6
CURVE = rp.B(Fr(7, 8))
BASE = gd.DefenceMachine          # captured before any test swaps the module's class for a mutant


def run_world(defence, scen="bad news", seed=1, curve=CURVE):
    w = gd.world(curve, scen, seed, defence).run()
    return w, w.outcome()


class UnarmedEqualsCore(unittest.TestCase):
    def test_no_defence_is_the_core_machine(self):
        for scen, seed in (("bad news", 1), ("hoarding", 2), ("growth", 3)):
            base = rp.World(CURVE, gd.GUARD, scen, seed=seed).run()
            w, o = run_world(dict(), scen, seed)
            ob = base.outcome()
            self.assertEqual((w.wound_t, w.m.supply, w.m.spent, w.m.reserve, w.m.treasury), (base.wound_t, base.m.supply, base.m.spent, base.m.reserve, base.m.treasury))
            self.assertEqual((o["early"], o["late"]), (ob["early"], ob["late"]))


class FloorSwitchesTheGuardOff(unittest.TestCase):
    def test_floor_25_stops_the_guard_in_a_year_it_fires_without_it(self):
        w0, _ = run_world(dict())
        self.assertIsNotNone(w0.wound_t, "bad news, Bancor 7/8, seed 1: the undefended guard fires")
        w1, _ = run_world(dict(peak_floor=Fr(1, 4)))
        self.assertIsNone(w1.wound_t, "with the 25% floor the same year is never wound down")
        self.assertTrue(w1.m.muted_days, "the floor hid days on which the price was under the line")
        self.assertLess(w1.m.muted_days[0], w0.wound_t, "and it started hiding them before the undefended guard would have fired")

    def test_floor_counts_a_day_only_while_supply_is_above_it(self):
        m = gd.raid_machine(dict(peak_floor=Fr(1, 4)))
        for i in range(9):
            m.must(m.take_out("h%d" % i))
        self.assertLess(m.supply, Fr(1, 4) * m.peak)
        self.assertFalse(m._price_below_value())
        self.assertTrue(m._raw_below(), "the price IS under the line; only the floor hides it")


class RegisterRule(unittest.TestCase):
    def test_same_day_and_same_early_slice_as_no_defence(self):
        for scen in ("bad news", "hoarding", "idle team"):
            w0, o0 = run_world(dict(), scen, 1)
            w1, o1 = run_world(dict(register=True), scen, 1)
            self.assertEqual(w0.wound_t, w1.wound_t, scen)
            self.assertIsNotNone(w1.wound_t)
            self.assertGreaterEqual(o1["early"], o0["early"], scen + ": the register rule never takes the early backer's treasury share away")

    def test_stranger_after_the_collapse_gets_no_treasury(self):
        r0 = gd.raid(dict(), "reentrant")
        r1 = gd.raid(dict(register=True), "reentrant")
        self.assertGreater(r0["gets"], 1000 * r0["paid"], "undefended: $1 takes thousands of dollars")
        self.assertLessEqual(r1["gets"], r1["paid"], "register rule: the stranger gets at most what he paid")
        self.assertGreater(r1["treasury_left"], 0, "nobody was in the register, so the treasury stays with the team")

    def test_last_holder_still_gets_the_treasury_a_design_question_not_a_defect_of_the_rule(self):
        r = gd.raid(dict(register=True), "last")
        self.assertGreater(r["gets"], 4 * r["paid"])

    def test_buyer_after_the_wind_down_is_announced_does_not_profit(self):
        (_, defence_i, _), (paid, got) = gd.snipe((0, [n for n, _ in gd.DEFENCES].index("register rule"), 1))
        self.assertEqual(paid, 2000 * D)
        self.assertLess(got, paid)
        (_, none_i, _), (paid0, got0) = gd.snipe((0, 0, 1))
        self.assertGreater(got0, paid0, "undefended: the same purchase profits")

    def test_wound_ledger_conserves_and_pays_out_everything_it_owes(self):
        w, _ = run_world(dict(register=True))
        m = w.m
        self.assertEqual(m.phase, "wound")
        owed = m.reserve + m.treasury
        accounts = len(m.bal)
        paid = 0
        for a in list(m.bal):
            paid += m.must(m.take_out(a)).dollars
        m.assert_conserved()
        self.assertEqual(m.supply, 0)
        self.assertEqual(owed - paid, m.reserve + m.treasury)
        self.assertLessEqual(m.reserve + m.treasury, 2 * accounts, "only rounding dust (a unit or two an account) is left behind")

    def test_register_is_the_holders_at_the_switch_and_at_the_last_healthy_reading(self):
        m = gd.raid_machine(dict(register=True))
        self.assertEqual(set(m.reg), {"h%d" % i for i in range(10)})
        m.must(m.take_out("h0"))                    # the sale leaves the price under the line
        self.assertTrue(m._raw_below())
        m.must(m.join("late", 100 * D))
        self.assertNotIn("late", m.reg, "a buyer who arrives while the price is under the line is not in the register")
        self.assertIn("h0", m.reg, "the register still holds the account that sold: its claim is min(Shares now, Shares then)")
        m2 = gd.raid_machine(dict(register=True))
        m2.must(m2.join("early_bird", 100 * D))      # price is not under the line
        m2.advance_day()                             # the guard's daily reading is healthy: the register is refreshed
        self.assertIn("early_bird", m2.reg)

    def test_register_is_frozen_once_a_wind_down_is_announced(self):
        m = self.announced()
        self.assertIsNotNone(m.winddown_at)
        frozen = dict(m.reg)
        m.must(m.join("rescuer", 100_000 * D))       # lifts the price over the line before the notice ends
        m.advance_day()
        self.assertFalse(m._raw_below(), "the price is back over the line")
        self.assertEqual(m.reg, frozen)
        self.assertNotIn("rescuer", m.reg)

    @staticmethod
    def announced(cls=BASE):
        p = rc.Params(fee_bps=200, allowance_ppm=1000, notice_days=1, curve="bancor", w=Fr(1, 2), treasury_spend_ppm=0)
        g = rc.Guard("G2", days=2, margin=Fr(0), notice_days=5, price_source="curve")
        m = cls(p, trigger=rc.TimeWindow(10), guard=g)
        m.arm(register=True)
        for i in range(10):
            m.must(m.join("h%d" % i, 1000 * D))
        while m.phase != "curve":
            m.advance_day()
        for i in range(9):
            m.must(m.take_out("h%d" % i))
        for _ in range(10):
            m.advance_day()
            if m.winddown_at is not None:
                break
        return m


class TheTestsCanFail(unittest.TestCase):
    def test_a_register_that_ignores_health_pays_the_stranger_the_treasury(self):
        class AlwaysRemember(BASE):
            def _price_below_value(self):
                below = BASE._price_below_value(self)
                if self.register and self.winddown_at is None:
                    self.reg = dict(self.bal)              # mutant: the register is refreshed whether or not the reading was healthy
                return below

        try:
            gd.DefenceMachine = AlwaysRemember
            r = gd.raid(dict(register=True), "reentrant")
        finally:
            gd.DefenceMachine = BASE
        self.assertGreater(r["gets"], 1000 * r["paid"], "a register refreshed on every reading, healthy or not, is no defence: the stranger is in it")

    def test_a_register_with_no_claim_check_fails_the_conservation_test(self):
        class OverPays(BASE):
            def _wound_take_out(self, acct, n, min_cash):
                self.treasury += self.treasury       # mutant: books money from nowhere
                return super()._wound_take_out(acct, n, min_cash)
        w, _ = run_world(dict(register=True))
        w.m.__class__ = OverPays
        a = next(iter(w.m.bal))
        w.m.take_out(a)
        with self.assertRaises(AssertionError):
            w.m.assert_conserved()


    def test_a_register_that_keeps_refreshing_after_the_announcement_lets_a_late_buyer_in(self):
        class NoFreeze(BASE):
            def _price_below_value(self):
                below = BASE._raw_below(self)
                if self.register and not below:
                    self.reg = dict(self.bal)
                return below
        m = RegisterRule.announced(NoFreeze)
        m.must(m.join("rescuer", 100_000 * D))
        m.advance_day()
        self.assertIn("rescuer", m.reg)


class KillSwitchModel(unittest.TestCase):
    def test_cost_rises_with_depth_and_with_capital(self):
        c = lambda d, k: gd.kill_switch_cost(d, k)[0]
        self.assertLess(c(20_000, 20_000), c(100_000, 20_000))
        self.assertLess(c(100_000, 20_000), c(100_000, 100_000))
        self.assertGreater(c(20_000, 20_000), 0)

    def test_no_arbitrage_capital_means_only_the_first_dump_costs(self):
        cost0, spent0, sold0 = gd.kill_switch_cost(100_000, 0)
        self.assertEqual(spent0, 0)
        cost1, spent1, sold1 = gd.kill_switch_cost(100_000, 100_000)
        self.assertGreater(sold1, sold0)
        self.assertGreater(cost1, cost0)


if __name__ == "__main__":
    unittest.main()
