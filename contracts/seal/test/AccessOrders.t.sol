// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {SignatureChecker} from "oz5/utils/cryptography/SignatureChecker.sol";
import {QuoteToken} from "potTest/mocks/QuoteToken.sol";
import {AccessSalesFixture} from "./AccessSalesFixture.sol";
import {IERC20Permit} from "oz5/token/ERC20/extensions/IERC20Permit.sol";
import {
    PermitCore,
    PermitDollar,
    PermitDollarVrsOnly,
    PermitDollarBytesOnly,
    Wallet1271
} from "./AccessOrdersMocks.sol";
import {AccessSales} from "../src/AccessSales.sol";
import {AccessOrders, IERC20PermitBytes} from "../src/AccessOrders.sol";
import {KIND_ITEM, KIND_PASS, KIND_SUBSCRIBE, KIND_GIFT, Purchase} from "../src/AccessOrderTypes.sol";

/// @notice The world every signed-buy test starts in (docs/next-version/OPERATOR-RENEWALS.md, section 8): the pot world of
/// `AccessSalesFixture`, plan A with one item at 4.00, passes and a subscription at 8.00, plan B with a subscription at 8.00, and
/// a buyer who has dollars, **no ETH** and no allowance, and signs with the first anvil key. A relayer submits their orders.
abstract contract AccessOrdersBase is AccessSalesFixture {
    /// @dev The first anvil key: the buyer of the shared vectors (8.6).
    uint256 internal constant KEY = 0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80;
    uint256 internal constant OTHER_KEY = 0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d;
    uint256 internal constant PRICE = 4e6;
    uint256 internal constant SUB = 8e6;
    uint8 internal constant ROLE_RELAYED = 3;
    uint256 internal constant SUBSCRIPTION_REASON = 4;

    AccessOrders internal orders;
    address internal buyer;
    address internal relayer = makeAddr("relayer");
    uint32 internal item;

    function setUp() public virtual override {
        super.setUp();
        orders = AccessOrders(sales.orders());
        buyer = vm.addr(KEY);
        vm.deal(buyer, 0);
        vm.startPrank(founderA);
        sales.setSubscription(planA, uint64(SUB));
        sales.setPassPrices(planA, 20e6, 40e6, 80e6);
        vm.stopPrank();
        vm.prank(founderB);
        sales.setSubscription(planB, uint64(SUB));
        item = _publish(uint64(PRICE), 0);
        usd.mint(buyer, 1000e6);
    }

    // ---- orders

    function _order(uint8 kind, uint32 number, uint8 scope, uint8 months, address to, uint256 maxPrice, uint256 nonce)
        internal
        view
        returns (AccessOrders.Order memory)
    {
        return AccessOrders.Order({
            buyer: buyer,
            kind: kind,
            plan: planA,
            number: number,
            scope: scope,
            months: months,
            to: to,
            maxPrice: maxPrice,
            maxCutBps: 500,
            nonce: nonce,
            deadline: uint64(block.timestamp + 30 minutes)
        });
    }

    function _itemOrder(uint256 nonce) internal view returns (AccessOrders.Order memory) {
        return _order(KIND_ITEM, item, 0, 0, buyer, PRICE, nonce);
    }

    function _subOrder(uint256 nonce) internal view returns (AccessOrders.Order memory) {
        return _order(KIND_SUBSCRIBE, 0, 0, 0, buyer, SUB, nonce);
    }

    function _sign(uint256 key, AccessOrders.Order memory o) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, orders.hashOrder(o));
        return abi.encodePacked(r, s, v);
    }

    function _none() internal pure returns (AccessOrders.Permit memory) {
        return AccessOrders.Permit(0, 0, "");
    }

    /// @dev The relayer fills an order the buyer signed, with no permit.
    function _fill(AccessOrders.Order memory o) internal {
        bytes memory sig = _sign(KEY, o);
        vm.prank(relayer);
        orders.fill(o, sig, _none());
    }

    function _approve(address who, uint256 value) internal {
        vm.prank(who);
        usd.approve(address(sales), value);
    }

    function _allowance(address who) internal view returns (uint256) {
        return usd.allowance(who, address(sales));
    }

    function _free(address who, uint256 nonce) internal view returns (bool) {
        return orders.nonceWord(who, nonce >> 8) & (uint256(1) << (nonce & 255)) == 0;
    }

    /// @dev `key`'s signature of a permit by `owner` for the sales contract, in the pieces both forms are made of.
    function _permitParts(address owner, uint256 key, uint256 value, uint256 deadline)
        internal
        view
        returns (uint8 v, bytes32 r, bytes32 s)
    {
        PermitCore token = PermitCore(address(usd));
        bytes32 structHash =
            keccak256(abi.encode(token.PERMIT_TYPEHASH(), owner, address(sales), value, token.nonces(owner), deadline));
        (v, r, s) = vm.sign(key, keccak256(abi.encodePacked("\x19\x01", token.DOMAIN_SEPARATOR(), structHash)));
    }

    /// @dev A permit with the 65-byte signature, which `AccessOrders` sends through the standard (v, r, s) form.
    function _permit65(uint256 key, uint256 value, uint256 deadline)
        internal
        view
        returns (AccessOrders.Permit memory)
    {
        (uint8 v, bytes32 r, bytes32 s) = _permitParts(vm.addr(key), key, value, deadline);
        return AccessOrders.Permit(value, deadline, abi.encodePacked(r, s, v));
    }

    /// @dev A permit of a smart wallet: its owner signs, wrapped as the wallet expects (96 bytes, so not 65), which
    /// `AccessOrders` sends through the bytes form.
    function _permitWallet(Wallet1271 w, uint256 key, uint256 value, uint256 deadline)
        internal
        view
        returns (AccessOrders.Permit memory)
    {
        (uint8 v, bytes32 r, bytes32 s) = _permitParts(address(w), key, value, deadline);
        return AccessOrders.Permit(value, deadline, abi.encode(abi.encodePacked(r, s, v)));
    }

    /// @dev A smart wallet owned by the buyer that holds dollars and has given no allowance, and an item order of its own.
    function _walletAndOrder() internal returns (Wallet1271 w, AccessOrders.Order memory o) {
        w = new Wallet1271(buyer);
        usd.mint(address(w), 100e6);
        o = _itemOrder(1);
        o.buyer = address(w);
        o.to = address(w);
    }

    function _platformPool() internal view returns (uint256) {
        return sales.poolOf(AccessSales.Bucket.Platform);
    }

    /// @dev The owner gives the relayer a slice of the platform's part (14 days' notice; the clock moves 14 days on).
    function _relayCarve(uint16 relayBps) internal {
        vm.prank(salesOwner);
        sales.proposeCarve(0, relayBps);
        vm.warp(block.timestamp + 14 days);
        vm.prank(salesOwner);
        sales.applyCarve();
    }
}

/// @notice The signed buy with a dollar that has permits (both forms): the orders, the permit rules, smart wallets, the vectors.
contract AccessOrdersTest is AccessOrdersBase {
    PermitDollar internal pd;

    /// @dev The EIP-712 domain of the shared vectors (8.6): chain 4663 and this address.
    address internal constant VERIFYING = 0x1000000000000000000000000000000000000001;
    address internal constant BUYER_V = 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266;
    address internal constant B0B = 0x00000000000000000000000000000000000B0b01;

    function _newDollar() internal override returns (QuoteToken) {
        return new PermitDollar();
    }

    function setUp() public override {
        super.setUp();
        pd = PermitDollar(address(usd));
    }

    // ---- a permit, signed by `key` for the sales contract

    function _permitFor(uint256 key, uint256 value, uint256 deadline)
        internal
        view
        returns (AccessOrders.Permit memory)
    {
        address owner = vm.addr(key);
        bytes32 structHash =
            keccak256(abi.encode(pd.PERMIT_TYPEHASH(), owner, address(sales), value, pd.nonces(owner), deadline));
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", pd.DOMAIN_SEPARATOR(), structHash));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return AccessOrders.Permit(value, deadline, abi.encodePacked(r, s, v));
    }

    function _fillWith(AccessOrders.Order memory o, AccessOrders.Permit memory p) internal {
        bytes memory sig = _sign(KEY, o);
        vm.prank(relayer);
        orders.fill(o, sig, p);
    }

    // ================================================= the contract is made and wired ================================

    function test_theOrdersContractIsCreatedByTheSalesContractAndBoundToItAndItsDollar() public view {
        assertGt(sales.orders().code.length, 0, "it is there");
        assertEq(orders.sales(), address(sales), "bound to the sales contract that made it");
        assertEq(orders.token(), sales.quote(), "and to its dollar");
        (, string memory name, string memory version, uint256 chain, address verifying,,) = orders.eip712Domain();
        assertEq(name, "Creaton Orders");
        assertEq(version, "1");
        assertEq(chain, block.chainid);
        assertEq(verifying, address(orders));
    }

    // ================================================= the vectors (8.6) ===============================================

    bytes32 internal constant DIGEST_1 = 0xf2b141c60a85aace621e61038003a7cb5bf52cd2a684342a561285135ae50071;
    bytes32 internal constant DIGEST_2 = 0xc26f629fe4dbce43fd19e4d5dc25838ecbe789f64b616f9d702a347811c7ee9a;
    bytes32 internal constant DIGEST_3 = 0x78102f58fd3055414247519fb6498cee3eec50256912a361aae7c188f0e41069;
    bytes32 internal constant DIGEST_4 = 0x89aed845fbf2b9ec35ea319382702502e4b808cc670c439d8855fb168b39e186;

    /// @dev A contract with the code of the real one at the address of the vectors, the chain of the vectors, and the clock
    /// the vector deadlines need (without the warp, every fill would answer `DeadlineTooFar`).
    function _vectorWorld() internal returns (AccessOrders etched) {
        vm.etch(VERIFYING, address(orders).code);
        vm.chainId(4663);
        vm.warp(1_799_999_000);
        etched = AccessOrders(VERIFYING);
    }

    function _plan() internal pure returns (bytes32) {
        return bytes32(type(uint256).max / 255 * 0xaa);
    }

    /// @dev Vector `i` (1 to 4) with its signature: a new struct on every call, so a test may change it freely.
    function _v(uint256 i) internal pure returns (AccessOrders.Order memory o, bytes memory sig) {
        o = AccessOrders.Order(BUYER_V, 0, _plan(), 0, 0, 0, BUYER_V, 0, 500, 0, 1_800_000_000);
        if (i == 1) {
            (o.kind, o.number, o.maxPrice, o.nonce) = (KIND_ITEM, 7, 4_000_000, 1);
            sig =
                hex"7be6c3c94da05b5aa46191c0e4982f44d536cb473b5877463e538b30dcdd3084180bb464b753aad2ac85f6a8779ff8579d8abd06975a23c88090f60c9aedc3941b";
        } else if (i == 2) {
            (o.kind, o.scope, o.to, o.maxPrice, o.nonce) = (KIND_PASS, 1, B0B, 20_000_000, 258);
            sig =
                hex"256224007675b5d3ce0731d935b8e4b9b00f87447cff686000a177f3aa569277249eb2a36d97d73fabfca9599210cc0f19f1b73b2b7dc5696e1ea93006e22d011c";
        } else if (i == 3) {
            (o.kind, o.maxPrice, o.nonce, o.deadline) = (KIND_SUBSCRIBE, 8_000_000, 2, 1_800_003_600);
            sig =
                hex"d9559f6652d4cc15ba01ae2573377ba0d2e6556fa33a31354b7d824207dc4a300da2c04c8b0e5357bd18213dcbd22e43efe9bc16efdf2a318f0d52ade8b590a11b";
        } else {
            (o.kind, o.months, o.to, o.maxPrice, o.nonce) = (KIND_GIFT, 6, B0B, 8_000_000, 3);
            sig =
                hex"990ccc8d2101b85cf9980dff053a67dbb56ec54f1be2402132376c641620bada6c45565c4309ff66833ffaab8ae0d33fa81866338fbe261079fc572fb4d909221c";
        }
    }

    function test_theBuyerOfTheVectorsIsTheFirstAnvilAccount() public view {
        assertEq(buyer, BUYER_V);
    }

    function test_theFourDigestsMatchTheSharedVectors() public {
        AccessOrders etched = _vectorWorld();
        bytes32[4] memory want = [DIGEST_1, DIGEST_2, DIGEST_3, DIGEST_4];
        for (uint256 i; i < 4; ++i) {
            (AccessOrders.Order memory o,) = _v(i + 1);
            assertEq(etched.hashOrder(o), want[i], string.concat("vector ", vm.toString(i + 1)));
        }
    }

    function test_theDomainAndTheTypeMatchTheSharedVectors() public {
        AccessOrders etched = _vectorWorld();
        (, string memory name, string memory version, uint256 chain, address verifying,,) = etched.eip712Domain();
        bytes32 domainTypeHash =
            keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
        bytes32 separator =
            keccak256(abi.encode(domainTypeHash, keccak256(bytes(name)), keccak256(bytes(version)), chain, verifying));
        assertEq(separator, 0x2d442aeba4a4627f96ae98f509ed3fb1476eea3fb914f56cd4da5705a490543c, "domain separator");
        assertEq(bytes4(domainTypeHash), bytes4(0x8b73c3c6), "domain type hash, first bytes");
        bytes32 orderType = etched.ORDER_TYPEHASH();
        assertEq(bytes4(orderType), bytes4(0x17e164e8), "order type hash, first bytes");
        assertEq(uint256(orderType) & 0xfffffff, 0xdfa8fe4, "order type hash, last bytes");
    }

    function test_theFourSignaturesRecoverToTheBuyer() public {
        AccessOrders etched = _vectorWorld();
        for (uint256 i = 1; i <= 4; ++i) {
            (AccessOrders.Order memory o, bytes memory sig) = _v(i);
            bytes32 digest = etched.hashOrder(o);
            bytes32 r;
            bytes32 s;
            uint8 v;
            assembly {
                r := mload(add(sig, 32))
                s := mload(add(sig, 64))
                v := byte(0, mload(add(sig, 96)))
            }
            assertEq(ecrecover(digest, v, r, s), BUYER_V, string.concat("vector ", vm.toString(i)));
        }
    }

    // ---- the vectors the TypeScript side is held to too (packages/creaton-core/test-fixtures/access-orders.json)

    string internal constant FIXTURE = "../../packages/creaton-core/test-fixtures/access-orders.json";
    /// @dev The dollar of the permit vectors: a `PermitDollar` etched here, and the spender the permits name.
    address internal constant FIXTURE_TOKEN = 0x2000000000000000000000000000000000000002;
    address internal constant FIXTURE_SPENDER = 0x3000000000000000000000000000000000000003;

    /// @dev The shared file says exactly what the vectors of this file say: the type, the domain, the four orders field by
    /// field, their digests and signatures, and the calls a relayer sends. The TypeScript tests read the same file, so the two
    /// languages cannot drift apart while both stay green.
    function test_theSharedFixtureHoldsTheSameVectorsAsTheContractTests() public {
        string memory json = vm.readFile(FIXTURE);
        AccessOrders etched = _vectorWorld();
        assertEq(vm.parseJsonString(json, ".orderType"), etched.ORDER_TYPE(), "the type");
        assertEq(vm.parseJsonBytes32(json, ".orderTypeHash"), etched.ORDER_TYPEHASH(), "the type hash");
        assertEq(vm.parseJsonUint(json, ".domain.chainId"), block.chainid, "the chain");
        assertEq(vm.parseJsonAddress(json, ".domain.verifyingContract"), address(etched), "the contract");
        assertEq(vm.parseJsonString(json, ".domain.name"), "Creaton Orders");
        assertEq(vm.parseJsonString(json, ".domain.version"), "1");
        assertEq(vm.parseJsonAddress(json, ".buyer"), BUYER_V);
        assertEq(vm.parseJsonBytes32(json, ".plan"), _plan());
        for (uint256 i; i < 4; ++i) {
            string memory row = string.concat(".orders[", vm.toString(i), "]");
            (AccessOrders.Order memory o, bytes memory sig) = _v(i + 1);
            assertEq(vm.parseJsonUint(json, string.concat(row, ".kind")), o.kind, "kind");
            assertEq(vm.parseJsonUint(json, string.concat(row, ".number")), o.number, "number");
            assertEq(vm.parseJsonUint(json, string.concat(row, ".scope")), o.scope, "scope");
            assertEq(vm.parseJsonUint(json, string.concat(row, ".months")), o.months, "months");
            assertEq(vm.parseJsonAddress(json, string.concat(row, ".to")), o.to, "to");
            assertEq(vm.parseUint(vm.parseJsonString(json, string.concat(row, ".maxPrice"))), o.maxPrice, "maxPrice");
            assertEq(vm.parseJsonUint(json, string.concat(row, ".maxCutBps")), o.maxCutBps, "maxCutBps");
            assertEq(vm.parseUint(vm.parseJsonString(json, string.concat(row, ".nonce"))), o.nonce, "nonce");
            assertEq(vm.parseJsonUint(json, string.concat(row, ".deadline")), o.deadline, "deadline");
            assertEq(vm.parseJsonBytes32(json, string.concat(row, ".digest")), etched.hashOrder(o), "digest");
            assertEq(vm.parseJsonBytes(json, string.concat(row, ".signature")), sig, "signature");
        }
        // the first order's struct hash (the one the spec checks by hand)
        (AccessOrders.Order memory first,) = _v(1);
        assertEq(
            vm.parseJsonBytes32(json, ".orders[0].structHash"),
            keccak256(
                abi.encode(
                    etched.ORDER_TYPEHASH(),
                    first.buyer,
                    first.kind,
                    first.plan,
                    first.number,
                    first.scope,
                    first.months,
                    first.to,
                    first.maxPrice,
                    first.maxCutBps,
                    first.nonce,
                    first.deadline
                )
            ),
            "struct hash"
        );
    }

    /// @dev The call a relayer sends is the call the TypeScript side builds: `abi.encodeCall` gives the bytes the fixture holds,
    /// without a permit and with the fixture's first permit.
    function test_theRelayersCallIsTheBytesOfTheSharedFixture() public view {
        string memory json = vm.readFile(FIXTURE);
        (AccessOrders.Order memory o, bytes memory sig) = _v(1);
        assertEq(
            abi.encodeCall(AccessOrders.fill, (o, sig, AccessOrders.Permit(0, 0, ""))),
            vm.parseJsonBytes(json, ".fillCalldata.withoutPermit"),
            "without a permit"
        );
        bytes memory permitSig = vm.parseJsonBytes(json, ".permit.vectors[0].signature");
        assertEq(
            abi.encodeCall(
                AccessOrders.fill,
                (
                    o,
                    sig,
                    AccessOrders.Permit(
                        vm.parseUint(vm.parseJsonString(json, ".permit.vectors[0].value")),
                        vm.parseUint(vm.parseJsonString(json, ".permit.vectors[0].deadline")),
                        permitSig
                    )
                )
            ),
            vm.parseJsonBytes(json, ".fillCalldata.withPermit"),
            "with a permit"
        );
        assertEq(bytes4(vm.parseJsonBytes(json, ".fillCalldata.selector")), AccessOrders.fill.selector);
    }

    /// @dev The permit vectors are what the dollar itself accepts: the digest the fixture holds is the one `PermitDollar` hashes,
    /// both signatures recover to the buyer, and the dollar applies the first (allowance 4,000,500) and then the zero-value stop
    /// (allowance 0), which uses the permit nonce 1 the way the app does.
    function test_thePermitVectorsAreWhatTheDollarAccepts() public {
        string memory json = vm.readFile(FIXTURE);
        vm.etch(FIXTURE_TOKEN, address(pd).code);
        vm.chainId(4663);
        vm.warp(1_799_999_000);
        PermitDollar token = PermitDollar(FIXTURE_TOKEN);
        assertEq(
            token.DOMAIN_SEPARATOR(), vm.parseJsonBytes32(json, ".permit.domain.separator"), "the dollar's separator"
        );
        assertEq(token.PERMIT_TYPEHASH(), vm.parseJsonBytes32(json, ".permit.typeHash"), "the permit type");
        assertEq(vm.parseJsonAddress(json, ".permit.spender"), FIXTURE_SPENDER);
        for (uint256 i; i < 2; ++i) {
            string memory row = string.concat(".permit.vectors[", vm.toString(i), "]");
            uint256 value = vm.parseUint(vm.parseJsonString(json, string.concat(row, ".value")));
            uint256 nonce = vm.parseUint(vm.parseJsonString(json, string.concat(row, ".nonce")));
            uint256 deadline = vm.parseUint(vm.parseJsonString(json, string.concat(row, ".deadline")));
            bytes32 digest = keccak256(
                abi.encodePacked(
                    "\x19\x01",
                    token.DOMAIN_SEPARATOR(),
                    keccak256(abi.encode(token.PERMIT_TYPEHASH(), BUYER_V, FIXTURE_SPENDER, value, nonce, deadline))
                )
            );
            assertEq(digest, vm.parseJsonBytes32(json, string.concat(row, ".digest")), "permit digest");
            bytes memory sig = vm.parseJsonBytes(json, string.concat(row, ".signature"));
            assertEq(token.nonces(BUYER_V), nonce, "the dollar is row the nonce the vector was made for");
            token.permit(BUYER_V, FIXTURE_SPENDER, value, deadline, sig);
            assertEq(token.allowance(BUYER_V, FIXTURE_SPENDER), value, "the dollar applied the signed value");
        }
        assertEq(token.allowance(BUYER_V, FIXTURE_SPENDER), 0, "the zero-value permit stopped the allowance");
    }

    /// @dev The untampered vectors get past the signature check: the buy is then refused for the one reason left, that the
    /// caller of `buyFor` is not the `AccessOrders` that this sales contract made (the vectors live at another address).
    function test_everyVectorSignatureIsAcceptedByFill() public {
        AccessOrders etched = _vectorWorld();
        for (uint256 i = 1; i <= 4; ++i) {
            (AccessOrders.Order memory o, bytes memory sig) = _v(i);
            vm.expectRevert(AccessSales.NotOrders.selector);
            etched.fill(o, sig, _none());
            assertTrue(_free(BUYER_V, o.nonce), "a refused buy leaves the nonce free");
        }
    }

    /// @dev One row of the per-field tamper table: `bad` (a vector with one field changed) filled with the vector's own
    /// signature gives exactly `err`, and nothing moved: both nonces are free and no dollar changed hands.
    function _tamper(AccessOrders etched, uint256 vector, AccessOrders.Order memory bad, bytes4 err) internal {
        (AccessOrders.Order memory good, bytes memory sig) = _v(vector);
        uint256 buyerUsd = usd.balanceOf(BUYER_V);
        uint256 salesUsd = usd.balanceOf(address(sales));
        vm.expectRevert(err);
        etched.fill(bad, sig, _none());
        assertTrue(_free(BUYER_V, good.nonce), "the signed nonce is free");
        assertTrue(_free(BUYER_V, bad.nonce), "and so is the changed one");
        assertEq(usd.balanceOf(BUYER_V), buyerUsd);
        assertEq(usd.balanceOf(address(sales)), salesUsd);
    }

    function test_everyChangedFieldOfAVectorGivesTheExactError() public {
        AccessOrders etched = _vectorWorld();
        bytes4 badSig = AccessOrders.BadSignature.selector;
        bytes4 badOrder = AccessOrders.BadOrder.selector;
        AccessOrders.Order memory o;

        // buyer
        (o,) = _v(1);
        o.buyer = address(0xbeef);
        _tamper(etched, 1, o, badSig);
        (o,) = _v(1);
        o.buyer = address(0);
        _tamper(etched, 1, o, badOrder);
        // kind
        (o,) = _v(1);
        o.kind = KIND_PASS;
        _tamper(etched, 1, o, badOrder);
        (o,) = _v(1);
        o.kind = KIND_SUBSCRIBE;
        _tamper(etched, 1, o, badOrder);
        (o,) = _v(1);
        o.kind = 0;
        _tamper(etched, 1, o, badOrder);
        (o,) = _v(1);
        o.kind = 5;
        _tamper(etched, 1, o, badOrder);
        // plan
        (o,) = _v(1);
        o.plan = bytes32(uint256(1));
        _tamper(etched, 1, o, badSig);
        // number
        (o,) = _v(1);
        o.number = 8;
        _tamper(etched, 1, o, badSig);
        (o,) = _v(2);
        o.number = 1;
        _tamper(etched, 2, o, badOrder);
        // scope
        (o,) = _v(2);
        o.scope = 2;
        _tamper(etched, 2, o, badSig);
        (o,) = _v(2);
        o.scope = 3;
        _tamper(etched, 2, o, badOrder);
        (o,) = _v(1);
        o.scope = 1;
        _tamper(etched, 1, o, badOrder);
        // months
        (o,) = _v(4);
        o.months = 7;
        _tamper(etched, 4, o, badSig);
        (o,) = _v(4);
        o.months = 0;
        _tamper(etched, 4, o, badOrder);
        (o,) = _v(4);
        o.months = 13;
        _tamper(etched, 4, o, badOrder);
        (o,) = _v(1);
        o.months = 1;
        _tamper(etched, 1, o, badOrder);
        // a gift carries no number and no scope (the contract and the app both refuse them)
        (o,) = _v(4);
        o.number = 1;
        _tamper(etched, 4, o, badOrder);
        (o,) = _v(4);
        o.scope = 1;
        _tamper(etched, 4, o, badOrder);
        // to
        (o,) = _v(1);
        o.to = B0B;
        _tamper(etched, 1, o, badSig);
        (o,) = _v(2);
        o.to = address(0);
        _tamper(etched, 2, o, badOrder);
        (o,) = _v(3);
        o.to = B0B;
        _tamper(etched, 3, o, badOrder);
        // the two ceilings, the nonce and the deadline
        (o,) = _v(1);
        o.maxPrice = 4_000_001;
        _tamper(etched, 1, o, badSig);
        (o,) = _v(1);
        o.maxCutBps = 501;
        _tamper(etched, 1, o, badSig);
        (o,) = _v(1);
        o.nonce = 2;
        _tamper(etched, 1, o, badSig);
        (o,) = _v(1);
        o.deadline = 1_800_000_001;
        _tamper(etched, 1, o, badSig);
        (o,) = _v(1);
        o.deadline = uint64(block.timestamp - 1);
        _tamper(etched, 1, o, AccessOrders.Expired.selector);
        (o,) = _v(1);
        o.deadline = uint64(block.timestamp + 1 days + 1);
        _tamper(etched, 1, o, AccessOrders.DeadlineTooFar.selector);
    }

    // ================================================= each kind, by order ============================================

    function test_anItemIsBoughtByOrderAndTheRelayerPaysNothing() public {
        _approve(buyer, 100e6);
        uint256 buyerBefore = usd.balanceOf(buyer);
        uint256 relayerBefore = usd.balanceOf(relayer);
        AccessOrders.Order memory o = _order(KIND_ITEM, item, 0, 0, bob, PRICE, 1);
        vm.expectEmit(true, true, true, true, address(sales));
        emit AccessSales.ItemBought(planA, bob, buyer, item, PRICE);
        vm.expectEmit(true, true, true, true, address(orders));
        emit AccessOrders.OrderFilled(buyer, relayer, 1, planA, KIND_ITEM);
        _fill(o);
        assertTrue(sales.owns(planA, bob, item), "the recipient the buyer signed got it");
        assertFalse(sales.owns(planA, buyer, item), "the buyer did not");
        assertEq(usd.balanceOf(buyer), buyerBefore - PRICE, "the dollars came from the buyer");
        assertEq(usd.balanceOf(relayer), relayerBefore, "and none from the relayer");
        assertEq(usd.balanceOf(address(sales)), PRICE);
        assertEq(sales.owedOf(planA), 3_800_000, "95% to the plan");
        assertEq(_platformPool(), 200_000, "5% to Creaton");
        assertEq(sales.earnedOf(relayer), 0, "the relayer's slice is 0 at launch");
        assertEq(_allowance(buyer), 100e6 - PRICE);
        assertFalse(_free(buyer, 1), "the nonce is used");
    }

    function test_aPassIsBoughtByOrder() public {
        _approve(buyer, 100e6);
        AccessOrders.Order memory o = _order(KIND_PASS, 0, 1, 0, bob, 40e6, 258);
        vm.expectEmit(true, true, true, true, address(sales));
        emit AccessSales.PassBought(planA, bob, buyer, AccessSales.Scope.SoFarPlusYear, 40e6, uint64(block.timestamp));
        _fill(o);
        (, uint64 yearAt,) = sales.passOf(planA, bob);
        assertEq(yearAt, block.timestamp, "the recipient holds the pass");
        assertEq(usd.balanceOf(address(sales)), 40e6);
        assertEq(orders.nonceWord(buyer, 1), 4, "word 1, bit 2");
        assertEq(orders.nonceWord(buyer, 0), 0);
    }

    function test_aSubscriptionIsBoughtByOrderWithTheSignedCeiling() public {
        _approve(buyer, 100e6);
        AccessOrders.Order memory o = _subOrder(2);
        _fill(o);
        (uint64 paid, uint64 maxPrice, bool renewing) = sales.subscriptionOf(planA, buyer);
        assertEq(paid, block.timestamp + 30 days);
        assertEq(maxPrice, SUB, "the ceiling the buyer signed");
        assertTrue(renewing);
        assertEq(sales.earnedOf(relayer), 0);
        assertEq(_why(buyer, planA, 0), SUBSCRIPTION_REASON, "the key opens");
    }

    function test_monthsAreGiftedByOrder() public {
        _approve(buyer, 100e6);
        AccessOrders.Order memory o = _order(KIND_GIFT, 0, 0, 6, bob, SUB, 3);
        _fill(o);
        (uint64 paid,, bool renewing) = sales.subscriptionOf(planA, bob);
        assertEq(paid, block.timestamp + 6 * 30 days);
        assertFalse(renewing, "a gift never switches renewal on");
        assertEq(usd.balanceOf(address(sales)), 6 * SUB);
        assertEq(usd.balanceOf(buyer), 1000e6 - 6 * SUB);
    }

    // ================================================= deadline and nonce ============================================

    function test_theDeadlineIsInclusiveAndAtMostADayAhead() public {
        _approve(buyer, 100e6);
        AccessOrders.Order memory o = _itemOrder(1);
        o.deadline = uint64(block.timestamp); // this very second
        bytes memory sig = _sign(KEY, o);
        vm.prank(relayer);
        orders.fill(o, sig, _none()); // fills at the deadline

        o = _itemOrder(2);
        o.deadline = uint64(block.timestamp + 1 days); // the furthest allowed
        o.number = item;
        o.to = bob;
        sig = _sign(KEY, o);
        vm.prank(relayer);
        orders.fill(o, sig, _none());

        o = _itemOrder(3);
        o.deadline = uint64(block.timestamp + 1 days + 1);
        sig = _sign(KEY, o);
        vm.expectRevert(AccessOrders.DeadlineTooFar.selector);
        orders.fill(o, sig, _none());

        o = _order(KIND_PASS, 0, 0, 0, buyer, 20e6, 4);
        sig = _sign(KEY, o);
        vm.warp(o.deadline + 1);
        vm.expectRevert(AccessOrders.Expired.selector);
        orders.fill(o, sig, _none());
        assertTrue(_free(buyer, 4), "an expired order never used its nonce");
    }

    function test_anOrderCanBeFilledOnceAndTheSecondTryChangesNothing() public {
        _approve(buyer, 100e6);
        AccessOrders.Order memory o = _order(KIND_PASS, 0, 0, 0, bob, 20e6, 5);
        _fill(o);
        uint256 salesBefore = usd.balanceOf(address(sales));
        bytes memory sig = _sign(KEY, o);
        vm.prank(relayer);
        vm.expectRevert(AccessOrders.NonceUsed.selector);
        orders.fill(o, sig, _none());
        assertEq(usd.balanceOf(address(sales)), salesBefore);
        assertEq(orders.nonceWord(buyer, 0), uint256(1) << 5, "word 0, bit 5");
    }

    function test_theNonceHasAWordAndABitAndOtherBitsStayFree() public {
        _approve(buyer, 100e6);
        _fill(_order(KIND_PASS, 0, 0, 0, bob, 20e6, (7 << 8) | 255));
        assertEq(orders.nonceWord(buyer, 7), uint256(1) << 255);
        assertTrue(_free(buyer, (7 << 8) | 254));
        assertTrue(_free(buyer, (6 << 8) | 255));
        assertTrue(_free(buyer, (8 << 8) | 255));
        assertEq(orders.nonceWord(relayer, 7), 0, "another account's words are its own");
    }

    /// @dev The word and the bit of a nonce are the shared file's (`.nonces.rows`, which the TypeScript side reads too): a fill of
    /// an order with that nonce sets exactly that bit of that word, and a cancel of that bit sets the same bit of a fresh buyer's
    /// word. A contract with another layout, or a file with another row, fails here.
    function test_theNonceLayoutIsTheSharedFixturesForFillAndForCancel() public {
        string memory json = vm.readFile(FIXTURE);
        _approve(buyer, 1000e6);
        uint256 i;
        for (;; ++i) {
            string memory at = string.concat(".nonces.rows[", vm.toString(i), "]");
            if (!vm.keyExistsJson(json, at)) break;
            uint256 nonce = vm.parseUint(vm.parseJsonString(json, string.concat(at, ".nonce")));
            uint256 word = vm.parseUint(vm.parseJsonString(json, string.concat(at, ".word")));
            uint256 mask = uint256(1) << vm.parseJsonUint(json, string.concat(at, ".bit"));
            // a fill (a pass for a recipient of its own, so no fill is refused as owned) uses exactly this bit
            uint256 before = orders.nonceWord(buyer, word);
            assertEq(before & mask, 0, "the bit was free");
            _fill(_order(KIND_PASS, 0, 0, 0, address(uint160(0x1000 + i)), 20e6, nonce));
            assertEq(orders.nonceWord(buyer, word), before | mask, string.concat("fill, row ", vm.toString(i)));
            // a cancel of the file's word and bit, by an account of its own, sets the same bit
            address other = makeAddr(string.concat("canceller", vm.toString(i)));
            vm.prank(other);
            orders.invalidateNonces(word, mask);
            assertEq(orders.nonceWord(other, word), mask, string.concat("cancel, row ", vm.toString(i)));
        }
        assertEq(i, 6, "the six rows of the file");
    }

    function test_theBuyerCancelsAnOrderWithInvalidateNonces() public {
        _approve(buyer, 100e6);
        AccessOrders.Order memory o = _itemOrder(9);
        bytes memory sig = _sign(KEY, o);
        vm.expectEmit(true, false, false, true, address(orders));
        emit AccessOrders.NoncesInvalidated(buyer, 0, 1 << 9);
        vm.prank(buyer);
        orders.invalidateNonces(0, 1 << 9);
        vm.prank(relayer);
        vm.expectRevert(AccessOrders.NonceUsed.selector);
        orders.fill(o, sig, _none());
        assertFalse(sales.owns(planA, buyer, item));
        // someone else's cancel is their own
        o = _itemOrder(10);
        sig = _sign(KEY, o);
        vm.prank(bob);
        orders.invalidateNonces(0, 1 << 10);
        vm.prank(relayer);
        orders.fill(o, sig, _none());
        assertTrue(sales.owns(planA, buyer, item));
    }

    /// @dev `invalidateNonces` adds bits to the word, it never replaces it: a second cancel in the same word keeps the first
    /// cancel's bits, and keeps the bits of orders that were already filled (a replace would free them again, and a relayer
    /// holding the cancelled or filled order could fill it while the allowance stands).
    function test_cancellingTwiceInOneWordKeepsEveryEarlierBitAndEveryUsedBit() public {
        _approve(buyer, 100e6);
        AccessOrders.Order memory filled = _order(KIND_PASS, 0, 0, 0, bob, 20e6, 5);
        _fill(filled); // bit 5 of word 0 is used by a fill
        AccessOrders.Order memory cancelled = _itemOrder(9);
        bytes memory filledSig = _sign(KEY, filled);
        bytes memory cancelledSig = _sign(KEY, cancelled);
        vm.startPrank(buyer);
        orders.invalidateNonces(0, 1 << 9);
        orders.invalidateNonces(0, 1 << 10);
        vm.stopPrank();
        assertEq(orders.nonceWord(buyer, 0), (1 << 5) | (1 << 9) | (1 << 10), "bits 5, 9 and 10 are all set");
        vm.prank(relayer);
        vm.expectRevert(AccessOrders.NonceUsed.selector);
        orders.fill(filled, filledSig, _none());
        vm.prank(relayer);
        vm.expectRevert(AccessOrders.NonceUsed.selector);
        orders.fill(cancelled, cancelledSig, _none());
        assertFalse(sales.owns(planA, buyer, item), "the cancelled order bought nothing");
        // cancelling a bit that is already set changes nothing
        vm.prank(buyer);
        orders.invalidateNonces(0, 1 << 9);
        assertEq(orders.nonceWord(buyer, 0), (1 << 5) | (1 << 9) | (1 << 10));
    }

    function test_aRefusedBuyReturnsTheNonce() public {
        // no allowance: AllowanceTooLow, nonce free
        AccessOrders.Order memory o = _itemOrder(11);
        bytes memory sig = _sign(KEY, o);
        vm.prank(relayer);
        vm.expectRevert(AccessSales.AllowanceTooLow.selector);
        orders.fill(o, sig, _none());
        assertTrue(_free(buyer, 11), "not used up by a buy that did not happen");
        // the buyer then approves: the same order and signature fill
        _approve(buyer, 100e6);
        vm.prank(relayer);
        orders.fill(o, sig, _none());
        assertFalse(_free(buyer, 11));
        // already owned: refused, nonce free
        o = _itemOrder(12);
        sig = _sign(KEY, o);
        vm.prank(relayer);
        vm.expectRevert(AccessSales.AlreadyOwned.selector);
        orders.fill(o, sig, _none());
        assertTrue(_free(buyer, 12));
    }

    // ================================================= the signature ==================================================

    function test_aSignatureOfAnotherKeyIsRefused() public {
        _approve(buyer, 100e6);
        AccessOrders.Order memory o = _itemOrder(1);
        bytes memory sig = _sign(OTHER_KEY, o);
        vm.prank(relayer);
        vm.expectRevert(AccessOrders.BadSignature.selector);
        orders.fill(o, sig, _none());
        assertTrue(_free(buyer, 1));
        assertEq(usd.balanceOf(address(sales)), 0);
    }

    function test_theOtherHalfOfTheSignatureCurveIsRefused() public {
        // The same signature with s replaced by n - s (and v flipped) recovers the same account, and is refused: a signature
        // has one form only (OpenZeppelin's ECDSA, which this contract does not edit). Documentation test, not a guard.
        _approve(buyer, 100e6);
        AccessOrders.Order memory o = _itemOrder(1);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(KEY, orders.hashOrder(o));
        uint256 n = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141;
        bytes memory flipped = abi.encodePacked(r, bytes32(n - uint256(s)), v == 27 ? uint8(28) : uint8(27));
        assertEq(ecrecover(orders.hashOrder(o), v == 27 ? 28 : 27, r, bytes32(n - uint256(s))), buyer, "same account");
        vm.prank(relayer);
        vm.expectRevert(AccessOrders.BadSignature.selector);
        orders.fill(o, flipped, _none());
    }

    function test_anOrderMadeForAnotherChainOrAnotherOrdersContractIsRefused() public {
        // Documentation test, not a guard: the binding is OpenZeppelin's EIP712 (a library this contract does not edit); the
        // only line of ours is the name and version, held by the vectors.
        _approve(buyer, 100e6);
        AccessOrders.Order memory o = _itemOrder(1);
        bytes memory sig = _sign(KEY, o);
        AccessOrders second = new AccessOrders(address(sales), address(usd));
        vm.expectRevert(AccessOrders.BadSignature.selector);
        second.fill(o, sig, _none());
        uint256 chain = vm.getChainId(); // not `block.chainid`: the compiler may fold it across `vm.chainId`
        vm.chainId(chain + 1);
        vm.expectRevert(AccessOrders.BadSignature.selector);
        orders.fill(o, sig, _none());
        vm.chainId(chain);
        orders.fill(o, sig, _none()); // the same signature on the right chain and contract: only the allowance is missing
    }

    function test_theBuyerAndTheRecipientAreNeverZero() public {
        // buyer zero, with an empty and with a garbage signature: BadOrder, never BadSignature (nothing relies on how a
        // library treats the zero address), and the nonce stays free.
        AccessOrders.Order memory o = _itemOrder(1);
        o.buyer = address(0);
        vm.expectRevert(AccessOrders.BadOrder.selector);
        orders.fill(o, "", _none());
        vm.expectRevert(AccessOrders.BadOrder.selector);
        orders.fill(o, hex"deadbeef", _none());
        assertTrue(_free(address(0), 1));
        // the recipient of an item, a pass and a gift
        o = _itemOrder(2);
        o.to = address(0);
        bytes memory sig = _sign(KEY, o);
        vm.expectRevert(AccessOrders.BadOrder.selector);
        orders.fill(o, sig, _none());
        o = _order(KIND_PASS, 0, 0, 0, address(0), 20e6, 3);
        sig = _sign(KEY, o);
        vm.expectRevert(AccessOrders.BadOrder.selector);
        orders.fill(o, sig, _none());
        o = _order(KIND_GIFT, 0, 0, 3, address(0), SUB, 4);
        sig = _sign(KEY, o);
        vm.expectRevert(AccessOrders.BadOrder.selector);
        orders.fill(o, sig, _none());
        assertTrue(_free(buyer, 2) && _free(buyer, 3) && _free(buyer, 4));
    }

    function test_theSignatureLibraryRefusesTheZeroSigner() public view {
        // Documentation test, not a guard: why `buyer != 0` is also checked by us.
        assertFalse(SignatureChecker.isValidSignatureNow(address(0), bytes32(uint256(1)), hex"00"));
        assertFalse(SignatureChecker.isValidSignatureNow(address(0), bytes32(uint256(1)), new bytes(65)));
    }

    // ================================================= smart wallets ==================================================

    function _wallet() internal returns (Wallet1271 w) {
        w = new Wallet1271(buyer);
        usd.mint(address(w), 100e6);
        vm.prank(buyer);
        w.execute(address(usd), abi.encodeCall(usd.approve, (address(sales), 100e6)));
    }

    function test_aSmartWalletBuysByOrderThroughErc1271() public {
        Wallet1271 w = _wallet();
        AccessOrders.Order memory o = _itemOrder(1);
        o.buyer = address(w);
        o.to = address(w);
        bytes memory sig = _sign(KEY, o); // the wallet's owner signs; the wallet vouches for it
        vm.prank(relayer);
        orders.fill(o, sig, _none());
        assertTrue(sales.owns(planA, address(w), item));
        assertEq(usd.balanceOf(address(w)), 100e6 - PRICE, "the wallet paid");
    }

    function test_aSmartWalletThatAnswersWrongOrRevertsIsRefused() public {
        Wallet1271 w = _wallet();
        AccessOrders.Order memory o = _itemOrder(1);
        o.buyer = address(w);
        o.to = address(w);
        bytes memory sig = _sign(KEY, o);
        w.setMode(Wallet1271.Mode.WrongMagic);
        vm.prank(relayer);
        vm.expectRevert(AccessOrders.BadSignature.selector);
        orders.fill(o, sig, _none());
        w.setMode(Wallet1271.Mode.Revert);
        vm.prank(relayer);
        vm.expectRevert(AccessOrders.BadSignature.selector);
        orders.fill(o, sig, _none());
        // and a wallet that does not know the signer
        w.setMode(Wallet1271.Mode.Good);
        sig = _sign(OTHER_KEY, o);
        vm.prank(relayer);
        vm.expectRevert(AccessOrders.BadSignature.selector);
        orders.fill(o, sig, _none());
        assertTrue(_free(address(w), 1));
    }

    function test_aWalletThatBurnsGasHurtsOnlyTheCaller() public {
        Wallet1271 w = _wallet();
        AccessOrders.Order memory o = _itemOrder(1);
        o.buyer = address(w);
        o.to = address(w);
        bytes memory sig = _sign(KEY, o);
        w.setMode(Wallet1271.Mode.Burn);
        uint256 before = usd.balanceOf(address(w));
        vm.prank(relayer);
        (bool ok,) = address(orders).call{gas: 1_000_000}(abi.encodeCall(orders.fill, (o, sig, _none())));
        assertFalse(ok, "the call fails; the relayer lost its own gas");
        assertEq(usd.balanceOf(address(w)), before, "the buyer lost nothing");
        assertTrue(_free(address(w), 1));
    }

    // ================================================= the permit =====================================================

    function test_aPermitLetsABuyerWithNoAllowanceBuy() public {
        AccessOrders.Order memory o = _itemOrder(1);
        AccessOrders.Permit memory p = _permitFor(KEY, PRICE, o.deadline);
        _fillWith(o, p);
        assertTrue(sales.owns(planA, buyer, item));
        assertEq(_allowance(buyer), 0, "the permit gave exactly the price and the buy used it");
        assertEq(pd.nonces(buyer), 1, "the permit was used");
    }

    function test_aPermitSpentFirstByAnotherDoesNotBreakAValidOrder() public {
        AccessOrders.Order memory o = _itemOrder(1);
        AccessOrders.Permit memory p = _permitFor(KEY, PRICE, o.deadline);
        // someone copies the permit from the mempool and spends it first
        vm.prank(stranger());
        pd.permit(buyer, address(sales), p.value, p.deadline, uint8(p.signature[64]), _r(p.signature), _s(p.signature));
        assertEq(_allowance(buyer), PRICE);
        _fillWith(o, p); // the same permit again: skipped, because the allowance is not below it now
        assertTrue(sales.owns(planA, buyer, item));
        assertEq(_allowance(buyer), 0);
        assertEq(pd.nonces(buyer), 1, "the permit was used once, by the stranger");
    }

    function stranger() internal returns (address) {
        return makeAddr("stranger");
    }

    function _r(bytes memory sig) internal pure returns (bytes32 r) {
        assembly {
            r := mload(add(sig, 32))
        }
    }

    function _s(bytes memory sig) internal pure returns (bytes32 s) {
        assembly {
            s := mload(add(sig, 64))
        }
    }

    function test_aGarbagePermitDoesNotStopAnOrderThatHasAnAllowance() public {
        _approve(buyer, 100e6);
        AccessOrders.Order memory o = _itemOrder(1);
        AccessOrders.Permit memory p = AccessOrders.Permit(type(uint256).max, o.deadline, new bytes(65));
        _fillWith(o, p); // tried (it is above the allowance), reverts at the token, swallowed
        assertTrue(sales.owns(planA, buyer, item));
        assertEq(_allowance(buyer), 100e6 - PRICE, "the allowance is what it was");
        assertEq(pd.nonces(buyer), 0);
    }

    function test_aGarbagePermitWithNoAllowanceEndsInAReadableError() public {
        AccessOrders.Order memory o = _itemOrder(1);
        AccessOrders.Permit memory p = AccessOrders.Permit(PRICE, o.deadline, new bytes(65));
        bytes memory sig = _sign(KEY, o);
        vm.prank(relayer);
        vm.expectRevert(AccessSales.AllowanceTooLow.selector);
        orders.fill(o, sig, p);
        assertTrue(_free(buyer, 1), "and the nonce is free");
        // a permit signed by someone else for the buyer is garbage too
        p = _permitFor(OTHER_KEY, PRICE, o.deadline);
        vm.prank(relayer);
        vm.expectRevert(AccessSales.AllowanceTooLow.selector);
        orders.fill(o, sig, p);
    }

    function test_aPermitWithTheBytesFormWorksForASmartWallet() public {
        Wallet1271 w = new Wallet1271(buyer);
        usd.mint(address(w), 100e6); // dollars and no allowance
        AccessOrders.Order memory o = _itemOrder(1);
        o.buyer = address(w);
        o.to = address(w);
        // the wallet's permit: the owner signs the permit digest, wrapped as the wallet expects (not 65 bytes)
        bytes32 structHash = keccak256(
            abi.encode(pd.PERMIT_TYPEHASH(), address(w), address(sales), PRICE, pd.nonces(address(w)), o.deadline)
        );
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", pd.DOMAIN_SEPARATOR(), structHash));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(KEY, digest);
        AccessOrders.Permit memory p = AccessOrders.Permit(PRICE, o.deadline, abi.encode(abi.encodePacked(r, s, v)));
        assertTrue(p.signature.length != 65, "the bytes form");
        bytes memory sig = _sign(KEY, o);
        vm.prank(relayer);
        orders.fill(o, sig, p);
        assertTrue(sales.owns(planA, address(w), item));
        assertEq(pd.nonces(address(w)), 1);
    }

    /// @dev The two forms are told apart by the signature's length: exactly 65 bytes is the standard (v, r, s) call, any other
    /// length is the bytes call. `expectCall` with a count of 0 is the proof that the other form was not tried.
    function test_aSixtyFiveByteSignatureUsesTheStandardForm() public {
        AccessOrders.Order memory o = _itemOrder(1);
        AccessOrders.Permit memory p = _permit65(KEY, PRICE, o.deadline);
        vm.expectCall(address(pd), abi.encodeWithSelector(IERC20Permit.permit.selector), 1);
        vm.expectCall(address(pd), abi.encodeWithSelector(IERC20PermitBytes.permit.selector), 0);
        _fillWith(o, p);
        assertTrue(sales.owns(planA, buyer, item), "the 65-byte permit worked");
        assertEq(pd.nonces(buyer), 1);
    }

    function test_aSignatureOfAnyOtherLengthUsesTheBytesForm() public {
        (Wallet1271 w, AccessOrders.Order memory o) = _walletAndOrder();
        AccessOrders.Permit memory p = _permitWallet(w, KEY, PRICE, o.deadline);
        assertTrue(p.signature.length != 65, "not 65 bytes");
        bytes memory sig = _sign(KEY, o);
        vm.expectCall(address(pd), abi.encodeWithSelector(IERC20Permit.permit.selector), 0);
        vm.expectCall(address(pd), abi.encodeWithSelector(IERC20PermitBytes.permit.selector), 1);
        vm.prank(relayer);
        orders.fill(o, sig, p);
        assertTrue(sales.owns(planA, address(w), item), "the wallet's permit worked, through the bytes form");
        assertEq(pd.nonces(address(w)), 1);
    }

    function test_aPermitOnlyRaisesTheAllowance() public {
        _approve(buyer, 10e6);
        AccessOrders.Order memory o = _itemOrder(1);
        // a lower permit (4.00 against 10.00), the kind a relayer could attach from an older order: skipped
        AccessOrders.Permit memory p = _permitFor(KEY, PRICE, o.deadline);
        _fillWith(o, p);
        assertTrue(sales.owns(planA, buyer, item), "the buy fills");
        assertEq(_allowance(buyer), 10e6 - PRICE, "the allowance was not set down to the permit's value");
        assertEq(pd.nonces(buyer), 0, "the permit was never sent to the token");
    }

    function test_aPermitEqualToTheAllowanceIsSkippedToo() public {
        _approve(buyer, 20e6);
        AccessOrders.Order memory o = _itemOrder(1);
        AccessOrders.Permit memory p = _permitFor(KEY, 20e6, o.deadline);
        _fillWith(o, p);
        assertEq(_allowance(buyer), 20e6 - PRICE, "not above: not applied");
        assertEq(pd.nonces(buyer), 0);
    }

    function test_aLargerPermitIsApplied() public {
        _approve(buyer, 1e6); // too little for 4.00
        AccessOrders.Order memory o = _itemOrder(1);
        AccessOrders.Permit memory p = _permitFor(KEY, 20e6, o.deadline);
        _fillWith(o, p);
        assertTrue(sales.owns(planA, buyer, item));
        assertEq(_allowance(buyer), 20e6 - PRICE, "set to the value the buyer signed, then used");
        assertEq(pd.nonces(buyer), 1);
    }

    function test_theAllowanceOfAGaslessBuyAlsoPaysARenewalOfAnotherPlan() public {
        // The buyer subscribed to plan B and keeps an allowance of one renewal for it. A relayer attaches a permit with
        // a bare price (8.00), lower than the 16.00 now there: skipped, so the allowance covers this buy and the renewal.
        _approve(buyer, 100e6);
        vm.prank(buyer);
        sales.subscribe(planB, SUB, 10_000);
        _approve(buyer, 2 * SUB);
        (uint64 paidB,,) = sales.subscriptionOf(planB, buyer);
        AccessOrders.Order memory o = _subOrder(1);
        o.plan = planA;
        AccessOrders.Permit memory p = _permitFor(KEY, SUB, o.deadline);
        _fillWith(o, p);
        assertEq(_allowance(buyer), SUB, "the allowance for plan B's renewal is still there");
        vm.warp(paidB);
        sales.renew(planB, buyer);
        (uint64 paidB2,,) = sales.subscriptionOf(planB, buyer);
        assertEq(paidB2, paidB + 30 days, "plan B renewed");
    }

    function test_aPermitThatOutlivesTheOrderIsSkippedAndAnEqualOneIsApplied() public {
        AccessOrders.Order memory o = _itemOrder(1);
        AccessOrders.Permit memory p = _permitFor(KEY, PRICE, o.deadline + 1);
        bytes memory sig = _sign(KEY, o);
        vm.prank(relayer);
        vm.expectRevert(AccessSales.AllowanceTooLow.selector);
        orders.fill(o, sig, p);
        assertEq(pd.nonces(buyer), 0, "never sent");
        p = _permitFor(KEY, PRICE, o.deadline);
        vm.prank(relayer);
        orders.fill(o, sig, p);
        assertTrue(sales.owns(planA, buyer, item));
    }

    function test_aPermitPastItsOwnDeadlineIsSwallowed() public {
        AccessOrders.Order memory o = _itemOrder(1);
        AccessOrders.Permit memory p = _permitFor(KEY, PRICE, block.timestamp);
        vm.warp(block.timestamp + 1);
        bytes memory sig = _sign(KEY, o);
        vm.prank(relayer);
        vm.expectRevert(AccessSales.AllowanceTooLow.selector); // the permit reverted at the token, was ignored
        orders.fill(o, sig, p);
        assertTrue(_free(buyer, 1));
    }

    function test_cancellingAnOrderDoesNotCancelThePermitSignedWithIt() public {
        // Documentation test, not a guard: `invalidateNonces` cancels the order; the permit stays good at the token, which is
        // why the app keeps the deadline short and a newer permit (even of value 0) kills it.
        AccessOrders.Order memory o = _itemOrder(1);
        AccessOrders.Permit memory p = _permitFor(KEY, PRICE, o.deadline);
        vm.prank(buyer);
        orders.invalidateNonces(0, 2);
        vm.prank(relayer);
        pd.permit(buyer, address(sales), p.value, p.deadline, uint8(p.signature[64]), _r(p.signature), _s(p.signature));
        assertEq(_allowance(buyer), PRICE, "the permit still works at the token");
        assertEq(orders.nonceWord(buyer, 0), 2, "the order is cancelled");
    }

    // ================================================= a relayed subscriber stops without ETH ==========================

    function test_aRelayedSubscriberStopsAllRenewalsWithAZeroValuePermitAndNoEth() public {
        assertEq(buyer.balance, 0, "the buyer has no ETH and never sends a transaction");
        AccessOrders.Order memory o = _subOrder(1);
        // the app signs the current allowance plus a year of pulls
        AccessOrders.Permit memory p = _permitFor(KEY, SUB * 12, o.deadline);
        _fillWith(o, p);
        assertEq(_allowance(buyer), SUB * 11);
        (uint64 paid,,) = sales.subscriptionOf(planA, buyer);
        // the stop: a permit of value 0, submitted to the token by anyone (here the relayer)
        AccessOrders.Permit memory stop = _permitFor(KEY, 0, block.timestamp + 30 minutes);
        vm.prank(relayer);
        pd.permit(
            buyer, address(sales), 0, stop.deadline, uint8(stop.signature[64]), _r(stop.signature), _s(stop.signature)
        );
        assertEq(_allowance(buyer), 0);
        assertEq(buyer.balance, 0);

        vm.warp(paid - 1 days);
        uint256 salesBefore = usd.balanceOf(address(sales));
        (bool ok, uint8 reason) = sales.renewable(planA, buyer);
        assertFalse(ok);
        assertEq(reason, sales.RENEW_ALLOWANCE_TOO_LOW());
        vm.expectRevert(AccessSales.AllowanceTooLow.selector);
        sales.renew(planA, buyer);
        AccessSales.RenewItem[] memory items = new AccessSales.RenewItem[](1);
        items[0] = AccessSales.RenewItem(planA, buyer);
        assertEq(sales.renewMany(items)[0], sales.RENEW_ALLOWANCE_TOO_LOW());
        assertEq(usd.balanceOf(address(sales)), salesBefore, "nothing was pulled");
        assertEq(_why(buyer, planA, 0), SUBSCRIPTION_REASON, "access runs to the end of what was paid");
        vm.warp(paid);
        assertEq(_why(buyer, planA, 0), 0, "and ends there");
    }

    // ================================================= what a relayer can and cannot do ================================

    function test_theSignedCeilingsHoldWhateverTheRelayerDoes() public {
        _approve(buyer, 100e6);
        // the price is above what the buyer signed (the plan raised it after they looked): refused, nonce free
        AccessOrders.Order memory o = _itemOrder(1);
        o.maxPrice = PRICE - 1;
        bytes memory sig = _sign(KEY, o);
        vm.prank(relayer);
        vm.expectRevert(AccessSales.PriceAboveMax.selector);
        orders.fill(o, sig, _none());
        assertTrue(_free(buyer, 1));
        // a cut above the signed one
        o = _itemOrder(2);
        o.maxCutBps = 499;
        sig = _sign(KEY, o);
        vm.prank(relayer);
        vm.expectRevert(AccessSales.CutAboveMax.selector);
        orders.fill(o, sig, _none());
        assertTrue(_free(buyer, 2));
        // a gift's ceiling is per month
        o = _order(KIND_GIFT, 0, 0, 6, bob, SUB - 1, 3);
        sig = _sign(KEY, o);
        vm.prank(relayer);
        vm.expectRevert(AccessSales.PriceAboveMax.selector);
        orders.fill(o, sig, _none());
        assertEq(usd.balanceOf(address(sales)), 0);
    }

    function test_aPausedSalesContractRefusesAnOrderAndTheNonceStaysFree() public {
        _approve(buyer, 100e6);
        AccessOrders.Order memory o = _subOrder(1);
        bytes memory sig = _sign(KEY, o);
        vm.prank(salesOwner);
        sales.pause();
        vm.prank(relayer);
        vm.expectRevert(AccessSales.Paused.selector);
        orders.fill(o, sig, _none());
        assertTrue(_free(buyer, 1));
        vm.prank(salesOwner);
        sales.unpause();
        vm.prank(relayer);
        orders.fill(o, sig, _none());
        (uint64 paid,,) = sales.subscriptionOf(planA, buyer);
        assertGt(paid, 0);
    }

    function test_onlyTheOrdersContractCanSpendAnAllowanceThroughBuyFor() public {
        _approve(buyer, 100e6);
        Purchase memory p = Purchase(KIND_ITEM, planA, item, 0, 0, bob, PRICE, 500);
        vm.prank(relayer);
        vm.expectRevert(AccessSales.NotOrders.selector);
        sales.buyFor(buyer, relayer, p);
        vm.prank(buyer);
        vm.expectRevert(AccessSales.NotOrders.selector);
        sales.buyFor(buyer, buyer, p);
        assertEq(usd.balanceOf(address(sales)), 0);
        assertFalse(sales.owns(planA, bob, item));
    }

    function test_buyForRefusesAKindItDoesNotKnow() public {
        _approve(buyer, 100e6);
        Purchase memory p = Purchase(9, planA, item, 0, 0, bob, PRICE, 500);
        vm.prank(address(orders));
        vm.expectRevert(AccessSales.BadKind.selector);
        sales.buyFor(buyer, relayer, p);
        p.kind = 0;
        vm.prank(address(orders));
        vm.expectRevert(AccessSales.BadKind.selector);
        sales.buyFor(buyer, relayer, p);
    }

    // ================================================= the relayer's slice ==============================================

    function test_theRelayerEarnsNothingAtLaunchAndASliceOnceTheOwnerSetsOne() public {
        _approve(buyer, 100e6);
        uint32 odd = _publish(4_000_001, 0);
        AccessOrders.Order memory o = _order(KIND_ITEM, odd, 0, 0, buyer, 4_000_001, 1);
        _fill(o);
        assertEq(sales.earnedOf(relayer), 0, "default 0");
        assertEq(_platformPool(), 200_000, "the platform kept its whole 5%");
        assertEq(sales.owedOf(planA), 3_800_001);

        _relayCarve(100);
        (, uint16 relayBps,,,) = sales.carveOf();
        assertEq(relayBps, 100);
        uint32 odd2 = _publish(4_000_001, 0);
        o = _order(KIND_ITEM, odd2, 0, 0, buyer, 4_000_001, 2);
        vm.expectEmit(true, true, true, true, address(sales));
        emit AccessSales.Earned(relayer, planA, buyer, 40_000, ROLE_RELAYED);
        _fill(o);
        assertEq(sales.earnedOf(relayer), 40_000, "floor(4,000,001 * 100 / 10,000)");
        assertEq(sales.owedOf(planA), 3_800_001 * 2, "the creator's side is the same");
        assertEq(_platformPool(), 200_000 + 160_000, "the platform's part is reduced by the slice");
        assertEq(
            usd.balanceOf(address(sales)),
            sales.owedOf(planA) + _platformPool() + sales.earnedOf(relayer),
            "everything held is owed to someone"
        );
        // the relayer claims it
        assertEq(sales.claimEarned(relayer), 40_000);
        assertEq(usd.balanceOf(relayer), 40_000);
    }

    /// @dev B2: a relayed buy earns the relayer a slice (role 3) but it is not service to a renewal: `served` and
    /// `lastServedAt` stay zero while `earned` rises.
    function test_aRelayedBuyEarnsButIsNotServiceInTheTally() public {
        _relayCarve(100);
        _approve(buyer, 100e6);
        _fill(_subOrder(1));
        (uint128 earned, uint32 served, uint32 missed, uint64 last) = sales.tallyOf(relayer);
        assertEq(uint256(earned), 80_000, "1% of 8.00 earned");
        assertEq(served, 0, "a relayed buy is not a renewal served");
        assertEq(missed, 0);
        assertEq(last, 0, "and the time of last service does not move");
    }

    function test_aRelayedSubscriptionAndAGiftPayTheSliceToo() public {
        _relayCarve(100);
        _approve(buyer, 100e6);
        _fill(_subOrder(1));
        assertEq(sales.earnedOf(relayer), 80_000, "1% of 8.00");
        _fill(_order(KIND_GIFT, 0, 0, 3, bob, SUB, 2));
        assertEq(sales.earnedOf(relayer), 80_000 + 240_000, "1% of three months");
    }

    /// @dev The pass branch of `buyFor` hands the relayer to the money code like the others: the slice is paid, with role 3.
    function test_aRelayedPassPaysTheSliceToo() public {
        _relayCarve(100);
        _approve(buyer, 100e6);
        vm.expectEmit(true, true, true, true, address(sales));
        emit AccessSales.Earned(relayer, planA, buyer, 200_000, ROLE_RELAYED);
        _fill(_order(KIND_PASS, 0, 0, 0, bob, 20e6, 1));
        assertEq(sales.earnedOf(relayer), 200_000, "1% of the 20.00 pass");
        assertEq(sales.owedOf(planA), 20e6 - 1_000_000, "the creator's side is the same");
        assertEq(_platformPool(), 1_000_000 - 200_000, "the platform's part is reduced by the slice");
    }

    function testFuzz_theRelayedPartsAlwaysAddUpToThePrice(uint16 relayBps, uint64 price) public {
        relayBps = uint16(bound(relayBps, 0, 500));
        price = uint64(bound(price, sales.MIN_PRICE(), sales.MAX_PRICE()));
        if (relayBps != 0) _relayCarve(relayBps);
        uint32 n = _publish(price, 0);
        usd.mint(buyer, price);
        _approve(buyer, price);
        _fill(_order(KIND_ITEM, n, 0, 0, buyer, price, 1));
        uint256 slice = uint256(price) * relayBps / 10_000;
        assertEq(sales.earnedOf(relayer), slice);
        assertEq(sales.owedOf(planA), price - uint256(price) * 500 / 10_000, "the creator's side never moves");
        assertEq(_platformPool(), uint256(price) * 500 / 10_000 - slice);
        assertEq(
            sales.owedOf(planA) + _platformPool() + sales.earnedOf(relayer), price, "the parts add up to the price"
        );
    }

    function test_aBuyerWhoRelaysTheirOwnOrderEarnsTheSliceToo() public {
        // Harmless, by the argument of 8.5: all parts add up to the price, so paying and collecting a part of it returns at
        // most what was paid, and it comes out of the platform's own part.
        _relayCarve(100);
        _approve(buyer, 100e6);
        AccessOrders.Order memory o = _itemOrder(1);
        bytes memory sig = _sign(KEY, o);
        vm.prank(buyer);
        orders.fill(o, sig, _none());
        assertEq(sales.earnedOf(buyer), 40_000);
        assertEq(sales.owedOf(planA), 3_800_000);
    }
}

/// @notice A dollar with only the standard (v, r, s) permit: a 65-byte permit works, any other length is swallowed and the buy
/// then needs an allowance (so a wrong branch in `AccessOrders` fails here, on a token that has one form only).
contract AccessOrdersStandardPermitOnlyTest is AccessOrdersBase {
    function _newDollar() internal override returns (QuoteToken) {
        return new PermitDollarVrsOnly();
    }

    function test_theStandardPermitWorksAndTheBytesFormIsNotThere() public {
        (Wallet1271 w, AccessOrders.Order memory walletOrder) = _walletAndOrder();
        AccessOrders.Permit memory wrongLength = _permitWallet(w, KEY, PRICE, walletOrder.deadline);
        bytes memory walletSig = _sign(KEY, walletOrder);
        vm.prank(relayer);
        vm.expectRevert(AccessSales.AllowanceTooLow.selector);
        orders.fill(walletOrder, walletSig, wrongLength);
        assertTrue(_free(address(w), 1), "the order's nonce is free");

        AccessOrders.Order memory o = _itemOrder(1);
        AccessOrders.Permit memory right = _permit65(KEY, PRICE, o.deadline);
        bytes memory sig = _sign(KEY, o);
        vm.prank(relayer);
        orders.fill(o, sig, right);
        assertTrue(sales.owns(planA, buyer, item), "the 65-byte permit worked");
    }
}

/// @notice A dollar with only the bytes permit: a wallet's permit works, a 65-byte one is sent through the standard form,
/// which the token does not have, so it is swallowed and the buy needs an allowance.
contract AccessOrdersBytesPermitOnlyTest is AccessOrdersBase {
    function _newDollar() internal override returns (QuoteToken) {
        return new PermitDollarBytesOnly();
    }

    function test_theBytesPermitWorksAndASixtyFiveByteOneNeverReachesIt() public {
        AccessOrders.Order memory o = _itemOrder(1);
        AccessOrders.Permit memory wrongLength = _permit65(KEY, PRICE, o.deadline);
        bytes memory sig = _sign(KEY, o);
        vm.prank(relayer);
        vm.expectRevert(AccessSales.AllowanceTooLow.selector);
        orders.fill(o, sig, wrongLength);
        assertTrue(_free(buyer, 1), "the order's nonce is free");

        (Wallet1271 w, AccessOrders.Order memory walletOrder) = _walletAndOrder();
        AccessOrders.Permit memory right = _permitWallet(w, KEY, PRICE, walletOrder.deadline);
        bytes memory walletSig = _sign(KEY, walletOrder);
        vm.prank(relayer);
        orders.fill(walletOrder, walletSig, right);
        assertTrue(sales.owns(planA, address(w), item), "the wallet's permit worked");
    }
}

/// @notice The same signed buy with the stock test dollar, which has no `permit` at all: an order works with an allowance, a
/// permit attached to it is ignored, and without an allowance the answer is the readable one.
contract AccessOrdersNoPermitTest is AccessOrdersBase {
    function test_aTokenWithoutPermitWorksWithAnAllowance() public {
        _approve(buyer, 100e6);
        _fill(_itemOrder(1));
        assertTrue(sales.owns(planA, buyer, item));
    }

    function test_aPermitAttachedToATokenThatHasNoneIsIgnored() public {
        _approve(buyer, 100e6);
        AccessOrders.Order memory o = _itemOrder(1);
        AccessOrders.Permit memory p = AccessOrders.Permit(type(uint256).max, o.deadline, new bytes(65));
        bytes memory sig = _sign(KEY, o);
        vm.prank(relayer);
        orders.fill(o, sig, p); // tried, the token has no such function, swallowed
        assertTrue(sales.owns(planA, buyer, item));
        // the bytes form too (any other length)
        o = _itemOrder(2);
        o.number = item;
        o.to = bob;
        p = AccessOrders.Permit(type(uint256).max, o.deadline, new bytes(96));
        sig = _sign(KEY, o);
        vm.prank(relayer);
        orders.fill(o, sig, p);
        assertTrue(sales.owns(planA, bob, item));
    }

    function test_aTokenWithoutPermitAndNoAllowanceEndsInTheReadableError() public {
        AccessOrders.Order memory o = _itemOrder(1);
        AccessOrders.Permit memory p = AccessOrders.Permit(PRICE, o.deadline, new bytes(65));
        bytes memory sig = _sign(KEY, o);
        vm.prank(relayer);
        vm.expectRevert(AccessSales.AllowanceTooLow.selector);
        orders.fill(o, sig, p);
        assertTrue(_free(buyer, 1));
    }
}
