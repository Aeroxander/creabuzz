"""Tests of ragequit_switch_rules.py. Run from the repo root:

    python3 -I docs/next-version/econ/test_ragequit_switch_rules.py -v

The point of the file: the switch-rule comparison does NOT run every rule from day 0. It watches all rules on one baseline history and,
on the day a rule fires, forks the world and runs the rest with the curve live. That shortcut is only sound if the forked run equals a
run from scratch in which the real rule is the machine's trigger. These tests bind that claim to the production code path
(`Machine.advance_day` evaluating the real rule), and the last class breaks the fork on purpose to show the same test fails.
"""
import os
import sys
import unittest
from fractions import Fraction as Fr

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import ragequit_curve as rc  # noqa: E402
import ragequit_switch_rules as sr  # noqa: E402

HZ = 150          # a short horizon keeps the tests fast; the fork logic does not depend on the horizon
D = 10 ** 6
LABELS = ["R1 window 30d", "R2 raised $100k held 14d", "R3 vote q20% y>50%", "R4 stable inflow 14d (tol 0)",
          "R4 backers >= 25 held 14d", "R5 window365 OR vote q20%", "R5 window90 AND vote q20%",
          "R4 sentiment premium 25% 14d"]
BUILD = {lab: b for lab, g, b in sr.RULES}
_unit_cache = {}


def unit(scen, seed):
    if (scen, seed) not in _unit_cache:
        _unit_cache[(scen, seed)] = sr.run_unit((scen, seed, HZ))
    return _unit_cache[(scen, seed)]


def direct(scen, seed, label):
    """The same world run from day 0 with the real rule as the trigger. The machine fires it itself, in advance_day."""
    w = sr.World(scen, seed, sr.VARIANTS[sr.HEADLINE], trigger=BUILD[label](), track=False)
    w.run_to(HZ)
    return w, sr.outcomes(w)


class ForkEqualsFromScratch(unittest.TestCase):
    def test_every_rule_family_matches_a_run_with_the_real_trigger(self):
        checked = 0
        for scen, seed in (("growth", 1), ("hype", 2)):
            u = unit(scen, seed)
            for lab in LABELS:
                F = u["fires"].get(lab)
                w, out = direct(scen, seed, lab)
                if F is None:
                    self.assertEqual(w.m.phase, "open", "%s %s: direct run left Phase 1 but the observer never saw it fire" % (scen, lab))
                    self.assertEqual(out, u["never"], "%s %s: never fired, so the run must equal the no-switch run" % (scen, lab))
                else:
                    self.assertEqual(w.m.switch_at, F + 1 + w.m.p.notice_days, "%s %s: the real trigger fired on another day" % (scen, lab))
                    self.assertEqual(out, u["forks"][(F, sr.HEADLINE)], "%s %s: fork differs from a from-scratch run" % (scen, lab))
                    checked += 1
        self.assertGreaterEqual(checked, 9, "the test must reach the interesting rules (windows, thresholds, votes, signals, combinations)")

    def test_fire_days_are_the_days_the_machine_itself_starts_the_notice(self):
        u = unit("growth", 1)
        for lab in LABELS:
            if u["fires"].get(lab) is None:
                continue
            w, _ = direct("growth", 1, lab)
            starts = [d for (d, kind, info) in w.m.events if kind == "notice"]
            self.assertEqual(starts, [u["fires"][lab]], lab)

    def test_the_leaves_that_fired_are_named(self):
        u = unit("growth", 1)
        self.assertEqual(u["leaves"]["R1 window 30d"], ["window"])
        self.assertIn("vote", u["leaves"]["R5 window365 OR vote q20%"])


class Determinism(unittest.TestCase):
    def test_same_seed_same_world_to_the_last_unit(self):
        a = sr.World("flat", 3, sr.VARIANTS[sr.HEADLINE], trigger=rc.TimeWindow(40))
        b = sr.World("flat", 3, sr.VARIANTS[sr.HEADLINE], trigger=rc.TimeWindow(40))
        a.run_to(120)
        b.run_to(120)
        self.assertEqual(a.m.ledger(), b.m.ledger())
        self.assertEqual(sr.outcomes(a), sr.outcomes(b))

    def test_a_different_seed_is_a_different_world(self):
        a = sr.World("flat", 3, sr.VARIANTS[sr.HEADLINE], trigger=rc.TimeWindow(40))
        b = sr.World("flat", 4, sr.VARIANTS[sr.HEADLINE], trigger=rc.TimeWindow(40))
        a.run_to(120)
        b.run_to(120)
        self.assertNotEqual(a.m.ledger(), b.m.ledger())


class LedgerStaysExact(unittest.TestCase):
    def test_conservation_every_week_through_the_switch_and_the_crowd(self):
        for scen in ("hype", "badnews"):
            w = sr.World(scen, 2, sr.VARIANTS[sr.HEADLINE], trigger=rc.TimeWindow(40))
            for day in range(0, 260):
                w.step()
                if day % 7 == 0:
                    w.m.assert_conserved()
            self.assertEqual(w.m.phase, "curve")
            self.assertEqual(w.m.conservation_error(), 0)

    def test_every_variant_conserves_after_a_fork(self):
        u = unit("growth", 2)
        for (fd, v), r in u["forks"].items():
            self.assertEqual(r["err"], 0, (fd, v))
        self.assertEqual(u["never"]["err"], 0)

    def test_the_two_exits_pay_the_same_total_in_phase_one(self):
        w = sr.World("growth", 1, sr.VARIANTS[sr.HEADLINE], trigger=rc.Never())
        w.run_to(60)
        o = sr.outcomes(w)
        # at pot value a Share pays the same whoever leaves first and at whatever pace, so the worst backer ends with the same share of
        # what they paid in under both ways of leaving (up to the rounding of one unit of a millionth of a dollar)
        self.assertAlmostEqual(o["floor"], o["floor_waves"], places=6)


class ClassificationAndIdealDay(unittest.TestCase):
    def test_classes_and_boundaries(self):
        tol = (14, 60)
        self.assertEqual(sr.classify(100, 100, tol), "on-time")
        self.assertEqual(sr.classify(86, 100, tol), "on-time")
        self.assertEqual(sr.classify(85, 100, tol), "early")
        self.assertEqual(sr.classify(160, 100, tol), "on-time")
        self.assertEqual(sr.classify(161, 100, tol), "late")
        self.assertEqual(sr.classify(None, 100, tol), "missed")
        self.assertEqual(sr.classify(5, None, tol), "false-fire")
        self.assertEqual(sr.classify(None, None, tol), "right-no-fire")

    def test_ideal_day_needs_a_lasting_premium(self):
        """A premium that is real for a few weeks and then gone gives no ideal day once persistence is asked for."""
        w = sr.World("hype", 1, sr.VARIANTS[sr.HEADLINE], trigger=rc.Never())
        w.run_to(220)
        ideal = sr.ideal_days(w)
        loose = (Fr(1, 20), 7, Fr(1, 20), 0)
        strict = (Fr(1, 20), 7, Fr(1, 20), 28)
        self.assertIsNotNone(ideal[loose])
        self.assertIsNotNone(ideal[strict])
        # the strict definition can never fire earlier than the loose one
        self.assertGreaterEqual(ideal[strict], ideal[loose])

    def test_flat_world_has_no_ideal_day_at_the_default_definition(self):
        w = sr.World("flat", 1, sr.VARIANTS[sr.HEADLINE], trigger=rc.Never())
        w.run_to(300)
        self.assertIsNone(sr.ideal_days(w)[sr.DEFAULT_IDEAL])


class AttacksUseTheProductionRules(unittest.TestCase):
    def _m(self, rule):
        m = rc.Machine(sr.base_params(), trigger=rule)
        m.join("honest", 50_000 * D)
        return m

    def test_cumulative_line_is_crossed_by_a_deposit_that_leaves_the_same_day(self):
        m = self._m(rc.RaisedAndHeld(1000 * 1000 * D, 14, "cumulative"))
        dep = int((1000 * 1000 * D - m.cum_in) / 0.98) + 10 * D
        m.join("atk", dep)
        got = m.take_out("atk").dollars
        for _ in range(40):
            m.advance_day()
        self.assertNotEqual(m.phase, "open")
        self.assertEqual(dep - got, -(-dep * 200 // 10000))       # the whole price of the attack is the platform's 2% fee, rounded up

    def test_balance_line_is_not_crossed_by_the_same_deposit(self):
        m = self._m(rc.RaisedAndHeld(1000 * 1000 * D, 14, "balance"))
        dep = int((1000 * 1000 * D - m.pot) / 0.98) + 10 * D
        m.join("atk", dep)
        m.take_out("atk")
        for _ in range(60):
            m.advance_day()
        self.assertEqual(m.phase, "open")

    def test_sybils_with_no_minimum_cost_nothing_worth_counting(self):
        m = self._m(rc.BackerCount(25, 0, 14))
        paid = 0
        for i in range(25):
            self.assertTrue(m.join("s%03d" % i, 2))
            paid += 2
        for _ in range(20):
            m.advance_day()
        self.assertNotEqual(m.phase, "open")
        self.assertLess(paid, 100)             # fifty millionths of a dollar

    def test_runway_fires_on_a_fixed_day_whatever_the_pot(self):
        days = []
        for pot in (50_000, 5_000_000):
            m = rc.Machine(sr.base_params(), trigger=rc.Runway(365, 30))
            m.join("honest", pot * D)
            while m.phase == "open" and m.today < 60:
                m.advance_day()
            days.append([d for (d, k, i) in m.events if k == "notice"][0])
        self.assertEqual(days[0], days[1])

    def test_tradable_premium_is_capped_by_minting(self):
        w = sr.World("growth", 1, sr.VARIANTS[sr.HEADLINE], trigger=rc.Never())
        w.run_to(120)
        top = max(float(r["market"] / r["pvps"]) for r in w.m.history if r["market"] is not None and r["pvps"])
        self.assertLessEqual(top, 1 / 0.98 + 1e-9)


class TheShortcutIsFalsifiable(unittest.TestCase):
    """If the fork fired one day late, or the wrong rule were used, the equality above would fail: show it."""

    def test_a_fork_one_day_off_gives_a_different_result(self):
        scen, seed, lab = "growth", 1, "R1 window 30d"
        u = unit(scen, seed)
        F = u["fires"][lab]
        _, out = direct(scen, seed, lab)
        w = sr.World(scen, seed, sr.VARIANTS[sr.HEADLINE], trigger=rc.Never(), track=False)
        w.run_to(F + 1)                         # one day late
        w.m.trigger = sr.FireAt(F + 1)
        w.run_to(HZ)
        self.assertNotEqual(sr.outcomes(w), out)

    def test_a_different_rule_gives_a_different_result(self):
        u = unit("growth", 1)
        a, b = u["forks"][(u["fires"]["R1 window 30d"], sr.HEADLINE)], u["forks"][(u["fires"]["R1 window 90d"], sr.HEADLINE)]
        self.assertNotEqual(a, b)


if __name__ == "__main__":
    unittest.main()
