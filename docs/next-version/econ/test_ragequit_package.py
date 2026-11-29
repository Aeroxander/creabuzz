"""Tests of ragequit_package.py. Run from the repo root:

    python3 -I docs/next-version/econ/test_ragequit_package.py -v

What they bind: (1) the package's own run (a founder's time window on a World) equals the run the switch-rules script already produced
and tested for the same curve, so the package numbers are the production path and not a second model; (2) the worked example's
continuity and handover are the rule, not a coincidence of the amounts; (3) the linear-curve defect shown in section 3 is real and the
treasury routing removes it; (4) the forced-switch prize scales with the handover while its cost does not; (5) the income-to-treasury
variant really sends income to the treasury. Each assertion fails if the thing it guards is removed (the last class shows one such break).
"""
import os
import sys
import unittest
from fractions import Fraction as Fr

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import ragequit_curve as rc  # noqa: E402
import ragequit_package as pk  # noqa: E402
import ragequit_switch_rules as sr  # noqa: E402

HZ = 150
D = 10 ** 6


def quiet(*_a, **_k):
    return None


class PackageIsTheProductionPath(unittest.TestCase):
    def test_package_parameters_equal_the_rules_script_variant_at_its_notice(self):
        # same curve, same entry tribute, same calibrated treasury spend, only the notice differs
        self.assertEqual(pk.params_for("linear phi=1/2", notice=14), sr.VARIANTS["linear phi=1/2 f=10%"])
        self.assertEqual(pk.params_for("bancor w=3/4", notice=14), sr.VARIANTS["bancor w=3/4 f=10%"])
        self.assertEqual(pk.params_for("bancor w=7/8", notice=14), sr.VARIANTS["bancor w=7/8 f=10%"])

    def test_a_window_run_equals_the_forked_run_of_the_rules_script(self):
        for scen, seed, curve, variant in (("growth", 1, "linear phi=1/2", "linear phi=1/2 f=10%"), ("hype", 2, "bancor w=3/4", "bancor w=3/4 f=10%")):
            u = sr.run_unit((scen, seed, HZ))
            fire = u["fires"]["R1 window 30d"]
            self.assertEqual(fire, 29)
            w = sr.World(scen, seed, pk.params_for(curve, notice=14), trigger=rc.TimeWindow(30), track=False)
            w.votes_on = False
            w.run_to(HZ)
            self.assertEqual(sr.outcomes(w), u["forks"][(fire, variant)], "%s %s: package run differs from the rules script's fork" % (scen, curve))


class WorkedExample(unittest.TestCase):
    def switched(self, curve, pot):
        m, paid = pk.worked_machine(curve, pot)
        while m.phase != "curve":
            m.advance_day()
        m.assert_conserved()
        return m

    def test_curve_starts_exactly_at_pot_value_in_every_size(self):
        for pot in (50_000, 1_000_000, 10_000_000):
            for curve in ("linear phi=1/4", "linear phi=1/2"):
                m = self.switched(curve, pot)
                self.assertEqual(m.curve_price(), m.switch_info["v0"], "%s %s: the curve must start at pot value" % (curve, pot))
            for curve in ("bancor w=7/8", "bancor w=3/4"):
                m = self.switched(curve, pot)
                gap = abs(m.curve_price() - m.switch_info["v0"])
                self.assertLess(gap, Fr(1, 10 ** 9) * m.switch_info["v0"], "%s %s: continuity within rounding" % (curve, pot))

    def test_handover_share_is_the_curve_setting_not_the_project_size(self):
        want = {"linear phi=1/4": Fr(1, 8), "linear phi=1/2": Fr(1, 4), "bancor w=7/8": Fr(1, 8), "bancor w=3/4": Fr(1, 4)}
        for pot in (50_000, 1_000_000, 10_000_000):
            for curve, share in want.items():
                m = self.switched(curve, pot)
                got = Fr(m.switch_info["treasury"], m.switch_info["pot"])
                self.assertLess(abs(got - share), Fr(1, 10 ** 6), "%s %s: handover %s" % (curve, pot, float(got)))

    def test_last_call_pays_a_full_slice_of_the_pot(self):
        m, _ = pk.worked_machine("linear phi=1/4", 1_000_000)
        while not (m.phase == "notice" and m.today + 1 >= m.switch_at):
            m.advance_day()
        got = m.fork().take_out("b00").dollars
        self.assertEqual(got, m.pot // 20 if m.supply else 0, "taking out on the last notice day pays a twentieth of the pot")


class LinearDefect(unittest.TestCase):
    def test_last_seller_takes_all_outside_money_on_linear_only_when_it_goes_to_the_reserve(self):
        rows = pk.linear_defect(quiet)
        self.assertGreater(rows[("linear phi=1/2", "reserve")][-1], 10, "the last backer should collect the whole $10,000 on top of a slice")
        self.assertLess(rows[("linear phi=1/2", "treasury")][-1], 1, "with income to the treasury nobody gets a windfall")
        self.assertLess(rows[("bancor w=3/4", "reserve")][-1], rows[("bancor w=3/4", "reserve")][0], "on Bancor the extra money is shared, the last seller does not take it all")


class ForcedSwitch(unittest.TestCase):
    def test_cost_is_curve_independent_and_prize_follows_the_handover(self):
        out = pk.forced_switch(quiet)
        cost = {k: v[0] for k, v in out.items() if k[1] == 500_000}
        prize = {k: v[1] for k, v in out.items() if k[1] == 500_000}
        self.assertEqual(len(set(cost.values())), 1, "the price of buying a vote does not depend on the curve")
        ratio = prize[("bancor w=1/2 (headline)", 500_000)] / prize[("linear phi=1/4", 500_000)]
        self.assertAlmostEqual(ratio, 4.0, places=1)
        self.assertEqual(round(cost[("bancor w=1/2 (headline)", 500_000)] / D), 3256, "same attack cost the switch-rules script printed")


class IncomeRouting(unittest.TestCase):
    def test_income_after_the_switch_goes_to_the_treasury_in_the_variant(self):
        w = sr.World("flat", 1, pk.params_for("linear phi=1/4"), trigger=rc.TimeWindow(30), track=False)
        w.m.__class__ = pk.RevenueToTreasury
        w.votes_on = False
        w.run_to(80)
        self.assertEqual(w.m.phase, "curve")
        r0, t0 = w.m.reserve, w.m.treasury
        w.m.revenue_in(1000 * D)
        self.assertEqual((w.m.reserve, w.m.treasury), (r0, t0 + 1000 * D))

    def test_the_default_machine_sends_it_to_the_reserve(self):
        w = sr.World("flat", 1, pk.params_for("linear phi=1/4"), trigger=rc.TimeWindow(30), track=False)
        w.votes_on = False
        w.run_to(80)
        r0, t0 = w.m.reserve, w.m.treasury
        w.m.revenue_in(1000 * D)
        self.assertEqual((w.m.reserve, w.m.treasury), (r0 + 1000 * D, t0))


class TreasuryRouteSweep(unittest.TestCase):
    """Section 6 of the package: the same window sweep with income to the treasury, for every curve and window. These bind the numbers the report quotes
    (growth, seed 1, one unit) to the production path and fail if the route is swapped or dropped."""

    @classmethod
    def setUpClass(cls):
        cls.res = pk.run_package_unit(("growth", 1))[1]

    def test_every_curve_and_window_has_both_routes(self):
        for curve in pk.CURVES:
            for win in pk.WINDOWS:
                self.assertIn((curve, win), self.res)
                self.assertIn(("revtreas", curve, win), self.res)

    def test_income_to_the_treasury_flips_the_sign_for_backers_in_growth_and_raises_the_teams_reach(self):
        c = "linear phi=1/4"
        never, reserve, treasury = self.res[(c, "never")], self.res[(c, 30)], self.res[("revtreas", c, 30)]
        self.assertGreater(reserve["mwr"], never["mwr"], "income to the reserve: the switch helps backers in growth")
        self.assertLess(treasury["mwr"], never["mwr"], "income to the treasury: the same switch costs them")
        self.assertGreater(treasury["team"], reserve["team"] * 3, "and the team's reach is several times higher")

    def test_the_two_routes_agree_until_the_switch(self):
        c = "linear phi=1/4"
        a, b = self.res[(c, 90)], self.res[("revtreas", c, 90)]
        self.assertEqual((a["switch_day"], a["raised"], a["pot_at_switch"], a["treasury_at_switch"]), (b["switch_day"], b["raised"], b["pot_at_switch"], b["treasury_at_switch"]))

    def test_half_weight_counts_the_teams_reach_as_half(self):
        self.assertEqual(pk.half_weight({"mwr": 0.5, "pie": 1.0}), 0.75)
        c = "linear phi=1/4"
        r = self.res[(c, 30)]
        self.assertAlmostEqual(pk.half_weight(r), r["mwr"] + 0.5 * r["team"] / r["tin"], places=9)

    def test_table_counts_come_from_the_data_not_from_prose(self):
        """table_revenue prints counts it computes; build a tiny R with the one unit repeated for every scenario and seed, and check the counts line is there."""
        R = {(sn, sd): self.res for sn in pk.SCEN for sd in pk.SEEDS}
        lines = []
        summary = pk.table_revenue(lambda t="": lines.append(t), R)
        text = "\n".join(lines)
        self.assertIn("Counts (computed)", text)
        self.assertEqual(len(summary), len(pk.CURVES) * len(pk.WINDOWS) * 2)


class IncomeDeferral(unittest.TestCase):
    def test_held_income_reaches_the_ledger_only_on_the_first_curve_day_and_conserves(self):
        w = sr.World("growth", 1, pk.params_for("linear phi=1/4"), trigger=rc.TimeWindow(30), track=False)
        w.m.__class__ = pk.DeferIncome
        w.m.held = 0
        w.votes_on = False
        w.run_to(40)
        self.assertEqual(w.m.phase, "notice")
        self.assertGreater(w.m.held, 0, "income is being held")
        in_before = w.m.dollars_in
        w.run_to(80)
        self.assertEqual(w.m.phase, "curve")
        self.assertEqual(w.m.held, 0)
        self.assertGreater(w.m.dollars_in - in_before, 0)
        w.m.assert_conserved()

    def test_deferral_changes_the_result_but_only_a_little(self):
        a = sr.World("growth", 1, pk.params_for("linear phi=1/4"), trigger=rc.TimeWindow(30), track=False)
        a.m.__class__ = pk.RevenueToTreasury
        a.votes_on = False
        a.run_to(sr.H)
        b = sr.World("growth", 1, pk.params_for("linear phi=1/4"), trigger=rc.TimeWindow(30), track=False)
        b.m.__class__ = pk.DeferIncome
        b.m.held = 0
        b.votes_on = False
        b.run_to(sr.H)
        ra, rb = sr.outcomes(a), sr.outcomes(b)
        self.assertNotEqual(ra["mwr"], rb["mwr"], "the trick must change something, or the attack is not being run")
        self.assertLess(abs(ra["mwr"] - rb["mwr"]), 0.05)


class TheTestsCanFail(unittest.TestCase):
    def test_a_wrong_notice_breaks_the_equality_with_the_rules_script(self):
        u = sr.run_unit(("growth", 1, HZ))
        w = sr.World("growth", 1, pk.params_for("linear phi=1/2", notice=30), trigger=rc.TimeWindow(30), track=False)
        w.votes_on = False
        w.run_to(HZ)
        self.assertNotEqual(sr.outcomes(w), u["forks"][(29, "linear phi=1/2 f=10%")])


if __name__ == "__main__":
    unittest.main()
