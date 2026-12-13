// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {AccessSales} from "../src/AccessSales.sol";
import {AccessSalesOperatorsBase} from "./AccessSalesOperatorsBase.sol";
import {EmptySink} from "./AccessSalesMoney.t.sol";
import {_lock, _list} from "./AccessSalesFixture.sol";

/// @notice The owner's side of the renewal operators (docs/next-version/OPERATOR-RENEWALS.md, sections 2 and 3): the
/// operators' slices (the carve) and the pointer to the list, with their caps and their 14 days' notice, and the arithmetic
/// of a renewal that an operator earns. Each test names the line of `AccessSales` it protects; the guard is broken once
/// there and the test seen red (the report says which).
contract AccessSalesOperatorsTest is AccessSalesOperatorsBase {
    uint256 internal constant NOTICE = 14 days;

    // ================================================== the carve: caps ================================================

    function test_theCarveIsCappedByThePlatformPartAtPropose() public {
        vm.startPrank(salesOwner);
        vm.expectRevert(AccessSales.BadSplit.selector);
        sales.proposeCarve(501, 0);
        vm.expectRevert(AccessSales.BadSplit.selector);
        sales.proposeCarve(0, 501);
        vm.expectRevert(AccessSales.BadSplit.selector);
        sales.proposeCarve(501, 501);
        sales.proposeCarve(500, 500); // exactly the platform part is allowed
        vm.stopPrank();
        (uint16 now1, uint16 now2, uint16 next1, uint16 next2, uint64 due) = sales.carveOf();
        assertEq(now1, 200, "the slice in force did not change");
        assertEq(now2, 0);
        assertEq(next1, 500);
        assertEq(next2, 500);
        assertEq(due, _now() + NOTICE);
    }

    function test_theCapIsCheckedAgainAtApplyAgainstThePlatformPartOfThatDay() public {
        // A carve of 300 fits today (platform 500); a split that lowers the platform part to 200 also passes today (the
        // slice in force is 200). Whichever applies first, the other can no longer apply.
        vm.startPrank(salesOwner);
        sales.proposeCarve(300, 0);
        sales.proposeSplit(AccessSales.Split(200, 0, 0));
        vm.stopPrank();
        _warpBy(NOTICE);
        vm.startPrank(salesOwner);
        sales.applySplit(); // platform 200 >= the slice in force (200)
        vm.expectRevert(AccessSales.BadSplit.selector);
        sales.applyCarve(); // 300 > platform 200
        vm.stopPrank();
        (uint16 renewBps,, uint16 next,, uint64 due) = sales.carveOf();
        assertEq(renewBps, 200, "the slice in force is as it was");
        assertEq(next, 300, "the proposal still waits (the owner replaces it)");
        assertGt(due, 0);
    }

    function test_bothOrdersOfTwoContradictingChangesAreCaught() public {
        // Slice in force 100, platform 500. Carve 300 and platform 200 both pass at propose (300 <= 500; 200 >= 100).
        vm.startPrank(salesOwner);
        sales.proposeCarve(100, 0);
        _warpBy(NOTICE);
        sales.applyCarve();
        sales.proposeCarve(300, 0);
        sales.proposeSplit(AccessSales.Split(200, 0, 0));
        vm.stopPrank();
        _warpBy(NOTICE);
        uint256 snap = vm.snapshotState();

        // first the carve, then the split: the split would take the platform part under the slice in force (300)
        vm.startPrank(salesOwner);
        sales.applyCarve();
        vm.expectRevert(AccessSales.BadSplit.selector);
        sales.applySplit();
        vm.stopPrank();
        (AccessSales.Split memory split,, uint64 splitDue) = sales.currentSplit();
        assertEq(split.platformBps, 500, "the split did not apply");
        assertGt(splitDue, 0, "and still waits");

        // first the split, then the carve: the carve would be over the platform part (200)
        vm.revertToState(snap);
        vm.startPrank(salesOwner);
        sales.applySplit();
        vm.expectRevert(AccessSales.BadSplit.selector);
        sales.applyCarve();
        vm.stopPrank();
        (uint16 renewBps,, uint16 next,, uint64 due) = sales.carveOf();
        assertEq(renewBps, 100, "the carve did not apply");
        assertEq(next, 300);
        assertGt(due, 0, "and still waits");
    }

    function test_thePlatformCannotUndercutTheCarveInForce() public {
        vm.startPrank(salesOwner);
        vm.expectRevert(AccessSales.BadSplit.selector);
        sales.proposeSplit(AccessSales.Split(100, 0, 0)); // the slice in force is 200
        vm.expectRevert(AccessSales.BadSplit.selector);
        sales.proposeSplit(AccessSales.Split(199, 0, 0));
        sales.proposeSplit(AccessSales.Split(200, 0, 0)); // equal is allowed
        vm.stopPrank();
        // and the relay slice counts too
        vm.startPrank(salesOwner);
        sales.proposeCarve(200, 300);
        _warpBy(NOTICE);
        sales.applyCarve();
        vm.expectRevert(AccessSales.BadSplit.selector);
        sales.proposeSplit(AccessSales.Split(299, 0, 0));
        vm.stopPrank();
    }

    // ================================================== the carve: notice, owner, replacement ==========================

    function test_aCarveWaitsFourteenDaysAndOnlyTheOwnerProposesAndApplies() public {
        vm.prank(stranger);
        vm.expectRevert(AccessSales.NotOwner.selector);
        sales.proposeCarve(100, 0);

        vm.prank(salesOwner);
        vm.expectRevert(AccessSales.NothingPending.selector);
        sales.applyCarve();

        uint256 start = _now();
        vm.expectEmit(false, false, false, true);
        emit AccessSales.CarveProposed(100, 50, uint64(start + NOTICE));
        vm.prank(salesOwner);
        sales.proposeCarve(100, 50);

        vm.warp(start + NOTICE - 1);
        vm.prank(salesOwner);
        vm.expectRevert(AccessSales.NotYet.selector);
        sales.applyCarve();
        vm.prank(stranger);
        vm.expectRevert(AccessSales.NotOwner.selector);
        sales.applyCarve();

        vm.warp(start + NOTICE);
        vm.expectEmit(false, false, false, true);
        emit AccessSales.CarveApplied(100, 50);
        vm.prank(salesOwner);
        sales.applyCarve();
        (uint16 renewBps, uint16 relayBps, uint16 nextRenew, uint16 nextRelay, uint64 due) = sales.carveOf();
        assertEq(renewBps, 100);
        assertEq(relayBps, 50);
        assertEq(uint256(nextRenew) + nextRelay + due, 0, "nothing waits after the apply");
        vm.prank(salesOwner);
        vm.expectRevert(AccessSales.NothingPending.selector);
        sales.applyCarve();
    }

    function test_aNewerCarveReplacesAnOlderOneAndRestartsTheNotice() public {
        uint256 start = _now();
        vm.prank(salesOwner);
        sales.proposeCarve(100, 0);
        vm.warp(start + 10 days);
        vm.prank(salesOwner);
        sales.proposeCarve(150, 20);
        (,, uint16 nextRenew, uint16 nextRelay, uint64 due) = sales.carveOf();
        assertEq(nextRenew, 150);
        assertEq(nextRelay, 20);
        assertEq(due, start + 10 days + NOTICE, "the notice restarted");
        vm.warp(start + NOTICE); // the first proposal's day
        vm.prank(salesOwner);
        vm.expectRevert(AccessSales.NotYet.selector);
        sales.applyCarve();
    }

    function test_aCarveOfZeroSwitchesTheOperatorsOffAndIsNotTheSameAsNothingWaiting() public {
        vm.prank(salesOwner);
        sales.proposeCarve(0, 0);
        (,,,, uint64 due) = sales.carveOf();
        assertGt(due, 0, "a proposed zero is a waiting change");
        _warpBy(NOTICE);
        vm.prank(salesOwner);
        sales.applyCarve();
        (uint16 renewBps,,,, uint64 after_) = sales.carveOf();
        assertEq(renewBps, 0);
        assertEq(after_, 0);
    }

    // ================================================== the pointer to the list =======================================

    function test_theListIsAContractThatIsNotTheSalesContractOrTheDollar() public {
        vm.startPrank(salesOwner);
        vm.expectRevert(AccessSales.BadAddress.selector);
        sales.proposeOperators(makeAddr("anEoa"));
        vm.expectRevert(AccessSales.BadAddress.selector);
        sales.proposeOperators(address(sales));
        vm.expectRevert(AccessSales.BadAddress.selector);
        sales.proposeOperators(address(usd));
        sales.proposeOperators(address(0)); // none is allowed
        vm.stopPrank();
        (address pending, uint64 due) = sales.pendingOperators();
        assertEq(pending, address(0));
        assertGt(due, 0, "a proposed none is a waiting change");
        assertEq(sales.operators(), address(set), "the list in force did not change");
    }

    function test_theListIsCheckedAgainAtApply() public {
        EmptySink temp = new EmptySink(); // any contract will do
        vm.prank(salesOwner);
        sales.proposeOperators(address(temp));
        vm.etch(address(temp), ""); // gone by the day it applies
        _warpBy(NOTICE);
        vm.prank(salesOwner);
        vm.expectRevert(AccessSales.BadAddress.selector);
        sales.applyOperators();
        assertEq(sales.operators(), address(set));
    }

    function test_aListWaitsFourteenDaysAndOnlyTheOwnerProposesAndApplies() public {
        EmptySink other = new EmptySink();
        vm.prank(stranger);
        vm.expectRevert(AccessSales.NotOwner.selector);
        sales.proposeOperators(address(other));
        vm.prank(salesOwner);
        vm.expectRevert(AccessSales.NothingPending.selector);
        sales.applyOperators();

        uint256 start = _now();
        vm.expectEmit(true, false, false, true);
        emit AccessSales.OperatorsProposed(address(other), uint64(start + NOTICE));
        vm.prank(salesOwner);
        sales.proposeOperators(address(other));
        vm.warp(start + NOTICE - 1);
        vm.prank(salesOwner);
        vm.expectRevert(AccessSales.NotYet.selector);
        sales.applyOperators();
        vm.prank(stranger);
        vm.expectRevert(AccessSales.NotOwner.selector);
        sales.applyOperators();
        assertEq(sales.operators(), address(set), "the old list serves the whole notice");

        vm.warp(start + NOTICE);
        vm.expectEmit(true, false, false, false);
        emit AccessSales.OperatorsApplied(address(other));
        vm.prank(salesOwner);
        sales.applyOperators();
        assertEq(sales.operators(), address(other));
        (address pending, uint64 due) = sales.pendingOperators();
        assertEq(uint256(uint160(pending)) + due, 0, "nothing waits");
    }

    function test_aNewerListReplacesAnOlderOneAndRestartsTheNotice() public {
        EmptySink one = new EmptySink();
        EmptySink two = new EmptySink();
        uint256 start = _now();
        vm.prank(salesOwner);
        sales.proposeOperators(address(one));
        vm.warp(start + 10 days);
        vm.prank(salesOwner);
        sales.proposeOperators(address(two));
        (address pending, uint64 due) = sales.pendingOperators();
        assertEq(pending, address(two));
        assertEq(due, start + 10 days + NOTICE);
    }

    // ================================================== the arithmetic of a renewal ====================================

    /// @dev The shared table of 2 (`access-operators.json`): the real renew path writes down exactly these five numbers.
    function test_theSharedPartitionVectorsHoldOnTheRealRenewPath() public {
        string memory json = vm.readFile("../../packages/creaton-core/test-fixtures/access-operators.json");
        uint256 rows;
        uint256 vectors;
        for (;; ++rows) {
            string memory at = string.concat(".partitions[", vm.toString(rows), "]");
            if (!vm.keyExistsJson(json, at)) break;
            uint256 snap = vm.snapshotState();
            _setUpSplit(
                // forge-lint: disable-next-line(unsafe-typecast)
                uint16(vm.parseJsonUint(json, string.concat(at, ".platformBps"))),
                // forge-lint: disable-next-line(unsafe-typecast)
                uint16(vm.parseJsonUint(json, string.concat(at, ".keyBps"))),
                // forge-lint: disable-next-line(unsafe-typecast)
                uint16(vm.parseJsonUint(json, string.concat(at, ".storageBps"))),
                // forge-lint: disable-next-line(unsafe-typecast)
                uint16(vm.parseJsonUint(json, string.concat(at, ".renewBps")))
            );
            for (uint256 i;; ++i) {
                string memory row = string.concat(at, ".vectors[", vm.toString(i), "]");
                if (!vm.keyExistsJson(json, row)) break;
                _checkPartition(json, row);
                ++vectors;
            }
            vm.revertToState(snap);
        }
        assertEq(rows, 4, "launch, target, equal cap and odd");
        assertEq(vectors, 8);
    }

    /// @dev Key and storage sinks (contracts) so a key or storage part is allowed, then the split and the slice, applied.
    function _setUpSplit(uint16 platformBps, uint16 keyBps, uint16 storageBps, uint16 renewBps) internal {
        vm.startPrank(salesOwner);
        if (keyBps != 0) {
            sales.proposeSink(AccessSales.Bucket.Key, address(new EmptySink()));
            sales.proposeSink(AccessSales.Bucket.Storage, address(new EmptySink()));
            _warpBy(NOTICE);
            sales.applySink(AccessSales.Bucket.Key);
            sales.applySink(AccessSales.Bucket.Storage);
        }
        // the slice in force is 200: lower it first when the platform part will be under it, raise it after
        sales.proposeCarve(0, 0);
        sales.proposeSplit(AccessSales.Split(platformBps, keyBps, storageBps));
        _warpBy(NOTICE);
        sales.applyCarve();
        sales.applySplit();
        sales.proposeCarve(renewBps, 0);
        _warpBy(NOTICE);
        sales.applyCarve();
        vm.stopPrank();
    }

    function _checkPartition(string memory json, string memory row) internal {
        uint256 price = vm.parseUint(vm.parseJsonString(json, string.concat(row, ".price")));
        uint256 creator = vm.parseUint(vm.parseJsonString(json, string.concat(row, ".creator")));
        uint256 platform = vm.parseUint(vm.parseJsonString(json, string.concat(row, ".platform")));
        uint256 key = vm.parseUint(vm.parseJsonString(json, string.concat(row, ".key")));
        uint256 store = vm.parseUint(vm.parseJsonString(json, string.concat(row, ".storage")));
        uint256 operator = vm.parseUint(vm.parseJsonString(json, string.concat(row, ".operator")));
        uint256 platformAlone = vm.parseUint(vm.parseJsonString(json, string.concat(row, ".platformIfNobodyEarns")));
        assertEq(creator + platform + key + store + operator, price, "the table adds up");
        assertEq(platform + operator, platformAlone, "the operator's part comes out of the platform's");

        // forge-lint: disable-next-line(unsafe-typecast)
        uint64 p = uint64(price);
        vm.prank(founderA);
        sales.setSubscription(planA, p);
        _warpBy(14 days); // a rise waits its notice
        address who = makeAddr(string.concat("sub", vm.toString(price), vm.toString(block.timestamp)));
        _rich(who);
        vm.prank(who);
        sales.subscribe(planA, p, 10_000);
        uint64 paid = _paidUntil(who);
        vm.warp(paid - 2 days); // the takeover: an operator earns
        uint256 owed0 = sales.owedOf(planA);
        uint256 pl0 = sales.poolOf(AccessSales.Bucket.Platform);
        uint256 ke0 = sales.poolOf(AccessSales.Bucket.Key);
        uint256 st0 = sales.poolOf(AccessSales.Bucket.Storage);
        uint256 op0 = sales.earnedOf(opA);
        _renewBy(opA, who);
        string memory at = vm.toString(price);
        assertEq(sales.owedOf(planA) - owed0, creator, string.concat("creator at ", at));
        assertEq(sales.poolOf(AccessSales.Bucket.Platform) - pl0, platform, string.concat("platform at ", at));
        assertEq(sales.poolOf(AccessSales.Bucket.Key) - ke0, key, string.concat("key at ", at));
        assertEq(sales.poolOf(AccessSales.Bucket.Storage) - st0, store, string.concat("storage at ", at));
        assertEq(sales.earnedOf(opA) - op0, operator, string.concat("operator at ", at));
        // and with nobody earning (the subscriber renews itself in the takeover) the platform keeps its whole part
        vm.warp(_paidUntil(who) - 2 days);
        pl0 = sales.poolOf(AccessSales.Bucket.Platform);
        owed0 = sales.owedOf(planA);
        _renewBy(who, who);
        assertEq(sales.poolOf(AccessSales.Bucket.Platform) - pl0, platformAlone, string.concat("kept at ", at));
        assertEq(sales.owedOf(planA) - owed0, creator, string.concat("the creator's side is the same at ", at));
    }

    /// @dev For any price in range and any slice up to the platform part, the five parts add up to the price, the creator's
    /// side is the same with and without an earner, and the operator gets exactly its rounded-down share.
    function testFuzz_theCreatorSideNeverDependsOnWhoEarnsAndThePartsAddUp(uint64 rawPrice, uint16 rawBps) public {
        uint64 price = uint64(bound(rawPrice, sales.MIN_PRICE(), sales.MAX_PRICE()));
        uint16 bps = uint16(bound(rawBps, 1, 500));
        vm.startPrank(salesOwner);
        sales.proposeCarve(bps, 0);
        _warpBy(NOTICE);
        sales.applyCarve();
        vm.stopPrank();
        vm.prank(founderA);
        sales.setSubscription(planA, price);
        _warpBy(14 days); // a rise waits its notice

        (address a,) = _subscriber("fuzzA");
        (address b,) = _subscriber("fuzzB");
        vm.warp(_paidUntil(a) - 2 days);
        uint256 owed0 = sales.owedOf(planA);
        uint256 pl0 = _platform();
        _renewBy(opA, a); // an operator earns
        uint256 creatorWith = sales.owedOf(planA) - owed0;
        uint256 platformWith = _platform() - pl0;
        uint256 earned = sales.earnedOf(opA);
        owed0 = sales.owedOf(planA);
        pl0 = _platform();
        _renewBy(b, b); // nobody earns
        uint256 creatorWithout = sales.owedOf(planA) - owed0;
        uint256 platformWithout = _platform() - pl0;

        assertEq(creatorWith, creatorWithout, "the creator side is the same");
        assertEq(creatorWith + platformWith + earned, price, "the parts add up to the price");
        assertEq(platformWith + earned, platformWithout, "the operator's part comes out of the platform's");
        uint256 platformFull = uint256(price) * 500 / 10_000;
        assertEq(earned, uint256(price) * bps / 10_000, "exactly the rounded-down share");
        assertLe(earned, platformFull, "never more than the platform's part");
    }

    // ================================================== the total cut is untouched ====================================

    function test_aBuyersCutCeilingIsUnchangedByTheOperatorsSlice() public {
        // platform 5%, slice 2%: the total taken is still 500 basis points, so a buyer who signs 500 buys, subscribes and is
        // renewed, and one who signs 499 is refused as before.
        vm.prank(founderA);
        sales.publishItem(planA, 0, 4e6, 0, _lock(planA, 0), _list(planA, 0));
        vm.prank(alice);
        sales.buyItem(planA, 0, alice, 4e6, 500);
        vm.prank(bob);
        vm.expectRevert(AccessSales.CutAboveMax.selector);
        sales.buyItem(planA, 0, bob, 4e6, 499);
        vm.prank(bob);
        vm.expectRevert(AccessSales.CutAboveMax.selector);
        sales.subscribe(planA, PRICE, 499);
        vm.prank(bob);
        sales.subscribe(planA, PRICE, 500);
        vm.warp(_paidUntil(bob) - 2 days);
        _renewBy(opB, bob); // the renewal needs no ceiling of its own: the subscriber signed 500 at the start
        assertEq(sales.earnedOf(opB), OP_PART);
    }

    // ================================================== the part is clamped ============================================

    /// @dev The storage slot of `_carve` (`forge inspect AccessSales storageLayout`); the read-back below fails loudly if it moves.
    uint256 internal constant CARVE_SLOT = 22;

    /// @dev The two `_checkCarve` / `_checkSplit` guards keep a slice above the platform's part from ever being stored. The
    /// `min` in `_accrue` is the last line behind them, so it is tested by writing the impossible slice straight into storage:
    /// the operator then takes the whole platform part and not a cent more, and the parts still add up to the price.
    function test_aSliceAboveThePlatformPartIsClampedToItWhenTheGuardsAreBypassed() public {
        assertEq(uint256(vm.load(address(sales), bytes32(CARVE_SLOT))) & 0xffff, 200, "the slot of the carve moved");
        vm.store(address(sales), bytes32(CARVE_SLOT), bytes32(uint256(9999)));
        (uint16 renewBps,,,,) = sales.carveOf();
        assertEq(renewBps, 9999, "the slot of the carve moved");
        (address who, uint64 paidUntil) = _subscriber("clamp");
        address op = _assigned(who);
        uint256 platformBefore = _platform();
        uint256 owedBefore = sales.owedOf(planA);
        uint256 otherBefore = sales.poolOf(AccessSales.Bucket.Key) + sales.poolOf(AccessSales.Bucket.Storage);
        vm.warp(paidUntil - 2 days - 1);
        _renewBy(op, who);
        assertEq(sales.earnedOf(op), PLATFORM_FULL, "the operator takes the whole platform part and no more");
        assertEq(_platform(), platformBefore, "the platform pool gained nothing from the renewal");
        uint256 otherAfter = sales.poolOf(AccessSales.Bucket.Key) + sales.poolOf(AccessSales.Bucket.Storage);
        assertEq(
            (sales.owedOf(planA) - owedBefore) + (otherAfter - otherBefore) + sales.earnedOf(op),
            PRICE,
            "the parts still add up to the price"
        );
    }

    // ================================================== nothing accrues in advance =====================================

    function test_nothingAccruesToAnOperatorUntilASuccessfulRenewal() public {
        vm.prank(founderA);
        sales.publishItem(planA, 0, 4e6, 0, _lock(planA, 0), _list(planA, 0));
        vm.prank(founderA);
        sales.setPassPrices(planA, 20e6, 40e6, 80e6);
        vm.prank(alice);
        sales.buyItem(planA, 0, alice, 4e6, 500);
        vm.prank(bob);
        sales.buyPass(planA, AccessSales.Scope.Forever, bob, 80e6, 500);
        _sub(carol);
        vm.prank(dave);
        sales.giftMonths(planA, alice, 2, PRICE, 500);
        uint256 sold = 4e6 + 80e6 + PRICE + 2 * uint256(PRICE);
        assertEq(_platform(), sold * 5 / 100, "every sale put its whole platform part in the pool");
        assertEq(_earnedByAll(), 0);
        // carol never renews and the whole window passes
        vm.warp(_paidUntil(carol) + 8 days);
        assertEq(_earnedByAll(), 0, "nothing accrued while nobody renewed");
        vm.expectRevert(AccessSales.NothingToClaim.selector);
        sales.claimEarned(opA);
        vm.expectRevert(AccessSales.NothingToClaim.selector);
        sales.claimEarned(opB);
        vm.prank(opA);
        vm.expectRevert(AccessSales.TooLate.selector);
        sales.renew(planA, carol);
        assertEq(_platform(), sold * 5 / 100, "the lapse moved nothing");
    }

    // ================================================== off means off =================================================

    function test_withNoListNobodyEarnsAndTheSlotIsOpen() public {
        vm.prank(salesOwner);
        sales.proposeOperators(address(0));
        _warpBy(NOTICE);
        vm.prank(salesOwner);
        sales.applyOperators();
        _expectPlainRenewals();
    }

    function test_withASliceOfZeroNobodyEarnsAndTheSlotIsOpen() public {
        vm.prank(salesOwner);
        sales.proposeCarve(0, 0);
        _warpBy(NOTICE);
        vm.prank(salesOwner);
        sales.applyCarve();
        _expectPlainRenewals();
    }

    /// @dev Everything is today's: a stranger renews in the first day of the window, nobody earns, the platform keeps its
    /// whole 5%, the creator gets 95%, and `operatorFor` and `renewable` say there is no exclusive right.
    function _expectPlainRenewals() internal {
        (address who, uint64 paid) = _subscriber("plain");
        vm.warp(paid - 3 days);
        (address op,) = sales.operatorFor(planA, who);
        assertEq(op, address(0), "nobody holds the slot");
        vm.prank(stranger);
        (bool ok, uint8 reason) = sales.renewable(planA, who);
        assertTrue(ok);
        assertEq(reason, 0);
        uint256 owed0 = sales.owedOf(planA);
        uint256 pl0 = _platform();
        _renewBy(stranger, who);
        assertEq(sales.owedOf(planA) - owed0, PRICE * 95 / 100);
        assertEq(_platform() - pl0, PLATFORM_FULL);
        assertEq(_earnedByAll(), 0);
        // a later turn too, in the takeover, by an address that is on the old list
        vm.warp(_paidUntil(who) - 2 days);
        _renewBy(opA, who);
        assertEq(_earnedByAll(), 0, "an operator earns nothing while the slice or the list is off");
    }
}
