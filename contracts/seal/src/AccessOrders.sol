// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {IERC20} from "oz5/token/ERC20/IERC20.sol";
import {IERC20Permit} from "oz5/token/ERC20/extensions/IERC20Permit.sol";
import {EIP712} from "oz5/utils/cryptography/EIP712.sol";
import {SignatureChecker} from "oz5/utils/cryptography/SignatureChecker.sol";
import {KIND_ITEM, KIND_PASS, KIND_SUBSCRIBE, KIND_GIFT, Purchase} from "./AccessOrderTypes.sol";

/// @notice The one function of the sales contract that `AccessOrders` calls.
interface IAccessSalesBuyFor {
    /// @notice Make `p` for `payer`, who gave the sales contract an allowance; `relayer` submitted it.
    function buyFor(address payer, address relayer, Purchase calldata p) external;
}

/// @notice The bytes form of the EIP-2612 permit that some dollars also offer (the signature as one `bytes`, so a smart wallet
/// can sign it too).
interface IERC20PermitBytes {
    /// @notice Set the allowance of `spender` over `owner`'s dollars to `value`, on the owner's signature.
    function permit(address owner, address spender, uint256 value, uint256 deadline, bytes calldata signature) external;
}

/// @title AccessOrders
/// @notice The signed (gasless) buy of docs/next-version/OPERATOR-RENEWALS.md, section 8. A buyer signs an **order**
/// (EIP-712): "buy this item, pass, subscription or gift for me, at most this price, at most this cut, until this time".
/// Anyone, a relayer, submits it with `fill`, pays the gas, and the dollars still come from the buyer's own allowance to the
/// sales contract. A buyer who holds only the dollar can therefore buy on a chain whose gas is paid in ETH.
///
/// What a relayer can change: nothing the buyer signed. Not the buyer, the recipient, the kind, the plan, the number, the
/// scope, the months, the two ceilings, the deadline or the nonce. What it chooses: whether and when to submit before the
/// deadline, and whether to attach a permit (which can only raise the buyer's allowance, never lower it, and only to a value
/// the buyer signed that expires with the order). Orders are bound to one chain, one `AccessOrders` and so one sales contract
/// and one dollar: the domain holds the chain and this contract's address, and both are immutable here.
///
/// This contract holds no dollars and no state but the used nonces.
contract AccessOrders is EIP712 {
    /// @notice A signed buy. Every field is signed; the fields a kind does not use must be zero.
    struct Order {
        /// @dev The payer and the signer. Never zero.
        address buyer;
        /// @dev 1 item, 2 pass, 3 subscribe (`to` is the buyer), 4 gift months.
        uint8 kind;
        /// @dev The plan's Launcher key.
        bytes32 plan;
        /// @dev The post, for an item; zero otherwise.
        uint32 number;
        /// @dev What a pass reaches (0 to 2), for a pass; zero otherwise.
        uint8 scope;
        /// @dev Months, 1 to 12, for a gift; zero otherwise.
        uint8 months;
        /// @dev Who gets it. Never zero; for a subscription the buyer.
        address to;
        /// @dev The most the buyer will pay (per month for a gift or a subscription).
        uint256 maxPrice;
        /// @dev The most the platform, key and storage parts may add up to, in basis points of the price.
        uint16 maxCutBps;
        /// @dev Unordered, one use: word `nonce >> 8`, bit `nonce & 255`.
        uint256 nonce;
        /// @dev The last second (chain time) the order may be filled; at most one day ahead of the chain's clock.
        uint64 deadline;
    }

    /// @notice An optional EIP-2612 permit, signed by the buyer, for the sales contract as spender. An empty `signature` means
    /// no permit.
    struct Permit {
        /// @dev The allowance the permit sets. It is applied only when it is above the allowance the buyer already has: the
        /// app signs the current allowance plus what the order needs, never a bare price.
        uint256 value;
        /// @dev When the permit expires. It is applied only when it is not later than the order's deadline.
        uint256 deadline;
        /// @dev 65 bytes: the standard (v, r, s) form. Any other length: the bytes form (ERC-1271 wallets).
        bytes signature;
    }

    /// @notice The EIP-712 type of an order. Wallets show these names, so they are plain words.
    string public constant ORDER_TYPE =
        "Order(address buyer,uint8 kind,bytes32 plan,uint32 number,uint8 scope,uint8 months,address to,uint256 maxPrice,uint16 maxCutBps,uint256 nonce,uint64 deadline)";
    /// @notice The hash of `ORDER_TYPE`.
    bytes32 public constant ORDER_TYPEHASH = keccak256(bytes(ORDER_TYPE));
    /// @notice The furthest ahead of the chain's clock a deadline may be.
    uint64 public constant MAX_TTL = 1 days;
    /// @dev The most months a gift may carry (as in the sales contract).
    uint8 internal constant MAX_MONTHS = 12;
    /// @dev The highest `scope` of a pass.
    uint8 internal constant MAX_SCOPE = 2;

    /// @notice The sales contract this contract buys from. It is the only one that accepts a call of `buyFor` from here.
    address public immutable sales;
    /// @notice The dollar the sales contract counts in; the one a permit is made for.
    address public immutable token;

    mapping(address => mapping(uint256 => uint256)) private _used;

    /// @notice An order was filled.
    event OrderFilled(address indexed buyer, address indexed relayer, uint256 nonce, bytes32 indexed plan, uint8 kind);
    /// @notice A buyer cancelled orders: the bits of `mask` in word `word` are used up.
    event NoncesInvalidated(address indexed buyer, uint256 word, uint256 mask);

    /// @notice The order's deadline has passed.
    error Expired();
    /// @notice The order's deadline is more than `MAX_TTL` ahead of the chain's clock.
    error DeadlineTooFar();
    /// @notice The order's nonce is used or cancelled.
    error NonceUsed();
    /// @notice The signature is not the buyer's (an EOA's signature, or a smart wallet's ERC-1271 answer).
    error BadSignature();
    /// @notice A field breaks the rules of the order's kind.
    error BadOrder();

    /// @dev Takes no part in `sales` and does not call it: during this constructor `sales` has no code yet.
    /// @param sales_ The sales contract that creates this one.
    /// @param token_ The dollar of the sales contract.
    constructor(address sales_, address token_) EIP712("Creaton Orders", "1") {
        sales = sales_;
        token = token_;
    }

    /// @notice Fill `o` for its buyer: check it, spend its nonce, apply the permit if it helps, and make the buy through the
    /// sales contract, **as the buyer** (the dollars come from the buyer; the caller is only the relayer). Anyone may call.
    /// All of it is one transaction: a buy the sales contract refuses (already owned, a price above `maxPrice`, paused, no
    /// allowance) reverts it all and the nonce stays free. Checked in this order: the deadline (`Expired`, `DeadlineTooFar`), the
    /// kind's field rules (`BadOrder`), the nonce (`NonceUsed`), the signature (`BadSignature`).
    ///
    /// The permit is best effort and never a reason to revert: it is tried only when it has a signature, expires no later than
    /// the order and is **above** the buyer's current allowance (EIP-2612 sets the allowance, it does not add, and the
    /// allowance is shared by all of the buyer's plans, so a lower permit must never be applied). A permit that fails (used
    /// first by someone else, expired, not supported) is ignored; the buy then goes on with whatever allowance there is and
    /// stops with `AllowanceTooLow` if it is short.
    /// @param o The order the buyer signed.
    /// @param signature The buyer's signature of the order's digest: 65 bytes (or 64, EIP-2098) for an account, anything an
    /// ERC-1271 wallet accepts for a smart wallet.
    /// @param p A permit for the sales contract, or one with an empty signature.
    function fill(Order calldata o, bytes calldata signature, Permit calldata p) external {
        if (block.timestamp > o.deadline) revert Expired();
        if (o.deadline > block.timestamp + MAX_TTL) revert DeadlineTooFar();
        _checkFields(o);
        uint256 word = o.nonce >> 8;
        uint256 bit = uint256(1) << (o.nonce & 255);
        uint256 used = _used[o.buyer][word];
        if (used & bit != 0) revert NonceUsed();
        if (!SignatureChecker.isValidSignatureNowCalldata(o.buyer, _digest(o), signature)) revert BadSignature();
        _used[o.buyer][word] = used | bit;
        if (p.signature.length != 0 && p.deadline <= o.deadline && p.value > IERC20(token).allowance(o.buyer, sales)) {
            _permit(o.buyer, p);
        }
        IAccessSalesBuyFor(sales)
            .buyFor(
                o.buyer,
                msg.sender,
                Purchase(o.kind, o.plan, o.number, o.scope, o.months, o.to, o.maxPrice, o.maxCutBps)
            );
        emit OrderFilled(o.buyer, msg.sender, o.nonce, o.plan, o.kind);
    }

    /// @notice Cancel your own orders: the bits of `mask` in word `word` of your nonces are used up, so an order with one of
    /// those nonces can never be filled. It cancels the order, **not** a permit that was signed with it (the dollar's permit
    /// nonce is its own): keep the deadline short, or sign a newer permit, even one of value 0, which kills every older one.
    /// @param word The word of the nonce (`nonce >> 8`).
    /// @param mask The bits to use up (bit `nonce & 255`).
    function invalidateNonces(uint256 word, uint256 mask) external {
        _used[msg.sender][word] |= mask;
        emit NoncesInvalidated(msg.sender, word, mask);
    }

    /// @notice The digest the buyer signs for `o`: the EIP-712 hash of the order in this contract's domain on this chain.
    function hashOrder(Order calldata o) external view returns (bytes32) {
        return _digest(o);
    }

    /// @notice The nonce bits of `buyer` in word `word`: a set bit is a nonce that is used or cancelled.
    function nonceWord(address buyer, uint256 word) external view returns (uint256) {
        return _used[buyer][word];
    }

    function _digest(Order calldata o) private view returns (bytes32) {
        return _hashTypedDataV4(
            keccak256(
                abi.encode(
                    ORDER_TYPEHASH,
                    o.buyer,
                    o.kind,
                    o.plan,
                    o.number,
                    o.scope,
                    o.months,
                    o.to,
                    o.maxPrice,
                    o.maxCutBps,
                    o.nonce,
                    o.deadline
                )
            )
        );
    }

    /// @dev The rules of each kind: the buyer and the recipient are never zero, a field a kind does not use is zero.
    function _checkFields(Order calldata o) private pure {
        if (o.buyer == address(0) || o.to == address(0)) revert BadOrder();
        uint8 kind = o.kind;
        if (kind == KIND_ITEM) {
            if (o.scope | o.months != 0) revert BadOrder();
        } else if (kind == KIND_PASS) {
            if (o.number | o.months != 0 || o.scope > MAX_SCOPE) revert BadOrder();
        } else if (kind == KIND_SUBSCRIBE) {
            if (o.number | o.scope | o.months != 0 || o.to != o.buyer) revert BadOrder();
        } else if (kind == KIND_GIFT) {
            if (o.number | o.scope != 0 || o.months == 0 || o.months > MAX_MONTHS) revert BadOrder();
        } else {
            revert BadOrder();
        }
    }

    /// @dev Try the permit; any failure is swallowed (it was used by someone else first, it is not supported, it is
    /// malformed). The spender is the sales contract, so the same allowance serves the buyer's later renewals.
    function _permit(address buyer, Permit calldata p) private {
        bytes calldata sig = p.signature;
        if (sig.length == 65) {
            bytes32 r = bytes32(sig[0:32]);
            bytes32 s = bytes32(sig[32:64]);
            uint8 v = uint8(sig[64]);
            try IERC20Permit(token).permit(buyer, sales, p.value, p.deadline, v, r, s) {} catch {}
        } else {
            try IERC20PermitBytes(token).permit(buyer, sales, p.value, p.deadline, sig) {} catch {}
        }
    }
}
