// SPDX-License-Identifier: MIT
pragma solidity 0.8.37;

import {Script} from "forge-std/Script.sol";
import {GameItems} from "../src/GameItems.sol";

/// @notice Deploy the game item store. Run against the target chain, e.g. Robinhood Chain (4663) or its testnet (46630):
///   forge script script/DeployGameItems.s.sol --rpc-url "$ROBINHOOD_RPC_URL" --broadcast
/// Required env: PRIVATE_KEY (deployer), GAME_ITEMS_TREASURY. Optional: GAME_ITEMS_OWNER (defaults to the deployer),
/// GAME_ITEMS_FEE_BPS (defaults to 0; at most 2000).
contract DeployGameItems is Script {
    function run() external returns (GameItems store) {
        uint256 deployerKey = vm.envUint("PRIVATE_KEY");
        address deployer = vm.addr(deployerKey);
        address owner = vm.envOr("GAME_ITEMS_OWNER", deployer);
        address payable treasury = payable(vm.envAddress("GAME_ITEMS_TREASURY"));
        uint16 feeBps = uint16(vm.envOr("GAME_ITEMS_FEE_BPS", uint256(0)));

        vm.startBroadcast(deployerKey);
        store = new GameItems(owner, treasury, feeBps);
        vm.stopBroadcast();
    }
}
