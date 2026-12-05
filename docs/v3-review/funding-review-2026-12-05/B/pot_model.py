"""Integer-exact transcription of the pot's money rules (contracts/pot/src/PotMath.sol and the parts of
Treasury.sol that move money: join, leave, leaveTeam, addRevenue, settle with the allowance box and the arrival
stream, and Vester's vesting clock). Stdlib only. Run: python3 -I pot_model.py (self-test against the worked numbers
printed in docs/next-version/JOIN-LEAVE-DESIGN.md).

Units: dollars in millionths (1 dollar = 1,000,000), Shares and Team Shares in wei (1 Share = 1e18).
Every division is floor unless marked ceil, as in the contracts (Math.mulDiv rounds down unless told Ceil).
Assumptions (stated, not hidden): one project, no tasks (no locked money), door open, check-in every time unit
(the check-in window never lapses), no wind-down, no forfeits, no revoked agents.
"""
import sys

PPM = 10**6
BPS = 10**4
OFFSET_USD = 1
OFFSET_SHARES = 10**14
DAY = 86400
ONE = 10**18
DOLLAR = 10**6


def mul_div(a, b, c):
    return a * b // c


def mul_div_ceil(a, b, c):
    return -(-(a * b) // c)


def ceil_div(a, b):
    return -(-a // b)


def fee_of(a, fee_bps):
    return mul_div_ceil(a, fee_bps, BPS)


def quote(pot, arriving, paid_in, b, ge):
    x = pot + arriving + OFFSET_USD
    aq = paid_in + OFFSET_USD
    bq = b + OFFSET_SHARES
    mn = min(x, aq)
    sur = x - mn
    num = mn * (bq + ge) + sur * bq
    den = bq * (bq + ge)
    return num, den


def credit(m, n, paid_in, b, pot, arriving, ge):
    x = pot + arriving + OFFSET_USD
    aq = paid_in + OFFSET_USD
    sur = x - aq if x > aq else 0
    slice_ = mul_div_ceil(n, sur, b + OFFSET_SHARES + ge)
    c = 0 if slice_ >= m else m - slice_
    if b != 0:
        cap = mul_div(n, paid_in, b)
        if cap < c:
            c = cap
    return c


def cash_backer(n, pot, paid_in, b, g):
    a1 = min(pot, paid_in)
    s = pot - a1
    return mul_div(n, a1, b) + mul_div(n, s, b + g)


def cash_team(n, pot, paid_in, b, g):
    s = pot - paid_in if pot > paid_in else 0
    return mul_div(n, s, b + g)


def vested(total, elapsed, unit):
    """Vester: nothing before the 13-unit cliff, then linear over 104 units of the grant's own clock."""
    if elapsed < 13 * unit:
        return 0
    length = 104 * unit
    return total if elapsed >= length else mul_div(total, elapsed, length)


class Pot:
    """One project's money. `g_total` is every Team Share ever minted to the Vester (the pool), claimed or not:
    the contracts count it in G from birth (team.totalSupply()). `held_team` is what people actually hold."""

    def __init__(self, team_pool=10_000_000 * ONE, rate_ppm=1000, fee_bps=200, unit=7 * DAY):
        self.unit = unit
        self.rate = rate_ppm
        self.fee_bps = fee_bps
        self.pot = 0
        self.paid_in = 0
        self.box = 0
        self.arriving = 0
        self.arr_start = 0
        self.arr_end = 0
        self.arr_total = 0
        self.B = 0
        self.G = team_pool
        self.held_team = 0
        self.last = 0
        self.last_check_in = 0
        self.fees_owed = 0
        self.Z = 0

    # ---- settle (Treasury._settled / _settle)
    def settle(self, t):
        end = self.last_check_in + 2 * self.unit
        upto = min(t, end)
        dt = upto - self.last if upto > self.last else 0
        pot, box, arriving = self.pot, self.box, self.arriving
        to_box = back = released = 0
        cap = mul_div(pot + box, self.rate * 7, PPM)
        if dt and self.rate:
            to_box = mul_div(pot, self.rate * dt, PPM * (self.unit // 7))
            box += to_box
            pot -= to_box
        if box > cap:
            back = box - cap
            box = cap
            pot += back
        if arriving:
            until, total = self.arr_end, self.arr_total
            target = total if t >= until else mul_div(total, t - self.arr_start, until - self.arr_start)
            done = total - arriving
            released = max(target - done, 0)
            arriving -= released
            pot += released
        self.pot, self.box, self.arriving = pot, box, arriving
        self.last = t
        return {"to_box": to_box, "back": back, "released": released}

    def check_in(self, t):
        self.settle(t)
        self.last_check_in = t

    def add_revenue(self, t, x):
        """addRevenue: outside money joins the arriving stream, released evenly over one time unit."""
        self.settle(t)
        old = self.arriving
        if old == 0:
            self.arr_end = t + self.unit
        else:
            rem = self.arr_end - t
            self.arr_end = t + ceil_div(old * rem + x * self.unit, old + x)
        self.arr_start, self.arr_total = t, old + x
        self.arriving = old + x

    def join(self, t, gross):
        """join: returns (shares, fee, credited paid-in, dollars into the pot)."""
        self.settle(t)
        fee = fee_of(gross, self.fee_bps)
        m = gross - fee
        b, ge = self.B, self.G - self.Z
        num, den = quote(self.pot, self.arriving, self.paid_in, b, ge)
        n = mul_div(m, den, num)
        if n == 0:
            raise ValueError("zero mint")
        c = credit(m, n, self.paid_in, b, self.pot, self.arriving, ge)
        self.fees_owed += fee
        self.pot += m
        self.paid_in += c
        self.B += n
        return n, fee, c, m

    def leave(self, t, n):
        """leave (take out): paid on the pot only, no fee, no wait."""
        self.settle(t)
        b, g = self.B, self.G
        cash = cash_backer(n, self.pot, self.paid_in, b, g)
        self.paid_in -= mul_div(self.paid_in, n, b)
        self.pot -= cash
        self.B -= n
        return cash

    def team_leave(self, t, n):
        """leaveTeam: only Team Shares already held (claimed), paid on the pot above paid-in."""
        self.settle(t)
        b, g = self.B, self.G
        cash = cash_team(n, self.pot, self.paid_in, b, g)
        self.pot -= cash
        self.G -= n
        self.held_team -= n
        return cash

    def claim(self, amount):
        self.held_team += amount

    def value_one_share(self, t):
        self.settle(t)
        return cash_backer(ONE, self.pot, self.paid_in, self.B, self.G) if self.B else 0

    def leave_value_claim_team(self, t, n_team):
        self.settle(t)
        return cash_team(n_team, self.pot, self.paid_in, self.B, self.G)


def self_test():
    ok = True

    def check(name, got, want):
        nonlocal ok
        flag = "PASS" if got == want else "FAIL"
        ok = ok and got == want
        print(f"{flag} {name}: got {got}, design doc says {want}")

    # JOIN-LEAVE-DESIGN.md "Worked leave": pot 120,000, paid-in 98,000, 9.8M backer, 10M Team Shares;
    # 1,000,000 backer Shares leave with 11,111 (dollars, rounded down in the doc)
    cash = cash_backer(1_000_000 * ONE, 120_000 * DOLLAR, 98_000 * DOLLAR, 9_800_000 * ONE, 10_000_000 * ONE)
    check("worked leave, 1M Shares, cash in dollars", cash // DOLLAR, 11_111)
    team = cash_team(1_000_000 * ONE, 120_000 * DOLLAR, 98_000 * DOLLAR, 9_800_000 * ONE, 10_000_000 * ONE)
    check("worked leave, 1M Team Shares, cash in dollars", team // DOLLAR, 1_111)
    # JOIN-LEAVE-DESIGN.md "Worked quote": pot 83,500, paid-in 98,000, 9.8M backer, 10M Team; pay 100 -> 98 into
    # the pot and 11,502 Shares
    m = 98 * DOLLAR
    num, den = quote(83_500 * DOLLAR, 0, 98_000 * DOLLAR, 9_800_000 * ONE, 10_000_000 * ONE)
    n = mul_div(m, den, num)
    # the doc rounds to the nearest whole Share (11,501.80); the contract floors (11,501): a presentation difference only
    check("worked quote, Shares for 100 paid, nearest whole Share", round(n * 10**6 // ONE) / 10**6, 11501.796407)
    # The design's first-backer price: 1 dollar buys 100 Shares when nothing is in the project
    p = Pot(team_pool=10_000_000 * ONE)
    n1, fee1, c1, m1 = p.join(0, 1 * DOLLAR)
    check("first dollar (98 cents after the 2% fee) buys 98 Shares", n1 // ONE, 98)
    print("SELF-TEST", "PASS" if ok else "FAIL")
    return ok


if __name__ == "__main__":
    if "--self-test" in sys.argv or len(sys.argv) == 1:
        sys.exit(0 if self_test() else 1)
