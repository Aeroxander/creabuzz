// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {CreabuzzPaywall, IERC20} from "../src/CreabuzzPaywall.sol";

/// @notice Deploys CreabuzzPaywall.
///
/// Environment:
/// - `PAYWALL_TOKEN`: payment token. Defaults to Circle USDC on Base
///   (8453) and Base Sepolia (84532); required on other chains.
/// - `PAYWALL_FEE_RECIPIENT`: receives the platform fee (required).
/// - `PAYWALL_FEE_BPS`: fee in basis points, at most 1000 (default 500).
///
/// ```bash
/// forge script script/DeployPaywall.s.sol --rpc-url $BASE_SEPOLIA_RPC \
///   --account deployer --broadcast --verify
/// ```
///
/// The contract has no owner: once deployed, nothing about it can change.
contract DeployPaywall is Script {
    address constant USDC_BASE = 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913;
    address constant USDC_BASE_SEPOLIA = 0x036CbD53842c5426634e7929541eC2318f3dCF7e;

    function defaultToken() internal view returns (address) {
        if (block.chainid == 8453) return USDC_BASE;
        if (block.chainid == 84532) return USDC_BASE_SEPOLIA;
        return address(0);
    }

    function run() external returns (CreabuzzPaywall paywall) {
        address token = vm.envOr("PAYWALL_TOKEN", defaultToken());
        require(token != address(0), "set PAYWALL_TOKEN for this chain");
        address feeRecipient = vm.envAddress("PAYWALL_FEE_RECIPIENT");
        uint16 feeBps = uint16(vm.envOr("PAYWALL_FEE_BPS", uint256(500)));

        vm.startBroadcast();
        paywall = new CreabuzzPaywall(IERC20(token), feeRecipient, feeBps);
        vm.stopBroadcast();

        console2.log("CreabuzzPaywall", address(paywall));
        console2.log("chain id", block.chainid);
        console2.log("token", token);
        console2.logBytes32(paywall.sealNamespace());
    }
}
