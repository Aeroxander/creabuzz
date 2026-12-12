// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {EIP712} from "oz5/utils/cryptography/EIP712.sol";
import {ECDSA} from "oz5/utils/cryptography/ECDSA.sol";
import {SignatureChecker} from "oz5/utils/cryptography/SignatureChecker.sol";
import {QuoteToken} from "potTest/mocks/QuoteToken.sol";

/// @notice The permit machinery every test dollar with permits shares: the type, the domain, the nonces and the check. Which of
/// the two external forms a token offers is left to the contracts below, so a test can tell which one `AccessOrders` called.
abstract contract PermitCore is QuoteToken, EIP712("Test Dollar", "1") {
    bytes32 public constant PERMIT_TYPEHASH =
        keccak256("Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)");

    mapping(address => uint256) public nonces;

    error PermitExpired();
    error PermitInvalid();

    function DOMAIN_SEPARATOR() external view returns (bytes32) {
        return _domainSeparatorV4();
    }

    function _permit(address owner, address spender, uint256 value, uint256 deadline, bytes memory signature) internal {
        if (block.timestamp > deadline) revert PermitExpired();
        bytes32 digest =
            _hashTypedDataV4(keccak256(abi.encode(PERMIT_TYPEHASH, owner, spender, value, nonces[owner]++, deadline)));
        if (!SignatureChecker.isValidSignatureNow(owner, digest, signature)) revert PermitInvalid();
        allowance[owner][spender] = value;
        emit Approval(owner, spender, value);
    }
}

/// @notice The standard form: `permit(owner, spender, value, deadline, v, r, s)`, EIP-2612.
abstract contract PermitVrs is PermitCore {
    function permit(address owner, address spender, uint256 value, uint256 deadline, uint8 v, bytes32 r, bytes32 s)
        external
    {
        _permit(owner, spender, value, deadline, abi.encodePacked(r, s, v));
    }
}

/// @notice The bytes form: `permit(owner, spender, value, deadline, signature)` (so a smart wallet can sign it too). Its selector
/// is the one `AccessOrders` assumes; **whether the real dollar of Robinhood Chain has it, and with this selector, is not verified**.
abstract contract PermitBytes is PermitCore {
    function permit(address owner, address spender, uint256 value, uint256 deadline, bytes calldata signature)
        external
    {
        _permit(owner, spender, value, deadline, signature);
    }
}

/// @notice The test dollar with both permit forms, as the dollar of Robinhood Chain is said to have (ROBINHOOD-CHAIN.md 5): the
/// standard EIP-2612 permit with (v, r, s), and the same permit with the signature as one `bytes` (so a smart wallet can sign
/// it). It also accepts a permit of value 0 (a stop of all renewals without ETH, OPERATOR-RENEWALS.md 8.7; whether the real
/// dollar does is not verified). Everything else is `QuoteToken`.
contract PermitDollar is PermitVrs, PermitBytes {}

/// @notice A test dollar that has only the standard (v, r, s) permit, as many tokens do.
contract PermitDollarVrsOnly is PermitVrs {}

/// @notice A test dollar that has only the bytes permit.
contract PermitDollarBytesOnly is PermitBytes {}

/// @notice A smart wallet that signs with ERC-1271: it holds dollars, gives allowances when its owner tells it to, and
/// answers `isValidSignature` in the way a test chooses (a good answer for its owner's signature, a wrong magic value, a
/// revert, or burning every unit of gas). A signature of any length other than 65 is taken to be an ABI-encoded `bytes` of
/// the owner's signature (the shape a wallet's own wrapper might give).
contract Wallet1271 {
    /// @notice How `isValidSignature` answers.
    enum Mode {
        Good, // the magic value when the owner signed the hash
        WrongMagic, // some other four bytes
        Revert, // reverts
        Burn // never stops
    }

    bytes4 internal constant MAGIC = 0x1626ba7e;

    address public immutable walletOwner;
    Mode public mode;

    constructor(address walletOwner_) {
        walletOwner = walletOwner_;
    }

    function setMode(Mode m) external {
        mode = m;
    }

    /// @dev Anything the owner wants the wallet to do (approve a spender, say).
    function execute(address target, bytes calldata data) external {
        require(msg.sender == walletOwner, "owner only");
        (bool ok,) = target.call(data);
        require(ok, "call failed");
    }

    function isValidSignature(bytes32 hash, bytes calldata signature) external view returns (bytes4) {
        if (mode == Mode.Revert) revert("no");
        if (mode == Mode.Burn) {
            for (;;) {}
        }
        if (mode == Mode.WrongMagic) return 0xdeadbeef;
        bytes memory sig = signature.length == 65 ? signature : abi.decode(signature, (bytes));
        (address who, ECDSA.RecoverError err,) = ECDSA.tryRecover(hash, sig);
        return err == ECDSA.RecoverError.NoError && who == walletOwner ? MAGIC : bytes4(0xffffffff);
    }
}
