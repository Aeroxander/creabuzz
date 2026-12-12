// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {QuoteToken} from "potTest/mocks/QuoteToken.sol";
import {AccessOrdersBase} from "./AccessOrders.t.sol";
import {AccessSalesAbiReader} from "./AccessSalesAbiReader.sol";
import {PermitDollar, Wallet1271} from "./AccessOrdersMocks.sol";
import {AccessOrders} from "../src/AccessOrders.sol";
import {KIND_ITEM, KIND_PASS, KIND_SUBSCRIBE, KIND_GIFT, Purchase} from "../src/AccessOrderTypes.sol";

/// @notice Called once in `setUp` to find out whether forge runs every call as a transaction of its own.
contract OrdersGasProbe {
    event Ping();

    function ping() external {
        emit Ping();
    }
}

/// @notice What a signed buy costs (docs/next-version/OPERATOR-RENEWALS.md, section 10), measured the way
/// `AccessSalesGas.t.sol` measures the sales contract: one cold call as the first action, pinned with 5% headroom, skipped under
/// `--isolate`. The orders are signed in `setUp`, so the call is the first thing a test does. The dollar is the test dollar
/// with permits (`PermitDollar`), which reads more slots on every transfer than the real one is likely to: **the numbers are
/// upper estimates, not measurements of the chain's dollar**. A real transaction adds 21,000 and 16 per non-zero byte of
/// calldata (an order and a signature are about 600 bytes).
contract AccessOrdersGasTest is AccessOrdersBase, AccessSalesAbiReader {
    uint256 internal constant HEADROOM_PCT = 5;

    PermitDollar internal pd;
    bool internal isolated;
    uint256 internal key2 = 0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d;
    address internal buyer2;
    Wallet1271 internal wallet;

    AccessOrders.Order internal oItem;
    AccessOrders.Order internal oPass;
    AccessOrders.Order internal oSub;
    AccessOrders.Order internal oGift;
    AccessOrders.Order internal oPermit;
    AccessOrders.Order internal oSkipped;
    AccessOrders.Order internal oWallet;
    bytes internal sItem;
    bytes internal sPass;
    bytes internal sSub;
    bytes internal sGift;
    bytes internal sPermit;
    bytes internal sSkipped;
    bytes internal sWallet;
    AccessOrders.Permit internal pPermit;
    AccessOrders.Permit internal pSkipped;

    function _newDollar() internal override returns (QuoteToken) {
        return new PermitDollar();
    }

    function setUp() public override {
        super.setUp();
        pd = PermitDollar(address(usd));
        OrdersGasProbe probe = new OrdersGasProbe();
        uint256 g = gasleft();
        probe.ping();
        isolated = g - gasleft() > 15_000;
        buyer2 = vm.addr(key2);
        usd.mint(buyer2, 1000e6);
        _approve(buyer, 1000e6);
        // someone has bought on the plan already, so the plan's slots are not zero
        _fillAs(KEY, _order(KIND_ITEM, item, 0, 0, alice, PRICE, 90));
        _fillAs(KEY, _order(KIND_PASS, 0, 0, 0, alice, 20e6, 91));

        oItem = _order(KIND_ITEM, item, 0, 0, bob, PRICE, 1);
        oPass = _order(KIND_PASS, 0, 1, 0, bob, 40e6, 2);
        oSub = _subOrder(3);
        oGift = _order(KIND_GIFT, 0, 0, 3, bob, SUB, 4);
        sItem = _sign(KEY, oItem);
        sPass = _sign(KEY, oPass);
        sSub = _sign(KEY, oSub);
        sGift = _sign(KEY, oGift);

        // a buyer with no allowance and a permit that raises it
        oPermit = _order(KIND_ITEM, item, 0, 0, buyer2, PRICE, 5);
        oPermit.buyer = buyer2;
        sPermit = _sign(key2, oPermit);
        pPermit = _permitFor2(key2, PRICE, oPermit.deadline);
        // a buyer with an allowance and a permit that is below it: skipped (the extra read of the allowance)
        oSkipped = _order(KIND_ITEM, item, 0, 0, buyer, PRICE, 6);
        oSkipped.to = carol;
        sSkipped = _sign(KEY, oSkipped);
        pSkipped = _permitFor2(KEY, PRICE, oSkipped.deadline);

        wallet = new Wallet1271(buyer);
        usd.mint(address(wallet), 1000e6);
        vm.prank(buyer);
        wallet.execute(address(usd), abi.encodeCall(usd.approve, (address(sales), 1000e6)));
        oWallet = _order(KIND_ITEM, item, 0, 0, address(wallet), PRICE, 7);
        oWallet.buyer = address(wallet);
        sWallet = _sign(KEY, oWallet);
    }

    function _fillAs(uint256 key, AccessOrders.Order memory o) internal {
        bytes memory sig = _sign(key, o);
        vm.prank(relayer);
        orders.fill(o, sig, _none());
    }

    function _permitFor2(uint256 key, uint256 value, uint256 deadline)
        internal
        view
        returns (AccessOrders.Permit memory)
    {
        bytes32 structHash = keccak256(
            abi.encode(pd.PERMIT_TYPEHASH(), vm.addr(key), address(sales), value, pd.nonces(vm.addr(key)), deadline)
        );
        (uint8 v, bytes32 r, bytes32 s) =
            vm.sign(key, keccak256(abi.encodePacked("\x19\x01", pd.DOMAIN_SEPARATOR(), structHash)));
        return AccessOrders.Permit(value, deadline, abi.encodePacked(r, s, v));
    }

    function _pin(string memory what, uint256 used, uint256 measured) internal {
        emit log_named_uint(what, used);
        if (isolated) vm.skip(true, "gas pins need the default (non-isolated) mode");
        assertGt(measured, 0, "no number recorded for this pin");
        assertLe(used, measured + measured * HEADROOM_PCT / 100, string.concat("heavier than its pin: ", what));
    }

    // The reason for every number is in `OPERATOR-RENEWALS.md` section 10 and the note "Built, B2 signed buy": a fill is the
    // sale it makes (the same body as `buyItem` and the others) plus the signature check (an `ecrecover`, 3,000), the nonce
    // word (one cold slot, written), the order hash, and the call from the orders contract into the sales contract.

    function test_gas_fill_item() public {
        AccessOrders.Order memory o = oItem;
        bytes memory sig = sItem;
        AccessOrders.Permit memory p = _none();
        vm.prank(relayer);
        uint256 g = gasleft();
        orders.fill(o, sig, p);
        _pin("fill, an item, no permit", g - gasleft(), 154_401);
    }

    function test_gas_fill_pass() public {
        AccessOrders.Order memory o = oPass;
        bytes memory sig = sPass;
        AccessOrders.Permit memory p = _none();
        vm.prank(relayer);
        uint256 g = gasleft();
        orders.fill(o, sig, p);
        _pin("fill, a pass, no permit", g - gasleft(), 155_560);
    }

    function test_gas_fill_subscribe() public {
        AccessOrders.Order memory o = oSub;
        bytes memory sig = sSub;
        AccessOrders.Permit memory p = _none();
        vm.prank(relayer);
        uint256 g = gasleft();
        orders.fill(o, sig, p);
        _pin("fill, a subscription, no permit", g - gasleft(), 151_006);
    }

    function test_gas_fill_gift() public {
        AccessOrders.Order memory o = oGift;
        bytes memory sig = sGift;
        AccessOrders.Permit memory p = _none();
        vm.prank(relayer);
        uint256 g = gasleft();
        orders.fill(o, sig, p);
        _pin("fill, three gifted months, no permit", g - gasleft(), 151_541);
    }

    function test_gas_fill_withAPermitThatIsApplied() public {
        AccessOrders.Order memory o = oPermit;
        bytes memory sig = sPermit;
        AccessOrders.Permit memory p = pPermit;
        vm.prank(relayer);
        uint256 g = gasleft();
        orders.fill(o, sig, p);
        _pin("fill, an item, with a permit that is applied", g - gasleft(), 221_150);
    }

    function test_gas_fill_withAPermitThatIsSkipped() public {
        AccessOrders.Order memory o = oSkipped;
        bytes memory sig = sSkipped;
        AccessOrders.Permit memory p = pSkipped;
        vm.prank(relayer);
        uint256 g = gasleft();
        orders.fill(o, sig, p);
        _pin("fill, an item, with a permit that is skipped (the allowance is read)", g - gasleft(), 156_274);
    }

    function test_gas_fill_forASmartWallet() public {
        AccessOrders.Order memory o = oWallet;
        bytes memory sig = sWallet;
        AccessOrders.Permit memory p = _none();
        vm.prank(relayer);
        uint256 g = gasleft();
        orders.fill(o, sig, p);
        _pin("fill, an item, a smart wallet signs (ERC-1271)", g - gasleft(), 174_909);
    }

    function test_gas_invalidateNonces() public {
        vm.prank(buyer);
        uint256 g = gasleft();
        orders.invalidateNonces(5, 0xff);
        _pin("invalidateNonces", g - gasleft(), 29_170);
    }

    function test_gas_buyFor_item() public {
        address from = address(orders);
        vm.prank(from);
        uint256 g = gasleft();
        sales.buyFor(buyer, relayer, _purchase(KIND_ITEM));
        _pin("buyFor, an item (the sale of an order, without the signature)", g - gasleft(), 141_926);
    }

    function test_gas_buyFor_pass() public {
        address from = address(orders);
        vm.prank(from);
        uint256 g = gasleft();
        sales.buyFor(buyer, relayer, _purchase(KIND_PASS));
        _pin("buyFor, a pass", g - gasleft(), 142_933);
    }

    function test_gas_buyFor_subscribe() public {
        address from = address(orders);
        vm.prank(from);
        uint256 g = gasleft();
        sales.buyFor(buyer, relayer, _purchase(KIND_SUBSCRIBE));
        _pin("buyFor, a subscription", g - gasleft(), 138_297);
    }

    function test_gas_buyFor_gift() public {
        address from = address(orders);
        vm.prank(from);
        uint256 g = gasleft();
        sales.buyFor(buyer, relayer, _purchase(KIND_GIFT));
        _pin("buyFor, a gift", g - gasleft(), 138_766);
    }

    function _purchase(uint8 kind) internal view returns (Purchase memory p) {
        p = Purchase(kind, planA, item, 0, 0, bob, 100e6, 500);
        if (kind == KIND_PASS) (p.number, p.scope) = (0, 1);
        if (kind == KIND_SUBSCRIBE) (p.number, p.to) = (0, buyer);
        if (kind == KIND_GIFT) (p.number, p.months) = (0, 3);
    }

    /// @dev `buyFor` of the sales contract can only be called by the orders contract, so `AccessSalesGas.t.sol` leaves its pins
    /// to this file. Reads the compiled interface of this very contract: each kind of purchase has its own pin test, and
    /// deleting one fails here (the list in `AccessSalesGas.t.sol` only names the function).
    function test_buyForHasAPinForEveryKindOfPurchase() public view {
        (, string[] memory salesChanges) = _functionNames(vm.readFile("out/AccessSales.sol/AccessSales.json"));
        assertTrue(_has(salesChanges, "buyFor"), "the sales contract's buyFor is what the four pins below price");
        (string[] memory here,) = _functionNames(vm.readFile("out/AccessOrdersGas.t.sol/AccessOrdersGasTest.json"));
        string[4] memory kinds = ["item", "pass", "subscribe", "gift"];
        for (uint256 i; i < kinds.length; ++i) {
            string memory pin = string.concat("test_gas_buyFor_", kinds[i]);
            assertTrue(_has(here, pin), string.concat("no pin for buyFor of this kind: ", pin));
        }
    }

    /// @dev Every function of `AccessOrders` that changes state has a pin above; a new one fails here until it has one.
    function test_everyFunctionThatChangesStateHasAPin() public view {
        (, string[] memory changes) = _functionNames(vm.readFile("out/AccessOrders.sol/AccessOrders.json"));
        string[2] memory pinned = ["fill", "invalidateNonces"];
        assertEq(changes.length, pinned.length, "a state-changing function with no gas pin");
        for (uint256 j; j < pinned.length; ++j) {
            assertTrue(_has(changes, pinned[j]), string.concat("pinned but not in the ABI: ", pinned[j]));
        }
    }
}
