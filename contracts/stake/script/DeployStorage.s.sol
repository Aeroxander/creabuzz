// SPDX-License-Identifier: MIT
pragma solidity 0.8.37;

import {Script, console2} from "forge-std/Script.sol";
import {SafeCast} from "oz5/utils/math/SafeCast.sol";
import {StorageNetwork} from "../src/StorageNetwork.sol";
import {IPotTreasury} from "../src/Interfaces.sol";

/// @notice Deploys the storage network for Creaton's own pot: `StorageNetwork`, which makes its own `CreateStake`, which
/// makes its own `SlashPayout`. It holds no key and reads none: the operator supplies the sender on the command line
/// (`--private-key`, `--account` or `--ledger`) and, through the environment, the choices below. It prints the addresses
/// and the terms as one line of JSON (the keys `network`, `stake`, `payout`, `create`, `dollar`, `treasury`,
/// `moderator`, `chainId`, `block` and the settings below) and writes the same JSON to
/// `deployments/storage-<chainid>.json`, which an app build reads with `CREATON_STORAGE_DEPLOYMENTS_FILE`. `block` is the
/// chain's block when the script ran: the deployment lands after it, so it is a lower bound for the network's logs. When
/// the network's periods began (`genesis`) is read from the chain: it is the time of the block the deployment lands in,
/// which this script's own run cannot know.
///
/// Environment:
///   TREASURY     Creaton's own pot (a Treasury of `contracts/pot`): its Shares are CREATE, its dollar pays for deals.
///                Required.
///   MODERATOR    who may take a file down. Default on a test network: the sender. Required elsewhere.
///   PERIOD       seconds per period. Default 1 day.
///   WAIT         the stake's wait in seconds, longer than two periods. Default 21 days.
///   FEE_BPS      the pot's part of each proof's pay, in ten-thousandths. Default 1000 (10%). At most 3000.
///   PENALTY_X    a seat's penalty as a multiple of its price for the whole deal. Default 2. From 1 to 20.
///   MIN_STAKE    the least stake an operator may hold, in CREATE units (18 decimals). Default 1,000 CREATE.
///   PROVER_BPS   the prover's part of a slash, in ten-thousandths. Default 1000 (10%). At most 5000.
///
/// Example (a local test chain, short periods): `TREASURY=0x.. PERIOD=60 WAIT=150 forge script
/// script/DeployStorage.s.sol --rpc-url <anvil> --broadcast --private-key <a development key>`. scripts/storage-loop.sh
/// runs it that way.
contract DeployStorage is Script {
    function run() external returns (StorageNetwork net) {
        address treasury = vm.envAddress("TREASURY");
        uint256 period = vm.envOr("PERIOD", uint256(1 days));
        uint256 wait = vm.envOr("WAIT", uint256(21 days));
        uint256 feeBps = vm.envOr("FEE_BPS", uint256(1000));
        uint256 penaltyX = vm.envOr("PENALTY_X", uint256(2));
        uint256 minStake = vm.envOr("MIN_STAKE", uint256(1000e18));
        uint256 proverBps = vm.envOr("PROVER_BPS", uint256(1000));
        // a value too big for its field reverts here, before the broadcast starts, instead of being cut short; the
        // constructors check the rest (forge runs the whole script before it sends anything, so a refusal sends nothing)
        uint64 period64 = SafeCast.toUint64(period);
        uint64 wait64 = SafeCast.toUint64(wait);
        uint16 fee16 = SafeCast.toUint16(feeBps);
        uint16 penalty16 = SafeCast.toUint16(penaltyX);
        uint16 prover16 = SafeCast.toUint16(proverBps);

        vm.startBroadcast();
        (, address sender,) = vm.readCallers();
        bool testNet = block.chainid == 31_337 || block.chainid == 11_155_111;
        address moderator = testNet ? vm.envOr("MODERATOR", sender) : vm.envAddress("MODERATOR");
        net = new StorageNetwork(
            IPotTreasury(treasury), moderator, period64, fee16, penalty16, wait64, minStake, prover16
        );
        vm.stopBroadcast();

        string memory key = "storage";
        vm.serializeAddress(key, "network", address(net));
        vm.serializeAddress(key, "stake", address(net.stake()));
        vm.serializeAddress(key, "payout", address(net.stake().payout()));
        vm.serializeAddress(key, "create", address(net.stake().token()));
        vm.serializeAddress(key, "dollar", address(net.dollar()));
        vm.serializeAddress(key, "treasury", treasury);
        vm.serializeAddress(key, "moderator", moderator);
        vm.serializeUint(key, "chainId", block.chainid);
        vm.serializeUint(key, "block", block.number);
        vm.serializeUint(key, "period", period);
        vm.serializeUint(key, "wait", wait);
        vm.serializeUint(key, "feeBps", feeBps);
        vm.serializeUint(key, "penaltyX", penaltyX);
        vm.serializeUint(key, "proverBps", proverBps);
        string memory out = vm.serializeUint(key, "minStake", minStake);
        console2.log(out);
        vm.createDir("deployments", true);
        vm.writeJson(out, string.concat("deployments/storage-", vm.toString(block.chainid), ".json"));
    }
}
