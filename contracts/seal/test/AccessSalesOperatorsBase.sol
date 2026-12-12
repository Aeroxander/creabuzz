// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {Vm} from "forge-std/Vm.sol";
import {AccessSales} from "../src/AccessSales.sol";
import {OperatorSet} from "../src/OperatorSet.sol";
import {IOperatorSet} from "../src/IOperatorSet.sol";
import {AccessSalesFixture} from "./AccessSalesFixture.sol";

/// @notice The world every operator test starts in (docs/next-version/OPERATOR-RENEWALS.md): the pot world of
/// `AccessSalesFixture`, a subscription to plan A at 8.00 a month, a list of four renewal operators (`OperatorSet`, owned
/// by `setOwner`, equal weights) and an `AccessSales` that asks it with the operators' slice at 2%, the launch value of the
/// design: platform 5%, of which 2% goes to the operator that pulls a renewal, 3% stays with Creaton; creator 95%.
/// Everything the owner proposed has run its 14 days' notice.
abstract contract AccessSalesOperatorsBase is AccessSalesFixture {
    uint64 internal constant PRICE = 8e6;
    uint64 internal constant DAY = 1 days;
    /// @dev 2% of the 8.00 price.
    uint256 internal constant OP_PART = 160_000;
    /// @dev The platform's whole 5% of the price.
    uint256 internal constant PLATFORM_FULL = 400_000;
    uint8 internal constant ROLE_SLOT = 1;
    uint8 internal constant ROLE_TAKEOVER = 2;

    OperatorSet internal set;
    address internal setOwner = makeAddr("setOwner");
    address internal opA = makeAddr("opA");
    address internal opB = makeAddr("opB");
    address internal opC = makeAddr("opC");
    address internal opD = makeAddr("opD");
    address internal opE = makeAddr("opE");
    address internal stranger = makeAddr("stranger");
    address internal keeper = makeAddr("keeper");

    function setUp() public virtual override {
        super.setUp();
        vm.prank(founderA);
        sales.setSubscription(planA, PRICE);
        set = new OperatorSet(setOwner);
        _addOperators(set, _four());
        _install(200, 0, address(set));
        address[4] memory subscribers = [alice, bob, carol, dave];
        for (uint256 i; i < subscribers.length; ++i) {
            _rich(subscribers[i]);
        }
    }

    // ---- the world

    function _four() internal view returns (address[] memory ops) {
        ops = new address[](4);
        (ops[0], ops[1], ops[2], ops[3]) = (opA, opB, opC, opD);
    }

    /// @dev Queue every address, wait out the notice and apply (leaves the clock 14 days on).
    function _addOperators(OperatorSet s, address[] memory ops) internal {
        for (uint256 i; i < ops.length; ++i) {
            vm.prank(setOwner);
            s.queue(ops[i], true);
        }
        _warpBy(14 days);
        for (uint256 i; i < ops.length; ++i) {
            vm.prank(setOwner);
            s.applyChange(ops[i]);
        }
    }

    /// @dev The owner proposes the slices and the list, waits out the notice and applies both (the clock moves 14 days on).
    function _install(uint16 renewBps, uint16 relayBps, address list) internal {
        vm.startPrank(salesOwner);
        sales.proposeCarve(renewBps, relayBps);
        sales.proposeOperators(list);
        vm.stopPrank();
        _warpBy(14 days);
        vm.startPrank(salesOwner);
        sales.applyCarve();
        sales.applyOperators();
        vm.stopPrank();
    }

    function _warpBy(uint256 seconds_) internal {
        vm.warp(vm.getBlockTimestamp() + seconds_);
    }

    function _now() internal view returns (uint256) {
        return vm.getBlockTimestamp();
    }

    /// @dev A fresh person with dollars and an allowance, subscribed to plan A (the clock does not move).
    function _subscriber(string memory name) internal returns (address who, uint64 paidUntil) {
        who = makeAddr(name);
        _rich(who);
        paidUntil = _sub(who);
    }

    function _rich(address who) internal {
        usd.mint(who, 100_000_000e6);
        vm.prank(who);
        usd.approve(address(sales), type(uint256).max);
    }

    function _sub(address who) internal returns (uint64 paidUntil) {
        vm.prank(who);
        sales.subscribe(planA, type(uint256).max, 10_000);
        (paidUntil,,) = sales.subscriptionOf(planA, who);
    }

    function _paidUntil(address who) internal view returns (uint64 p) {
        (p,,) = sales.subscriptionOf(planA, who);
    }

    function _renewBy(address by, address who) internal {
        vm.prank(by);
        sales.renew(planA, who);
    }

    function _renewManyBy(address by, address who) internal returns (uint8) {
        AccessSales.RenewItem[] memory items = new AccessSales.RenewItem[](1);
        items[0] = AccessSales.RenewItem(planA, who);
        vm.prank(by);
        return sales.renewMany(items)[0];
    }

    /// @dev Who holds the exclusive right to `who`'s next renewal now.
    function _assigned(address who) internal view returns (address op) {
        (op,) = sales.operatorFor(planA, who);
    }

    /// @dev An operator of the four that is not `not_`.
    function _otherThan(address not_) internal view returns (address) {
        return not_ == opA ? opB : opA;
    }

    function _platform() internal view returns (uint256) {
        return sales.poolOf(AccessSales.Bucket.Platform);
    }

    /// @dev The index of the operator `who`'s turn `renewals` picks from `n` equal seats, computed from the rule on its own
    /// (a hash of the plan and the subscriber, 32 bits down, plus the turn counter, modulo the seats).
    function _expectedIndex(bytes32 plan, address who, uint256 renewals, uint256 n) internal pure returns (uint256) {
        return ((uint256(keccak256(abi.encode(plan, who))) >> 32) + renewals) % n;
    }

    function _earnedByAll() internal view returns (uint256 sum) {
        sum = sales.earnedOf(opA) + sales.earnedOf(opB) + sales.earnedOf(opC) + sales.earnedOf(opD)
            + sales.earnedOf(opE) + sales.earnedOf(stranger) + sales.earnedOf(keeper) + sales.earnedOf(alice)
            + sales.earnedOf(bob) + sales.earnedOf(carol) + sales.earnedOf(dave) + sales.earnedOf(founderA);
    }

    /// @dev Every storage slot a call wrote, in every contract, that was not undone: the proof that a refusal wrote nothing.
    function _assertNoWrites(Vm.AccountAccess[] memory accesses, string memory what) internal pure {
        for (uint256 i; i < accesses.length; ++i) {
            if (accesses[i].reverted) continue;
            for (uint256 j; j < accesses[i].storageAccesses.length; ++j) {
                Vm.StorageAccess memory a = accesses[i].storageAccesses[j];
                require(!(a.isWrite && !a.reverted), string.concat("wrote storage: ", what));
            }
        }
    }

    /// @dev The numbers a renewal moves, as one hash: the subscriber's record and turn counter, what the plan is owed, the
    /// three pools, what the operators and the caller have earned, and the dollars of the contract, the subscriber and the
    /// caller.
    function _snap(address who, address by) internal view returns (bytes32) {
        (uint64 paid, uint64 maxPrice, bool renewing) = sales.subscriptionOf(planA, who);
        return keccak256(
            abi.encode(
                paid,
                maxPrice,
                renewing,
                sales.renewalsOf(planA, who),
                sales.owedOf(planA),
                sales.poolOf(AccessSales.Bucket.Platform),
                sales.poolOf(AccessSales.Bucket.Key),
                sales.poolOf(AccessSales.Bucket.Storage),
                _earnedByAll(),
                usd.balanceOf(address(sales)),
                usd.balanceOf(who),
                usd.balanceOf(by)
            )
        );
    }
}
