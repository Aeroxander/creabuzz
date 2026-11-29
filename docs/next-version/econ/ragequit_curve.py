"""Ragequit-to-curve: an exact, deterministic, day-stepped model of a project's pot that starts as "take out at pot value"
(Phase 1) and, by a rule, becomes "buy and sell through a bonding curve" (Phase 2), with a market-price guard that lets
backers wind the project down when the market price sits under what the project holds per Share.

Run anything that imports this with `python3 -I` and put this folder on `sys.path` first (see the tests for the 2 lines).
Standard library only. No floats anywhere in the ledger.

PLAIN WORDS. Shares = what a backer holds. The pot = the money backers can take out in Phase 1. The reserve = the part of the
money the curve pays sellers from in Phase 2. The treasury = the part the team can spend (through a daily allowance).
"Taking out" = burning your own Shares for your slice. A "tribute" = a share of a payment that goes to the treasury instead of
the reserve. "Value per Share" = what the project holds for each Share ((reserve + treasury) / Shares in Phase 2).

UNITS. Dollars are whole millionths (1 dollar = 10**6 units, "micro"). Shares are whole wei (1 Share = 10**18). Every ledger
number is a Python int. Prices are `Fraction`s in micro-dollars per wei; `usd_per_share(p)` turns one into dollars per Share.

ROUNDING (the contract's rule, kept): every division that pays someone rounds DOWN, the platform fee rounds UP, a mint that
rounds to zero Shares is refused, a take-out that would pay zero is refused. Dust therefore stays with whoever stays.

THE LEDGER. `Machine.ledger()` returns the totals and `Machine.assert_conserved()` checks, after any operation:
    dollars_in == dollars_out + pot + reserve + treasury + fees + spent
(and the Shares: sum of balances == supply).

PHASES.  open    Phase 1: join and take-out at pot value, exactly the contract's formula (with its quote offset).
         notice  a switch was triggered; Phase 1 still works for everyone ("last call") until the notice ends.
         curve   Phase 2: join = buy on the curve, take-out = sell on the curve.
         wound   a wind-down happened: everyone takes out a pro-rata slice of reserve + treasury; buying is closed.

WHAT IS DROPPED relative to contracts/pot/model/pot_ext.py (PotProj), stated so nobody trusts it too far:
  * Team Shares, vesting, forfeits and the burn queue (G = 0). With G = 0 the contract's price is exactly (pot + 1 unit) /
    (Shares + 1e14 wei) and its cash is n x pot / Shares (two floors instead of one: at most 1 unit apart per take-out).
  * Paid-in (A) and the two-tier cash rule (paid-in first, surplus shared with Team Shares): with G = 0 it changes nothing.
  * The allowance box (a slice of the pot moves to a box, capped at 7 days, and the runner draws it): here the daily slice goes
    straight to `spent`. So "spent" is what the team can reach; the box's 7-day cap and the draw step are not modelled.
  * Tasks, locked money, exit notes (a taken task sets money aside; a leaver gets a note for it).
  * Check-in rules (the door shuts after 2 time units without a check-in; wind-down after 26). The wind-down here comes only from
    the guard (Phase 2) or from `wind_down()` called by the script.
  * Outside money (revenue) arrives AT ONCE (`revenue_in`), not as a 7-day stream, so the join-around-a-payment trick the real
    contract blocks is open here.
  * The first-join case with money already in the pot is priced by the same offset formula (as the contract does).
  * Time is in whole days (the contract uses seconds and a 7-day unit).
"""
from collections import Counter
from dataclasses import dataclass, field
from decimal import Decimal, localcontext
from fractions import Fraction
import copy
import math

Fr = Fraction
MICRO = 10 ** 6
WEI = 10 ** 18
BPS = 10 ** 4
PPM = 10 ** 6
SHARE_PER_WEI = Fr(WEI, MICRO)          # micro/wei  ->  dollars/Share is x 1e12
OFFSET_USD = 1                           # the quote offset: one dollar UNIT, in the Phase 1 price only
OFFSET_SHARES = 10 ** 14                 # and 1e14 wei of virtual Shares


# --------------------------------------------------------------------------------------------- integer helpers
def ceil_div(a, b):
    """ceil(a / b) for ints, b > 0."""
    return -((-a) // b)


def iroot_floor(n, k):
    """Largest r with r**k <= n (n >= 0, k >= 1), exact."""
    if n < 0 or k < 1:
        raise ValueError("iroot_floor domain")
    if k == 1 or n < 2:
        return n
    x = 1 << ((n.bit_length() + k - 1) // k)
    while True:
        y = ((k - 1) * x + n // x ** (k - 1)) // k
        if y >= x:
            return x
        x = y


def iroot_ceil(n, k):
    """Smallest r with r**k >= n, exact."""
    r = iroot_floor(n, k)
    return r if r ** k == n else r + 1


def usd_per_share(p):
    """A price in micro per wei -> dollars per Share (Fraction)."""
    return Fr(p) * WEI / MICRO


def micro_per_wei(usd):
    """Dollars per Share (int/Fraction/str) -> micro per wei."""
    return Fr(usd) * MICRO / WEI


# --------------------------------------------------------------------------------------------- parameters
class Refused(Exception):
    """Raised only by `Machine.must(...)`; ordinary operations return a falsy `Result` and count the refusal."""


@dataclass
class Limits:
    """What the platform lets a founder set (R1: 'any amount of time', bounded by platform min/max)."""
    min_window_days: int = 7
    max_window_days: int = 3650
    min_notice_days: int = 0
    max_notice_days: int = 90


@dataclass
class Params:
    """Every setting of one project. Fractions may be given as int, str ('1/2') or Fraction.

    Phase 1
      fee_bps          platform fee on every payment in, ten-thousandths (200 = 2%), rounded UP.
      allowance_ppm    the daily allowance: this many millionths of the pot go to `spent` each day (1000 = 0.10% a day).
      notice_days      days between a trigger and the curve going live; Phase 1 take-outs keep working ("last call").
      join_in_notice   whether joining (backing) is still open during the notice.
    Phase 2 curve
      curve            'bancor' (price = reserve / (w x supply)) or 'linear' (price = p0 + k x supply).
      w                Bancor reserve ratio, in (0, 1], denominator at most 16. w = 1 is exactly pot pricing.
      phi              linear slope: price at the switch supply is v0 and the price at zero supply is v0 x (1 - phi);
                       0 <= phi < 1. phi = 0 is the flat curve (same as w = 1); phi -> 1 approaches Bancor w = 1/2.
      entry_tribute    f: share of every buy (after the platform fee) that goes to the treasury, not the reserve.
      exit_tribute     e: share of every sell's proceeds that stays behind in the treasury.
      treasury_spend_ppm   the team's daily allowance on the treasury (millionths of the balance a day).
      treasury_spend_fixed a fixed extra spend per day (units), 0 = none. Both are capped by the balance.
      jump             1 = continuous switch (curve starts at pot value). Anything else is a DISCONTINUOUS variant for
                       demonstration: the curve starts at jump x pot value per Share.
    """
    fee_bps: int = 200
    allowance_ppm: int = 1000
    notice_days: int = 7
    join_in_notice: bool = True
    curve: str = "bancor"
    w: Fraction = Fr(1, 2)
    phi: Fraction = Fr(1, 2)
    entry_tribute: Fraction = Fr(0)
    exit_tribute: Fraction = Fr(0)
    treasury_spend_ppm: int = 1000
    treasury_spend_fixed: int = 0
    jump: Fraction = Fr(1)

    def __post_init__(self):
        self.w, self.phi = Fr(self.w), Fr(self.phi)
        self.entry_tribute, self.exit_tribute, self.jump = Fr(self.entry_tribute), Fr(self.exit_tribute), Fr(self.jump)
        if self.curve not in ("bancor", "linear"):
            raise ValueError("curve must be 'bancor' or 'linear'")
        if not (0 < self.w <= 1) or self.w.denominator > 16:
            raise ValueError("w must be in (0, 1] with denominator at most 16")
        if not (0 <= self.phi < 1):
            raise ValueError("phi must be in [0, 1)")
        if not (0 <= self.entry_tribute < 1 and 0 <= self.exit_tribute < 1):
            raise ValueError("tributes must be in [0, 1)")
        if not (0 <= self.fee_bps < BPS):
            raise ValueError("fee_bps")
        if not (0 <= self.allowance_ppm <= PPM and 0 <= self.treasury_spend_ppm <= PPM and self.treasury_spend_fixed >= 0):
            raise ValueError("spend rates")
        if self.jump <= 0 or self.notice_days < 0:
            raise ValueError("jump / notice_days")


@dataclass
class Result:
    """What one operation did. Falsy when refused (reason says why)."""
    ok: bool
    op: str
    acct: str
    reason: str = ""
    dollars: int = 0        # buy: gross paid in;  sell: cash received
    shares: int = 0         # buy: Shares minted;  sell: Shares burned
    fee: int = 0
    tribute: int = 0
    fair: Fraction = Fr(0)  # sell: what those Shares are worth at the project's value per Share (micro), buy: shares x value
    price_before: object = None
    price_after: object = None

    def __bool__(self):
        return self.ok


# --------------------------------------------------------------------------------------------- votes
class VoteProcess:
    """One backers' vote (R3 the switch vote, G1 the wind-down vote). One proposal at a time.

    quorum        share of backer Shares (of the reference supply) that must vote.
    threshold     yes must be MORE than this share of the votes cast.
    period_days   how long voting stays open (closes at the end of the last day).
    min_age_days  a proposal may only be raised once the project is this many days old.
    cooldown_days after a failed proposal, wait this long before the next.
    proposer_min  the proposer must hold at least this share of the supply.
    weight_basis  'live_cast'     weight = Shares held when casting (can vote, then sell: vote-and-dump works);
                  'snapshot'      weight = Shares held at the proposal (buying later gives nothing, selling later keeps it);
                  'snapshot_held' weight = the smaller of the proposal-day balance and the balance when the vote closes.
    """
    BASES = ("live_cast", "snapshot", "snapshot_held")

    def __init__(self, quorum=Fr(1, 10), threshold=Fr(1, 2), period_days=7, min_age_days=0, cooldown_days=7,
                 proposer_min=Fr(1, 100), weight_basis="snapshot_held"):
        if weight_basis not in self.BASES:
            raise ValueError("weight_basis")
        self.quorum, self.threshold = Fr(quorum), Fr(threshold)
        self.period_days, self.min_age_days, self.cooldown_days = period_days, min_age_days, cooldown_days
        self.proposer_min, self.weight_basis = Fr(proposer_min), weight_basis
        self.open = None            # dict(start, end, snap, supply0, votes{acct: (yes, weight)})
        self.passed = False         # sticky until `consume`
        self.passed_day = None
        self.last_failed_day = None
        self.record = []            # (day, 'passed'|'failed', yes, no, turnout_weight)

    def _refuse(self, m, op, acct, why):
        m.refused[why] += 1
        return Result(False, op, acct, why)

    def propose(self, m, name, acct):
        if self.open is not None:
            return self._refuse(m, "propose", acct, "vote_open")
        if self.passed:
            return self._refuse(m, "propose", acct, "already_passed")
        if m.today < self.min_age_days:
            return self._refuse(m, "propose", acct, "too_young")
        if self.last_failed_day is not None and m.today < self.last_failed_day + self.cooldown_days:
            return self._refuse(m, "propose", acct, "cooldown")
        if name == "switch" and m.phase != "open":
            return self._refuse(m, "propose", acct, "wrong_phase")
        if name == "winddown" and not (m.phase == "curve" and m.guard is not None and m.guard.mode == "G1" and m.guard_eligible()):
            return self._refuse(m, "propose", acct, "not_eligible")
        bal = m.bal.get(acct, 0)
        if m.supply == 0 or bal == 0 or Fr(bal, m.supply) < self.proposer_min:
            return self._refuse(m, "propose", acct, "proposer_too_small")
        self.open = dict(start=m.today, end=m.today + self.period_days - 1, snap=dict(m.bal), supply0=m.supply, votes={})
        return Result(True, "propose", acct)

    def cast(self, m, acct, yes):
        o = self.open
        if o is None or m.today > o["end"]:
            return self._refuse(m, "vote", acct, "no_vote_open")
        w = m.bal.get(acct, 0) if self.weight_basis == "live_cast" else o["snap"].get(acct, 0)
        if w == 0:
            return self._refuse(m, "vote", acct, "no_weight")
        o["votes"][acct] = (bool(yes), w)
        return Result(True, "vote", acct, shares=w)

    def _weights(self, m):
        o = self.open
        yes = no = 0
        for acct, (y, w) in o["votes"].items():
            if self.weight_basis == "snapshot_held":
                w = min(w, m.bal.get(acct, 0))
            if y:
                yes += w
            else:
                no += w
        ref = m.supply if self.weight_basis == "live_cast" else o["supply0"]
        return yes, no, ref

    def tally(self, m):
        yes, no, ref = self._weights(m)
        cast = yes + no
        return cast > 0 and ref > 0 and Fr(cast, ref) >= self.quorum and Fr(yes, cast) > self.threshold

    def tick(self, m, name):
        """End of day: close the vote if its last day has passed."""
        o = self.open
        if o is None or m.today < o["end"]:
            return
        yes, no, ref = self._weights(m)
        ok = self.tally(m)
        if ok and name == "winddown" and m.guard is not None and m.guard.recheck == "below" and m.below_streak < 1:
            ok = False
        self.record.append((m.today, "passed" if ok else "failed", yes, no, yes + no))
        self.open = None
        if ok:
            self.passed, self.passed_day = True, m.today
        else:
            self.last_failed_day = m.today

    def consume(self):
        was, self.passed = self.passed, False
        return was


# --------------------------------------------------------------------------------------------- switch rules (R1-R5)
class Rule:
    """A switch rule. `evaluate(m)` is called once at the end of every day while the project is in Phase 1 with no notice
    running; True starts the notice. Rules compose with AnyOf / AllOf / Latch. `leaves()` lists the primitive rules."""
    name = "rule"

    def evaluate(self, m):
        raise NotImplementedError

    def true_leaves(self, m):
        return [self.name] if self.evaluate_quiet(m) else []

    def evaluate_quiet(self, m):
        return self.evaluate(m)

    def leaves(self):
        return [self]


class Never(Rule):
    name = "never"

    def evaluate(self, m):
        return False


class TimeWindow(Rule):
    """R1. The founder sets any window length at launch (bounded by the platform's min and max). Phase 1 lasts that many days,
    then the notice starts: days 0..window_days-1 are the window, the trigger fires at the end of day window_days-1."""
    name = "window"

    def __init__(self, window_days):
        self.window_days = int(window_days)

    def evaluate(self, m):
        return m.today + 1 >= self.window_days


class RaisedAndHeld(Rule):
    """R2. Total raised >= `threshold` (units) and held for `hold_days` days.
    basis 'cumulative': every unit that ever reached the pot from a join (after the platform fee), never reduced by a take-out
                        (the owner's definition: NOT the current balance). Held = the threshold was met at the end of each of
                        the last `hold_days` days (so it trivially stays met once crossed).
    basis 'balance'   : the pot itself >= threshold at the end of each of the last `hold_days` days (a dip resets the count).
    cap_days          optional: fire anyway when the project reaches this age (the window's length as a cap)."""
    name = "raised"

    def __init__(self, threshold, hold_days=7, basis="cumulative", cap_days=None):
        if basis not in ("cumulative", "balance"):
            raise ValueError("basis")
        self.threshold, self.hold_days, self.basis, self.cap_days = int(threshold), int(hold_days), basis, cap_days

    def evaluate(self, m):
        if self.cap_days is not None and m.today + 1 >= self.cap_days:
            return True
        key = "cum_in" if self.basis == "cumulative" else "value"
        h = m.history
        need = max(1, self.hold_days)
        if len(h) < need:
            return False
        return all(r[key] >= self.threshold for r in h[-need:])


class VoteRule(Rule):
    """R3. True once the machine's 'switch' vote passed (sticky until the notice starts)."""
    name = "vote"

    def __init__(self, vote="switch"):
        self.vote = vote

    def evaluate(self, m):
        return m.votes[self.vote].passed


class StableInflow(Rule):
    """R4 signal: value per Share is stable or rising (not below (1 - tol) of `days` days ago) AND net inflow (joins minus
    take-outs) over those days is positive."""
    name = "stable_inflow"

    def __init__(self, days=14, tol=Fr(0)):
        self.days, self.tol = int(days), Fr(tol)

    def evaluate(self, m):
        h = m.history
        if len(h) < self.days + 1:
            return False
        a, b = h[-self.days - 1]["pvps"], h[-1]["pvps"]
        if a is None or b is None:
            return False
        net = sum(r["inflow"] - r["outflow"] for r in h[-self.days:])
        return b >= a * (1 - self.tol) and net > 0


class BackerCount(Rule):
    """R4 signal: at least `k` distinct backers, each holding at least `min_usd` dollars of value and for at least `hold_days`."""
    name = "backers"

    def __init__(self, k=100, min_usd=0, hold_days=0):
        self.k, self.min_usd, self.hold_days = int(k), Fr(min_usd), int(hold_days)

    def evaluate(self, m):
        if m.supply == 0:
            return False
        v = m.value_per_wei()
        floor_wei = self.min_usd * MICRO / v if v > 0 else None
        n = 0
        for a, b in m.bal.items():
            if b > 0 and m.today - m.since.get(a, m.today) >= self.hold_days and (floor_wei is None or b >= floor_wei):
                n += 1
        return n >= self.k


class Runway(Rule):
    """R4 signal: the pot covers at least `days` days at the team's observed spend (average of the last `window` days).
    No spend at all counts as unlimited runway (so a team that spends nothing meets it: a design question)."""
    name = "runway"

    def __init__(self, days=365, window=30):
        self.days, self.window = int(days), int(window)

    def evaluate(self, m):
        h = m.history
        if len(h) < self.window:
            return False
        spend = sum(r["spend"] for r in h[-self.window:])
        if spend == 0:
            return True
        return h[-1]["value"] * self.window >= self.days * spend


class MarketPremium(Rule):
    """R4 signal: an outside market price exists and has been at least (1 + premium) x value per Share at the end of each of
    the last `days` days."""
    name = "premium"

    def __init__(self, premium=Fr(1, 10), days=7):
        self.premium, self.days = Fr(premium), int(days)

    def evaluate(self, m):
        h = m.history
        if len(h) < self.days:
            return False
        for r in h[-self.days:]:
            if r["market"] is None or r["pvps"] is None or r["market"] < r["pvps"] * (1 + self.premium):
                return False
        return True


class AnyOf(Rule):
    """R5: true when any child is. `AnyOf(window, vote)` is a vote that can only bring the switch forward, never delay it."""
    name = "any"

    def __init__(self, *children):
        self.children = list(children)

    def evaluate(self, m):
        res = [c.evaluate(m) for c in self.children]   # evaluate all (Latch children keep state)
        return any(res)

    def true_leaves(self, m):
        return [n for c in self.children for n in c.true_leaves(m)]

    def evaluate_quiet(self, m):
        return any(c.evaluate_quiet(m) for c in self.children)

    def leaves(self):
        return [x for c in self.children for x in c.leaves()]


class AllOf(AnyOf):
    """R5: true when every child is, e.g. AllOf(window, AnyOf(vote, auto))."""
    name = "all"

    def evaluate(self, m):
        res = [c.evaluate(m) for c in self.children]
        return all(res)

    def evaluate_quiet(self, m):
        return all(c.evaluate_quiet(m) for c in self.children)

    def true_leaves(self, m):
        return super().true_leaves(m) if self.evaluate_quiet(m) else []


class Latch(Rule):
    """Once the child has been true on any day, stays true (use for a signal that must only have happened once)."""

    def __init__(self, child):
        self.child, self.hit = child, False
        self.name = "latch(" + child.name + ")"

    def evaluate(self, m):
        if not self.hit and self.child.evaluate(m):
            self.hit = True
        return self.hit

    def evaluate_quiet(self, m):
        return self.hit or self.child.evaluate_quiet(m)

    def leaves(self):
        return self.child.leaves()


# --------------------------------------------------------------------------------------------- the guard
class Guard:
    """The wind-down guard (the owner's "MetaDAO idea"). Each day in Phase 2, the market price is compared with the value the project holds per Share
    ((reserve + treasury) / Shares). The price counts as BELOW when price < value x (1 - margin). After `days` days in a row:
      mode 'G2'  automatic: the wind-down starts (after `notice_days` more days, trading continues meanwhile).
      mode 'G1'  backers may propose a wind-down vote (the Machine's 'winddown' VoteProcess); passing starts it the same way.
    price_source 'market' uses the outside market price when the script set one, else the curve's marginal price;
                 'curve' always uses the curve's marginal price.
    recheck 'below' (G1): the vote also fails if the price is not below value when it closes. 'none': no recheck."""

    def __init__(self, mode="G2", days=14, margin=Fr(0), notice_days=0, price_source="market", recheck="below"):
        if mode not in ("G1", "G2"):
            raise ValueError("mode")
        self.mode, self.days, self.margin = mode, int(days), Fr(margin)
        self.notice_days, self.price_source, self.recheck = int(notice_days), price_source, recheck


# --------------------------------------------------------------------------------------------- the machine
class Machine:
    """One project. See the module docstring for phases and units."""

    def __init__(self, params=None, trigger=None, guard=None, votes=None, limits=None):
        self.p = params or Params()
        self.limits = limits or Limits()
        self.trigger = copy.deepcopy(trigger) if trigger is not None else Never()
        self.guard = copy.deepcopy(guard)
        self.votes = copy.deepcopy(votes) if votes else {}
        if guard is not None and guard.mode == "G1" and "winddown" not in self.votes:
            self.votes["winddown"] = VoteProcess()
        if any(isinstance(x, VoteRule) for x in self.trigger.leaves()) and "switch" not in self.votes:
            self.votes["switch"] = VoteProcess()
        self._validate_limits()
        # ledger
        self.dollars_in = self.dollars_out = 0
        self.pot = self.reserve = self.treasury = self.fees = self.spent = 0
        self.supply = 0
        self.bal, self.cash_in, self.cash_out, self.since = {}, {}, {}, {}
        self.outside_cash = {}              # off-project dollars of the outside market (Fractions), not in the ledger
        # clock and phase
        self.today = 0
        self.phase = "open"
        self.switch_at = None
        self.switch_day = None
        self.switch_info = None
        self.deferred_days = 0
        self.winddown_at = None
        self.wound_day = None
        self.fired_by = []
        # curve state
        self.pw, self.qw = self.p.w.numerator, self.p.w.denominator
        self.p0 = self.k = Fr(0)
        self.restart_price = Fr(0)
        # flows and history
        self.cum_in = 0
        self.day_in = self.day_out = self.day_spend = 0
        self.history = []
        self.market = None                  # outside market price, micro per wei, or None
        self.below_streak = 0
        self.refused = Counter()
        self.events = []
        self._k_seen = None
        self.slipped = 0                    # take-outs paid less than the value per Share at that moment
        self.slip_total = Fr(0)             # how much less, in total (units)

    # ------------------------------------------------------------------ setup helpers
    def _validate_limits(self):
        L = self.limits
        for leaf in self.trigger.leaves():
            days = leaf.window_days if isinstance(leaf, TimeWindow) else getattr(leaf, "cap_days", None)
            if days is not None and not (L.min_window_days <= days <= L.max_window_days):
                raise ValueError("window %d days outside the platform's %d..%d" % (days, L.min_window_days, L.max_window_days))
        if not (L.min_notice_days <= self.p.notice_days <= L.max_notice_days):
            raise ValueError("notice outside the platform's bounds")

    def fork(self):
        """An independent deep copy (for before/after comparisons)."""
        return copy.deepcopy(self)

    def must(self, result):
        """Raise Refused if the result is a refusal."""
        if not result:
            raise Refused(result.reason)
        return result

    def log(self, kind, **info):
        if len(self.events) < 5000:
            self.events.append((self.today, kind, info))

    # ------------------------------------------------------------------ reads
    def ledger(self):
        """The totals. Conservation: dollars_in == dollars_out + pot + reserve + treasury + fees + spent."""
        return dict(dollars_in=self.dollars_in, dollars_out=self.dollars_out, pot=self.pot, reserve=self.reserve,
                    treasury=self.treasury, fees=self.fees, spent=self.spent, supply=self.supply)

    def conservation_error(self):
        """dollars_in - (everything accounted for). Zero when sound."""
        return self.dollars_in - (self.dollars_out + self.pot + self.reserve + self.treasury + self.fees + self.spent)

    def curve_invariant_ok(self):
        """The curve's own guard: rounding may only ever move money TO the reserve, never out of it.
        Bancor: reserve^p / supply^q (w = p/q) never goes down between two calls of this function.
        Linear: the reserve is at least the integral of the price from zero supply to the supply.
        Returns False when broken. Outside Phase 2 (or with no Shares) there is nothing to check."""
        if self.phase != "curve" or self.supply == 0:
            self._k_seen = None
            return True
        if self.p.curve == "bancor":
            k = Fr(self.reserve ** self.pw, self.supply ** self.qw)
            ok = self._k_seen is None or k >= self._k_seen
            self._k_seen = k
            return ok
        if self.switch_info.get("capped"):
            return True
        S = self.supply
        return self.reserve >= self.p0 * S + self.k * S * S / 2

    def assert_conserved(self):
        assert self.curve_invariant_ok(), "the curve's reserve rule was broken (money left the reserve by rounding)"
        assert self.conservation_error() == 0, "dollars not conserved: %s" % self.ledger()
        assert sum(self.bal.values()) == self.supply, "Shares not conserved"
        assert min([self.pot, self.reserve, self.treasury, self.fees, self.spent, self.supply] + list(self.bal.values())) >= 0
        assert all(v > 0 for v in self.bal.values())

    def pot_price(self):
        """Phase 1 price of a Share for a joiner, micro per wei: (pot + 1) / (Shares + 1e14)."""
        return Fr(self.pot + OFFSET_USD, self.supply + OFFSET_SHARES)

    def curve_price(self):
        """The curve's marginal price (micro per wei). None before the curve exists or while wound."""
        if self.phase not in ("curve",):
            return None
        if self.supply == 0:
            return self.restart_price if self.p.curve == "bancor" else self.p0
        if self.p.curve == "bancor":
            return Fr(self.reserve * self.qw, self.pw * self.supply)
        return self.p0 + self.k * self.supply

    def price(self):
        """The marginal price of the next Share a buyer gets (micro per wei)."""
        if self.phase in ("open", "notice"):
            return self.pot_price()
        return self.curve_price()

    def value_per_wei(self):
        """What the project holds for each Share, micro per wei (0 with no Shares).
        Phase 1: pot / Shares. Phase 2: (reserve + treasury) / Shares. Wound: reserve / Shares."""
        if self.supply == 0:
            return Fr(0)
        if self.phase in ("open", "notice"):
            return Fr(self.pot, self.supply)
        if self.phase == "curve":
            return Fr(self.reserve + self.treasury, self.supply)
        return Fr(self.reserve, self.supply)

    def value_per_share_usd(self):
        """value_per_wei in dollars per Share."""
        return usd_per_share(self.value_per_wei())

    def backers(self):
        return sum(1 for b in self.bal.values() if b > 0)

    def holdings_value(self, acct):
        """What `acct`'s Shares are worth at the project's value per Share (micro, Fraction)."""
        return self.bal.get(acct, 0) * self.value_per_wei()

    def team_reach(self):
        """What the team has taken so far and what still sits in the treasury (units)."""
        return dict(spent=self.spent, treasury=self.treasury)

    def exit_all(self, order=None):
        """What each holder would get if everyone took out everything now, one after another (default order: biggest holder
        first), on a copy: this machine is not changed. Returns a list of (account, shares, cash, paid_in_so_far, fair).
        The last entry shows the last backer to leave; `cash / fair` is the payout fraction (the floor is the smallest)."""
        f = self.fork()
        names = order if order is not None else sorted(f.bal, key=lambda a: -f.bal[a])
        out = []
        for a in names:
            n = f.bal.get(a, 0)
            if n == 0:
                continue
            fair = n * f.value_per_wei()
            r = f.take_out(a, n)
            out.append((a, n, r.dollars if r else 0, f.cash_in.get(a, 0), fair))
        return out

    def guard_eligible(self):
        return self.guard is not None and self.phase == "curve" and self.below_streak >= self.guard.days

    # ------------------------------------------------------------------ the curve (pure functions of the state)
    def _bancor_buy_shares(self, d_reserve):
        S, R, p, q = self.supply, self.reserve, self.pw, self.qw
        if S == 0 or R == 0:
            # restart from nothing: the first buyer's marginal price is the restart price
            return int(Fr(d_reserve * q) / (p * self.restart_price)) if self.restart_price > 0 else 0
        r2 = R + d_reserve
        return iroot_floor((S ** q * r2 ** p) // (R ** p), q) - S

    def _bancor_sell_gross(self, n):
        S, R, p, q = self.supply, self.reserve, self.pw, self.qw
        s2 = S - n
        r2 = iroot_ceil(ceil_div(R ** p * s2 ** q, S ** q), p)
        return R - r2

    def _linear_cost(self, n):
        c = self.p0 + self.k * self.supply
        return n * c + self.k * n * n / 2

    def _linear_buy_shares(self, d_reserve):
        if d_reserve <= 0:
            return 0
        c = self.p0 + self.k * self.supply
        if self.k == 0:
            return int(d_reserve / c) if c > 0 else 0
        disc = c * c + 2 * self.k * d_reserve
        with localcontext() as ctx:               # a high-precision estimate only; the exact check below decides
            ctx.prec = 120
            root = (Decimal(disc.numerator) / Decimal(disc.denominator)).sqrt()
            est = Decimal(2 * d_reserve) / (Decimal(c.numerator) / Decimal(c.denominator) + root)
            n = int(est)
        while self._linear_cost(n + 1) <= d_reserve:
            n += 1
        while n > 0 and self._linear_cost(n) > d_reserve:
            n -= 1
        return n

    def _linear_sell_gross(self, n):
        if n == self.supply:
            return self.reserve
        c = self.p0 + self.k * self.supply
        g = int(n * c - self.k * n * n / 2)        # floor (the value is non-negative)
        return min(g, self.reserve)

    # ------------------------------------------------------------------ quotes (the actions run these same functions)
    def quote_buy(self, a):
        """What `join(acct, a)` would do now, without doing it. Returns a dict (ok False + reason when refused)."""
        if self.phase == "wound":
            return dict(ok=False, reason="wound")
        if self.phase == "notice" and not self.p.join_in_notice:
            return dict(ok=False, reason="closed_in_notice")
        if a <= 0:
            return dict(ok=False, reason="zero_amount")
        fee = ceil_div(a * self.p.fee_bps, BPS)
        m = a - fee
        if m <= 0:
            return dict(ok=False, reason="zero_mint")
        if self.phase in ("open", "notice"):
            n = m * (self.supply + OFFSET_SHARES) // (self.pot + OFFSET_USD)
            if n == 0:
                return dict(ok=False, reason="zero_mint")
            after = Fr(self.pot + m + OFFSET_USD, self.supply + n + OFFSET_SHARES)
            return dict(ok=True, a=a, fee=fee, m=m, tribute=0, to_pot=m, to_reserve=0, shares=n, price_after=after)
        f = self.p.entry_tribute
        t = m * f.numerator // f.denominator
        dr = m - t
        n = self._bancor_buy_shares(dr) if self.p.curve == "bancor" else self._linear_buy_shares(dr)
        if n <= 0:
            return dict(ok=False, reason="zero_mint")
        S2, R2 = self.supply + n, self.reserve + dr
        if self.p.curve == "bancor":
            after = Fr(R2 * self.qw, self.pw * S2)
        else:
            after = self.p0 + self.k * S2
        return dict(ok=True, a=a, fee=fee, m=m, tribute=t, to_pot=0, to_reserve=dr, shares=n, price_after=after)

    def quote_sell(self, n):
        """What `take_out(acct, n)` would do now. Returns a dict (ok False + reason when refused). `cash` is the payout."""
        if n <= 0:
            return dict(ok=False, reason="zero_amount")
        if n > self.supply:
            return dict(ok=False, reason="no_supply")
        fair = n * self.value_per_wei()
        if self.phase in ("open", "notice"):
            cash = n * self.pot // self.supply
            if cash == 0:
                return dict(ok=False, reason="nothing_to_pay")
            after = Fr(self.pot - cash + OFFSET_USD, self.supply - n + OFFSET_SHARES)
            return dict(ok=True, cash=cash, tribute=0, gross=cash, fair=fair, from_pot=cash, price_after=after)
        if self.phase == "wound":
            cash = n * self.reserve // self.supply
            if cash == 0:
                return dict(ok=False, reason="nothing_to_pay")
            return dict(ok=True, cash=cash, tribute=0, gross=cash, fair=fair, from_pot=0, price_after=None)
        gross = self._bancor_sell_gross(n) if self.p.curve == "bancor" else self._linear_sell_gross(n)
        e = self.p.exit_tribute
        cash = gross * (e.denominator - e.numerator) // e.denominator
        if cash == 0:
            return dict(ok=False, reason="nothing_to_pay")
        S2, R2 = self.supply - n, self.reserve - gross
        if S2 == 0:
            after = self.restart_price if self.p.curve == "bancor" else self.p0
        elif self.p.curve == "bancor":
            after = Fr(R2 * self.qw, self.pw * S2)
        else:
            after = self.p0 + self.k * S2
        return dict(ok=True, cash=cash, tribute=gross - cash, gross=gross, fair=fair, from_pot=0, price_after=after)

    # ------------------------------------------------------------------ operations
    def _refuse(self, op, acct, why):
        self.refused[why] += 1
        return Result(False, op, acct, why)

    def join(self, acct, a, min_shares=0):
        """Back the project with `a` units (gross, before the platform fee). Phase 1: Shares at pot value. Phase 2: buy on the
        curve. Refused (and counted) when: wound, closed in notice, zero Shares minted, fewer than `min_shares`."""
        q = self.quote_buy(a)
        if not q["ok"]:
            return self._refuse("join", acct, q["reason"])
        if q["shares"] < min_shares:
            return self._refuse("join", acct, "too_few_shares")
        before = self.price()
        self.dollars_in += a
        self.fees += q["fee"]
        self.pot += q["to_pot"]
        self.reserve += q["to_reserve"]
        self.treasury += q["tribute"]
        self.supply += q["shares"]
        if self.bal.get(acct, 0) == 0:
            self.since[acct] = self.today
        self.bal[acct] = self.bal.get(acct, 0) + q["shares"]
        self.cash_in[acct] = self.cash_in.get(acct, 0) + a
        self.cum_in += q["m"]
        self.day_in += q["m"]
        return Result(True, "join", acct, dollars=a, shares=q["shares"], fee=q["fee"], tribute=q["tribute"],
                      fair=q["shares"] * self.value_per_wei(), price_before=before, price_after=self.price())

    def take_out(self, acct, n=None, min_cash=0):
        """Take out `n` of the account's Shares (all when None). Phase 1: your slice of the pot, any day, no fee. Phase 2: sell
        on the curve (minus the exit tribute). Wound: your slice of reserve + treasury. Refused (and counted) when: not enough
        Shares, the payout would be zero, or less than `min_cash`."""
        have = self.bal.get(acct, 0)
        n = have if n is None else n
        if n <= 0 or n > have:
            return self._refuse("take_out", acct, "not_holder")
        q = self.quote_sell(n)
        if not q["ok"]:
            return self._refuse("take_out", acct, q["reason"])
        if q["cash"] < min_cash:
            return self._refuse("take_out", acct, "too_little_cash")
        before = self.price()
        self.pot -= q["from_pot"]
        if self.phase in ("curve", "wound"):
            self.reserve -= q["gross"]
        self.treasury += q["tribute"]
        self.dollars_out += q["cash"]
        self.supply -= n
        self.bal[acct] = have - n
        if self.bal[acct] == 0:
            del self.bal[acct]
            self.since.pop(acct, None)
        self.cash_out[acct] = self.cash_out.get(acct, 0) + q["cash"]
        self.day_out += q["cash"]
        if q["cash"] < q["fair"]:
            self.slipped += 1
            self.slip_total += q["fair"] - q["cash"]
        return Result(True, "take_out", acct, dollars=q["cash"], shares=n, tribute=q["tribute"], fair=q["fair"],
                      price_before=before, price_after=self.price())

    def transfer(self, src, dst, n):
        """Move Shares between accounts (a secondary-market trade; the dollars of it are off the project's ledger)."""
        if n <= 0 or self.bal.get(src, 0) < n:
            return self._refuse("transfer", src, "not_holder")
        self.bal[src] -= n
        if self.bal[src] == 0:
            del self.bal[src]
            self.since.pop(src, None)
        if self.bal.get(dst, 0) == 0:
            self.since[dst] = self.today
        self.bal[dst] = self.bal.get(dst, 0) + n
        return Result(True, "transfer", src, shares=n)

    def revenue_in(self, x, to=None):
        """Outside money arrives AT ONCE (the contract streams it over 7 days: dropped). Phase 1: into the pot. Phase 2: into the
        reserve (`to='reserve'`, default) or the treasury (`to='treasury'`). Wound: into the reserve."""
        if x <= 0:
            return self._refuse("revenue", "outside", "zero_amount")
        if self.phase in ("open", "notice"):
            self.pot += x
        elif self.phase == "wound" or (to or "reserve") == "reserve":
            self.reserve += x
        else:
            self.treasury += x
        self.dollars_in += x
        return Result(True, "revenue", "outside", dollars=x)

    def wind_down(self):
        """Start the wound-down state now: reserve + treasury become one pool shared pro rata, buying closes, spending stops.
        Only meaningful in Phase 2 (the guard calls this); in Phase 1 the pot is already shared pro rata."""
        if self.phase != "curve":
            return False
        self.reserve += self.treasury
        self.treasury = 0
        self.phase, self.wound_day, self.winddown_at = "wound", self.today, None
        self.log("wound")
        return True

    # ------------------------------------------------------------------ votes
    def propose(self, name, acct):
        return self.votes[name].propose(self, name, acct)

    def vote(self, name, acct, yes=True):
        return self.votes[name].cast(self, acct, yes)

    # ------------------------------------------------------------------ outside market
    def set_market_price(self, usd_per_share):
        """Set (or clear with None) the outside market price, in dollars per Share. It feeds the guard and the market signals."""
        self.market = None if usd_per_share is None else micro_per_wei(usd_per_share)

    def arbitrage(self, acct, outside_acct="outside", budget=None):
        """Arbitrageurs trade the gap between the outside market price (set with set_market_price) and the curve, in Phase 2.
        Market above the curve: `acct` buys on the curve until its marginal price meets the market (at most `budget` units) and
        sells those Shares outside at the market price. Market below the curve: `acct` buys Shares from `outside_acct`'s holdings
        outside at the market price and sells them on the curve until the marginal price meets the market. The outside dollars
        are tracked in `outside_cash[acct]` (Fractions, units), not in the project ledger. Returns a dict."""
        out = dict(side=None, shares=0, curve_dollars=0, outside_dollars=Fr(0))
        if self.phase != "curve" or self.market is None or self.supply == 0:
            return out
        ext, cp = self.market, self.curve_price()
        if ext > cp:
            hi = budget if budget is not None else 10 * (self.reserve + self.treasury + 1) + 10 ** 9
            lo = 0
            while lo < hi:                      # the largest payment that keeps the curve price at or under the market
                mid = (lo + hi + 1) // 2
                q = self.quote_buy(mid)
                if q["ok"] and q["price_after"] <= ext:
                    lo = mid
                else:
                    hi = mid - 1
            r = self.join(acct, lo) if lo > 0 else None
            if r:
                gain = r.shares
                self.transfer(acct, outside_acct, gain)
                self.outside_cash[acct] = self.outside_cash.get(acct, Fr(0)) + gain * ext
                out.update(side="buy", shares=gain, curve_dollars=-lo, outside_dollars=gain * ext)
        elif ext < cp:
            avail = self.bal.get(outside_acct, 0)
            lo, hi = 0, avail
            while lo < hi:
                mid = (lo + hi + 1) // 2
                q = self.quote_sell(mid)
                if q["ok"] and q["price_after"] >= ext:
                    lo = mid
                else:
                    hi = mid - 1
            if lo > 0:
                self.transfer(outside_acct, acct, lo)
                self.outside_cash[acct] = self.outside_cash.get(acct, Fr(0)) - lo * ext
                r = self.take_out(acct, lo)
                if r:
                    out.update(side="sell", shares=lo, curve_dollars=r.dollars, outside_dollars=-lo * ext)
                else:                           # could not sell: undo the outside purchase
                    self.transfer(acct, outside_acct, lo)
                    self.outside_cash[acct] += lo * ext
        return out

    # ------------------------------------------------------------------ the day
    def _execute_switch(self):
        P, B = self.pot, self.supply
        if B == 0:
            self.deferred_days += 1
            return False
        p, J = self.p, self.p.jump
        v0 = Fr(P, B)
        if p.curve == "bancor":
            R = min(P, ceil_div(P * self.pw * J.numerator, self.qw * J.denominator))     # ceil(w x jump x pot)
        else:
            self.p0 = J * v0 * (1 - p.phi)
            self.k = p.phi * J * v0 / B
            R = min(P, math.ceil(B * self.p0 + self.k * B * B / 2))                       # ceil of the integral from 0 to B
        self.restart_price = Fr(R * self.qw, self.pw * B) if p.curve == "bancor" else self.p0
        self.reserve, self.treasury, self.pot = R, P - R, 0
        self.phase, self.switch_day = "curve", self.today + 1
        self.switch_info = dict(pot=P, supply=B, v0=v0, reserve=R, treasury=P - R, start_price=self.curve_price(),
                                backers=self.backers(), capped=(p.curve == "linear" and R == P and
                                                                math.ceil(B * self.p0 + self.k * B * B / 2) > P))
        self.log("switch", **{k: v for k, v in self.switch_info.items() if k != "start_price"})
        return True

    def _start_notice(self):
        self.fired_by = self.trigger.true_leaves(self)
        if "switch" in self.votes:
            self.votes["switch"].consume()
        self.phase = "notice"
        self.switch_at = self.today + 1 + self.p.notice_days
        self.log("notice", fired_by=list(self.fired_by), switch_at=self.switch_at)

    def _price_below_value(self):
        S = self.supply
        if S == 0:
            return False
        value = Fr(self.reserve + self.treasury, S)
        pr = self.market if (self.market is not None and self.guard.price_source == "market") else self.curve_price()
        return pr < value * (1 - self.guard.margin)

    def advance_day(self):
        """Close the current day: spending, history, votes, the trigger, the notice, the switch, the guard. Then `today` += 1."""
        # 1. the team's spending
        spend = 0
        if self.phase in ("open", "notice"):
            spend = self.pot * self.p.allowance_ppm // PPM
            self.pot -= spend
        elif self.phase == "curve":
            spend = min(self.treasury, self.treasury * self.p.treasury_spend_ppm // PPM + self.p.treasury_spend_fixed)
            self.treasury -= spend
        self.spent += spend
        self.day_spend = spend
        # 2. the record of the day (the signals read it)
        S = self.supply
        pv = self.value_per_wei() if S else None
        cp = self.curve_price() if self.phase == "curve" and S else None
        self.history.append(dict(day=self.today, supply=S, pvps=pv, value=(self.pot if self.phase in ("open", "notice")
                                 else self.reserve + self.treasury), inflow=self.day_in, outflow=self.day_out, spend=spend,
                                 backers=self.backers(), cum_in=self.cum_in, curve=cp, market=self.market, phase=self.phase))
        self.day_in = self.day_out = 0
        # 3. votes close
        for name, vp in self.votes.items():
            vp.tick(self, name)
        # 4. the trigger / notice / switch
        if self.phase == "open":
            if self.trigger.evaluate(self):
                self._start_notice()
        if self.phase == "notice" and self.today + 1 >= self.switch_at:
            self._execute_switch()
        # 5. the guard (Phase 2 only; a switch executed today starts counting tomorrow)
        elif self.phase == "curve" and self.guard is not None:
            self.below_streak = self.below_streak + 1 if self._price_below_value() else 0
            if self.winddown_at is None:
                start = False
                if self.guard.mode == "G2" and self.below_streak >= self.guard.days:
                    start = True
                if self.guard.mode == "G1" and self.votes["winddown"].consume():
                    start = True
                if start:
                    self.winddown_at = self.today + 1 + self.guard.notice_days
                    self.log("winddown_notice", at=self.winddown_at)
            if self.winddown_at is not None and self.today + 1 >= self.winddown_at:
                self.wind_down()
        self.today += 1

    def run_days(self, n):
        for _ in range(n):
            self.advance_day()


# --------------------------------------------------------------------------------------------- reference formulas
def pot_join_shares(pot, supply, m):
    """The contract's Phase 1 mint with no Team Shares: floor(m x (supply + 1e14) / (pot + 1))."""
    return m * (supply + OFFSET_SHARES) // (pot + OFFSET_USD)


def pot_leave_cash(pot, supply, n):
    """Phase 1 take-out cash with no Team Shares: floor(n x pot / supply)."""
    return n * pot // supply
