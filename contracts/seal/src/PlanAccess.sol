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
/// plan? It reads the pot as it is (backer Shares in the plan's Treasury) and keeps nothing about people. It is written
/// to be read with `eth_call` at a safe block by independent operators; it has no owner, no upgrade path and moves no money.
/// @dev A plan is a pot project, named by its Launcher key (`Launcher.keyOf(founder, projectId)`). A content id is 36
/// bytes: the plan key, then the period as a big-endian uint32. Period 0 starts when the plan was launched, and each
/// period lasts `periodSeconds`.
///
/// The pot records no "backed until": Shares are an ordinary balance that a backer can sell or take out at any time. So
/// the answer is "backs the plan now", and that is all this contract can say. Two rules stop that from leaking keys:
///  - a period that has not started has no readers yet (a backer who left before it began cannot have read it early);
///  - a period older than the plan's `lookback` periods is not released (default 0: only the current period). Backers keep
///    the keys they fetched; this is what "new people see the last N periods" means for a plan.
/// A backer who joins, fetches, and takes their money out keeps what they fetched; that is the same as a subscriber who
/// saves a key, and it costs them the pot's join fee. Nothing here can prevent it.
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

    /// @notice The Launcher whose projects are the plans.
    ILauncherPlans public immutable launcher;
    /// @notice Seconds in one period, the same for every plan.
    uint64 public immutable periodSeconds;

    /// @notice A plan's settings; the default (all zero) is "any backer, current period only".
    mapping(bytes32 plan => Terms) public termsOf;

    /// @notice A plan's runner changed its settings.
    event TermsSet(bytes32 indexed plan, uint128 minShares, uint32 lookback);

    /// @notice The period length is zero.
    error BadPeriodLength();
    /// @notice The Launcher has no such plan.
    error UnknownPlan();
    /// @notice Only the plan's runner may do this.
    error NotRunner();
    /// @notice The lookback is above `MAX_LOOKBACK`.
    error LookbackTooLong();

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

    /// @notice Whether `user` may be given the key for `id` (plan and period) right now. False, never a revert, for a
    /// malformed id, an unknown plan, a period that has not started, a period past the plan's lookback, and a person who
    /// does not hold enough Shares.
    function hasAccess(address user, bytes calldata id) external view returns (bool) {
        if (id.length != CONTENT_ID_LENGTH) return false;
        bytes32 plan = bytes32(id[:32]);
        uint32 period = uint32(bytes4(id[32:36]));
        ILauncherPlans.Project memory p = _plan(plan);
        if (p.treasury == address(0)) return false;
        uint32 current = _periodAt(p.launchedAt);
        if (period > current || current - period > termsOf[plan].lookback) return false;
        uint256 need = termsOf[plan].minShares;
        return IPlanShares(p.shares).balanceOf(user) >= (need == 0 ? 1 : need);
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
