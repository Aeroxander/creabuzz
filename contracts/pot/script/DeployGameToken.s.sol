// SPDX-License-Identifier: MIT
pragma solidity 0.8.37;

import {Script} from "forge-std/Script.sol";
import {GameToken} from "../src/GameToken.sol";

/// @notice Deploy a game's fixed-supply `$GAME` token. Required env: PRIVATE_KEY, GAME_TOKEN_NAME, GAME_TOKEN_SYMBOL,
/// GAME_TOKEN_HOLDER, GAME_TOKEN_SUPPLY (base units, 18 decimals). The holder is the launch/treasury address that will
/// fund the CCA tranches; the token itself has no owner.
contract DeployGameToken is Script {
    function run() external returns (GameToken token) {
        uint256 deployerKey = vm.envUint("PRIVATE_KEY");
        string memory name = vm.envString("GAME_TOKEN_NAME");
        string memory symbol = vm.envString("GAME_TOKEN_SYMBOL");
        address holder = vm.envAddress("GAME_TOKEN_HOLDER");
        uint256 supply = vm.envUint("GAME_TOKEN_SUPPLY");
        vm.startBroadcast(deployerKey);
        token = new GameToken(name, symbol, holder, supply);
        vm.stopBroadcast();
    }
}
