// SPDX-License-Identifier: MIT
pragma solidity 0.8.37;

/// @notice The part of the Launcher the adapter reads: which Shares and which Treasury a plan has.
interface ILauncherPlans {
    /// @notice What the Launcher remembers of a project (the same fields, in the same order, as `Launcher.Project`).
    struct Project {
        address founder;
        address shares;
        address team;
        address treasury;
        address vester;
        uint64 launchedAt;
    }

    /// @notice The project stored under `key`. Reverts for an unknown key.
    function projectByKey(bytes32 key) external view returns (Project memory);
}

/// @notice The balance of a plan's backer Shares.
interface IPlanShares {
    /// @notice Shares held by an address.
    function balanceOf(address who) external view returns (uint256);
}

/// @notice Who runs a plan.
interface IPlanTreasury {
    /// @notice The address that may change the plan's settings.
    function runner() external view returns (address);
}

/// @title PlanAccess
/// @notice The one question a key server asks before it releases a plan's key for a period: does this person back the
/// plan? It reads the pot as it is (backer Shares in the plan's Treasury) and keeps one small record per person and
/// period: "seen backing in this period". It is written to be read with `eth_call` at a safe block by independent
/// operators; it has no owner, no upgrade path and moves no money.
/// @dev A plan is a pot project, named by its Launcher key (`Launcher.keyOf(founder, projectId)`). A content id is 36
/// bytes: the plan key, then the period as a big-endian uint32. Period 0 starts when the plan was launched, and each
/// period lasts `periodSeconds`.
///
/// The pot records no "backed until": Shares are an ordinary balance that a backer can sell or take out at any time, and
/// the pot's share token cannot take a history without going over the size and gas limits the pot's own tests hold
/// (docs/next-version/BACKING-HISTORY.md has the measurements). So this contract keeps the history itself:
///  - `checkIn` writes "seen backing in period p" for each person who holds enough Shares at that moment. Anyone may call
///    it for anyone (a backer's app, the creator, a helper), it can only write the period that is current when it runs,
///    and it never writes for someone who does not hold enough Shares then. A written record is never removed.
///  - `hasAccess` for period p says yes when that record exists for p, or when the person holds enough Shares now and p
///    is within the plan's `lookback`. So a backer keeps every period they were seen backing in, and loses every period
///    after they stop, unless they come back.
/// Two more rules: a period that has not started has no readers (nobody can be seen backing in it yet), and a period
/// older than the plan's `lookback` is open only to people with a record for it (default `lookback` 0: only the current
/// period is open to someone who is merely holding Shares).
///
/// What this does not do: a backer who is never checked in and leaves loses the periods they were not checked in for
/// (they keep the keys they already fetched); and one balance of Shares can be checked in under several addresses in a
/// period, each by moving the Shares on, which costs a transfer and a check-in each. So a record is not a count of
/// people. Never use `hasAccess` as a seat or backer count.
contract PlanAccess {
    /// @notice The plan settings its runner may change.
    struct Terms {
        /// @dev Shares a person must hold to count as a backer. Zero means any amount above zero.
        uint128 minShares;
        /// @dev How many earlier periods a backer may still read, besides the current one.
        uint32 lookback;
    }

    /// @notice A content id is a 32-byte plan key and a 4-byte period.
    uint256 public constant CONTENT_ID_LENGTH = 36;
    /// @notice The most earlier periods a plan may open to new backers.
    uint32 public constant MAX_LOOKBACK = 120;
    /// @notice The most people one `checkIn` call may name.
    uint256 public constant MAX_CHECK_INS = 100;

    /// @notice The Launcher whose projects are the plans.
    ILauncherPlans public immutable launcher;
    /// @notice Seconds in one period, the same for every plan.
    uint64 public immutable periodSeconds;

    /// @notice A plan's settings; the default (all zero) is "any backer, current period only".
    mapping(bytes32 plan => Terms) public termsOf;

    /// @dev Bit `period % 256` of word `period / 256` is set once `user` was seen backing `plan` in `period`.
    mapping(bytes32 plan => mapping(address user => mapping(uint256 word => uint256))) private _seen;

    /// @notice A plan's runner changed its settings.
    event TermsSet(bytes32 indexed plan, uint128 minShares, uint32 lookback);
    /// @notice `user` was seen backing `plan` in `period`, and keeps that period.
    event CheckedIn(bytes32 indexed plan, address indexed user, uint32 period);

    /// @notice The period length is zero.
    error BadPeriodLength();
    /// @notice The Launcher has no such plan.
    error UnknownPlan();
    /// @notice Only the plan's runner may do this.
    error NotRunner();
    /// @notice The lookback is above `MAX_LOOKBACK`.
    error LookbackTooLong();
    /// @notice A check-in named more than `MAX_CHECK_INS` people.
    error TooManyPeople();

    /// @param launcher_ The Launcher whose projects are the plans.
    /// @param periodSeconds_ Seconds in one period (a month, in production).
    constructor(ILauncherPlans launcher_, uint64 periodSeconds_) {
        if (periodSeconds_ == 0) revert BadPeriodLength();
        launcher = launcher_;
        periodSeconds = periodSeconds_;
    }

    /// @notice Change who counts as a backer and how far back they may read. Only the plan's runner.
    /// @param plan The plan's Launcher key.
    /// @param minShares Shares needed to count as a backer; zero means any amount.
    /// @param lookback Earlier periods a backer may read besides the current one; at most `MAX_LOOKBACK`.
    function setTerms(bytes32 plan, uint128 minShares, uint32 lookback) external {
        ILauncherPlans.Project memory p = _plan(plan);
        if (p.treasury == address(0)) revert UnknownPlan();
        if (msg.sender != IPlanTreasury(p.treasury).runner()) revert NotRunner();
        if (lookback > MAX_LOOKBACK) revert LookbackTooLong();
        termsOf[plan] = Terms({minShares: minShares, lookback: lookback});
        emit TermsSet(plan, minShares, lookback);
    }

    /// @notice Write "seen backing in the current period" for each person in `users` who holds enough Shares of `plan` right
    /// now. Anyone may call it for anyone; it never writes for a person who holds too little (they are skipped, not an
    /// error, so one such name cannot block the rest) and never writes any period but the current one. A person already
    /// written for this period is skipped too.
    /// @param plan The plan's Launcher key; reverts for an unknown plan.
    /// @param users Up to `MAX_CHECK_INS` people.
    /// @return recorded How many people were newly written.
    function checkIn(bytes32 plan, address[] calldata users) external returns (uint256 recorded) {
        if (users.length > MAX_CHECK_INS) revert TooManyPeople();
        ILauncherPlans.Project memory p = _plan(plan);
        if (p.treasury == address(0)) revert UnknownPlan();
        uint32 period = _periodAt(p.launchedAt);
        uint256 word = period >> 8;
        uint256 bit = 1 << (period & 255);
        uint128 minShares = termsOf[plan].minShares;
        for (uint256 i; i < users.length; ++i) {
            address user = users[i];
            if (!_holds(p.shares, user, minShares)) continue;
            uint256 bits = _seen[plan][user][word];
            if (bits & bit != 0) continue;
            _seen[plan][user][word] = bits | bit;
            ++recorded;
            emit CheckedIn(plan, user, period);
        }
    }

    /// @notice Whether `user` was seen backing `plan` in `period` (a `checkIn` wrote it).
    function checkedIn(bytes32 plan, address user, uint32 period) external view returns (bool) {
        return _isSeen(plan, user, period);
    }

    /// @notice The content id for `plan` and `period`.
    function contentId(bytes32 plan, uint32 period) external pure returns (bytes memory) {
        return abi.encodePacked(plan, period);
    }

    /// @notice The period a plan is in at this block; reverts for an unknown plan.
    function currentPeriod(bytes32 plan) external view returns (uint32) {
        ILauncherPlans.Project memory p = _plan(plan);
        if (p.treasury == address(0)) revert UnknownPlan();
        return _periodAt(p.launchedAt);
    }

    /// @notice Whether `user` may be given the key for `id` (plan and period) right now. Yes when they were seen backing
    /// the plan in that period (kept for good), or when they hold enough Shares now and the period is the current one or
    /// within the plan's lookback. False, never a revert, for a malformed id, an unknown plan, a period that has not
    /// started, and a person with neither a record for the period nor enough Shares inside the lookback.
    function hasAccess(address user, bytes calldata id) external view returns (bool) {
        if (id.length != CONTENT_ID_LENGTH) return false;
        bytes32 plan = bytes32(id[:32]);
        uint32 period = uint32(bytes4(id[32:36]));
        ILauncherPlans.Project memory p = _plan(plan);
        if (p.treasury == address(0)) return false;
        uint32 current = _periodAt(p.launchedAt);
        if (period > current) return false;
        if (_isSeen(plan, user, period)) return true;
        Terms memory t = termsOf[plan];
        if (current - period > t.lookback) return false;
        return _holds(p.shares, user, t.minShares);
    }

    function _isSeen(bytes32 plan, address user, uint32 period) private view returns (bool) {
        return _seen[plan][user][period >> 8] & (1 << (period & 255)) != 0;
    }

    /// @dev Whether `user` holds at least `minShares` (at least one wei when `minShares` is zero) of the plan's Shares.
    function _holds(address shares, address user, uint128 minShares) private view returns (bool) {
        return IPlanShares(shares).balanceOf(user) >= (minShares == 0 ? 1 : minShares);
    }

    /// @dev The plan, or a zeroed record for an unknown one (the Launcher reverts; the adapter turns that into "no").
    function _plan(bytes32 plan) private view returns (ILauncherPlans.Project memory p) {
        try launcher.projectByKey(plan) returns (ILauncherPlans.Project memory found) {
            p = found;
        } catch {}
    }

    function _periodAt(uint64 launchedAt) private view returns (uint32) {
        uint256 n = (block.timestamp - launchedAt) / periodSeconds;
        if (n > type(uint32).max) return type(uint32).max;
        // forge-lint: disable-next-line(unsafe-typecast)
        return uint32(n); // checked just above
    }
}
