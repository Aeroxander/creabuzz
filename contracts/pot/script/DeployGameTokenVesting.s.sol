// SPDX-License-Identifier: MIT
pragma solidity 0.8.37;

import {Script} from "forge-std/Script.sol";
import {IERC20} from "oz5/token/ERC20/IERC20.sol";
import {GameTokenVesting} from "../src/GameTokenVesting.sol";

/// @notice Deploy a non-revocable linear vesting allocation for `$GAME`. Required env: PRIVATE_KEY,
/// GAME_TOKEN_ADDRESS, VESTING_BENEFICIARY, VESTING_START (unix), VESTING_CLIFF (unix), VESTING_DURATION (seconds),
/// VESTING_TOTAL (base units). The deployer must hold/approve the allocation; this script approves and funds it.
contract DeployGameTokenVesting is Script {
    function run() external returns (GameTokenVesting vesting) {
        uint256 deployerKey = vm.envUint("PRIVATE_KEY");
        IERC20 token = IERC20(vm.envAddress("GAME_TOKEN_ADDRESS"));
        address beneficiary = vm.envAddress("VESTING_BENEFICIARY");
        uint256 start = vm.envUint("VESTING_START");
        uint256 cliff = vm.envUint("VESTING_CLIFF");
        uint256 duration = vm.envUint("VESTING_DURATION");
        uint256 total = vm.envUint("VESTING_TOTAL");
        vm.startBroadcast(deployerKey);
        vesting = new GameTokenVesting(token, beneficiary, start, cliff, duration, total);
        token.approve(address(vesting), total);
        vesting.fund();
        vm.stopBroadcast();
    }
}
