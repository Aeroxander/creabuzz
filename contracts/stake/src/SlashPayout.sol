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
///    every other holder's slice is exactly what it was) and pays the harmed, up to what they are owed, and the
///    prover, `proverBps` of the take-out, and keeps the rest as a reserve.
///  - A network chooses at deployment what the reserve is for. Where it tops up (`topsUp`), the harmed are paid first,
///    from the take-out and the reserve together, and the reserve makes up what the harmed of a later slash are owed
///    when that slash's own take-out falls short: first paid, first served; the prover is paid from what is left. Where
///    it does not, the prover's part of the take-out is set aside first and the harmed are paid from the rest of their
///    own slash's take-out alone, whenever it is paid out, at what CREATE pays then; anyone can send what is kept to
///    Creaton's pot (`sweepReserve`), where it lifts every Share.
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
    /// @notice Whether the reserve tops up the harmed of a slash whose own take-out falls short.
    bool public immutable topsUp;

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
    event ReserveSwept(uint256 amount);

    error BadSetup();
    error NotStake();
    error NoSuchClaim();
    error AlreadyPaid();
    error KeepsReserve();

    constructor(IPotTreasury treasury_, uint16 proverBps_, bool topsUp_) {
        if (address(treasury_) == address(0) || proverBps_ > MAX_PROVER_BPS) revert BadSetup();
        address shares = treasury_.shares();
        address quote = treasury_.quote();
        if (shares == address(0) || quote == address(0)) revert BadSetup();
        stake = msg.sender;
        treasury = treasury_;
        create = IERC20(shares);
        dollar = IERC20(quote);
        proverBps = proverBps_;
        topsUp = topsUp_;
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

    /// @notice Pay claim `id` out: take its CREATE out of the pot, pay the harmed and the prover, and keep the rest.
    /// Where this payout tops up, the harmed come first and may be paid from the reserve too, and the prover gets its
    /// part of what is left. Where it does not, the prover gets its part of the take-out in full and the harmed get the
    /// rest, up to what they are owed. Anyone. Reverts, leaving the claim open, when the pot pays nothing for it right
    /// now.
    function payOut(uint256 id) external nonReentrant returns (uint256 cash, uint256 toHarmed, uint256 toProver) {
        if (id == 0 || id > _claims.length) revert NoSuchClaim();
        Claim storage c = _claims[id - 1];
        if (c.paid) revert AlreadyPaid();
        c.paid = true;
        uint256 before = dollar.balanceOf(address(this));
        treasury.leave(c.amount, 0, address(this));
        cash = dollar.balanceOf(address(this)) - before;
        uint256 available = topsUp ? before + cash : cash;
        uint256 cut = c.prover == address(0) ? 0 : cash * proverBps / BPS;
        if (c.harmed != address(0)) {
            // where the reserve does not top up, the harmed are paid from this take-out less the prover's part
            uint256 room = topsUp ? available : available - cut;
            toHarmed = c.owed < room ? c.owed : room;
            available -= toHarmed;
        }
        if (c.prover != address(0)) {
            toProver = cut < available ? cut : available;
            available -= toProver;
        }
        if (toHarmed != 0) dollar.safeTransfer(c.harmed, toHarmed);
        if (toProver != 0) dollar.safeTransfer(c.prover, toProver);
        emit PaidOut(id, cash, toHarmed, toProver, dollar.balanceOf(address(this)));
    }

    /// @notice Send the reserve to Creaton's pot, where it arrives as outside money and lifts every Share. Anyone. Only
    /// on a payout that does not top up; the pot refuses less than one dollar.
    function sweepReserve() external nonReentrant returns (uint256 amount) {
        if (topsUp) revert KeepsReserve();
        amount = dollar.balanceOf(address(this));
        dollar.forceApprove(address(treasury), amount);
        treasury.addRevenue(amount);
        emit ReserveSwept(amount);
    }

    /// @notice Dollars kept from slashes that were paid out: for later harmed where this payout tops up, for Creaton's
    /// pot where it does not.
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
