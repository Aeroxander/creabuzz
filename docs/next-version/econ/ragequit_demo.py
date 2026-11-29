"""A short, deterministic demonstration of the core model (ragequit_curve.py). Run: python3 -I ragequit_demo.py
Prints inputs next to every result. All amounts are exact; dollars are shown with cents for reading only."""
import os
import sys
from decimal import Decimal
from fractions import Fraction as Fr

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import ragequit_curve as rc  # noqa: E402

D = 10 ** 6


def usd(x, places=2):
    """Units (int or Fraction) -> dollars text."""
    return "$" + format(Decimal(Fr(x).numerator) / Decimal(Fr(x).denominator) / D, ",.%df" % places)


def share_usd(p):
    return "$" + format(Decimal(rc.usd_per_share(p).numerator) / Decimal(rc.usd_per_share(p).denominator), ".6f")


def build(curve="bancor", w=Fr(1, 2), phi=Fr(1, 2), jump=1, f=0, e=0, notice=7, holders=(1000, 1000), guard=None, fee=200):
    p = rc.Params(fee_bps=fee, allowance_ppm=0, notice_days=notice, curve=curve, w=w, phi=phi, jump=jump,
                  entry_tribute=f, exit_tribute=e, treasury_spend_ppm=0)
    m = rc.Machine(p, trigger=rc.TimeWindow(30), guard=guard)
    for i, a in enumerate(holders):
        m.join("holder%d" % (i + 1), a * D)
    return m


def to_switch(m, trader=None):
    """Run to the last day of the notice (the trader, if any, backs at pot value then), then over the switch."""
    while not (m.phase == "notice" and m.today + 1 >= m.switch_at):
        m.advance_day()
    r = m.join("trader", trader) if trader else None
    m.advance_day()
    return r


def label(kw):
    return "%s %s" % (kw["curve"], ("w=%s" % kw["w"]) if kw["curve"] == "bancor" else ("phi=%s" % kw["phi"]))


KINDS = [dict(curve="bancor", w=Fr(1)), dict(curve="bancor", w=Fr(1, 2)), dict(curve="bancor", w=Fr(1, 3)),
         dict(curve="linear", phi=Fr(1, 2)), dict(curve="linear", phi=Fr(9, 10))]

print("=== 1. CONTINUITY: the curve starts at the pot value per Share (two backers, $1,000 each, 2% fee, 30-day window, 7-day notice)")
print("%-20s %12s %14s %14s %12s %12s %s" % ("curve", "pot", "pot value/Sh", "curve price", "reserve", "treasury", "equal?"))
for kw in KINDS:
    m = build(**kw)
    pot_before = None
    while not (m.phase == "notice" and m.today + 1 >= m.switch_at):
        m.advance_day()
    pot_before, supply_before = m.pot, m.supply
    v0 = Fr(pot_before, supply_before)
    m.advance_day()
    p = m.curve_price()
    print("%-20s %12s %14s %14s %12s %12s %s" % (label(kw), usd(pot_before), share_usd(v0), share_usd(p), usd(m.reserve),
                                                 usd(m.treasury), "yes" if p == v0 else "within 1 unit of reserve rounding (%s)" % (p - v0)))

print("\n=== 2. FIRST-MOVER TRANSFER AT THE SWITCH: a trader backs $100 at pot value on the last day of the notice, sells on the curve the day it goes live")
print("(two holders of $1,000, bancor w=1/2, 2% fee. 'jump' is where the curve starts, as a multiple of pot value; 1 = continuous)")
print("%-6s %12s %14s %14s %s" % ("jump", "trader paid", "trader gets", "treasury", "who gains or loses"))
base = None
for jump in (Fr(1), Fr(6, 5), Fr(4, 5)):
    m = build(jump=jump)
    r = to_switch(m, trader=100 * D)
    tre = m.treasury
    out = m.take_out("trader")
    note = {Fr(1): "loses to the 2% fee and the curve's slope", Fr(6, 5): "gains; the extra reserve came out of the treasury (team side)",
            Fr(4, 5): "loses more; the treasury got the difference"}[jump]
    print("%-6s %12s %14s %14s %s" % (jump, usd(100 * D), usd(out.dollars), usd(tre), note))
    m.assert_conserved()

print("\n--- jump DOWN then wind-down: a sniper buys $100 right after a curve that starts 20% under value, then everyone takes out at value")
m = build(jump=Fr(4, 5), fee=0, notice=1)
to_switch(m)
r = m.join("sniper", 100 * D)
price_in = r.price_before
m.wind_down()
out = m.take_out("sniper")
print("curve price paid %s per Share vs value %s per Share; sniper put in %s and took out %s" %
      (share_usd(price_in), share_usd(m.value_per_wei()), usd(100 * D), usd(out.dollars)))

print("\n=== 3. A BANK RUN: three backers of $1,000 each (2% fee), the switch happens, then all three take out everything, biggest first")
print("(the same run in Phase 1 without any switch is the first row: everyone gets the pot's value, in whatever order)")
print("%-22s %10s %10s %10s %12s %12s" % ("setting", "1st gets", "2nd gets", "3rd gets", "treasury", "of 2,940 paid-in"))
m = rc.Machine(rc.Params(allowance_ppm=0, treasury_spend_ppm=0), trigger=rc.Never())
for i in range(3):
    m.join("holder%d" % (i + 1), 1000 * D)
pot = m.pot
res = [m.take_out("holder%d" % (i + 1)).dollars for i in range(3)]
print("%-22s %10s %10s %10s %12s %12s" % ("pot, no switch", usd(res[0]), usd(res[1]), usd(res[2]), usd(m.pot), usd(sum(res))))
for kw in KINDS:
    m = build(holders=(1000, 1000, 1000), **kw)
    to_switch(m)
    res = [m.take_out("holder%d" % (i + 1)).dollars for i in range(3)]
    print("%-22s %10s %10s %10s %12s %12s" % (label(kw), usd(res[0]), usd(res[1]), usd(res[2]), usd(m.treasury), usd(sum(res))))
    m.assert_conserved()

print("\n=== 4. THE GUARD: a team that hoards. bancor w=1/2, entry tribute 80% of every buy to the treasury, team spends nothing; automatic guard (G2): wind down after the price has been under value 5 days in a row")
g = rc.Guard("G2", days=5, price_source="curve")
m = build(f=Fr(4, 5), guard=g, fee=0, holders=(1000, 1000))
to_switch(m)
print("at the switch: price %s, value %s per Share, reserve %s, treasury %s" % (share_usd(m.curve_price()), share_usd(m.value_per_wei()), usd(m.reserve), usd(m.treasury)))
for _ in range(40):
    m.join("buyer", 400 * D)
print("after 40 buys of $400: price %s, value %s per Share, reserve %s, treasury %s" % (share_usd(m.curve_price()), share_usd(m.value_per_wei()), usd(m.reserve), usd(m.treasury)))
d0 = m.today
while m.phase != "wound":
    m.advance_day()
print("wound down on day %d (%d days after the buys); pool shared pro rata %s over %s Shares" % (m.today, m.today - d0, usd(m.reserve), Decimal(m.supply) / 10 ** 18))
out = m.exit_all()
print("each holder's cash vs value: " + ", ".join("%s %s (paid in %s)" % (a, usd(c), usd(pi)) for a, n, c, pi, fair in out))
m.assert_conserved()
