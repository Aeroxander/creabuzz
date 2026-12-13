// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {Test} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";
import {QuoteToken} from "potTest/mocks/QuoteToken.sol";
import {AccessSales} from "../src/AccessSales.sol";
import {AccessSalesOperatorsBase} from "./AccessSalesOperatorsBase.sol";

/// @notice Random people and operators subscribe, renew (alone and in batches, in the slot, in the takeover and late), gift
/// months, claim and let time pass. The handler keeps its own count of what operators earned and claimed.
contract OperatorsHandler is Test {
    AccessSales public sales;
    QuoteToken public usd;
    bytes32 public plan;
    address[] public actors; // the four operators first, then the subscribers, then two outsiders
    uint256 public earnedSeen;
    uint256 public claimedSeen;
    uint256 public renewals;
    /// @dev What the handler counts on its own from the logs of each call (not from the tally): the `Earned` events of role 1 or
    /// 2 whose payer is not the earner, and the `Missed` events.
    uint256 public servedSeen;
    uint256 public missedSeen;

    constructor(AccessSales sales_, QuoteToken usd_, bytes32 plan_, address[] memory actors_) {
        (sales, usd, plan, actors) = (sales_, usd_, plan_, actors_);
    }

    function _actor(uint256 i) internal view returns (address) {
        return actors[i % actors.length];
    }

    function actorCount() external view returns (uint256) {
        return actors.length;
    }

    function subscribe(uint256 who) external {
        address a = _actor(who);
        vm.prank(a);
        try sales.subscribe(plan, type(uint256).max, 10_000) {} catch {}
    }

    function gift(uint256 payer, uint256 to, uint8 months) external {
        address a = _actor(payer);
        vm.prank(a);
        try sales.giftMonths(plan, _actor(to), months % 13, type(uint256).max, 10_000) {} catch {}
    }

    function pass(uint256 seconds_) external {
        vm.warp(block.timestamp + bound(seconds_, 1, 11 days));
    }

    function renew(uint256 caller, uint256 who) external {
        address by = _actor(caller);
        uint256 before = sales.earnedOf(by);
        vm.recordLogs();
        vm.prank(by);
        try sales.renew(plan, _actor(who)) {
            ++renewals;
            earnedSeen += sales.earnedOf(by) - before;
            _countLogs(vm.getRecordedLogs());
        } catch {}
    }

    function _countLogs(Vm.Log[] memory logs) internal {
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != address(sales)) continue;
            if (logs[i].topics[0] == AccessSales.Missed.selector) {
                ++missedSeen;
            } else if (logs[i].topics[0] == AccessSales.Earned.selector) {
                (, uint8 role) = abi.decode(logs[i].data, (uint256, uint8));
                if ((role == 1 || role == 2) && logs[i].topics[1] != logs[i].topics[3]) ++servedSeen;
            }
        }
    }

    function renewMany(uint256 caller, uint256 a, uint256 b, uint256 c) external {
        address by = _actor(caller);
        uint256 before = sales.earnedOf(by);
        AccessSales.RenewItem[] memory items = new AccessSales.RenewItem[](3);
        items[0] = AccessSales.RenewItem(plan, _actor(a));
        items[1] = AccessSales.RenewItem(plan, _actor(b));
        items[2] = AccessSales.RenewItem(plan, _actor(c));
        vm.recordLogs();
        vm.prank(by);
        try sales.renewMany(items) returns (uint8[] memory codes) {
            for (uint256 i; i < codes.length; ++i) {
                if (codes[i] == 0) ++renewals;
            }
            earnedSeen += sales.earnedOf(by) - before;
            _countLogs(vm.getRecordedLogs());
        } catch {}
    }

    function claim(uint256 who) external {
        address a = _actor(who);
        uint256 owed = sales.earnedOf(a);
        try sales.claimEarned(a) {
            claimedSeen += owed;
        } catch {}
    }
}

contract AccessSalesOperatorsInvariantTest is AccessSalesOperatorsBase {
    OperatorsHandler internal handler;
    address[] internal actors;

    function setUp() public override {
        super.setUp();
        actors = _four();
        address[8] memory rest = [alice, bob, carol, dave, stranger, keeper, makeAddr("erin"), makeAddr("frank2")];
        for (uint256 i; i < rest.length; ++i) {
            _rich(rest[i]);
            actors.push(rest[i]);
        }
        handler = new OperatorsHandler(sales, usd, planA, actors);
        targetContract(address(handler));
        bytes4[] memory selectors = new bytes4[](6);
        selectors[0] = OperatorsHandler.subscribe.selector;
        selectors[1] = OperatorsHandler.gift.selector;
        selectors[2] = OperatorsHandler.pass.selector;
        selectors[3] = OperatorsHandler.renew.selector;
        selectors[4] = OperatorsHandler.renewMany.selector;
        selectors[5] = OperatorsHandler.claim.selector;
        targetSelector(FuzzSelector({addr: address(handler), selectors: selectors}));
    }

    function _earnedSum() internal view returns (uint256 sum) {
        for (uint256 i; i < actors.length; ++i) {
            sum += sales.earnedOf(actors[i]);
        }
    }

    /// @dev The contract holds exactly what the plan is owed, what the three pools hold and what operators have earned and not
    /// claimed: the operator's part came out of the platform's, so nothing is created and nothing is lost. At least would let
    /// a double count hide; the equality does not.
    /// forge-config: default.invariant.runs = 100
    /// forge-config: default.invariant.depth = 200
    function invariant_theBalanceIsExactlyEverythingOwedHeldAndEarned() public view {
        uint256 held = sales.owedOf(planA) + sales.poolOf(AccessSales.Bucket.Platform)
            + sales.poolOf(AccessSales.Bucket.Key) + sales.poolOf(AccessSales.Bucket.Storage) + _earnedSum();
        assertEq(usd.balanceOf(address(sales)), held, "balance == owed + pools + earned");
    }

    /// @dev What operators hold plus what they claimed is what the handler saw them earn, and each earning is the whole
    /// 2% of an 8.00 renewal.
    /// forge-config: default.invariant.runs = 100
    /// forge-config: default.invariant.depth = 200
    function invariant_whatOperatorsEarnedAndClaimedIsWhatTheHandlerSawAndIsWholeSlices() public view {
        assertEq(_earnedSum() + handler.claimedSeen(), handler.earnedSeen(), "no operator part appears from nowhere");
        assertEq(handler.earnedSeen() % OP_PART, 0, "every earning is a whole slice");
    }

    /// @dev B2: the sum of every operator's `served` is the count of `Earned` events of a renewal (role 1 or 2) whose payer is
    /// not the earner, and the sum of their `missed` is the count of `Missed` events, both counted by the handler from the logs
    /// of each call. A served counter that rises on a relayed buy, on an operator's own renewal or on a refused item (which
    /// leaves no log) would part from the logs.
    /// forge-config: default.invariant.runs = 100
    /// forge-config: default.invariant.depth = 200
    function invariant_theTallyIsWhatTheEventsSay() public view {
        uint256 served;
        uint256 missed;
        for (uint256 i; i < actors.length; ++i) {
            (, uint32 s, uint32 m,) = sales.tallyOf(actors[i]);
            served += s;
            missed += m;
        }
        assertEq(served, handler.servedSeen(), "served == Earned events of role 1 or 2 with payer != earner");
        assertEq(missed, handler.missedSeen(), "missed == Missed events");
    }
}
