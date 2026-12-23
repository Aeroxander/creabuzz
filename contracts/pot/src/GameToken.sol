// SPDX-License-Identifier: MIT
pragma solidity 0.8.37;

import {ERC20} from "oz5/token/ERC20/ERC20.sol";

/// @title GameToken
/// @notice A game's own `$GAME` token: a plain, fixed-supply ERC-20. The whole supply is minted once to the holder
/// named at construction (the game's launch/treasury address); there is no owner and no later mint or pause. The token
/// has no claim on a project's pot — pot Shares stay separate (see docs/game-token-launch.md).
///
/// This is the token side of the v1 game-coin plan. Supply splits, the CCA tranche controller and vesting/terms are
/// decided by the launch campaign and its holder; this contract does not encode them. `$CREATE` remains the platform
/// token (not this contract).
contract GameToken is ERC20 {
    error BadSetup();

    /// @param name_ The token's display name, e.g. "Orb Collect".
    /// @param symbol_ Its ticker, e.g. "ORB".
    /// @param holder_ Receives the entire supply; must not be zero.
    /// @param initialSupply_ Total supply in base units (18 decimals); must be positive.
    constructor(string memory name_, string memory symbol_, address holder_, uint256 initialSupply_)
        ERC20(name_, symbol_)
    {
        if (holder_ == address(0) || initialSupply_ == 0) revert BadSetup();
        _mint(holder_, initialSupply_);
    }
}
