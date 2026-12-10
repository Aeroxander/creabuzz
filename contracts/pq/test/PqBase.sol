// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {PQAccount, IPQKeyRegistry} from "../src/PQAccount.sol";
import {PQAccountFactory} from "../src/PQAccountFactory.sol";
import {PQKeyRegistry} from "../src/PQKeyRegistry.sol";
import {IMLDSA65Verifier} from "../src/IMLDSA65Verifier.sol";
import {ZKNOX_dilithium65} from "ethdilithium/ZKNOX_dilithium65.sol";

/// @dev The part of the pot's play dollar the tests use (`contracts/pot/src/PlayDollar.sol`, 6 decimals).
interface IPlayDollar {
    function mint(address to, uint256 amount) external;
    function faucet() external;
    function balanceOf(address who) external view returns (uint256);
    function totalSupply() external view returns (uint256);
    function transfer(address to, uint256 amount) external returns (bool);
    function decimals() external view returns (uint8);
}

/// @notice The stack the tests run against: the real Keccak helper, the real ZKNOX verifier, the real key registry and
/// the real factory, deployed in the order `script/DeployPq.s.sol` uses. Signatures come from
/// `test/helpers/sign.mjs`, which uses the shared core code (`packages/creaton-core/src/pq`), so the contracts and the
/// code the browser and the agent run are tested against each other.
abstract contract PqStack is Test {
    /// A key the tests hold: its seed (test data), public key, expanded key and the hash an account stores.
    struct Key {
        bytes32 seed;
        bytes pk;
        bytes ex;
        bytes32 hash;
    }

    address internal helper;
    ZKNOX_dilithium65 internal verifier;
    PQKeyRegistry internal registry;
    PQAccountFactory internal factory;

    uint64 internal constant RECOVERY_DELAY = 1 hours;
    bytes32 internal constant SALT = keccak256("creaton pq test salt");
    uint256 internal constant START = 1_800_000_000;

    /// @dev The fixed seed the core tests use too (bytes 1 to 32): both sides must find the same expanded key.
    bytes32 internal constant FIXED_SEED = 0x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20;
    /// @dev What the registry must derive for it, and what `mldsa.test.mjs` pins in the core.
    bytes32 internal constant FIXED_KEY_HASH = 0x5ba41e8468a0883d3976ac4121305cd3acc65df7b815b16fcd6c107cb90012b8;

    function _deployStack() internal {
        vm.warp(START);
        bytes memory runtime = vm.parseBytes(string.concat("0x", vm.readFile("vendor/ethdilithium/test/f1600_170.hex")));
        bytes memory init = abi.encodePacked(hex"61", uint16(runtime.length), hex"8061000b5f395ff3", runtime);
        address h;
        assembly ("memory-safe") {
            h := create(0, add(init, 32), mload(init))
        }
        require(h != address(0), "helper not created");
        helper = h;
        verifier = new ZKNOX_dilithium65(helper);
        registry = new PQKeyRegistry(helper);
        factory = new PQAccountFactory(IMLDSA65Verifier(address(verifier)), IPQKeyRegistry(address(registry)));
    }

    /// The keys for these seeds, from the core code.
    function _keys(bytes32[] memory seeds) internal returns (Key[] memory ks) {
        string[] memory cmd = new string[](3 + seeds.length);
        cmd[0] = "node";
        cmd[1] = "test/helpers/sign.mjs";
        cmd[2] = "keys";
        for (uint256 i = 0; i < seeds.length; i++) {
            cmd[3 + i] = vm.toString(seeds[i]);
        }
        (bytes[] memory pks, bytes[] memory exs) = abi.decode(vm.ffi(cmd), (bytes[], bytes[]));
        ks = new Key[](seeds.length);
        for (uint256 i = 0; i < seeds.length; i++) {
            ks[i] = Key({seed: seeds[i], pk: pks[i], ex: exs[i], hash: keccak256(exs[i])});
        }
    }

    function _key(bytes32 seed) internal returns (Key memory k) {
        bytes32[] memory seeds = new bytes32[](1);
        seeds[0] = seed;
        k = _keys(seeds)[0];
    }

    function _register(Key memory k) internal {
        assertEq(registry.register(k.pk), k.hash, "the registry derives the hash the core derives");
    }

    // ---- signing -----------------------------------------------------------------------------------------------

    /// A signature of `kind`, over the values in `kv` (`key=value` pairs), made by `signer` with context `role`
    /// (`"-"`: the kind's own role), for the stated chain, account, epoch and nonce.
    function _sign(
        Key memory signer,
        string memory role,
        string memory kind,
        uint256 chainId,
        address account,
        uint32 epoch,
        uint64 nonce,
        string[] memory kv
    ) internal returns (bytes memory) {
        string[] memory full = new string[](10 + kv.length);
        full[0] = "node";
        full[1] = "test/helpers/sign.mjs";
        full[2] = "sign";
        full[3] = vm.toString(signer.seed);
        full[4] = role;
        full[5] = kind;
        full[6] = vm.toString(chainId);
        full[7] = vm.toString(account);
        full[8] = vm.toString(uint256(epoch));
        full[9] = vm.toString(uint256(nonce));
        for (uint256 i = 0; i < kv.length; i++) {
            full[10 + i] = kv[i];
        }
        return vm.ffi(full);
    }

    /// The bytes core code would have this kind sign.
    function _coreMessage(
        string memory kind,
        uint256 chainId,
        address account,
        uint32 epoch,
        uint64 nonce,
        string[] memory kv
    ) internal returns (bytes memory) {
        string[] memory full = new string[](8 + kv.length);
        full[0] = "node";
        full[1] = "test/helpers/sign.mjs";
        full[2] = "message";
        full[3] = kind;
        full[4] = vm.toString(chainId);
        full[5] = vm.toString(account);
        full[6] = vm.toString(uint256(epoch));
        full[7] = vm.toString(uint256(nonce));
        for (uint256 i = 0; i < kv.length; i++) {
            full[8 + i] = kv[i];
        }
        return vm.ffi(full);
    }

    function _kv(string memory a, string memory av) internal pure returns (string[] memory kv) {
        kv = new string[](1);
        kv[0] = string.concat(a, "=", av);
    }

    /// `kv` with one more pair.
    function _plus(string[] memory kv, string memory k, string memory v) internal pure returns (string[] memory out) {
        out = new string[](kv.length + 1);
        for (uint256 i = 0; i < kv.length; i++) {
            out[i] = kv[i];
        }
        out[kv.length] = string.concat(k, "=", v);
    }

    /// The only value a message of some kinds has: its deadline.
    function _d(uint48 deadline) internal pure returns (string[] memory) {
        return _kv("deadline", vm.toString(uint256(deadline)));
    }

    function _u(uint256 v) internal pure returns (string memory) {
        return vm.toString(v);
    }

    function _a(address v) internal pure returns (string memory) {
        return vm.toString(v);
    }

    function _b(bytes32 v) internal pure returns (string memory) {
        return vm.toString(v);
    }
}

/// @notice A stack with an account on it: an owner key, a recovery key and an agent's key (the operator), the pot's play
/// dollar, and an account holding 1,000 of them.
abstract contract PqBase is PqStack {
    IPlayDollar internal dollar;
    PQAccount internal account;
    Key internal owner;
    Key internal recovery;
    Key internal agent;

    address internal constant FOUNDER = address(0xF0);
    address internal constant SHOP = address(0x5110);
    address internal constant SHOP2 = address(0x5111);
    address internal constant STRANGER = address(0xBAD);
    uint128 internal constant FUNDED = 1000e6;

    /// Where forge puts the pot's play dollar (built by test/play/PlayDollarBuild.sol).
    string internal constant PLAY_DOLLAR_ARTIFACT = "out/PlayDollar.sol/PlayDollar.json";

    /// Said when the play dollar's build is missing, instead of forge's "failed to read" from deep inside setUp.
    string internal constant PLAY_DOLLAR_NOT_BUILT =
        "The play dollar is not built yet. A test run that names a file or a test builds only what that test imports, "
        "and the play dollar needs compiler 0.8.37. Run `forge build` once (or a plain `forge test`), then run this again.";

    /// Stops with a sentence that says what to do when the build at `path` is not there.
    function _requirePlayDollarBuild(string memory path) internal view {
        if (!vm.exists(path)) revert(PLAY_DOLLAR_NOT_BUILT);
    }

    function setUp() public virtual {
        _deployStack();
        _requirePlayDollarBuild(PLAY_DOLLAR_ARTIFACT);
        dollar = IPlayDollar(deployCode(PLAY_DOLLAR_ARTIFACT, abi.encode(address(this))));
        bytes32[] memory seeds = new bytes32[](3);
        seeds[0] = keccak256("creaton pq test owner");
        seeds[1] = keccak256("creaton pq test recovery");
        seeds[2] = keccak256("creaton pq test agent");
        Key[] memory ks = _keys(seeds);
        owner = ks[0];
        recovery = ks[1];
        agent = ks[2];
        _register(owner);
        _register(recovery);
        _register(agent);
        account = PQAccount(factory.create(owner.hash, recovery.hash, RECOVERY_DELAY, SALT));
        dollar.mint(address(account), FUNDED);
    }

    // ---- ready-made calls --------------------------------------------------------------------------------------

    function _deadline() internal view returns (uint48) {
        return uint48(block.timestamp + 1 hours);
    }

    function _recipients1() internal pure returns (address[] memory r) {
        r = new address[](1);
        r[0] = SHOP;
    }

    function _recipients2() internal pure returns (address[] memory r) {
        r = new address[](2);
        r[0] = SHOP;
        r[1] = SHOP2;
    }

    function _csv(address[] memory r) internal pure returns (string memory out) {
        for (uint256 i = 0; i < r.length; i++) {
            out = string.concat(out, i == 0 ? "" : ",", vm.toString(r[i]));
        }
    }

    function _params(
        bytes32 grantId,
        Key memory operator,
        address[] memory recipients,
        uint128 maxPerPayment,
        uint128 total,
        uint48 validAfter,
        uint48 validUntil
    ) internal view returns (PQAccount.GrantParams memory) {
        return PQAccount.GrantParams({
            grantId: grantId,
            operatorKeyHash: operator.hash,
            token: address(dollar),
            recipients: recipients,
            maxPerPayment: maxPerPayment,
            totalAllowance: total,
            validAfter: validAfter,
            validUntil: validUntil
        });
    }

    function _grantValues(PQAccount.GrantParams memory p, uint48 deadline) internal pure returns (string[] memory kv) {
        kv = new string[](9);
        kv[0] = string.concat("deadline=", vm.toString(uint256(deadline)));
        kv[1] = string.concat("grantId=", vm.toString(p.grantId));
        kv[2] = string.concat("operatorKeyHash=", vm.toString(p.operatorKeyHash));
        kv[3] = string.concat("token=", vm.toString(p.token));
        kv[4] = string.concat("recipients=", _csv(p.recipients));
        kv[5] = string.concat("maxPerPayment=", vm.toString(uint256(p.maxPerPayment)));
        kv[6] = string.concat("totalAllowance=", vm.toString(uint256(p.totalAllowance)));
        kv[7] = string.concat("validAfter=", vm.toString(uint256(p.validAfter)));
        kv[8] = string.concat("validUntil=", vm.toString(uint256(p.validUntil)));
    }

    /// The owner's signature of a kind, for the account as it stands now.
    function _ownerSig(string memory kind, string[] memory kv) internal returns (bytes memory) {
        return _sign(owner, "-", kind, block.chainid, address(account), account.epoch(), account.ownerNonce(), kv);
    }

    function _ownerSigFor(Key memory who, string memory kind, string[] memory kv) internal returns (bytes memory) {
        return _sign(who, "-", kind, block.chainid, address(account), account.epoch(), account.ownerNonce(), kv);
    }

    function _grant(PQAccount.GrantParams memory p) internal {
        uint48 dl = _deadline();
        account.grant(p, dl, owner.ex, _ownerSig("grant", _grantValues(p, dl)));
    }

    /// A standard grant for the agent: pays SHOP and SHOP2, at most 100 at a time and 250 in all, valid from now for a day.
    function _stdGrant(bytes32 id) internal returns (PQAccount.GrantParams memory p) {
        p = _params(
            id, agent, _recipients2(), 100e6, 250e6, uint48(block.timestamp), uint48(block.timestamp + 1 days)
        );
        _grant(p);
    }

    function _payKv(bytes32 grantId, address token, address to, uint128 amount, uint48 deadline)
        internal
        pure
        returns (string[] memory kv)
    {
        kv = new string[](5);
        kv[0] = string.concat("deadline=", vm.toString(uint256(deadline)));
        kv[1] = string.concat("grantId=", vm.toString(grantId));
        kv[2] = string.concat("token=", vm.toString(token));
        kv[3] = string.concat("to=", vm.toString(to));
        kv[4] = string.concat("amount=", vm.toString(uint256(amount)));
    }

    function _paySigFor(Key memory who, bytes32 grantId, address to, uint128 amount, uint48 deadline)
        internal
        returns (bytes memory)
    {
        (PQAccount.Grant memory g,,) = account.getGrant(grantId);
        string[] memory kv = _payKv(grantId, g.token, to, amount, deadline);
        return _sign(who, "-", "pay", block.chainid, address(account), account.epoch(), g.nonce, kv);
    }

    /// The agent signs and pays: a payment as it would be relayed by anyone.
    function _pay(bytes32 grantId, address to, uint128 amount) internal {
        uint48 dl = _deadline();
        bytes memory sig = _paySigFor(agent, grantId, to, amount, dl);
        account.pay(grantId, to, amount, dl, agent.ex, sig);
    }

    function _bal(address who) internal view returns (uint256) {
        return dollar.balanceOf(who);
    }
}
