"""Lane B, question 1: a timing trader around an on-chain outside payment (addRevenue).

Setup (all numbers from the contracts' defaults and the launch sheet):
  - project launched; backers put in POT_IN dollars in one join at launch (2% fee held by the platform, not in the pot);
  - Team pool G set at birth (default 10,000,000 Team Shares, all unclaimed: they still count in G);
  - allowance 0.10% a day (default 1,000 ppm), weekly check-ins so the door stays open;
  - outside payment R added at time T (addRevenue), released evenly over one time unit (7 days).
The trader joins X dollars (gross, 2% fee) one second BEFORE the payment, then takes out at one of:
  A: one second after the payment (nothing has arrived yet);  B: after the full 7 days;  C: after 3.5 days.
Control: the trader joins one second AFTER the payment (the arriving money is priced in at face) and takes out at 7 days.
Output: the trader's cash minus what they paid (gross), in dollars, and per 100 paid, plus the share of the payment
they could have claimed in theory (n / (B + n + G)) x R.
Run: python3 -I timing_trader.py
"""
import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from pot_model import Pot, DOLLAR, ONE, DAY

UNIT = 7 * DAY
POT_IN = 50_000
T = 30 * DAY  # payment day (after one month of quiet)


def run(pay, trader, team_pool, rate, exit_after, join_before_payment=True):
    p = Pot(team_pool=team_pool * ONE, rate_ppm=rate, unit=UNIT)
    p.join(0, POT_IN * DOLLAR)  # launch backers (their own Shares)
    # weekly check-ins so the door stays open for the whole run
    t = 0
    while t + 7 * DAY <= T:
        t += 7 * DAY
        p.check_in(t)
    p.check_in(T)
    if join_before_payment:
        n, fee, c, m = p.join(T - 1, trader * DOLLAR)
        p.add_revenue(T, pay * DOLLAR)
        t_exit = T + exit_after
    else:
        p.add_revenue(T, pay * DOLLAR)
        n, fee, c, m = p.join(T + 1, trader * DOLLAR)
        t_exit = T + 1 + exit_after
    # keep check-ins alive through the exit
    tt = T
    while tt + 7 * DAY < t_exit:
        tt += 7 * DAY
        p.check_in(tt)
    cash = p.leave(t_exit, n)
    B_before = p.B + n
    share = n / (B_before + p.G)
    return {
        "paid": trader,
        "cash": cash / DOLLAR,
        "pnl": cash / DOLLAR - trader,
        "pnl_per_100": 100 * (cash / DOLLAR - trader) / trader,
        "theory_share_of_pay": share * pay,
        "fee": fee / DOLLAR,
    }


def main():
    print("Timing trader around an on-chain outside payment (dollars; per 100 paid; rate 0.10% a day; weekly check-ins)")
    print(f"Backers: ${POT_IN:,} joined at launch. Payment at day 30. Exit A = 1 second after the payment, B = 7 days, C = 3.5 days.")
    print()
    rows = []
    for team_pool in (0, 10_000_000):
        print(f"== Team pool at birth: {team_pool:,} Team Shares ==")
        print(f"{'payment':>9} {'trader paid':>11} | {'A: out at once':>16} | {'C: out 3.5d':>12} | {'B: out at 7d':>13} | {'theory: share x pay':>19} | join after, out at 7d")
        for pay in (2_000, 10_000, 25_000):
            for trader in (1_000, 10_000, 50_000):
                a = run(pay, trader, team_pool, 1000, 1)
                c = run(pay, trader, team_pool, 1000, 3 * DAY + DAY // 2)
                b = run(pay, trader, team_pool, 1000, UNIT)
                ctl = run(pay, trader, team_pool, 1000, UNIT, join_before_payment=False)
                print(f"{pay:>9,} {trader:>11,} | {a['pnl']:>+10,.2f} ({a['pnl_per_100']:+6.2f}) | {c['pnl']:>+7,.2f} ({c['pnl_per_100']:+6.2f}) | "
                      f"{b['pnl']:>+8,.2f} ({b['pnl_per_100']:+6.2f}) | {b['theory_share_of_pay']:>19,.2f} | {ctl['pnl']:>+8,.2f} ({ctl['pnl_per_100']:+6.2f})")
                rows.append((team_pool, pay, trader, a, c, b, ctl))
        print()
    # rate 0 check: does the allowance drag change the sign?
    print("== Same, allowance off (rate 0), team pool 10,000,000 ==")
    for pay in (10_000,):
        for trader in (10_000,):
            a = run(pay, trader, 10_000_000, 0, 1)
            b = run(pay, trader, 10_000_000, 0, UNIT)
            print(f"payment {pay:,}, trader {trader:,}: out at once {a['pnl']:+,.2f} ({a['pnl_per_100']:+.2f} per 100); out at 7 days {b['pnl']:+,.2f} ({b['pnl_per_100']:+.2f} per 100)")
    print()
    print("Reading: 'out at once' is the round trip: the 2% fee and the price step. 'out at 7d' is what the trader gains from")
    print("the payment: it is paid on what has ARRIVED, so a 7-day wait captures the whole payment in proportion to the trader's")
    print("Shares. The control (joining after the payment) pays for the arriving money at face and gains nothing extra.")


if __name__ == "__main__":
    main()
