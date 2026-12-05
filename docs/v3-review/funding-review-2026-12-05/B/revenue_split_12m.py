"""Lane B, question 3 and the founder's routing choice (question 2).

Case: a $50,000 project. Backers join at day 0 in one join (2% fee held by the platform). The founder holds the whole
Team pool, granted at launch (clock = active time, 13-unit cliff, linear over 104 units). Allowance 0.10% a day (default),
weekly check-ins, and the founder draws the box every week. Outside revenue of $2,000 a month (days 30, 60, ... 330),
arriving over 7 days each time. Horizon: 365 days.

Two worlds, same everything else:
  ON-CHAIN: the founder calls addRevenue with each $2,000 (the owner's preference).
  OFF-CHAIN (Stripe): the same $2,000 a month is kept by the founder outside the chain; nothing reaches the pot.
Read at day 365 (the last revenue has fully arrived): backers' cash if all of them leave at once (the leave formula,
block exit = sum of leaves, since leaves are pro rata), the founder's claimed Team Shares valued on the pot above
paid-in (teamCash), the allowance the founder drew, and what stays in the pot for the unclaimed Team Shares.
Team pool sweep: 10,000,000 (launch default), 40,000,000 and 100,000,000 (the Launcher's maximum).
Run: python3 -I revenue_split_12m.py
"""
import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from pot_model import Pot, DOLLAR, ONE, DAY, cash_backer, cash_team, vested

UNIT = 7 * DAY
HORIZON_DAYS = 365
RAISE = 50_000
REV = 2_000
# 12 monthly payments of $2,000 on days 15, 45, ... 345: each arrives over 7 days, so all of it is in by day 352
REV_DAYS = [15 + 30 * k for k in range(12)]


def build(team_pool, onchain, rev_days=None, upto_day=HORIZON_DAYS):
    """Run the case day by day up to `upto_day`; returns (pot, claimed, drawn, rev_total)."""
    rev_days = REV_DAYS if rev_days is None else rev_days
    p = Pot(team_pool=team_pool * ONE, rate_ppm=1000, unit=UNIT)
    p.join(0, RAISE * DOLLAR)
    granted = team_pool * ONE
    claimed = 0
    drawn = 0  # allowance the founder drew (box draws)
    rev_total = 0
    for day in range(0, upto_day + 1):
        t = day * DAY
        if day % 7 == 0:
            p.check_in(t)
            # founder draws the whole box each week
            if p.box:
                drawn += p.box
                p.box = 0
            # founder claims what has vested
            v = vested(granted, t, UNIT) if t > 0 else 0
            if v > claimed:
                p.claim(v - claimed)
                claimed = v
        if day in rev_days and onchain:
            p.add_revenue(t, REV * DOLLAR)
            rev_total += REV * DOLLAR
        elif day in rev_days:
            rev_total += REV * DOLLAR
    p.settle(upto_day * DAY)
    return p, claimed, drawn, rev_total


def simulate(team_pool, onchain, rev_days=None):
    p, claimed, drawn, rev_total = build(team_pool, onchain, rev_days)
    backers = cash_backer(p.B, p.pot, p.paid_in, p.B, p.G)
    founder_team = cash_team(claimed, p.pot, p.paid_in, p.B, p.G)
    left_in_pot_for_unclaimed = p.pot - backers - founder_team
    return {
        "pot": p.pot, "paid_in": p.paid_in, "box_end": p.box, "B": p.B, "G": p.G, "claimed": claimed,
        "backers": backers, "founder_team": founder_team, "allowance_drawn": drawn,
        "left_unclaimed": left_in_pot_for_unclaimed, "rev_total": rev_total,
        "arriving_end": p.arriving, "fees_owed": p.fees_owed, "surplus": max(p.pot - p.paid_in, 0),
    }


def dollars(x):
    return x / DOLLAR


def main():
    print(f"Case: ${RAISE:,} raised at day 0 (2% fee); allowance 0.10%/day; weekly check-ins; founder holds all Team Shares")
    print(f"Revenue: ${REV:,} on day {REV_DAYS[0]} and every 30 days after: {len(REV_DAYS)} payments = ${REV*len(REV_DAYS):,} by day {REV_DAYS[-1]+7}.")
    print("Horizon 365 days. All figures in dollars at day 365.")
    print()
    base = {}
    for pool in (10_000_000, 40_000_000, 100_000_000):
        onc = simulate(pool, True)
        off = simulate(pool, False)
        # baseline: no revenue at all, same pool
        none = simulate(pool, True, rev_days=[])
        base[pool] = (onc, off, none)
        print(f"== Team pool {pool:,} Shares (backer Shares {none['B']/ONE:,.0f}; team share of Shares counted {pool/(none['B']/ONE+pool):.1%}) ==")
        print(f"  founder claimed Team Shares at day 365: {onc['claimed']/ONE:,.0f} of {pool:,} (vested by 52 weeks: 50%)")
        print(f"  {'':34}{'ON-CHAIN':>14}{'OFF-CHAIN':>14}{'no revenue':>14}")
        rows = [
            ("pot at day 365", "pot"),
            ("paid-in (backers' money, not yet taken out)", "paid_in"),
            ("surplus above paid-in (the only part Team Shares can claim)", "surplus"),
            ("backers' cash if all leave", "backers"),
            ("founder: Team Shares claimed (cash)", "founder_team"),
            ("founder: allowance drawn", "allowance_drawn"),
            ("left in pot for unclaimed Team Shares", "left_unclaimed"),
            ("revenue that reached the pot", "rev_total"),
        ]
        for label, key in rows:
            vals = []
            for sim in (onc, off, none):
                v = sim[key]
                if key == "rev_total" and sim is off:
                    v = 0
                vals.append(dollars(v))
            print(f"  {label:<34}{vals[0]:>14,.2f}{vals[1]:>14,.2f}{vals[2]:>14,.2f}")
        # increments versus no revenue
        d_b = dollars(onc["backers"] - none["backers"])
        d_f_team = dollars(onc["founder_team"] - none["founder_team"])
        d_f_allow = dollars(onc["allowance_drawn"] - none["allowance_drawn"])
        d_left = dollars(onc["left_unclaimed"] - none["left_unclaimed"])
        rev = dollars(onc["rev_total"])
        print(f"  Revenue $ {rev:,.0f} split (on-chain, vs no revenue): backers +{d_b:,.2f} ({d_b/rev:.1%}); founder Team Shares +{d_f_team:,.2f} ({d_f_team/rev:.1%}); "
              f"extra allowance to founder +{d_f_allow:,.2f} ({d_f_allow/rev:.1%}); left for unclaimed Team Shares +{d_left:,.2f} ({d_left/rev:.1%})")
        # founder: routing decision. Off chain the founder keeps the cash; on chain the cash goes into the pot and the
        # founder gets back only Team Shares claimed + allowance drawn (+ any box left).
        on_founder = onc["founder_team"] + onc["allowance_drawn"] + onc["box_end"]
        off_founder = off["founder_team"] + off["allowance_drawn"] + off["box_end"] + onc["rev_total"]
        print(f"  Founder, day 365: on chain {dollars(on_founder):,.2f} vs off chain (cash kept) {dollars(off_founder):,.2f}; "
              f"routing changes the founder's position by {dollars(on_founder - off_founder):+,.2f} of the ${rev:,.0f}")
        print()
    print("Reading: backers' rise and the founder's Team Shares claim come from the same pot. The part of the pot that")
    print("matches unclaimed Team Shares stays in the pot; backers' leave formula counts those Shares in the denominator.")


if __name__ == "__main__":
    main()
