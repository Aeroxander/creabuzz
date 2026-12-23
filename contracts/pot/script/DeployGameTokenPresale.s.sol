// SPDX-License-Identifier: MIT
pragma solidity 0.8.37;

import {Script} from "forge-std/Script.sol";
import {IERC20} from "oz5/token/ERC20/IERC20.sol";
import {GameTokenPresale} from "../src/GameTokenPresale.sol";

/// @notice Deploy a game's fixed-price presale. Required env: PRIVATE_KEY, GAME_TOKEN_ADDRESS, PRESALE_CURRENCY_ADDRESS,
/// PRESALE_OWNER (creator/operator), PRESALE_PROCEEDS (receives sale proceeds), PRESALE_CAP (base units of $GAME),
/// PRESALE_PRICE (currency base units per whole $GAME token). After deployment the owner approves the presale for
/// PRESALE_CAP and calls fund() to move the allocation into it.
contract DeployGameTokenPresale is Script {
    function run() external returns (GameTokenPresale presale) {
        uint256 deployerKey = vm.envUint("PRIVATE_KEY");
        IERC20 token = IERC20(vm.envAddress("GAME_TOKEN_ADDRESS"));
        IERC20 currency = IERC20(vm.envAddress("PRESALE_CURRENCY_ADDRESS"));
        address owner = vm.envAddress("PRESALE_OWNER");
        address proceeds = vm.envAddress("PRESALE_PROCEEDS");
        uint256 cap = vm.envUint("PRESALE_CAP");
        uint256 price = vm.envUint("PRESALE_PRICE");
        vm.startBroadcast(deployerKey);
        presale = new GameTokenPresale(token, currency, owner, proceeds, cap, price);
        vm.stopBroadcast();
    }
}
