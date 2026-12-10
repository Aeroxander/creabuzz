// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {PqPins} from "./PqPins.sol";
import {PQAccountFactory} from "../src/PQAccountFactory.sol";

/// @notice Deploys Creaton's copy of GRIFT's post-quantum account contracts on a test chain: the Keccak-f[1600] helper,
/// the ML-DSA-65 verifier, the key registry and the factory (whose constructor makes the account implementation).
/// Unaudited, test networks only (docs/next-version/PQ-AGENT-WALLET.md).
///
/// It holds no key and reads none: the sender comes from the command line (`--private-key`, `--account`, `--ledger`).
/// Only pinned code can be deployed: the creation code is read from the pin build (`out-pin`, built with
/// `FOUNDRY_PROFILE=pin forge build --skip test --skip script src vendor/ethdilithium/src/ZKNOX_dilithium65.sol`, or by
/// `node scripts/pq-pins-check.mjs --build-to contracts/pq/out-pin`), and before the file is written every deployed
/// contract is checked against `pins.json`. Forge runs the whole script before it sends anything, so a refusal at any
/// point sends nothing.
///
/// It refuses any chain that is not a test chain (31337 or 11155111), as the pot's play dollar does.
///
/// It writes `deployments/pq-<chainid>.json` and prints the same JSON on one line: `factory`, `implementation`,
/// `registry`, `verifier`, `helper`, `chainId`, `block` (the chain's block when the script ran: a lower bound for the
/// contracts' logs) and `pins` (the version `pins.json` names). An app or an agent names the network with the factory
/// address: it reads the other addresses from the factory and checks every code against `pins.json` again.
///
/// Environment (all optional):
///   PLAY_DOLLAR       the pot's play dollar the accounts will hold. For the record only: written to the file.
///   PQ_PIN_OUT        the pin build's output folder. Default `out-pin`.
///   PQ_PINS_FILE      the pins file. Default `pins.json`.
///   DEPLOYMENTS_DIR   where the JSON goes. Default `deployments`.
///
/// Example (a local chain): `anvil --code-size-limit` is not needed, every runtime is under 24,576 bytes; then
/// `forge script script/DeployPq.s.sol --rpc-url http://127.0.0.1:8545 --broadcast --private-key <a development key>`.
/// scripts/pq-loop.sh runs it that way.
contract DeployPq is Script {
    /// @notice The contracts this script made.
    struct Deployed {
        address helper;
        address verifier;
        address registry;
        address factory;
        address implementation;
    }

    /// @notice This is not a test chain.
    error NotATestChain(uint256 chainId);
    /// @notice A file the script needs is not there.
    error PinBuildMissing(string path);
    /// @notice A contract could not be created.
    error CreateFailed(string name);

    /// Where the script reads from and writes to. `run` fills it from the environment; the tests fill it directly.
    struct Config {
        string pinOut;
        string pinsFile;
        string dir;
        address dollar;
    }

    function run() external returns (Deployed memory) {
        return deploy(
            Config({
                pinOut: vm.envOr("PQ_PIN_OUT", string("out-pin")),
                pinsFile: vm.envOr("PQ_PINS_FILE", string("pins.json")),
                dir: vm.envOr("DEPLOYMENTS_DIR", string("deployments")),
                dollar: vm.envOr("PLAY_DOLLAR", address(0))
            })
        );
    }

    function deploy(Config memory c) public returns (Deployed memory d) {
        if (block.chainid != 31_337 && block.chainid != 11_155_111) revert NotATestChain(block.chainid);
        string memory pins = _read(c.pinsFile);
        Codes memory codes = _codes(c.pinOut);

        d = _deploy(codes, PqPins.helperCodeHash(pins));
        d.implementation = address(PQAccountFactory(d.factory).IMPLEMENTATION());

        PqPins.requirePinned(pins, "verifier", d.verifier);
        PqPins.requirePinned(pins, "registry", d.registry);
        PqPins.requirePinned(pins, "factory", d.factory);
        PqPins.requirePinned(pins, "implementation", d.implementation);

        _write(d, PqPins.version(pins), c.dir, c.dollar);
    }

    /// The creation code of each contract and the helper's init code, all read before anything is sent.
    struct Codes {
        bytes helperInit;
        bytes verifier;
        bytes registry;
        bytes factory;
    }

    function _codes(string memory pinOut) internal view returns (Codes memory c) {
        bytes memory runtime =
            vm.parseBytes(string.concat("0x", _read("vendor/ethdilithium/test/f1600_170.hex")));
        // the helper's init code: PUSH2 length, DUP1, PUSH2 offset, PUSH0, CODECOPY, PUSH0, RETURN, then the runtime
        c.helperInit = abi.encodePacked(hex"61", uint16(runtime.length), hex"8061000b5f395ff3", runtime);
        c.verifier = _creationCode(pinOut, "ZKNOX_dilithium65");
        c.registry = _creationCode(pinOut, "PQKeyRegistry");
        c.factory = _creationCode(pinOut, "PQAccountFactory");
    }

    function _deploy(Codes memory c, bytes32 helperHash) internal returns (Deployed memory d) {
        vm.startBroadcast();
        d.helper = _create(c.helperInit, "helper");
        if (d.helper.codehash != helperHash) revert PqPins.WrongCode("helper", helperHash, d.helper.codehash);
        d.verifier = _create(abi.encodePacked(c.verifier, abi.encode(d.helper)), "verifier");
        d.registry = _create(abi.encodePacked(c.registry, abi.encode(d.helper)), "registry");
        d.factory = _create(abi.encodePacked(c.factory, abi.encode(d.verifier, d.registry)), "factory");
        vm.stopBroadcast();
    }

    function _write(Deployed memory d, string memory pinsVersion, string memory dir, address dollar) internal {
        string memory key = "pq";
        vm.serializeAddress(key, "factory", d.factory);
        vm.serializeAddress(key, "implementation", d.implementation);
        vm.serializeAddress(key, "registry", d.registry);
        vm.serializeAddress(key, "verifier", d.verifier);
        vm.serializeAddress(key, "helper", d.helper);
        if (dollar != address(0)) vm.serializeAddress(key, "dollar", dollar);
        vm.serializeUint(key, "chainId", block.chainid);
        vm.serializeUint(key, "block", block.number);
        string memory out = vm.serializeString(key, "pins", pinsVersion);
        console2.log(out);
        vm.createDir(dir, true);
        vm.writeJson(out, string.concat(dir, "/pq-", vm.toString(block.chainid), ".json"));
    }

    function _read(string memory path) internal view returns (string memory) {
        if (!vm.exists(path)) revert PinBuildMissing(path);
        return vm.readFile(path);
    }

    /// A contract's creation code from the pin build's artifact.
    function _creationCode(string memory pinOut, string memory name) internal view returns (bytes memory code) {
        string memory path = string.concat(pinOut, "/", name, ".sol/", name, ".json");
        code = vm.parseJsonBytes(_read(path), ".bytecode.object");
        if (code.length == 0) revert PinBuildMissing(path);
    }

    function _create(bytes memory initCode, string memory name) internal returns (address created) {
        assembly ("memory-safe") {
            created := create(0, add(initCode, 32), mload(initCode))
        }
        if (created == address(0)) revert CreateFailed(name);
    }
}
