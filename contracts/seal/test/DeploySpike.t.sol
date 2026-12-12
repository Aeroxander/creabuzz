// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {Test} from "forge-std/Test.sol";
import {Launcher} from "pot/Launcher.sol";
import {PlayDollar} from "pot/PlayDollar.sol";
import {PlanAccess} from "../src/PlanAccess.sol";
import {AccessSales} from "../src/AccessSales.sol";
import {DeploySpike} from "../script/DeploySpike.s.sol";

/// @notice Step 7 of docs/next-version/ACCESS-AND-PAYMENTS.md: the deploy script that the key server tests, the proofs and
/// the local loop run against anvil leaves a **working** AccessSales, wired to the same Launcher, PlanAccess and dollar as
/// everything else, and records it in the fixture file. The script is run in-process (its broadcasts act as the founders);
/// the fixture is written to a file of its own, so a fixture someone made with anvil is never touched.
contract DeploySpikeTest is Test {
    // Anvil's published development keys (they hold no value anywhere).
    uint256 internal constant KEY_A = 0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80;
    uint256 internal constant KEY_B = 0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d;
    string internal constant FILE = "deployments/deploy-spike-test.json";

    /// @dev One test function on purpose: the script reads the process environment, which every test in this run shares.
    function test_theDeployScriptLeavesAWorkingSalesContractAndRecordsIt() public {
        vm.setEnv("FOUNDER_A_KEY", vm.toString(bytes32(KEY_A)));
        vm.setEnv("FOUNDER_B_KEY", vm.toString(bytes32(KEY_B)));
        vm.setEnv("PERIOD", "86400");
        vm.setEnv("FIXTURE_FILE", FILE);
        address founderA = vm.addr(KEY_A);
        if (vm.exists(FILE)) vm.removeFile(FILE); // left by an earlier run that failed

        // 1. the defaults: founder A owns the contract
        new DeploySpike().run();
        string memory json = vm.readFile(FILE);
        AccessSales sales = AccessSales(vm.parseJsonAddress(json, ".sales"));
        PlanAccess access = PlanAccess(vm.parseJsonAddress(json, ".access"));
        Launcher launcher = Launcher(vm.parseJsonAddress(json, ".launcher"));
        PlayDollar usd = PlayDollar(vm.parseJsonAddress(json, ".usd"));
        bytes32 planA = vm.parseJsonBytes32(json, ".planA");

        assertGt(address(sales).code.length, 0, "the contract is there");
        assertTrue(address(sales) != address(access) && address(sales) != address(launcher), "its own address");
        assertEq(address(sales.launcher()), address(launcher), "the same Launcher as the adapter");
        assertEq(address(sales.planAccess()), address(access), "the adapter the periods pass through to");
        assertEq(sales.quote(), address(usd), "the same dollar");
        assertEq(sales.owner(), founderA, "the owner defaults to founder A");
        assertEq(vm.parseJsonAddress(json, ".salesOwner"), founderA, "and the fixture says so");
        assertEq(vm.parseJsonUint(json, ".salesBlock"), vm.parseJsonUint(json, ".block"), "the log is read from here");
        (AccessSales.Split memory split,,) = sales.currentSplit();
        assertEq(uint256(split.platformBps), 500, "5% to Creaton");
        assertEq(uint256(split.keyBps) + split.storageBps, 0, "nothing to operators that do not exist yet");
        assertEq(vm.parseJsonUint(json, ".chainId"), block.chainid);

        // The fields the key server tests and proofs read before this step are still there.
        assertEq(vm.parseJsonAddress(json, ".access"), address(access));
        assertEq(vm.parseJsonBytes32(json, ".planB") == bytes32(0), false);
        assertEq(planA, launcher.keyOf(founderA, "plan-a"));

        // 2. it works: founder A puts an item up, a person with play dollars buys it and the rule opens it
        vm.prank(founderA);
        sales.publishItem(planA, 0, 4e6, 0);
        address buyer = makeAddr("buyer");
        vm.startPrank(buyer);
        usd.faucet();
        usd.approve(address(sales), type(uint256).max);
        bytes memory id = sales.itemId(planA, 0);
        assertFalse(sales.hasAccess(buyer, id), "not before the buy");
        sales.buyItem(planA, 0, buyer, type(uint256).max, 10_000);
        vm.stopPrank();
        assertTrue(sales.hasAccess(buyer, id), "after the buy");
        assertEq(sales.owedOf(planA), 3_800_000, "95% of 4.00 is owed to the plan");

        // 3. SALES_OWNER names another owner
        address other = makeAddr("otherOwner");
        vm.setEnv("SALES_OWNER", vm.toString(other));
        new DeploySpike().run();
        json = vm.readFile(FILE);
        assertEq(AccessSales(vm.parseJsonAddress(json, ".sales")).owner(), other);
        assertEq(vm.parseJsonAddress(json, ".salesOwner"), other);

        vm.removeFile(FILE);
    }
}
