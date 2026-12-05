"""Lane B, question 3 (the ratio) and the 'revenue is verifiable' question.

A. Who gets outside revenue once backers' paid-in is whole and the Team pool is fully vested and claimed?
   Pool 10,000,000 (launch default), 2% fee, raises of $5,000, $50,000 and $250,000 at launch, no allowance drawn (the
   pot equals paid-in before revenue, so every dollar of revenue is surplus). Revenue $24,000 arrives. Team Shares share the
   surplus in proportion to Shares counted (backer Shares : team Shares), so the team's ratio is G / (B + G).
B. Faking revenue: the founder holds the whole pool, fully vested and claimed, and sends X of their own dollars with
   addRevenue (anyone may call it; the contract cannot tell a customer from the founder). What does the founder keep?
   Launch state (pot = paid-in) and after 12 months of allowance with no revenue (pot below paid-in: the first dollars
   refill backers' paid-in and go 100% to backers).
Run: python3 -I team_split_and_wash.py
"""
import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from pot_model import Pot, DOLLAR, ONE, DAY, cash_backer, cash_team, vested
from revenue_split_12m import build, UNIT

POOL = 10_000_000
REVENUE = 24_000


def launch_pot(raise_usd, pool=POOL):
    p = Pot(team_pool=pool * ONE, rate_ppm=1000, unit=UNIT)
    p.join(0, raise_usd * DOLLAR)
    return p


def part_a():
    print("A. Revenue split once backers are whole and the pool is fully vested and claimed (pool 10,000,000)")
    print(f"{'raise':>10}{'backer Shares':>16}{'team Shares':>14}{'backers get':>14}{'team gets':>12}{'team share of revenue':>24}")
    for raise_usd in (5_000, 50_000, 250_000):
        p = launch_pot(raise_usd)
        b0 = p.B
        p.add_revenue(0, 1)  # register a stream so the arriving money is 0 by the time we settle
        p.settle(UNIT * 2)
        p.pot += REVENUE * DOLLAR  # the revenue, fully arrived (the stream's timing is not the question here)
        pot, paid, B, G = p.pot, p.paid_in, p.B, p.G
        team = cash_team(G, pot, paid, B, G)
        backers = cash_backer(B, pot, paid, B, G)
        rev = REVENUE * DOLLAR
        print(f"{raise_usd:>10,}{B/ONE:>16,.0f}{G/ONE:>14,.0f}{backers/DOLLAR:>14,.0f}"
              f"{team/DOLLAR:>12,.0f}{100*G/(B+G):>23.1f}%")
    print("Reading: the team's ratio is the pool over (pool + backer Shares). The pool is fixed at birth (10,000,000) while the")
    print("backer Shares scale with the raise, so the same pool takes most of the surplus of a small raise.")
    print()


def fake_revenue(pot_state, fake_usd, label):
    """The founder holds the whole pool, vested and claimed. They send fake_usd through addRevenue."""
    p = pot_state
    pot0, paid, B, G = p.pot, p.paid_in, p.B, p.G
    g_held = G
    p.add_revenue(p.last + 1, fake_usd * DOLLAR)
    p.settle(p.last + UNIT + 1)  # the whole stream has arrived
    founder_back = cash_team(g_held, p.pot, p.paid_in, B, G)
    net = founder_back / DOLLAR - fake_usd
    backers_gain = (cash_backer(B, p.pot, p.paid_in, B, G) - cash_backer(B, pot0, paid, B, G)) / DOLLAR
    return net, founder_back / DOLLAR, backers_gain


def part_b():
    print("B. The founder sends their own dollars as 'revenue' (fully vested and claimed pool, 2% fee on the raise)")
    print(f"{'raise':>10}{'state':>36}{'fake revenue':>14}{'founder back':>14}{'founder net cost':>18}{'cost per $1 shown':>20}{'backers gain':>14}")
    for raise_usd in (5_000, 50_000, 250_000):
        for label in ("launch: pot = paid-in", "12 months of allowance, no revenue"):
            if label.startswith("launch"):
                p = launch_pot(raise_usd)
            else:
                p = launch_pot(raise_usd)
                # 12 months of allowance at 0.10% a day with weekly check-ins; the box is the founder's and outside the pot
                for day in range(1, 366):
                    t = day * DAY
                    if day % 7 == 0:
                        p.check_in(t)
                        p.box = 0
                    else:
                        p.settle(t)
            for fake in (50_000,):
                net, back, bg = fake_revenue(p, fake, label)
                print(f"{raise_usd:>10,}{label:>36}{fake:>14,.0f}{back:>14,.0f}{-net:>18,.0f}{-net/fake:>20.2f}{bg:>14,.0f}")
    print()
    print("Measured immediately after the stream arrives (the week's allowance effect on the pool is ignored, under 0.7%).")
    print("Reading: a fake dollar costs the founder the backers' share of the pool: little on a small raise, most of it on a")
    print("large one. Nothing in the contract separates a customer's dollar from the founder's own. Sending 'revenue' is free of fees.")


if __name__ == "__main__":
    part_a()
    part_b()
