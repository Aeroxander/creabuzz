# Lane C, finding C8 (forfeit front-run). Integer model of contracts/pot/src/PotMath.sol (quote, sharesFor, credit, cash)
# and Treasury._join / leave for one bot join before (or after) a forfeit announce, with the burn one time unit later.
# Floors and ceilings match Solidity mulDiv. Checked against the KnownGaps forge trace: shares 48753768844344839776773002,
# cash 1053482976444 (before the announce) and shares 34567323422923834325645989, cash 980000000001 (after).
# Run: python3 verify-C8.py   (no dependencies)
D = 10**6   # dollar unit
S = 10**18  # Share unit
OFF_USD, OFF_SH = 1, 10**14
BPS = 10**4

def mdiv(a, b, c, ceil=False):
    q, r = divmod(a * b, c)
    return q + (1 if ceil and r else 0)

def fee(a):
    return mdiv(a, 200, BPS, ceil=True)  # feeBps 200 as in the KnownGaps setup

def quote(pot, arr, paidin, b, ge):
    x, aq, bq = pot + arr + OFF_USD, paidin + OFF_USD, b + OFF_SH
    mn = min(x, aq)
    sur = x - mn
    return mn * (bq + ge) + sur * bq, bq * (bq + ge)

def credit(m, n, paidin, b, pot, arr, ge):
    x, aq = pot + arr + OFF_USD, paidin + OFF_USD
    sur = x - aq if x > aq else 0
    slc = mdiv(n, sur, b + OFF_SH + ge, ceil=True)
    c = 0 if slc >= m else m - slc
    if b != 0:
        c = min(c, mdiv(n, paidin, b))
    return c

def cash(n, pot, paidin, b, g):
    a1 = min(pot, paidin)
    return mdiv(n, a1, b) + mdiv(n, pot - a1, b + g)

def join(join_usd, pot, paidin, b, ge):
    m = join_usd - fee(join_usd)
    num, den = quote(pot, 0, paidin, b, ge)
    n = mdiv(m, den, num)
    cr = credit(m, n, paidin, b, pot, 0, ge)
    return n, pot + m, paidin + cr, b + n

def scenario(label, pot_usd, paidin_usd, backer_sh, team_sh, unvested_sh, join_usd):
    pot, paidin, b, G, U = pot_usd * D, paidin_usd * D, backer_sh * S, team_sh * S, unvested_sh * S
    # bot joins before the announce: priced with all Team Shares counted (ge = G)
    n, pot1, paidin1, b1 = join(join_usd * D, pot, paidin, b, G)
    bot_cash = cash(n, pot1, paidin1, b1, G - U)           # after the burn ran (Z returned to 0, G - U left)
    # honest join after the announce: priced with the announced shares left out (ge = G - U)
    n2, pot2, paidin2, b2 = join(join_usd * D, pot, paidin, b, G - U)
    honest_cash = cash(n2, pot2, paidin2, b2, G - U)
    bot_net = (bot_cash - join_usd * D) / D
    honest_net = (honest_cash - join_usd * D) / D
    incumbents_loss = (bot_cash - honest_cash) / D          # what the holders left in the pot lose versus an honest join
    print(f"{label}")
    print(f"   join {join_usd:>10,} | bot net before-announce {bot_net:>12,.0f} ({100*bot_net/join_usd:6.1f}% of join)"
          f" | after-announce join net {honest_net:>9,.0f} | incumbents lose {incumbents_loss:>10,.0f}"
          f" ({100*incumbents_loss/pot_usd:5.1f}% of pot {pot_usd:,})")

if __name__ == "__main__":
    # KnownGaps setup: bob 100,000 in (98,000 credited, 9.8M Shares), 200,000 revenue (pot 298,000), 10M pool, 8,901,098.9 burned
    scenario("KnownGaps setup (default pool 10M, 8.9M burned)", 298_000, 98_000, 9_800_000, 10_000_000, 8_901_098.901098901, 1_000_000)
    scenario("KnownGaps setup, smaller join", 298_000, 98_000, 9_800_000, 10_000_000, 8_901_098.901098901, 100_000)
    scenario("KnownGaps setup, larger join", 298_000, 98_000, 9_800_000, 10_000_000, 8_901_098.901098901, 3_000_000)
    scenario("Default pool 10M, 9M unvested, 650k raised, 2M revenue", 2_650_000, 650_000, 63_000_000, 10_000_000, 9_000_000, 100_000)
    scenario("Default pool 10M, 9M unvested, 650k raised, 2M revenue, larger join", 2_650_000, 650_000, 63_000_000, 10_000_000, 9_000_000, 1_000_000)
    scenario("Max pool 100M, 99M unvested, 650k raised, 2M revenue", 2_650_000, 650_000, 63_000_000, 100_000_000, 99_000_000, 100_000)
    scenario("Max pool 100M, 99M unvested, pot 1M of which 100k paid in", 1_000_000, 100_000, 10_000_000, 100_000_000, 99_000_000, 1_000_000)
