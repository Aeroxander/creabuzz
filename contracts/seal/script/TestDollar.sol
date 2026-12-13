// SPDX-License-Identifier: MIT
pragma solidity 0.8.37;

import {ERC20} from "oz5/token/ERC20/ERC20.sol";
import {ERC20Permit} from "oz5/token/ERC20/extensions/ERC20Permit.sol";
import {SignatureChecker} from "oz5/utils/cryptography/SignatureChecker.sol";

/// @notice The test dollar for Robinhood's test network (docs/next-version/DEPLOY-TEST-NETWORK.md, "Robinhood testnet, step by
/// step"): the chain has no test dollar at a known address, and the pot's play dollar refuses to deploy on it. It has the shape
/// ROBINHOOD-CHAIN.md section 5 measured on the real dollar: 6 decimals, a signing domain of a name and the version "1", the
/// standard `permit` with (v, r, s) and the same permit with the signature as one `bytes` (so a smart account can sign).
/// **Test money with no value: anyone may take 1,000 from the faucet once a day.** It is deployed by
/// `DeployRobinhood.s.sol` only when no other dollar is named, and it is not part of the product on a main network.
contract TestDollar is ERC20Permit {
    /// @notice What one faucet call gives, in the dollar's smallest unit (1,000 dollars).
    uint256 public constant FAUCET_AMOUNT = 1000e6;
    /// @notice How long an account waits between two faucet calls.
    uint256 public constant FAUCET_WAIT = 1 days;

    bytes32 private constant PERMIT_TYPEHASH =
        keccak256("Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)");

    /// @notice When each account last took from the faucet (zero: never).
    mapping(address => uint256) public lastFaucet;

    /// @notice The faucet was used again before its wait ended.
    error FaucetTooSoon();
    /// @notice A permit's deadline has passed.
    error PermitDeadlinePassed();
    /// @notice A permit's signature is not the owner's.
    error PermitSignatureInvalid();

    constructor() ERC20("Creaton Test Dollar", "tUSDG") ERC20Permit("Creaton Test Dollar") {}

    /// @notice The dollar has 6 decimals, as the pot and the sales contract assume.
    function decimals() public pure override returns (uint8) {
        return 6;
    }

    /// @notice Take `FAUCET_AMOUNT` test dollars, once per `FAUCET_WAIT` per account.
    function faucet() external {
        uint256 last = lastFaucet[msg.sender];
        if (last != 0 && block.timestamp < last + FAUCET_WAIT) revert FaucetTooSoon();
        lastFaucet[msg.sender] = block.timestamp;
        _mint(msg.sender, FAUCET_AMOUNT);
    }

    /// @notice The permit with the signature as one `bytes` (a 65-byte signature, or an ERC-1271 smart account's own).
    /// @param owner_ Who signed. @param spender Who may spend. @param value The allowance set (zero is allowed).
    /// @param deadline The last second the permit is good. @param signature The signature.
    function permit(address owner_, address spender, uint256 value, uint256 deadline, bytes calldata signature)
        external
    {
        if (block.timestamp > deadline) revert PermitDeadlinePassed();
        bytes32 digest = _hashTypedDataV4(
            keccak256(abi.encode(PERMIT_TYPEHASH, owner_, spender, value, _useNonce(owner_), deadline))
        );
        if (!SignatureChecker.isValidSignatureNow(owner_, digest, signature)) revert PermitSignatureInvalid();
        _approve(owner_, spender, value);
    }
}
