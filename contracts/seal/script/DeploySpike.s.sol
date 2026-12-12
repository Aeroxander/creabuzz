// SPDX-License-Identifier: MIT
pragma solidity 0.8.37;

import {Script} from "forge-std/Script.sol";
import {IERC20} from "oz5/token/ERC20/IERC20.sol";
import {PlayDollar} from "pot/PlayDollar.sol";
import {Parts} from "pot/Parts.sol";
import {Launcher} from "pot/Launcher.sol";
import {PlanAccess, ILauncherPlans} from "../src/PlanAccess.sol";
import {AccessSales} from "../src/AccessSales.sol";
import {OperatorSet} from "../src/OperatorSet.sol";

/// @notice Test-network fixture for the key server tests (docs/next-version/SEAL-SPIKE.md): the real pot (dollar, Launcher),
/// two plans launched by two founders, the PlanAccess adapter and the AccessSales contract that sells items, passes and
/// subscriptions beside it (docs/next-version/ACCESS-AND-PAYMENTS.md; the launch split of 5% to Creaton, none to key or storage
/// keepers, and no sinks yet) and the list of renewal operators it can ask (`OperatorSet`, owned by the same key as
/// AccessSales, empty, and not yet pointed at: the owner proposes the list and the operators' slice after the deploy, and they
/// apply 14 days later; docs/next-version/OPERATOR-RENEWALS.md). Run against a local anvil only; the keys come from the environment and are anvil's well-known
/// development keys. Writes `deployments/seal-spike-<chainid>.json` (or the file named by FIXTURE_FILE).
///
/// Environment: FOUNDER_A_KEY, FOUNDER_B_KEY (private keys), PERIOD (seconds, default 1 day), SALES_OWNER (the address that
/// owns AccessSales, default founder A), FIXTURE_FILE (where to write, default as above).
contract DeploySpike is Script {
    function run() external {
        uint256 keyA = vm.envUint("FOUNDER_A_KEY");
        uint256 keyB = vm.envUint("FOUNDER_B_KEY");
        uint64 period = uint64(vm.envOr("PERIOD", uint256(1 days)));
        address founderA = vm.addr(keyA);
        address founderB = vm.addr(keyB);
        address salesOwner = vm.envOr("SALES_OWNER", founderA);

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
        AccessSales sales = new AccessSales(
            ILauncherPlans(address(launcher)),
            access,
            salesOwner,
            AccessSales.Split({platformBps: 500, keyBps: 0, storageBps: 0}),
            AccessSales.Sinks({platform: address(0), key: address(0), storageKeepers: address(0)})
        );
        uint256 salesDeployedAt = block.number;
        // The launch list of renewal operators. Empty, and AccessSales is not pointed at it yet.
        OperatorSet operatorSet = new OperatorSet(salesOwner);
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
        // The sales contract: where its key-server address list and the web build's VITE_CREATON_ACCESS_SALES point, and the
        // block a reader of its log starts at (VITE_CREATON_ACCESS_SALES_FROM_BLOCK).
        vm.serializeAddress(k, "sales", address(sales));
        vm.serializeUint(k, "salesBlock", salesDeployedAt);
        // The signed-buy contract the sales contract made in its constructor (OPERATOR-RENEWALS.md section 8): the verifying
        // address of an order's signature domain, and where a relayer submits `fill`.
        vm.serializeAddress(k, "orders", sales.orders());
        vm.serializeAddress(k, "salesOwner", salesOwner);
        // The list of renewal operators the owner points the sales contract at (`proposeOperators`, 14 days' notice).
        vm.serializeAddress(k, "operatorSet", address(operatorSet));
        vm.serializeBytes32(k, "planA", launcher.keyOf(founderA, "plan-a"));
        vm.serializeBytes32(k, "planB", launcher.keyOf(founderB, "plan-b"));
        vm.serializeAddress(k, "treasuryA", treasuryA);
        vm.serializeAddress(k, "treasuryB", treasuryB);
        vm.serializeAddress(k, "sharesA", sharesA);
        string memory out = vm.serializeAddress(k, "sharesB", sharesB);
        vm.createDir("deployments", true);
        vm.writeJson(
            out, vm.envOr("FIXTURE_FILE", string.concat("deployments/seal-spike-", vm.toString(block.chainid), ".json"))
        );
    }
}
