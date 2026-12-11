// SPDX-License-Identifier: MIT
pragma solidity 0.8.37;

import {Script} from "forge-std/Script.sol";
import {IERC20} from "oz5/token/ERC20/IERC20.sol";
import {PlayDollar} from "pot/PlayDollar.sol";
import {Parts} from "pot/Parts.sol";
import {Launcher} from "pot/Launcher.sol";
import {PlanAccess, ILauncherPlans} from "../src/PlanAccess.sol";

/// @notice Test-network fixture for the key server tests (docs/next-version/SEAL-SPIKE.md): the real pot (dollar, Launcher),
/// two plans launched by two founders, and the PlanAccess adapter. Run against a local anvil only; the keys come from the
/// environment and are anvil's well-known development keys. Writes `deployments/seal-spike-<chainid>.json`.
///
/// Environment: FOUNDER_A_KEY, FOUNDER_B_KEY (private keys), PERIOD (seconds, default 1 day).
contract DeploySpike is Script {
    function run() external {
        uint256 keyA = vm.envUint("FOUNDER_A_KEY");
        uint256 keyB = vm.envUint("FOUNDER_B_KEY");
        uint64 period = uint64(vm.envOr("PERIOD", uint256(1 days)));
        address founderA = vm.addr(keyA);
        address founderB = vm.addr(keyB);

        vm.startBroadcast(keyA);
        PlayDollar usd = new PlayDollar(founderA);
        Launcher launcher = new Launcher(
            founderA,
            Launcher.Platform({
                quote: IERC20(address(usd)), platform: founderA, feeBps: 200, unit: 7 days, agentUsd: 25e6
            }),
            new Parts()
        );
        PlanAccess access = new PlanAccess(ILauncherPlans(address(launcher)), period);
        uint256 deployedAt = block.number;
        bytes32 hash = launcher.settingsHash();
        (address sharesA,, address treasuryA,) =
            launcher.launch("plan-a", "Plan A", "PLA", Launcher.Terms({ratePpm: 1000, teamPool: 10_000_000e18}), hash);
        vm.stopBroadcast();

        vm.startBroadcast(keyB);
        (address sharesB,, address treasuryB,) =
            launcher.launch("plan-b", "Plan B", "PLB", Launcher.Terms({ratePpm: 1000, teamPool: 10_000_000e18}), hash);
        vm.stopBroadcast();

        string memory k = "spike";
        vm.serializeUint(k, "chainId", block.chainid);
        // The block the adapter was deployed in: where a reader of its log starts (the web build's VITE_CREATON_PLAN_ACCESS_FROM_BLOCK).
        vm.serializeUint(k, "block", deployedAt);
        vm.serializeAddress(k, "usd", address(usd));
        vm.serializeAddress(k, "launcher", address(launcher));
        vm.serializeAddress(k, "access", address(access));
        vm.serializeBytes32(k, "planA", launcher.keyOf(founderA, "plan-a"));
        vm.serializeBytes32(k, "planB", launcher.keyOf(founderB, "plan-b"));
        vm.serializeAddress(k, "treasuryA", treasuryA);
        vm.serializeAddress(k, "treasuryB", treasuryB);
        vm.serializeAddress(k, "sharesA", sharesA);
        string memory out = vm.serializeAddress(k, "sharesB", sharesB);
        vm.createDir("deployments", true);
        vm.writeJson(out, string.concat("deployments/seal-spike-", vm.toString(block.chainid), ".json"));
    }
}
