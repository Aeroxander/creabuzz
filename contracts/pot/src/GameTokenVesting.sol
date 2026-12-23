// SPDX-License-Identifier: MIT
pragma solidity 0.8.37;

import {IERC20} from "oz5/token/ERC20/IERC20.sol";
import {SafeERC20} from "oz5/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "oz5/utils/ReentrancyGuard.sol";

/// @title GameTokenVesting
/// @notice A simple, non-revocable linear vesting wallet for a game's `$GAME` allocation (team, treasury, or a
/// grant). The allocation starts vesting at `start`, nothing is releasable before `cliff`, and it is fully vested at
/// `start + duration`; anyone may call `release()` and the tokens always go to the fixed beneficiary.
///
/// The contract does not set the supply split or who gets an allocation: those are the launch holder's terms. It only
/// holds one already-minted allocation and releases it on the stated schedule. There is no owner, no pause and no way
/// to change the beneficiary or the schedule after deployment.
contract GameTokenVesting is ReentrancyGuard {
    using SafeERC20 for IERC20;

    /// @notice The `$GAME` (or other ERC-20) being vested.
    IERC20 public immutable token;
    /// @notice The only address that can receive released tokens.
    address public immutable beneficiary;
    /// @notice Vesting starts here (unix seconds); tokens vest linearly from this point.
    uint256 public immutable start;
    /// @notice No tokens are releasable before this unix timestamp. Must be between start and start + duration.
    uint256 public immutable cliff;
    /// @notice The vesting period in seconds, starting at `start`.
    uint256 public immutable duration;
    /// @notice The allocation this wallet releases in total, in token base units.
    uint256 public immutable total;
    /// @notice How much has been released so far.
    uint256 public released;

    event Funded(address indexed from, uint256 amount);
    event Released(address indexed beneficiary, uint256 amount);

    error BadSetup();
    error NothingToRelease();

    /// @param token_ The ERC-20 allocation; must not be zero.
    /// @param beneficiary_ The only recipient of released tokens; must not be zero.
    /// @param start_ Unix time when vesting starts.
    /// @param cliff_ Unix time before which nothing is releasable (start <= cliff <= start + duration).
    /// @param duration_ Vesting period in seconds; must be positive.
    /// @param total_ The allocation this wallet releases, in token base units; must be positive.
    constructor(
        IERC20 token_,
        address beneficiary_,
        uint256 start_,
        uint256 cliff_,
        uint256 duration_,
        uint256 total_
    ) {
        if (
            address(token_) == address(0) || beneficiary_ == address(0) || duration_ == 0 || total_ == 0
                || cliff_ < start_ || cliff_ > start_ + duration_
        ) revert BadSetup();
        token = token_;
        beneficiary = beneficiary_;
        start = start_;
        cliff = cliff_;
        duration = duration_;
        total = total_;
    }

    /// @notice The part of `total` vested at a given timestamp. Zero before `cliff`; linear from `start`; capped at `total`.
    function vestedAt(uint256 timestamp) public view returns (uint256) {
        if (timestamp < cliff || timestamp < start) return 0;
        if (timestamp >= start + duration) return total;
        return (total * (timestamp - start)) / duration;
    }

    /// @notice The part of `total` vested now.
    function vested() external view returns (uint256) {
        return vestedAt(block.timestamp);
    }

    /// @notice What `release()` would transfer right now.
    function releasable() public view returns (uint256) {
        return vestedAt(block.timestamp) - released;
    }

    /// @notice Move the allocation into this wallet. Anyone may fund it; it pulls only the missing part of `total`.
    function fund() external nonReentrant {
        uint256 balance = token.balanceOf(address(this));
        if (balance >= total) return;
        uint256 need = total - balance;
        token.safeTransferFrom(msg.sender, address(this), need);
        emit Funded(msg.sender, need);
    }

    /// @notice Release everything vested so far to the beneficiary. Callable by anyone; tokens always go to the beneficiary.
    function release() external nonReentrant {
        uint256 amount = releasable();
        if (amount == 0) revert NothingToRelease();
        released += amount;
        token.safeTransfer(beneficiary, amount);
        emit Released(beneficiary, amount);
    }
}
