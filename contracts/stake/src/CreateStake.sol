// SPDX-License-Identifier: MIT
pragma solidity 0.8.37;

import {IERC20} from "oz5/token/ERC20/IERC20.sol";
import {SafeERC20} from "oz5/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "oz5/utils/ReentrancyGuard.sol";
import {IPotTreasury} from "./Interfaces.sol";
import {SlashPayout} from "./SlashPayout.sol";

/// @title CreateStake
/// @notice Stake for one of Creaton's networks (storage first), in CREATE: the backer Shares of Creaton's own pot
/// (`docs/next-version/CREATE-STAKING.md`). One contract per network.
///
/// In plain words:
///  - Anyone stakes at least `minStake` CREATE and becomes an operator. Their weight is what they have staked and not
///    asked back. There is no list of approved operators and no owner.
///  - Asking for stake back starts a wait of `wait` seconds. During the wait the stake carries no weight but can still be
///    slashed, so an operator cannot cheat, ask for their stake back and be gone before the cheat is proved. Each new
///    request starts the wait again for everything the operator is getting back.
///  - Only `slasher`, the network's own checking contract, can slash. A slash takes from the operator's live stake first,
///    then from what is in its wait, never more than both. What it takes goes to `payout`, which turns it into dollars
///    for whoever was harmed (see `SlashPayout`). It never comes back to the operator and is never burned in place.
///  - A slash that leaves less than `minStake` live puts the rest into the wait: an operator below the minimum has no
///    weight.
///
/// Everything this contract holds is the sum of live and waiting stake (`totalActive + totalLeaving`). No loop runs over
/// operators.
contract CreateStake is ReentrancyGuard {
    using SafeERC20 for IERC20;

    /// @notice The longest wait a network may set.
    uint64 public constant MAX_WAIT = 365 days;

    /// @notice CREATE: Creaton's pot's backer Shares. Team Shares are a different token and cannot be staked here.
    IERC20 public immutable token;
    /// @notice Where slashed CREATE goes. Made by this contract at deployment.
    SlashPayout public immutable payout;
    /// @notice The network's checking contract: the only caller of `slash`.
    address public immutable slasher;
    /// @notice Seconds stake stays slashable after it is asked back.
    uint64 public immutable wait;
    /// @notice The least live stake an operator may have, apart from none.
    uint256 public immutable minStake;

    struct Operator {
        uint256 active; // live stake: the operator's weight
        uint256 leaving; // asked back, in its wait, still slashable
        uint64 freeAt; // when `leaving` can be withdrawn
    }

    mapping(address => Operator) internal _operators;
    /// @notice The sum of every operator's live stake: the network's total weight.
    uint256 public totalActive;
    /// @notice The sum of every operator's stake in its wait.
    uint256 public totalLeaving;

    event Staked(address indexed operator, uint256 amount, uint256 active);
    event Unstaking(address indexed operator, uint256 amount, uint256 active, uint256 leaving, uint64 freeAt);
    event Withdrawn(address indexed operator, address indexed to, uint256 amount);
    event Slashed(
        address indexed operator, uint256 taken, uint256 fromActive, uint256 fromLeaving, uint256 indexed claimId
    );
    event Ejected(address indexed operator, uint256 amount, uint64 freeAt);

    error BadSetup();
    error NotSlasher();
    error BadAmount();
    error BelowMinStake(uint256 min, uint256 got);
    error NotFree(uint64 freeAt);
    error NothingLeaving();
    error TokenMisbehaved();

    /// @param treasury Creaton's own pot; its backer Shares are what is staked, and slashed stake is taken out of it.
    /// @param slasher_ The network's checking contract.
    /// @param wait_ Seconds stake stays slashable after it is asked back; longer than it takes to prove a cheat.
    /// @param minStake_ The least live stake an operator may have.
    /// @param proverBps The part of a slash's dollars paid to whoever proved the fault, in basis points (at most
    /// `SlashPayout.MAX_PROVER_BPS`): after the harmed are paid where the payout tops up, set aside before them where
    /// it does not.
    /// @param topsUp Whether the payout's reserve tops up the harmed of a slash whose own take-out falls short
    /// (see `SlashPayout`).
    constructor(
        IPotTreasury treasury,
        address slasher_,
        uint64 wait_,
        uint256 minStake_,
        uint16 proverBps,
        bool topsUp
    ) {
        if (address(treasury) == address(0) || slasher_ == address(0)) revert BadSetup();
        if (wait_ == 0 || wait_ > MAX_WAIT || minStake_ == 0) revert BadSetup();
        address shares = treasury.shares();
        if (shares == address(0)) revert BadSetup();
        token = IERC20(shares);
        slasher = slasher_;
        wait = wait_;
        minStake = minStake_;
        payout = new SlashPayout(treasury, proverBps, topsUp);
    }

    /// @notice Stake `amount` more CREATE (approve first). Live stake afterwards must be at least `minStake`.
    function stake(uint256 amount) external nonReentrant {
        if (amount == 0) revert BadAmount();
        Operator storage o = _operators[msg.sender];
        uint256 active = o.active + amount;
        if (active < minStake) revert BelowMinStake(minStake, active);
        uint256 before = token.balanceOf(address(this));
        token.safeTransferFrom(msg.sender, address(this), amount);
        if (token.balanceOf(address(this)) - before != amount) revert TokenMisbehaved();
        o.active = active;
        totalActive += amount;
        emit Staked(msg.sender, amount, active);
    }

    /// @notice Ask back `amount` of your live stake. It loses its weight now and can be withdrawn after the wait; until
    /// then it can still be slashed. What stays live must be none or at least `minStake`. Starts the wait again for
    /// everything you are getting back.
    function unstake(uint256 amount) external nonReentrant {
        Operator storage o = _operators[msg.sender];
        if (amount == 0 || amount > o.active) revert BadAmount();
        uint256 rest = o.active - amount;
        if (rest != 0 && rest < minStake) revert BelowMinStake(minStake, rest);
        o.active = rest;
        o.leaving += amount;
        o.freeAt = uint64(block.timestamp) + wait;
        totalActive -= amount;
        totalLeaving += amount;
        emit Unstaking(msg.sender, amount, rest, o.leaving, o.freeAt);
    }

    /// @notice Withdraw all of your stake whose wait is over, to `to`.
    function withdraw(address to) external nonReentrant returns (uint256 amount) {
        Operator storage o = _operators[msg.sender];
        amount = o.leaving;
        if (amount == 0) revert NothingLeaving();
        if (block.timestamp < o.freeAt) revert NotFree(o.freeAt);
        if (to == address(0)) revert BadSetup();
        o.leaving = 0;
        totalLeaving -= amount;
        token.safeTransfer(to, amount);
        emit Withdrawn(msg.sender, to, amount);
    }

    /// @notice Slash `operator` by up to `amount`: live stake first, then stake in its wait. What is taken goes to
    /// `payout` with who was harmed, how many dollars they are owed, and who proved the fault. Only the slasher.
    /// @return taken What was taken (zero when the operator holds nothing here; then nothing is written down).
    /// @return claimId The payout's record of this slash (zero when nothing was taken; ids start at one).
    function slash(address operator, uint256 amount, address harmed, uint256 owed, address prover)
        external
        nonReentrant
        returns (uint256 taken, uint256 claimId)
    {
        if (msg.sender != slasher) revert NotSlasher();
        Operator storage o = _operators[operator];
        uint256 fromActive = amount < o.active ? amount : o.active;
        uint256 rest = amount - fromActive;
        uint256 fromLeaving = rest < o.leaving ? rest : o.leaving;
        taken = fromActive + fromLeaving;
        if (taken == 0) return (0, 0);
        o.active -= fromActive;
        o.leaving -= fromLeaving;
        totalActive -= fromActive;
        totalLeaving -= fromLeaving;
        uint256 left = o.active;
        if (left != 0 && left < minStake) {
            // below the minimum: no weight; the rest waits like any stake asked back, and stays slashable
            o.active = 0;
            o.leaving += left;
            o.freeAt = uint64(block.timestamp) + wait;
            totalActive -= left;
            totalLeaving += left;
            emit Ejected(operator, left, o.freeAt);
        }
        token.safeTransfer(address(payout), taken);
        claimId = payout.record(operator, taken, harmed, owed, prover);
        emit Slashed(operator, taken, fromActive, fromLeaving, claimId);
    }

    /// @notice An operator's weight: their live stake.
    function weightOf(address operator) external view returns (uint256) {
        return _operators[operator].active;
    }

    /// @notice Everything of an operator's that a slash can reach: live stake and stake in its wait.
    function slashableOf(address operator) external view returns (uint256) {
        Operator storage o = _operators[operator];
        return o.active + o.leaving;
    }

    /// @notice An operator's live stake, stake in its wait, and when that can be withdrawn.
    function operatorOf(address operator) external view returns (uint256 active, uint256 leaving, uint64 freeAt) {
        Operator storage o = _operators[operator];
        return (o.active, o.leaving, o.freeAt);
    }
}
