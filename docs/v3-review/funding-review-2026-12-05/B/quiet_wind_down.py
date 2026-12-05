"""Lane B: a founder who stops checking in. Check-ins weekly until day 180, then silence. The wind-down (26 units after the
last check-in) can be called by anyone; after one more unit, anyone may burn the Team Shares the Vester does not keep
(Vester.burnAfterWindDown: a quiet wind-down keeps only what has VESTED on the active-time clock, and the clock stops at
the end of the 2-unit check-in window). Pool 10,000,000; $50,000 raised at launch; no revenue.
Run: python3 -I quiet_wind_down.py
"""
import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from pot_model import Pot, DOLLAR, ONE, DAY, cash_backer, vested
from revenue_split_12m import UNIT

POOL = 10_000_000 * ONE
LAST_CHECK_IN = 180 * DAY


def main():
    p = Pot(team_pool=POOL, rate_ppm=1000, unit=UNIT)
    p.join(0, 50_000 * DOLLAR)
    t = 0
    while t < LAST_CHECK_IN:
        t += 7 * DAY
        p.check_in(t)
    # the active clock stops at last check-in + 2 units; vesting is measured on it
    active_end = LAST_CHECK_IN + 2 * UNIT
    vested_at_end = vested(POOL, active_end, UNIT)
    wind_down_at = LAST_CHECK_IN + 26 * UNIT
    p.settle(wind_down_at)
    before = cash_backer(p.B, p.pot, p.paid_in, p.B, p.G)
    share_before = p.B / (p.B + p.G) * 100
    # wind-down: the box returns to the pot; then unvested team shares burn one unit later
    p.pot += p.box
    p.box = 0
    burn_at = wind_down_at + UNIT
    p.settle(burn_at)
    burned = POOL - vested_at_end
    p.G -= burned
    after = cash_backer(p.B, p.pot, p.paid_in, p.B, p.G)
    share_after = p.B / (p.B + p.G) * 100
    print("Founder checks in weekly to day 180, then goes silent; no revenue. Pool 10,000,000; backers $50,000.")
    print(f"  Vested on the active clock when the check-ins stop: {vested_at_end/ONE:,.0f} of 10,000,000 "
          f"(the clock stops at day {active_end//DAY})")
    print(f"  Wind-down callable from day {wind_down_at//DAY} (26 units after the last check-in); unvested Team Shares "
          f"burn from day {burn_at//DAY}; burned: {burned/ONE:,.0f}")
    print(f"  Backers' share of the pot's surplus: {share_before:.1f}% before, {share_after:.1f}% after the burn")
    print(f"  Backers' cash if all leave: ${before/DOLLAR:,.0f} before the burn, ${after/DOLLAR:,.0f} after")


if __name__ == "__main__":
    main()
