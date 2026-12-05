"""Skeptic check of finding B4: the fake-revenue wash with the founder's vesting clock applied.

team_split_and_wash.py part B gives the founder the WHOLE pool (cash_team on G) at launch and after 12 months. The Vester
(contracts/pot/src/Vester.sol: cliff 13 units, linear over 104 units, unit = 7 days) lets the founder hold only the vested
part: 0 at launch, about 50% at 365 days, 100% at 728 days. This reruns the same wash with the held amount set by vested().
Run: python3 -I verify-B4.py
"""
import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from pot_model import Pot, DOLLAR, ONE, DAY, cash_backer, cash_team, vested

UNIT = 7 * DAY
POOL = 10_000_000
FAKE = 50_000


def pot_after(raise_usd, days):
    p = Pot(team_pool=POOL * ONE, rate_ppm=1000, unit=UNIT)
    p.join(0, raise_usd * DOLLAR)
    if days == 0:
        return p
    for day in range(1, days + 1):
        t = day * DAY
        if day % 7 == 0:
            p.check_in(t)
            p.box = 0  # the founder draws the box each week, as the lane's script does
        else:
            p.settle(t)
    return p


def wash(raise_usd, days, held_fraction_from_vester):
    p = pot_after(raise_usd, days)
    pot0, paid, B, G = p.pot, p.paid_in, p.B, p.G
    held = vested(G, days * DAY, UNIT) if held_fraction_from_vester else G
    p.add_revenue(p.last + 1, FAKE * DOLLAR)
    p.settle(p.last + UNIT + 1)
    back = cash_team(held, p.pot, p.paid_in, B, G) / DOLLAR
    return held / ONE, back, FAKE - back


def main():
    print("Founder holds what the Vester has vested (cliff 13 units, linear over 104 units, unit 7 days). Fake = $50,000.")
    print(f"{'raise':>9}{'days':>7}{'vested share':>14}{'founder back':>14}{'cost':>10}{'cost per $1':>13}")
    for raise_usd in (5_000, 50_000, 250_000):
        for days in (0, 365, 728):
            held, back, cost = wash(raise_usd, days, True)
            print(f"{raise_usd:>9,}{days:>7}{100*held/POOL:>13.1f}%{back:>14,.0f}{cost:>10,.0f}{cost/FAKE:>13.2f}")
    print()
    print("Same wash with the whole pool held (the lane's assumption), for comparison:")
    print(f"{'raise':>9}{'days':>7}{'founder back':>14}{'cost':>10}")
    for raise_usd in (5_000, 50_000, 250_000):
        for days in (0, 365):
            held, back, cost = wash(raise_usd, days, False)
            print(f"{raise_usd:>9,}{days:>7}{back:>14,.0f}{cost:>10,.0f}")


if __name__ == "__main__":
    main()
