"""Lane B, question 3 (who a dollar goes to) and the ownership table by stage.

Part 1: a later backer joins a project that already has surplus above paid-in (day 365 of the 12-month case, on-chain
revenue). The price charges the joiner for the surplus slice; the contract does not count that slice as paid-in.
Team Shares then share the surplus with backers. Question: how much of the new backer's money can the team claim?
Part 2: ownership table by stage (launch; before and after the allowance; after revenue), one case, one pool.
Run: python3 -I premium_and_stages.py
"""
import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from pot_model import Pot, DOLLAR, ONE, DAY, cash_backer, cash_team, vested
from revenue_split_12m import build, REV_DAYS, UNIT, RAISE

NEW_BACKER = 10_000


def premium(team_pool_shares):
    p, claimed, drawn, rev = build(team_pool_shares, True)
    pot0, paid0, B0, G0 = p.pot, p.paid_in, p.B, p.G
    team_before = cash_team(claimed, pot0, paid0, B0, G0)
    surplus0 = pot0 - paid0
    # the new backer joins at day 365 (the settled state of the case)
    n, fee, credit, m = p.join(365 * DAY, NEW_BACKER * DOLLAR)
    team_after = cash_team(claimed, p.pot, p.paid_in, p.B, p.G)
    backer_now = cash_backer(n, p.pot, p.paid_in, p.B, p.G)
    premium_part = m - credit
    return {
        "surplus0": surplus0, "fee": fee, "m": m, "credit": credit, "premium": premium_part,
        "shares": n, "team_gain": team_after - team_before, "backer_now": backer_now,
        "team_share_of_premium_pct": (team_after - team_before) / premium_part * 100 if premium_part else 0,
        "claimed": claimed, "G": G0, "B": B0,
    }


def stages():
    print("Ownership by stage, team pool 10,000,000 (launch default), $50,000 backers, 0.10% a day, $2,000 a month on chain")
    print(f"{'stage':<40}{'backer Shares %':>16}{'team pool %':>13}{'pot':>11}{'paid-in':>11}{'backer value, all leave':>25}{'founder claimable':>20}")
    rows = [
        ("launch (day 0)", 0, True),
        ("day 90, no revenue yet", 90, True),
        ("day 180, after 6 months of allowance", 180, True),
        ("day 365, with on-chain revenue", 365, True),
        ("day 365, with no revenue (allowance only)", 365, False),
    ]
    for label, day, onc in rows:
        if day == 0:
            p = Pot(team_pool=10_000_000 * ONE, rate_ppm=1000, unit=UNIT)
            p.join(0, RAISE * DOLLAR)
            claimed = 0
        else:
            p, claimed, drawn, rev = build(10_000_000, onc, upto_day=day)
        total = p.B + p.G
        bpct = p.B / total * 100
        tpct = p.G / total * 100
        backers = cash_backer(p.B, p.pot, p.paid_in, p.B, p.G) / DOLLAR
        founder = cash_team(claimed, p.pot, p.paid_in, p.B, p.G) / DOLLAR
        print(f"{label:<40}{bpct:>15.1f}%{tpct:>12.1f}%{p.pot/DOLLAR:>11,.0f}{p.paid_in/DOLLAR:>11,.0f}{backers:>25,.0f}{founder:>20,.0f}")


def main():
    print("Part 1: a $10,000 backer joins at day 365 (after 12 months of allowance and $24,000 on-chain revenue)")
    print(f"{'team pool':>14}{'surplus above paid-in':>24}{'premium the joiner paid (not paid-in)':>40}{'team Shares gain from joiner':>32}{'team share of premium':>24}")
    for pool in (10_000_000, 40_000_000):
        r = premium(pool)
        print(f"{pool:>14,}{r['surplus0']/DOLLAR:>24,.2f}{r['premium']/DOLLAR:>40,.2f}{r['team_gain']/DOLLAR:>32,.2f}{r['team_share_of_premium_pct']:>23.1f}%")
    print()
    print("Reading: a joiner who pays above paid-in puts that premium into the pot's surplus, which Team Shares share.")
    print("The app says the team 'can never take a backer's money' (launch-terms.ts). Only money credited as paid-in is protected.")
    print()
    stages()


if __name__ == "__main__":
    main()
