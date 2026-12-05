"""Lane B settings table (values read from the contracts and the launch sheet) and the allowance drain they imply.
The drain: with no revenue, the allowance takes the rate of the pot each day (linear in the model; the contract's
rate is applied per second on the pot), so the pot after a year is pot x (1 - rate)^365 for a daily rate.
Run: python3 -I settings_and_drain.py
"""
import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from pot_model import Pot, DOLLAR, ONE, DAY, cash_backer, vested
from revenue_split_12m import UNIT

SETTINGS = [
    ("allowance rate (launch sheet default)", "0.10% a day = 1,000 ppm", "app/src/features/launch/launch-terms.ts:19; Launcher Terms.ratePpm; ceiling Treasury MAX_RATE_PPM 2,000 (0.20%)", "founder, once, at launch"),
    ("allowance box cap", "7 days of accrual on pot + box", "Treasury._settled cap = (pot+box) x rate x 7", "fixed"),
    ("join fee", "2% (200 bps); ceiling 5%", "Launcher Platform.feeBps; Treasury MAX_FEE_BPS 500", "platform admin for new projects"),
    ("minimum join / outside payment", "$1 / $1", "Treasury MIN_JOIN, MIN_REVENUE", "fixed"),
    ("team pool at birth", "10,000,000 Team Shares default; ceiling 100,000,000", "app launch-terms.ts:18; Launcher MAX_TEAM_POOL", "founder, once at launch"),
    ("Team Share cliff / vesting", "13 units cliff, 104 units linear", "Vester CLIFF_MULT 13, VEST_MULT 104", "fixed"),
    ("check-in window", "2 units after last check-in; wind-down after 26 quiet units", "Treasury CHECK_IN_MULT 2, WIND_MULT 26", "fixed"),
    ("arrival of outside money", "evenly over 1 unit (7 days)", "Treasury.addRevenue", "fixed"),
    ("take-out fee", "none (joins only)", "Treasury.leave: no fee", "fixed"),
    ("team take-out", "only claimed Team Shares, on pot above paid-in", "Treasury.leaveTeam, PotMath.teamCash", "fixed"),
    ("join price credit", "paid-in only for the part of the price not spent on surplus", "PotMath.credit (cap n x paid-in / B)", "fixed"),
    ("unit (time)", "7 days on a real network", "Launcher REAL_UNIT", "fixed"),
]


def drain_after_year(rate_per_day):
    return 1 - (1 - rate_per_day) ** 365


def main():
    print("Settings that shape the pot's money (value, where set, who can change it):")
    for name, value, where, who in SETTINGS:
        print(f"  - {name}: {value}. Source: {where}. Set by: {who}.")
    print()
    print("Allowance drain with NO revenue (fraction of the pot drawn in 365 days, compounding daily):")
    for label, ppm in (("0.02% a day (a lower example, not in the app)", 200), ("0.10% a day (launch default)", 1000), ("0.20% a day (ceiling)", 2000)):
        r = ppm / 1_000_000
        print(f"  {label:<40} {drain_after_year(r)*100:6.2f}% of the pot a year; on $50,000 that is ${50000*drain_after_year(r):,.0f}")
    print()
    # check against the simulated case: $50,000 at 0.10%/day, no revenue, 365 days (revenue_split_12m numbers)
    p = Pot(team_pool=10_000_000 * ONE, rate_ppm=1000, unit=UNIT)
    p.join(0, 50_000 * DOLLAR)
    for day in range(1, 366):
        t = day * DAY
        if day % 7 == 0:
            p.check_in(t)
            p.box = 0
        else:
            p.settle(t)
    p.settle(365 * DAY)
    print(f"  Check against the model (no revenue, weekly draws, 0.10%/day): pot after 365 days = ${p.pot/DOLLAR:,.2f}; "
          f"paid-in = ${p.paid_in/DOLLAR:,.2f}; fall = {100*(1-p.pot/p.paid_in):.2f}%")
    print()
    print("Revenue needed to refill paid-in from the no-revenue state at day 365 (the first dollars go 100% to backers):")
    print(f"  ${ (p.paid_in - p.pot)/DOLLAR:,.2f}")


if __name__ == "__main__":
    main()
