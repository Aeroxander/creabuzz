// SPDX-License-Identifier: MIT
pragma solidity 0.8.37;

import {Script} from "forge-std/Script.sol";
import {IERC20} from "oz5/token/ERC20/IERC20.sol";
import {Parts} from "pot/Parts.sol";
import {Launcher} from "pot/Launcher.sol";
import {PlanAccess, ILauncherPlans} from "../src/PlanAccess.sol";
import {AccessSales} from "../src/AccessSales.sol";
import {OperatorSet} from "../src/OperatorSet.sol";
import {TestDollar} from "./TestDollar.sol";

/// @notice The sales stack for Robinhood's test network (chain id 46630), or any chain with a limit of at least 49,152 bytes:
/// a dollar, the pot's Launcher in its real mode, the plan-access adapter, the sales contract with its signed-buy contract, and
/// the list of renewal operators. It launches no plan (people do that in the app). Steps, flags and the dry run on a local chain:
/// docs/next-version/DEPLOY-TEST-NETWORK.md, "Robinhood testnet, step by step".
///
/// **No key is read.** Broadcast with `--account <keystore name>` (or `--ledger`) and `--sender <its address>`; the broadcaster
/// deploys everything and, unless `ROBINHOOD_SALES_OWNER` says otherwise, is the AccessSales owner.
///
/// The pot's own play dollar refuses this chain (`PlayDollar` allows only a local chain and Sepolia), so unless `ROBINHOOD_DOLLAR` names
/// one, this deploys `TestDollar` (6 decimals, both permit forms, a faucet of 1,000 a day). The Launcher is deployed here too: on
/// a chain it does not list as a test network it runs in real mode (a time unit of 7 days), which is what this uses.
///
/// Environment (all optional): `ROBINHOOD_DOLLAR` (an existing 6-decimal dollar to use instead of deploying one), `ROBINHOOD_SALES_OWNER` (who owns
/// AccessSales and the operator list; default the broadcaster), `ROBINHOOD_PLATFORM` (who receives the pot's join fee; default the
/// broadcaster), `ROBINHOOD_PERIOD` (seconds in one access period; default 30 days), `ROBINHOOD_FILE` (where to write; default
/// `deployments/seal-robinhood-<chain id>.json`, git-ignored).
contract DeployRobinhood is Script {
    /// @notice The deploy was asked for a chain that cannot hold this stack as built (the sales contract is over 24,576 bytes).
    /// @dev Not a size check of the chain: only a refusal of Ethereum and Sepolia, whose limit is certain.
    error ChainTooSmall();
    /// @notice No dollar was named and the chain is not a known test chain: the deploy would make `TestDollar` (a faucet that gives
    /// 1,000 to anyone every day) the dollar of a chain that may be a main network, most likely through a mistyped node address.
    /// @param chainId The chain the node answered with.
    error NotATestChain(uint256 chainId);
    /// @notice `ROBINHOOD_PERIOD` does not fit in the 64 bits the plan-access adapter keeps it in (it would be cut short silently).
    /// @param period The period asked for.
    error PeriodTooLong(uint256 period);
    /// @notice A contract did not come out wired as the script meant (the deploy stopped before writing the file).
    /// @param what What was wrong, in words.
    error NotWired(string what);

    /// @notice What the script made and read back, next to what it meant to make (see `wiring`).
    struct Wired {
        address launcherQuote; // the dollar the Launcher reads
        address dollar; // the dollar meant
        address salesQuote; // the dollar the sales contract reads
        address salesOwner; // who owns the sales contract
        address orders; // the signed-buy contract the sales contract made
        address operatorsOwner; // who owns the operator list
        address wantedOwner; // who should own both
        bool launcherIsTest; // whether the Launcher counts this chain as a test network
        uint64 accessPeriod; // the adapter's period
        uint64 wantedPeriod; // the period meant
    }

    /// @notice What the deploy refuses before it starts, from values alone (no environment), so each refusal is testable on its own.
    /// Ethereum and Sepolia refuse a contract this size; without a named dollar only chain 46630 (Robinhood testnet) and a local
    /// chain (31337) are allowed, because `TestDollar` must never become the dollar of another chain.
    /// @param chainId The chain the node answered with.
    /// @param dollarOverride `ROBINHOOD_DOLLAR`, or zero.
    /// @param period `ROBINHOOD_PERIOD` as asked, before it is narrowed.
    function check(uint256 chainId, address dollarOverride, uint256 period) public pure {
        if (chainId == 1 || chainId == 11_155_111) revert ChainTooSmall();
        if (dollarOverride == address(0) && chainId != 46_630 && chainId != 31_337) revert NotATestChain(chainId);
        if (period > type(uint64).max) revert PeriodTooLong(period);
    }

    /// @notice What is wrong with what was made, in words, or an empty string when it is wired as meant. One condition per line.
    /// @param w What was made and what was meant.
    function wiring(Wired memory w) public pure returns (string memory) {
        if (w.launcherQuote != w.dollar) return "the Launcher is not in the dollar";
        if (w.salesQuote != w.dollar) return "the sales contract is not in the dollar";
        if (w.salesOwner != w.wantedOwner) return "the sales contract has another owner";
        if (w.orders == address(0)) return "the sales contract made no signed-buy contract";
        if (w.operatorsOwner != w.wantedOwner) return "the operator list has another owner";
        if (w.launcherIsTest) return "the Launcher counts this chain as a test network";
        if (w.accessPeriod != w.wantedPeriod) return "the plan-access adapter has another period";
        return "";
    }

    function run() external {
        address dollarOverride = vm.envOr("ROBINHOOD_DOLLAR", address(0));
        uint256 periodAsked = vm.envOr("ROBINHOOD_PERIOD", uint256(30 days));
        check(block.chainid, dollarOverride, periodAsked);
        // casting to 'uint64' is safe because `check` above refused a period over the largest uint64
        // forge-lint: disable-next-line(unsafe-typecast)
        uint64 period = uint64(periodAsked);

        vm.startBroadcast();
        (, address deployer,) = vm.readCallers();
        address salesOwner = vm.envOr("ROBINHOOD_SALES_OWNER", address(0));
        if (salesOwner == address(0)) salesOwner = deployer; // unset (or zero) means the broadcaster
        address platform = vm.envOr("ROBINHOOD_PLATFORM", address(0));
        if (platform == address(0)) platform = deployer;

        address dollar = dollarOverride == address(0) ? address(new TestDollar()) : dollarOverride;
        Launcher launcher = new Launcher(
            deployer,
            Launcher.Platform({quote: IERC20(dollar), platform: platform, feeBps: 200, unit: 7 days, agentUsd: 25e6}),
            new Parts()
        );
        PlanAccess access = new PlanAccess(ILauncherPlans(address(launcher)), period);
        uint256 accessBlock = block.number;
        AccessSales sales = new AccessSales(
            ILauncherPlans(address(launcher)),
            access,
            salesOwner,
            AccessSales.Split({platformBps: 500, keyBps: 0, storageBps: 0}),
            AccessSales.Sinks({platform: address(0), key: address(0), storageKeepers: address(0)})
        );
        uint256 salesBlock = block.number;
        OperatorSet operatorSet = new OperatorSet(salesOwner);
        vm.stopBroadcast();

        (IERC20 quote,,,,) = launcher.platform();
        string memory problem = wiring(
            Wired({
                launcherQuote: address(quote),
                dollar: dollar,
                salesQuote: sales.quote(),
                salesOwner: sales.owner(),
                orders: sales.orders(),
                operatorsOwner: operatorSet.owner(),
                wantedOwner: salesOwner,
                launcherIsTest: launcher.testNetwork(),
                accessPeriod: uint64(access.periodSeconds()),
                wantedPeriod: period
            })
        );
        if (bytes(problem).length != 0) revert NotWired(problem);

        string memory k = "robinhood";
        vm.serializeUint(k, "chainId", block.chainid);
        // `quote`, `launcher`: what CREATON_DEPLOYMENTS_FILE reads. `access`, `block`: what CREATON_SEAL_DEPLOYMENTS_FILE reads.
        vm.serializeAddress(k, "quote", dollar);
        vm.serializeBool(k, "dollarIsTest", dollarOverride == address(0));
        vm.serializeAddress(k, "launcher", address(launcher));
        vm.serializeAddress(k, "access", address(access));
        vm.serializeUint(k, "block", accessBlock);
        // The sales contract and the block a reader of its log starts at (VITE_CREATON_ACCESS_SALES and its FROM_BLOCK). `block`
        // and `salesBlock` are `block.number` as the script saw it: on a local chain the chain's own number, but on Robinhood
        // Chain it is the ETHEREUM block (ROBINHOOD-CHAIN.md 3) and a simulation reads another number again, so a log reader
        // must never start from them there. `blocksFrom` says so, and `scripts/robinhood-deployment.mjs` replaces both with the
        // blocks of the broadcast receipts and sets it to "receipts"; the web build refuses a file for any other chain without it.
        vm.serializeString(k, "blocksFrom", "script");
        vm.serializeAddress(k, "sales", address(sales));
        vm.serializeUint(k, "salesBlock", salesBlock);
        vm.serializeAddress(k, "orders", sales.orders());
        vm.serializeAddress(k, "salesOwner", salesOwner);
        vm.serializeAddress(k, "operatorSet", address(operatorSet));
        vm.serializeAddress(k, "platform", platform);
        vm.serializeUint(k, "periodSeconds", period);
        string memory out = vm.serializeAddress(k, "deployer", deployer);
        vm.createDir("deployments", true);
        vm.writeJson(
            out,
            vm.envOr(
                "ROBINHOOD_FILE", string.concat("deployments/seal-robinhood-", vm.toString(block.chainid), ".json")
            )
        );
    }
}
