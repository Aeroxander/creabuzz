// SPDX-License-Identifier: MIT
pragma solidity 0.8.37;

import {IERC20} from "oz5/token/ERC20/IERC20.sol";
import {SafeERC20} from "oz5/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "oz5/utils/ReentrancyGuard.sol";
import {IPotTreasury} from "./Interfaces.sol";

/// @title SlashPayout
/// @notice Turns slashed CREATE into dollars for the people a fault harmed (`docs/next-version/CREATE-STAKING.md`,
/// section 6). Made by one `CreateStake`, which is the only one that can write a slash down.
///
/// In plain words:
///  - A slash arrives as CREATE with a record: whom it harmed, how many dollars they are owed, who proved it.
///  - Anyone can then pay the record out. That takes the slashed CREATE out of Creaton's pot (an ordinary take-out, so
///    every other holder's slice is exactly what it was) and pays, in this order: the harmed, up to what they are owed;
///    then the prover, `proverBps` of the take-out; and keeps the rest as a reserve.
///  - The reserve tops up the harmed of a later slash whose own take-out falls short. First paid, first served.
///  - A pay-out that cannot happen (the pot pays nothing right now) undoes itself and can be tried again later; the
///    record stays open until it is paid.
///  - If tasks hold money aside when CREATE is taken out, the pot writes this contract an exit note for the rest; anyone
///    can claim it on the pot (`Treasury.claimNote(serial, address(this))`) and it joins the reserve.
contract SlashPayout is ReentrancyGuard {
    using SafeERC20 for IERC20;

    /// @notice The largest prover share: half of a take-out.
    uint16 public constant MAX_PROVER_BPS = 5000;
    uint256 internal constant BPS = 10_000;

    /// @notice The stake contract that made this payout.
    address public immutable stake;
    /// @notice Creaton's own pot.
    IPotTreasury public immutable treasury;
    /// @notice CREATE.
    IERC20 public immutable create;
    /// @notice The pot's dollar.
    IERC20 public immutable dollar;
    /// @notice The prover's part of a take-out, in basis points.
    uint16 public immutable proverBps;

    struct Claim {
        address operator; // who was slashed
        address harmed; // who is owed dollars; zero for nobody
        address prover; // who proved the fault; zero for nobody
        bool paid;
        uint256 amount; // slashed CREATE
        uint256 owed; // dollars owed to `harmed`
    }

    Claim[] internal _claims;

    event Recorded(
        uint256 indexed id, address indexed operator, uint256 amount, address harmed, uint256 owed, address prover
    );
    event PaidOut(uint256 indexed id, uint256 cash, uint256 toHarmed, uint256 toProver, uint256 reserveAfter);

    error BadSetup();
    error NotStake();
    error NoSuchClaim();
    error AlreadyPaid();

    constructor(IPotTreasury treasury_, uint16 proverBps_) {
        if (address(treasury_) == address(0) || proverBps_ > MAX_PROVER_BPS) revert BadSetup();
        address shares = treasury_.shares();
        address quote = treasury_.quote();
        if (shares == address(0) || quote == address(0)) revert BadSetup();
        stake = msg.sender;
        treasury = treasury_;
        create = IERC20(shares);
        dollar = IERC20(quote);
        proverBps = proverBps_;
    }

    /// @notice Write down a slash whose `amount` of CREATE the stake contract has just sent. Only the stake contract.
    /// @return id The claim's id, from one.
    function record(address operator, uint256 amount, address harmed, uint256 owed, address prover)
        external
        returns (uint256 id)
    {
        if (msg.sender != stake) revert NotStake();
        _claims.push(
            Claim({operator: operator, harmed: harmed, prover: prover, paid: false, amount: amount, owed: owed})
        );
        id = _claims.length;
        emit Recorded(id, operator, amount, harmed, owed, prover);
    }

    /// @notice Pay claim `id` out: take its CREATE out of the pot, pay the harmed (topping up from the reserve), then the
    /// prover, and keep the rest. Anyone. Reverts, leaving the claim open, when the pot pays nothing for it right now.
    function payOut(uint256 id) external nonReentrant returns (uint256 cash, uint256 toHarmed, uint256 toProver) {
        if (id == 0 || id > _claims.length) revert NoSuchClaim();
        Claim storage c = _claims[id - 1];
        if (c.paid) revert AlreadyPaid();
        c.paid = true;
        uint256 before = dollar.balanceOf(address(this));
        treasury.leave(c.amount, 0, address(this));
        cash = dollar.balanceOf(address(this)) - before;
        uint256 available = before + cash;
        if (c.harmed != address(0)) {
            toHarmed = c.owed < available ? c.owed : available;
            available -= toHarmed;
        }
        if (c.prover != address(0)) {
            uint256 cut = cash * proverBps / BPS;
            toProver = cut < available ? cut : available;
            available -= toProver;
        }
        if (toHarmed != 0) dollar.safeTransfer(c.harmed, toHarmed);
        if (toProver != 0) dollar.safeTransfer(c.prover, toProver);
        emit PaidOut(id, cash, toHarmed, toProver, available);
    }

    /// @notice Dollars kept for later harmed.
    function reserve() external view returns (uint256) {
        return dollar.balanceOf(address(this));
    }

    /// @notice How many slashes have been written down.
    function claimCount() external view returns (uint256) {
        return _claims.length;
    }

    /// @notice Claim `id` (from one).
    function claimOf(uint256 id) external view returns (Claim memory) {
        if (id == 0 || id > _claims.length) revert NoSuchClaim();
        return _claims[id - 1];
    }
}
