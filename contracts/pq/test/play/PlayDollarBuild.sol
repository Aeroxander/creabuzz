// SPDX-License-Identifier: MIT
pragma solidity 0.8.37;

// Builds the pot's play dollar (contracts/pot/src/PlayDollar.sol), which pins compiler 0.8.37, so that the tests can
// deploy it with `deployCode("PlayDollar.sol:PlayDollar", ...)`. The compiler 0.8.30 that builds the account contracts
// cannot read it, so this file is the only one built with 0.8.37 (see foundry.toml). The tests hold the pot's own
// token, not a copy of it.
import {PlayDollar} from "pot/PlayDollar.sol";

/// @dev Names the import so that the build keeps it.
abstract contract PlayDollarBuild is PlayDollar {}
