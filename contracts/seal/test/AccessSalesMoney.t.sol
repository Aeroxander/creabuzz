// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {Test} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";
import {IERC20} from "oz5/token/ERC20/IERC20.sol";
import {Launcher} from "pot/Launcher.sol";
import {Treasury} from "pot/Treasury.sol";
import {QuoteToken} from "potTest/mocks/QuoteToken.sol";
import {PlanAccess, ILauncherPlans} from "../src/PlanAccess.sol";
import {AccessSales} from "../src/AccessSales.sol";
import {AccessSalesFixture, _lock, _list, _itemIn} from "./AccessSalesFixture.sol";

/// @notice An address with code, for the sinks (a key or storage sink must be a contract).
contract EmptySink {}

/// @notice A contract that tries to get back into AccessSales while AccessSales is in the middle of a call. It is the
/// payer (through the token's call-back before the balances move), the payout address, the sink, or whatever the test
/// wires it to, and it records how every attempt ended: succeeded, or reverted with which selector.
contract Reenterer {
    AccessSales public sales;
    QuoteToken public usd;
    bytes32 public plan;
    uint32 public number;
    bool public fired;
    bool[] public ok;
    bytes4[] public selector;
    uint256 public owedSeen;
    uint256 public balanceSeen;

    constructor(AccessSales sales_, QuoteToken usd_) {
        sales = sales_;
        usd = usd_;
    }

    function setSales(AccessSales sales_) external {
        sales = sales_;
    }

    function aim(bytes32 plan_, uint32 number_) external {
        (plan, number) = (plan_, number_);
        usd.approve(address(sales), type(uint256).max);
    }

    function attempts() external view returns (uint256) {
        return ok.length;
    }

    /// @dev Everything AccessSales lets a stranger call, tried while it is busy.
    function go() public {
        if (fired) return;
        fired = true;
        owedSeen = sales.owedOf(plan);
        balanceSeen = usd.balanceOf(address(sales));
        _try(abi.encodeCall(sales.buyItem, (plan, number, address(this), type(uint256).max, 10_000)));
        _try(abi.encodeCall(sales.claim, (plan)));
        _try(abi.encodeCall(sales.sweep, (AccessSales.Bucket.Platform)));
        _try(abi.encodeCall(sales.proposePayout, (plan, address(this))));
        _try(abi.encodeCall(sales.applyPayout, (plan)));
    }

    function buy(bytes32 plan_, uint32 number_) external {
        sales.buyItem(plan_, number_, address(this), type(uint256).max, 10_000);
    }

    /// @dev The token calls this on a hooked payer or receiver around a transfer.
    function onQuoteTransfer(address, address, uint256, bool) external {
        go();
    }

    function _try(bytes memory data) private {
        (bool success, bytes memory ret) = address(sales).call(data);
        ok.push(success);
        selector.push(ret.length >= 4 ? bytes4(ret) : bytes4(0));
    }
}

/// @notice A Launcher, Treasury and Share token in one, with a Treasury that does what it is told: refuse, take less than it
/// was offered, or call back into AccessSales. For what the real pot never does.
contract MoneyPlan {
    bytes32 public constant KEY = keccak256("money plan");
    QuoteToken public usd;
    address public runner;
    uint256 public agentEpoch;
    uint256 public mode; // 0 takes it all, 1 refuses, 2 takes one unit too little, 3 calls back into AccessSales
    uint256 public supply = 1;
    uint256 public MIN_REVENUE = 1e6;
    uint256 public received;
    bool public calledBack;
    bool public callBackOk;
    bytes4 public callBackSelector;
    uint64 public launchedAt = 1_700_000_000;

    constructor(QuoteToken usd_, address runner_) {
        usd = usd_;
        runner = runner_;
    }

    function setSeat(address runner_, uint256 epoch_) external {
        (runner, agentEpoch) = (runner_, epoch_);
    }

    function setMode(uint256 mode_, uint256 supply_) external {
        (mode, supply) = (mode_, supply_);
    }

    // Launcher
    function projectByKey(bytes32 key) external view returns (ILauncherPlans.Project memory) {
        require(key == KEY, "unknown plan");
        return ILauncherPlans.Project({
            founder: address(1),
            shares: address(this),
            team: address(this),
            treasury: address(this),
            vester: address(1),
            launchedAt: launchedAt
        });
    }

    function platform() external view returns (address, address, uint16, uint32, uint128) {
        return (address(usd), address(0), 0, 0, 0);
    }

    function isPair(address) external pure returns (bool) {
        return false;
    }

    // Treasury
    function quote() external view returns (address) {
        return address(usd);
    }

    function addRevenue(uint256 amount) external {
        if (mode == 1) revert("the pot says no");
        if (mode == 2) {
            usd.transferFrom(msg.sender, address(this), amount - 1);
            return;
        }
        if (mode == 3) {
            calledBack = true;
            (bool success, bytes memory ret) = msg.sender.call(abi.encodeWithSignature("claim(bytes32)", KEY));
            callBackOk = success;
            callBackSelector = ret.length >= 4 ? bytes4(ret) : bytes4(0);
        }
        usd.transferFrom(msg.sender, address(this), amount);
        received += amount;
    }

    // Shares and Team Shares
    function totalSupply() external view returns (uint256) {
        return supply;
    }
}

/// @notice A dollar that hands the receiver more than was sent (`bonus` extra units on every `transferFrom`): the awkward
/// token `QuoteToken` cannot be, since it can only keep a fee. Just enough of an ERC-20 for a buy.
contract GenerousDollar {
    uint256 public bonus;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    function setBonus(uint256 bonus_) external {
        bonus = bonus_;
    }

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function approve(address spender, uint256 value) external returns (bool) {
        allowance[msg.sender][spender] = value;
        return true;
    }

    function transfer(address to, uint256 value) external returns (bool) {
        balanceOf[msg.sender] -= value;
        balanceOf[to] += value;
        return true;
    }

    function transferFrom(address from, address to, uint256 value) external returns (bool) {
        allowance[from][msg.sender] -= value;
        balanceOf[from] -= value;
        balanceOf[to] += value + bonus;
        return true;
    }
}

/// @notice Step 3 of docs/next-version/ACCESS-AND-PAYMENTS.md: the money. Prices and the buy guards, the fee split and its
/// dust, accrual (a buy pays nobody), `claim` and `sweep`, the payout address and its seat, a token that re-enters.
contract AccessSalesMoneyTest is AccessSalesFixture {
    uint256 internal constant DOLLAR = 1e6;
    bytes32 internal constant TRANSFER = keccak256("Transfer(address,address,uint256)");

    event ItemBought(bytes32 indexed plan, address indexed to, address indexed payer, uint32 number, uint256 price);
    event Claimed(bytes32 indexed plan, address indexed to, uint256 amount, bool intoPot);
    event Swept(AccessSales.Bucket indexed bucket, address indexed sink, uint256 amount);
    event PayoutProposed(bytes32 indexed plan, address to, address indexed by, uint64 effectiveAt);
    event PayoutApplied(bytes32 indexed plan, address to, address indexed setBy, uint256 setSeat);

    address internal payee = makeAddr("payee");

    // ---- helpers

    function _fund(address who, uint256 amount) internal {
        _fundFor(sales, who, amount);
    }

    function _fundFor(AccessSales s, address who, uint256 amount) internal {
        usd.mint(who, amount);
        vm.prank(who);
        usd.approve(address(s), amount);
    }

    function _buy(address payer, bytes32 plan, uint32 n, address to) internal {
        vm.prank(payer);
        sales.buyItem(plan, n, to, type(uint256).max, 10_000);
    }

    /// @dev Put an item up on plan A at `price` and have `alice` buy it for herself.
    function _aliceBuys(uint64 price) internal returns (uint32 n) {
        n = _publish(price, 0);
        _fund(alice, price);
        _buy(alice, planA, n, alice);
    }

    function _targetSales(AccessSales.Split memory s) internal returns (AccessSales) {
        return _deploySales(
            ILauncherPlans(address(launcher)),
            access,
            s,
            AccessSales.Sinks(makeAddr("platformSink"), address(new EmptySink()), address(new EmptySink()))
        );
    }

    /// @dev The runner of plan A puts an item up on `s` and returns its number.
    function _publishOn(AccessSales s, uint64 price, uint8 flags) internal returns (uint32 n) {
        n = s.itemCount(planA);
        vm.prank(founderA);
        s.publishItem(planA, n, price, flags, _lock(planA, n), _list(planA, n));
    }

    function _setPayout(address to) internal {
        vm.startPrank(founderA);
        sales.proposePayout(planA, to);
        vm.stopPrank();
        _advanceTo(vm.getBlockTimestamp() + sales.PAYOUT_NOTICE());
        vm.prank(founderA);
        sales.applyPayout(planA);
    }

    function _transfersOf(Vm.Log[] memory logs) internal view returns (uint256 n) {
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == address(usd) && logs[i].topics[0] == TRANSFER) ++n;
        }
    }

    // ================================================== buying =========================================================

    function test_aBuyGivesTheBuyerTheItemAndWritesTheFourPartsDown() public {
        uint32 n = _publish(4 * uint64(DOLLAR), 0);
        _fund(alice, 4 * DOLLAR);
        assertFalse(sales.hasAccess(alice, sales.itemId(planA, n)));
        vm.expectEmit(true, true, true, true, address(sales));
        emit ItemBought(planA, alice, alice, n, 4 * DOLLAR);
        _buy(alice, planA, n, alice);
        assertTrue(sales.owns(planA, alice, n));
        assertTrue(sales.hasAccess(alice, sales.itemId(planA, n)));
        assertEq(sales.why(alice, sales.itemId(planA, n)), 2, "bought");
        assertEq(sales.owedOf(planA), 3_800_000, "the creator side at launch is 95%");
        assertEq(sales.poolOf(AccessSales.Bucket.Platform), 200_000);
        assertEq(sales.poolOf(AccessSales.Bucket.Key), 0);
        assertEq(sales.poolOf(AccessSales.Bucket.Storage), 0);
        assertEq(usd.balanceOf(address(sales)), 4 * DOLLAR);
        assertEq(usd.balanceOf(alice), 0);
        assertFalse(sales.hasAccess(bob, sales.itemId(planA, n)), "only the buyer");
        assertFalse(sales.owns(planA, alice, n + 1));
    }

    /// @dev "The buy path takes money in and pays nobody out": one dollar movement in a whole buy, from the payer to the
    /// contract. A buy that pushed a part to its recipient would show a second.
    function test_aBuyMovesDollarsOnceAndPaysNobodyOut() public {
        uint32 n = _publish(4 * uint64(DOLLAR), 0);
        _fund(alice, 4 * DOLLAR);
        vm.recordLogs();
        _buy(alice, planA, n, alice);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        assertEq(_transfersOf(logs), 1, "the pull and nothing else");
        assertEq(usd.balanceOf(makeAddr("platform")), 0);
        assertEq(usd.balanceOf(founderA), 0);
    }

    function test_aGiftGivesTheRecipientTheItemAndNotThePayer() public {
        uint32 n = _publish(4 * uint64(DOLLAR), 0);
        _fund(alice, 4 * DOLLAR);
        vm.expectEmit(true, true, true, true, address(sales));
        emit ItemBought(planA, bob, alice, n, 4 * DOLLAR);
        _buy(alice, planA, n, bob);
        assertTrue(sales.hasAccess(bob, sales.itemId(planA, n)));
        assertFalse(sales.hasAccess(alice, sales.itemId(planA, n)), "the payer gets nothing");
        assertEq(usd.balanceOf(alice), 0, "the payer paid");
    }

    function test_aGiftToTheZeroAddressIsRefusedAndTakesNothing() public {
        uint32 n = _publish(4 * uint64(DOLLAR), 0);
        _fund(alice, 4 * DOLLAR);
        vm.prank(alice);
        vm.expectRevert(AccessSales.BadAddress.selector);
        sales.buyItem(planA, n, address(0), type(uint256).max, 10_000);
        assertEq(usd.balanceOf(alice), 4 * DOLLAR);
    }

    function test_aPostThatIsFreeCannotBeBoughtAndNothingIsTaken() public {
        uint32 n = _publish(0, FREE);
        uint32 priced = _publish(4 * uint64(DOLLAR), FREE);
        _fund(alice, 4 * DOLLAR);
        vm.startPrank(alice);
        vm.expectRevert(AccessSales.AlreadyOwned.selector);
        sales.buyItem(planA, n, alice, type(uint256).max, 10_000);
        vm.expectRevert(AccessSales.AlreadyOwned.selector);
        sales.buyItem(planA, priced, alice, type(uint256).max, 10_000);
        vm.stopPrank();
        assertEq(usd.balanceOf(alice), 4 * DOLLAR);
        assertEq(usd.balanceOf(address(sales)), 0);
    }

    /// @dev The screen showed "Buy for 4.00"; the creator then made the post free. The buyer is not charged for a post
    /// anyone may open.
    function test_aPostThatTurnedFreeAfterTheBuyerLookedIsRefused() public {
        uint32 n = _publish(4 * uint64(DOLLAR), 0);
        _fund(alice, 4 * DOLLAR);
        vm.prank(founderA);
        sales.setItem(planA, n, 4 * uint64(DOLLAR), FREE);
        vm.prank(alice);
        vm.expectRevert(AccessSales.AlreadyOwned.selector);
        sales.buyItem(planA, n, alice, 4 * DOLLAR, 500);
        assertEq(usd.balanceOf(alice), 4 * DOLLAR);
    }

    function test_buyingTwiceIsRefusedTheSecondTimeAndTakesNothing() public {
        uint32 n = _aliceBuys(4 * uint64(DOLLAR));
        _fund(alice, 4 * DOLLAR);
        vm.prank(alice);
        vm.expectRevert(AccessSales.AlreadyOwned.selector);
        sales.buyItem(planA, n, alice, type(uint256).max, 10_000);
        assertEq(usd.balanceOf(alice), 4 * DOLLAR, "the second try took nothing");
        assertEq(sales.owedOf(planA), 3_800_000, "and wrote nothing");
    }

    /// @dev Front-run: the recipient buys the item the payer was about to give them. The gift reverts, the payer loses
    /// nothing but the failed transaction's fee.
    function test_aGiftToSomeoneWhoAlreadyHasTheItemIsRefused() public {
        uint32 n = _publish(4 * uint64(DOLLAR), 0);
        _fund(bob, 4 * DOLLAR);
        _buy(bob, planA, n, bob);
        _fund(alice, 4 * DOLLAR);
        vm.prank(alice);
        vm.expectRevert(AccessSales.AlreadyOwned.selector);
        sales.buyItem(planA, n, bob, type(uint256).max, 10_000);
        assertEq(usd.balanceOf(alice), 4 * DOLLAR);
    }

    function test_anItemWithNoPriceOrNotForSaleCannotBeBought() public {
        uint32 none = _publish(0, 0);
        uint32 off = _publish(4 * uint64(DOLLAR), NOT_FOR_SALE);
        _fund(alice, 4 * DOLLAR);
        vm.startPrank(alice);
        vm.expectRevert(AccessSales.NotForSale.selector);
        sales.buyItem(planA, none, alice, type(uint256).max, 10_000);
        vm.expectRevert(AccessSales.NotForSale.selector);
        sales.buyItem(planA, off, alice, type(uint256).max, 10_000);
        vm.stopPrank();
        assertEq(usd.balanceOf(alice), 4 * DOLLAR);
        vm.prank(founderA);
        sales.setItem(planA, off, 4 * uint64(DOLLAR), 0);
        _buy(alice, planA, off, alice);
        assertTrue(sales.owns(planA, alice, off), "switched on, it sells");
    }

    function test_anUnknownItemAnUnknownPlanAndAPlanInAnotherDollarAreRefused() public {
        _fund(alice, 4 * DOLLAR);
        vm.startPrank(alice);
        vm.expectRevert(AccessSales.UnknownItem.selector);
        sales.buyItem(planA, 0, alice, type(uint256).max, 10_000);
        vm.expectRevert(AccessSales.UnknownPlan.selector);
        sales.buyItem(keccak256("nobody"), 0, alice, type(uint256).max, 10_000);
        vm.stopPrank();
        QuoteToken other = new QuoteToken();
        vm.prank(admin);
        launcher.setSettings(
            Launcher.Platform({
                quote: IERC20(address(other)), platform: makeAddr("platform"), feeBps: 200, unit: UNIT, agentUsd: 25e6
            })
        );
        (bytes32 planC,,) = _launch(makeAddr("founderC"), "plan-c");
        vm.prank(alice);
        vm.expectRevert(AccessSales.WrongDollar.selector);
        sales.buyItem(planC, 0, alice, type(uint256).max, 10_000);
    }

    // ================================================== the guards the buyer signs =====================================

    function test_thePriceCeilingHoldsToTheUnitAndAPriceThatRoseAfterTheScreenWasDrawnTakesNothing() public {
        uint32 n = _publish(4 * uint64(DOLLAR), 0);
        _fund(alice, 5 * DOLLAR);
        vm.startPrank(alice);
        vm.expectRevert(AccessSales.PriceAboveMax.selector);
        sales.buyItem(planA, n, alice, 4 * DOLLAR - 1, 10_000);
        vm.stopPrank();
        assertEq(usd.balanceOf(alice), 5 * DOLLAR);
        vm.prank(founderA);
        sales.setItem(planA, n, 5 * uint64(DOLLAR), 0); // the creator raises it after the buyer looked
        vm.prank(alice);
        vm.expectRevert(AccessSales.PriceAboveMax.selector);
        sales.buyItem(planA, n, alice, 4 * DOLLAR, 10_000);
        assertEq(usd.balanceOf(alice), 5 * DOLLAR, "nothing taken");
        vm.prank(alice);
        sales.buyItem(planA, n, alice, 5 * DOLLAR, 10_000); // exactly the ceiling is fine
        assertEq(usd.balanceOf(alice), 0);
    }

    function test_aPriceThatFellAfterTheScreenWasDrawnIsPaidAtTheLowerPriceNotTheCeiling() public {
        uint32 n = _publish(4 * uint64(DOLLAR), 0);
        _fund(alice, 4 * DOLLAR);
        vm.prank(founderA);
        sales.setItem(planA, n, 3 * uint64(DOLLAR), 0);
        vm.prank(alice);
        sales.buyItem(planA, n, alice, 4 * DOLLAR, 10_000);
        assertEq(usd.balanceOf(alice), DOLLAR, "she paid 3.00, not her ceiling of 4.00");
    }

    function test_theCutCeilingHoldsToTheBasisPoint() public {
        uint32 n = _publish(4 * uint64(DOLLAR), 0);
        _fund(alice, 4 * DOLLAR);
        vm.startPrank(alice);
        vm.expectRevert(AccessSales.CutAboveMax.selector);
        sales.buyItem(planA, n, alice, type(uint256).max, 499);
        vm.expectRevert(AccessSales.CutAboveMax.selector);
        sales.buyItem(planA, n, alice, type(uint256).max, 0);
        assertEq(usd.balanceOf(alice), 4 * DOLLAR);
        sales.buyItem(planA, n, alice, type(uint256).max, 500);
        vm.stopPrank();
        assertTrue(sales.owns(planA, alice, n));
    }

    /// @dev With the target split (10% in all) the ceiling is judged against the three parts together.
    function test_theCutCeilingCountsAllThreePartsOfTheTargetSplit() public {
        AccessSales target = _targetSales(AccessSales.Split(500, 200, 300));
        uint32 n = _publishOn(target, 4 * uint64(DOLLAR), 0);
        _fundFor(target, alice, 4 * DOLLAR);
        vm.startPrank(alice);
        vm.expectRevert(AccessSales.CutAboveMax.selector);
        target.buyItem(planA, n, alice, type(uint256).max, 999);
        target.buyItem(planA, n, alice, type(uint256).max, 1000);
        vm.stopPrank();
        assertTrue(target.owns(planA, alice, n));
    }

    function test_aBuyerWithTooFewDollarsOrTooLittleAllowanceIsToldWhich() public {
        uint32 n = _publish(4 * uint64(DOLLAR), 0);
        usd.mint(alice, 2 * DOLLAR);
        vm.startPrank(alice);
        usd.approve(address(sales), 4 * DOLLAR);
        vm.expectRevert(AccessSales.BalanceTooLow.selector);
        sales.buyItem(planA, n, alice, type(uint256).max, 10_000);
        usd.mint(alice, 2 * DOLLAR);
        usd.approve(address(sales), 4 * DOLLAR - 1);
        vm.expectRevert(AccessSales.AllowanceTooLow.selector);
        sales.buyItem(planA, n, alice, type(uint256).max, 10_000);
        vm.stopPrank();
        assertEq(usd.balanceOf(alice), 4 * DOLLAR);
        assertEq(usd.balanceOf(address(sales)), 0);
    }

    function test_aDollarThatKeepsAFeeIsRefusedAndNothingIsTaken() public {
        uint32 n = _publish(4 * uint64(DOLLAR), 0);
        _fund(alice, 4 * DOLLAR);
        usd.setFees(100, 0); // the receiver gets 1% less than was sent
        vm.prank(alice);
        vm.expectRevert(AccessSales.TokenMisbehaved.selector);
        sales.buyItem(planA, n, alice, type(uint256).max, 10_000);
        assertEq(usd.balanceOf(alice), 4 * DOLLAR);
        assertEq(sales.owedOf(planA), 0);
        assertFalse(sales.owns(planA, alice, n));
    }

    function test_aDollarThatSaysYesAndMovesNothingIsRefused() public {
        uint32 n = _publish(4 * uint64(DOLLAR), 0);
        _fund(alice, 4 * DOLLAR);
        usd.setFalse(false, true);
        vm.prank(alice);
        vm.expectRevert();
        sales.buyItem(planA, n, alice, type(uint256).max, 10_000);
        assertEq(sales.owedOf(planA), 0);
        assertFalse(sales.owns(planA, alice, n));
    }

    // ================================================== bought is for good, and its row ================================

    function test_aPurchaseOutlivesAnyLaterChangeOfThePriceFlagsOrSale() public {
        uint32 n = _aliceBuys(4 * uint64(DOLLAR));
        bytes memory id = sales.itemId(planA, n);
        vm.prank(founderA);
        sales.setItem(planA, n, 9 * uint64(DOLLAR), NOT_FOR_SALE);
        assertTrue(sales.hasAccess(alice, id), "not for sale now, still hers");
        vm.prank(founderA);
        sales.setItem(planA, n, 0, 0);
        assertTrue(sales.hasAccess(alice, id));
        vm.prank(founderA);
        sales.setPeriodBackersFree(planA, false);
        assertTrue(sales.hasAccess(alice, id));
        _wait(10);
        assertTrue(sales.hasAccess(alice, id), "time does not end it");
    }

    function test_theBoughtRowComesAfterFreeAndBeforeBacking() public {
        uint32 n = _publish(4 * uint64(DOLLAR), BACKERS);
        bytes memory id = sales.itemId(planA, n);
        _back(treasuryA, alice, 10 * DOLLAR);
        _checkIn(alice);
        assertEq(sales.why(alice, id), 5, "a backer, nothing bought");
        _fund(alice, 4 * DOLLAR);
        _buy(alice, planA, n, alice);
        assertEq(sales.why(alice, id), 2, "bought is found first");
        vm.prank(founderA);
        sales.setItem(planA, n, 4 * uint64(DOLLAR), BACKERS | FREE);
        assertEq(sales.why(alice, id), 1, "free is found before bought");
    }

    /// @dev "A backer can still buy an item flagged for backers: backing is not for good."
    function test_aBackerCanBuyAnItemFlaggedForBackersAndKeepsItAfterLeaving() public {
        uint32 n = _publish(4 * uint64(DOLLAR), BACKERS);
        bytes memory id = sales.itemId(planA, n);
        _back(treasuryA, alice, 10 * DOLLAR);
        assertTrue(sales.hasAccess(alice, id), "backing opens it");
        _fund(alice, 4 * DOLLAR);
        _buy(alice, planA, n, alice);
        _wait(5);
        _takeOut(treasuryA, sharesA, alice); // never checked in: the backing row is lost on leaving
        assertEq(sharesA.balanceOf(alice), 0);
        assertTrue(sales.hasAccess(alice, id), "what she bought stays");
        assertEq(sales.why(alice, id), 2);
    }

    function test_theSellerCanBuyTheirOwnItemAndNobodyElsesPurchaseOpensIt() public {
        uint32 n = _publish(4 * uint64(DOLLAR), 0);
        _fund(alice, 4 * DOLLAR);
        _buy(alice, planA, n, alice);
        assertFalse(sales.hasAccess(bob, sales.itemId(planA, n)));
        assertFalse(sales.hasAccess(alice, sales.itemId(planB, 0)), "another plan's item");
        vm.prank(founderB);
        sales.publishItem(planB, 0, 4 * uint64(DOLLAR), 0, _lock(planB, 0), _list(planB, 0));
        assertFalse(sales.hasAccess(alice, sales.itemId(planB, 0)), "nor an item of the same number on another plan");
    }

    /// @dev The ownership bitmap is 256 items to a word: the first of the next word is a different bit in a different slot.
    function test_ownershipIsPerItemAcrossTheWordsOfTheBitmap() public {
        for (uint32 b; b < 6; ++b) {
            AccessSales.ItemIn[] memory ins = new AccessSales.ItemIn[](50);
            for (uint256 i; i < 50; ++i) {
                ins[i] = _itemIn(uint64(DOLLAR), 0);
            }
            vm.prank(founderA);
            sales.publishItems(planA, b * 50, ins);
        }
        _fund(alice, 3 * DOLLAR);
        _buy(alice, planA, 255, alice);
        _buy(alice, planA, 256, alice);
        _buy(alice, planA, 0, alice);
        uint32[3] memory mine = [uint32(0), 255, 256];
        for (uint32 n; n < 300; ++n) {
            bool want = n == mine[0] || n == mine[1] || n == mine[2];
            assertEq(sales.owns(planA, alice, n), want, "only the three");
            assertEq(sales.hasAccess(alice, sales.itemId(planA, n)), want);
        }
    }

    // ================================================== the split ======================================================

    function test_theSplitInForceIsTheOneItWasBornWithAndNothingWaits() public {
        (AccessSales.Split memory s, AccessSales.Split memory pending, uint64 pendingAt) = sales.currentSplit();
        assertEq(s.platformBps, 500);
        assertEq(s.keyBps, 0);
        assertEq(s.storageBps, 0);
        assertEq(pending.platformBps, 0);
        assertEq(pendingAt, 0);
        assertEq(sales.owner(), salesOwner);
        (uint256 creator, uint256 platform, uint256 key, uint256 storageKeepers) = sales.splitOf(4 * DOLLAR);
        assertEq(creator, 3_800_000);
        assertEq(platform, 200_000);
        assertEq(key, 0);
        assertEq(storageKeepers, 0);
        (creator, platform, key, storageKeepers) = sales.splitOf(0);
        assertEq(creator + platform + key + storageKeepers, 0);
    }

    /// @dev The shared table of 3.3 (`access-split.json`, read by `access-split.ts` too), through the real buy path: the
    /// parts written down are the table's. The sum alone would still pass if the dust went to Creaton; these do not.
    function test_theSharedSplitVectorsHoldOnTheRealBuyPath() public {
        string memory json = vm.readFile("../../packages/creaton-core/test-fixtures/access-split.json");
        uint256 splits;
        uint256 vectors;
        for (;; ++splits) {
            string memory at = string.concat(".splits[", vm.toString(splits), "]");
            if (!vm.keyExistsJson(json, at)) break;
            AccessSales s = _targetSales(
                AccessSales.Split({
                    // forge-lint: disable-next-line(unsafe-typecast)
                    platformBps: uint16(vm.parseJsonUint(json, string.concat(at, ".platformBps"))),
                    // forge-lint: disable-next-line(unsafe-typecast)
                    keyBps: uint16(vm.parseJsonUint(json, string.concat(at, ".keyBps"))),
                    // forge-lint: disable-next-line(unsafe-typecast)
                    storageBps: uint16(vm.parseJsonUint(json, string.concat(at, ".storageBps")))
                })
            );
            for (uint256 i;; ++i) {
                string memory row = string.concat(at, ".vectors[", vm.toString(i), "]");
                if (!vm.keyExistsJson(json, row)) break;
                _checkVector(s, json, row);
                ++vectors;
            }
        }
        assertEq(splits, 2, "the target split and the launch split");
        assertGt(vectors, 12);
    }

    function _checkVector(AccessSales s, string memory json, string memory row) internal {
        uint256 price = vm.parseUint(vm.parseJsonString(json, string.concat(row, ".price")));
        uint256 platform = vm.parseUint(vm.parseJsonString(json, string.concat(row, ".platform")));
        uint256 key = vm.parseUint(vm.parseJsonString(json, string.concat(row, ".key")));
        uint256 store = vm.parseUint(vm.parseJsonString(json, string.concat(row, ".storage")));
        uint256 creator = vm.parseUint(vm.parseJsonString(json, string.concat(row, ".creator")));
        assertEq(platform + key + store + creator, price, "the table itself adds up");
        (uint256 c, uint256 p, uint256 k, uint256 st) = s.splitOf(price);
        assertEq(p, platform, string.concat("platform at ", vm.toString(price)));
        assertEq(k, key, string.concat("key at ", vm.toString(price)));
        assertEq(st, store, string.concat("storage at ", vm.toString(price)));
        assertEq(c, creator, string.concat("creator at ", vm.toString(price)));
        // and what a real buy writes down
        // forge-lint: disable-next-line(unsafe-typecast)
        uint32 n = _publishOn(s, uint64(price), 0);
        _fundFor(s, carol, price);
        uint256 owed0 = s.owedOf(planA);
        uint256 pl0 = s.poolOf(AccessSales.Bucket.Platform);
        uint256 ke0 = s.poolOf(AccessSales.Bucket.Key);
        uint256 st0 = s.poolOf(AccessSales.Bucket.Storage);
        vm.prank(carol);
        s.buyItem(planA, n, carol, price, 10_000);
        assertEq(s.owedOf(planA) - owed0, creator, string.concat("bought: creator at ", vm.toString(price)));
        assertEq(
            s.poolOf(AccessSales.Bucket.Platform) - pl0,
            platform,
            string.concat("bought: platform at ", vm.toString(price))
        );
        assertEq(s.poolOf(AccessSales.Bucket.Key) - ke0, key, string.concat("bought: key at ", vm.toString(price)));
        assertEq(
            s.poolOf(AccessSales.Bucket.Storage) - st0, store, string.concat("bought: storage at ", vm.toString(price))
        );
    }

    /// @dev Exact-sum rounding for any price in range, through the real buy path with the target split: the four parts add
    /// up to the price, each operator part is its rounded-down share, and the creator gets the dust (at most 3 units).
    function testFuzz_aBuyWritesDownPartsThatAddUpToThePriceAndTheCreatorGetsTheDust(uint64 rawPrice) public {
        uint64 price = uint64(bound(rawPrice, sales.MIN_PRICE(), sales.MAX_PRICE()));
        AccessSales s = _targetSales(AccessSales.Split(500, 200, 300));
        uint32 n = _publishOn(s, price, 0);
        _fundFor(s, alice, price);
        vm.prank(alice);
        s.buyItem(planA, n, alice, price, 1000);
        uint256 platform = s.poolOf(AccessSales.Bucket.Platform);
        uint256 key = s.poolOf(AccessSales.Bucket.Key);
        uint256 store = s.poolOf(AccessSales.Bucket.Storage);
        uint256 creator = s.owedOf(planA);
        assertEq(creator + platform + key + store, price, "exact sum");
        assertEq(platform, uint256(price) * 500 / 10_000);
        assertEq(key, uint256(price) * 200 / 10_000);
        assertEq(store, uint256(price) * 300 / 10_000);
        uint256 plainShare = uint256(price) * 9000 / 10_000;
        assertGe(creator, plainShare, "the creator never gets less than their share");
        assertLe(creator - plainShare, 3, "and the dust is at most 3 units");
        assertEq(usd.balanceOf(address(s)), price);
    }

    /// forge-config: default.fuzz.runs = 400
    function testFuzz_anyLegalSplitAddsUpAndGivesTheDustToTheCreator(
        uint64 rawPrice,
        uint16 rawA,
        uint16 rawB,
        uint16 rawC
    ) public {
        uint256 price = bound(rawPrice, sales.MIN_PRICE(), sales.MAX_PRICE());
        uint16 a = uint16(bound(rawA, 0, 1000));
        uint16 b = uint16(bound(rawB, 0, 1000));
        uint16 c = uint16(bound(rawC, 0, 2000 - a - b > 1000 ? 1000 : 2000 - a - b));
        AccessSales s = _targetSales(AccessSales.Split(a, b, c));
        (uint256 creator, uint256 platform, uint256 key, uint256 store) = s.splitOf(price);
        assertEq(creator + platform + key + store, price, "exact sum");
        assertEq(platform, price * a / 10_000);
        assertEq(key, price * b / 10_000);
        assertEq(store, price * c / 10_000);
        uint256 plainShare = price * (10_000 - a - b - c) / 10_000;
        assertGe(creator, plainShare);
        assertLe(creator - plainShare, 3);
    }

    function test_theConstructorHoldsTheCapsAndNeedsASinkForEveryPartItTakes() public {
        ILauncherPlans l = ILauncherPlans(address(launcher));
        address sink = address(new EmptySink());
        AccessSales.Sinks memory all = AccessSales.Sinks(makeAddr("platformSink"), sink, sink);
        // at the caps: fine
        _deploySales(l, access, AccessSales.Split(1000, 1000, 0), all);
        _deploySales(l, access, AccessSales.Split(0, 1000, 1000), all);
        _deploySales(l, access, AccessSales.Split(0, 0, 0), _noSinks());
        // over a part's cap
        vm.expectRevert(AccessSales.BadSplit.selector);
        _deploySales(l, access, AccessSales.Split(1001, 0, 0), all);
        vm.expectRevert(AccessSales.BadSplit.selector);
        _deploySales(l, access, AccessSales.Split(0, 1001, 0), all);
        vm.expectRevert(AccessSales.BadSplit.selector);
        _deploySales(l, access, AccessSales.Split(0, 0, 1001), all);
        // each part inside its cap but the three over 20%
        vm.expectRevert(AccessSales.BadSplit.selector);
        _deploySales(l, access, AccessSales.Split(1000, 1000, 1), all);
        vm.expectRevert(AccessSales.BadSplit.selector);
        _deploySales(l, access, AccessSales.Split(1000, 1000, 1000), all);
        // a part with no sink: nothing may be held that nobody can claim
        vm.expectRevert(AccessSales.NoSink.selector);
        _deploySales(l, access, AccessSales.Split(500, 200, 0), _noSinks());
        vm.expectRevert(AccessSales.NoSink.selector);
        _deploySales(l, access, AccessSales.Split(500, 0, 300), AccessSales.Sinks(address(0), sink, address(0)));
        // the platform part may wait for its sink (Creaton's own bucket); a zero part needs none
        _deploySales(l, access, AccessSales.Split(500, 0, 0), _noSinks());
        _deploySales(l, access, AccessSales.Split(500, 0, 300), AccessSales.Sinks(address(0), address(0), sink));
    }

    function test_theConstructorRefusesASinkThatIsNotAContractOrIsTheDollar() public {
        ILauncherPlans l = ILauncherPlans(address(launcher));
        address sink = address(new EmptySink());
        vm.expectRevert(AccessSales.BadAddress.selector);
        _deploySales(
            l, access, AccessSales.Split(500, 200, 0), AccessSales.Sinks(address(0), makeAddr("person"), address(0))
        );
        vm.expectRevert(AccessSales.BadAddress.selector);
        _deploySales(
            l, access, AccessSales.Split(500, 0, 300), AccessSales.Sinks(address(0), address(0), makeAddr("person"))
        );
        vm.expectRevert(AccessSales.BadAddress.selector);
        _deploySales(l, access, AccessSales.Split(500, 0, 0), AccessSales.Sinks(address(usd), sink, sink));
        vm.expectRevert(AccessSales.BadAddress.selector);
        new AccessSales(l, access, address(0), AccessSales.Split(500, 0, 0), _noSinks());
        // a person may be Creaton's platform sink
        _deploySales(
            l, access, AccessSales.Split(500, 0, 0), AccessSales.Sinks(makeAddr("person"), address(0), address(0))
        );
    }

    // ================================================== sweep ==========================================================

    function test_theBucketsKeepTheirMoneyUntilASinkIsSetAndSweepNeedsOne() public {
        _aliceBuys(4 * uint64(DOLLAR)); // the launch deployment has no sinks
        vm.expectRevert(AccessSales.NoSink.selector);
        sales.sweep(AccessSales.Bucket.Platform);
        vm.expectRevert(AccessSales.NoSink.selector);
        sales.sweep(AccessSales.Bucket.Key);
        assertEq(sales.poolOf(AccessSales.Bucket.Platform), 200_000, "it sits there, safely");
        assertEq(usd.balanceOf(address(sales)), 4 * DOLLAR);
    }

    function test_sweepSendsTheWholeBucketToItsSinkForAnyoneAndOnlyOnce() public {
        AccessSales target = _targetSales(AccessSales.Split(500, 200, 300));
        address platformSink = target.sinkOf(AccessSales.Bucket.Platform);
        address keySink = target.sinkOf(AccessSales.Bucket.Key);
        address storageSink = target.sinkOf(AccessSales.Bucket.Storage);
        uint32 n = _publishOn(target, 4 * uint64(DOLLAR), 0);
        _fundFor(target, alice, 4 * DOLLAR);
        vm.prank(alice);
        target.buyItem(planA, n, alice, type(uint256).max, 10_000);

        vm.expectEmit(true, true, false, true, address(target));
        emit Swept(AccessSales.Bucket.Key, keySink, 80_000);
        vm.prank(dave); // a stranger
        assertEq(target.sweep(AccessSales.Bucket.Key), 80_000);
        assertEq(usd.balanceOf(keySink), 80_000);
        assertEq(target.poolOf(AccessSales.Bucket.Key), 0);
        assertEq(target.poolOf(AccessSales.Bucket.Platform), 200_000, "the other buckets are untouched");
        assertEq(target.poolOf(AccessSales.Bucket.Storage), 120_000);
        vm.expectRevert(AccessSales.NothingToClaim.selector);
        target.sweep(AccessSales.Bucket.Key);

        assertEq(target.sweep(AccessSales.Bucket.Platform), 200_000);
        assertEq(target.sweep(AccessSales.Bucket.Storage), 120_000);
        assertEq(usd.balanceOf(platformSink), 200_000);
        assertEq(usd.balanceOf(storageSink), 120_000);
        assertEq(target.owedOf(planA), 3_600_000, "sweeping never touches a plan's money");
        assertEq(usd.balanceOf(address(target)), 3_600_000);
    }

    function test_aSinkThatRefusesTheDollarBlocksOnlyItsOwnSweep() public {
        AccessSales target = _targetSales(AccessSales.Split(500, 200, 300));
        uint32 n = _publishOn(target, 4 * uint64(DOLLAR), 0);
        _fundFor(target, alice, 4 * DOLLAR);
        vm.prank(alice);
        target.buyItem(planA, n, alice, type(uint256).max, 10_000); // a buy is never blocked by a sink
        usd.setBlocked(target.sinkOf(AccessSales.Bucket.Platform), true);
        vm.expectRevert();
        target.sweep(AccessSales.Bucket.Platform);
        assertEq(target.poolOf(AccessSales.Bucket.Platform), 200_000, "a failed sweep restores the bucket");
        assertEq(target.sweep(AccessSales.Bucket.Key), 80_000);
    }

    // ================================================== claim, into the pot ============================================

    function test_claimAddsTheCreatorSideToTheProjectsPotForAnyone() public {
        _back(treasuryA, bob, 100 * DOLLAR);
        _aliceBuys(4 * uint64(DOLLAR));
        uint256 potBefore = usd.balanceOf(address(treasuryA));
        uint256 arrivingBefore = treasuryA.arriving();
        vm.expectEmit(true, true, false, true, address(sales));
        emit Claimed(planA, address(treasuryA), 3_800_000, true);
        vm.prank(dave); // a stranger
        assertEq(sales.claim(planA), 3_800_000);
        assertEq(usd.balanceOf(address(treasuryA)) - potBefore, 3_800_000, "the dollars are in the pot");
        assertEq(treasuryA.arriving() - arrivingBefore, 3_800_000, "and arrive over one time unit, for its holders");
        assertEq(sales.owedOf(planA), 0);
        assertEq(usd.balanceOf(address(sales)), 200_000, "only Creaton's bucket is left");
        assertEq(usd.allowance(address(sales), address(treasuryA)), 0, "no approval left behind");
        vm.expectRevert(AccessSales.NothingToClaim.selector);
        sales.claim(planA);
    }

    function test_claimsAreSeparatePerPlan() public {
        _back(treasuryA, bob, 100 * DOLLAR);
        _back(treasuryB, bob, 100 * DOLLAR);
        _aliceBuys(4 * uint64(DOLLAR));
        vm.prank(founderB);
        sales.publishItem(planB, 0, 2 * uint64(DOLLAR), 0, _lock(planB, 0), _list(planB, 0));
        _fund(carol, 2 * DOLLAR);
        _buy(carol, planB, 0, carol);
        assertEq(sales.owedOf(planA), 3_800_000);
        assertEq(sales.owedOf(planB), 1_900_000);
        sales.claim(planB);
        assertEq(sales.owedOf(planB), 0);
        assertEq(sales.owedOf(planA), 3_800_000, "plan A still has its own");
    }

    function test_theCreatorSideStaysOwedAndAddsUpWhileUnderTheOneDollarThePotTakes() public {
        _back(treasuryA, bob, 100 * DOLLAR);
        uint32 n = _publish(500_000, 0);
        _fund(alice, 3 * 500_000);
        _fund(carol, 500_000);
        _buy(alice, planA, n, alice);
        vm.expectRevert(AccessSales.BelowPotMinimum.selector);
        sales.claim(planA);
        assertEq(sales.owedOf(planA), 475_000, "nothing was lost");
        _buy(carol, planA, n, carol);
        vm.expectRevert(AccessSales.BelowPotMinimum.selector);
        sales.claim(planA); // 950,000
        _fund(dave, 500_000);
        _buy(dave, planA, n, dave);
        assertEq(sales.claim(planA), 1_425_000, "now it is over one dollar, all of it goes");
    }

    /// @dev A pot with nobody holding a Share refuses money (it would belong to no one). The mock pot can be told that.
    function test_aPotWithNoHoldersLeavesTheMoneyOwedAndSaysWhy() public {
        (AccessSales s, MoneyPlan mp,) = _moneyPlan();
        bytes32 key = mp.KEY();
        mp.setMode(1, 0); // refuses, and nobody holds a Share
        _publishMoney(s, mp, 4 * uint64(DOLLAR));
        vm.expectRevert(AccessSales.PotHasNoBackers.selector);
        s.claim(key);
        assertEq(s.owedOf(key), 3_800_000);
        mp.setMode(1, 5); // someone holds a Share but the pot refuses for its own reasons
        vm.expectRevert(AccessSales.PotRefused.selector);
        s.claim(key);
        mp.setMode(0, 5);
        assertEq(s.claim(key), 3_800_000);
        assertEq(mp.received(), 3_800_000);
    }

    function test_aPotThatTakesLessThanItWasOfferedFailsTheClaimAndKeepsEverythingOwed() public {
        (AccessSales s, MoneyPlan mp,) = _moneyPlan();
        bytes32 key = mp.KEY();
        mp.setMode(2, 1);
        _publishMoney(s, mp, 4 * uint64(DOLLAR));
        vm.expectRevert(AccessSales.TokenMisbehaved.selector);
        s.claim(key);
        assertEq(s.owedOf(key), 3_800_000);
        assertEq(usd.balanceOf(address(s)), 4 * DOLLAR);
    }

    // ================================================== the payout address =============================================

    function test_anAddressCountsOnlyAfterSevenDaysAndOnlyForTheRunnerWhoSetIt() public {
        _back(treasuryA, bob, 100 * DOLLAR);
        _aliceBuys(4 * uint64(DOLLAR));
        uint64 effective = uint64(vm.getBlockTimestamp()) + 7 days;
        vm.expectEmit(true, true, false, true, address(sales));
        emit PayoutProposed(planA, payee, founderA, effective);
        vm.prank(founderA);
        sales.proposePayout(planA, payee);
        (address to, address by, uint256 seat, uint64 at) = sales.pendingPayoutOf(planA);
        assertEq(to, payee);
        assertEq(by, founderA);
        assertEq(seat, 0);
        assertEq(at, effective);
        (to,,) = sales.payoutOf(planA);
        assertEq(to, address(0), "nothing counts yet");
        vm.prank(founderA);
        vm.expectRevert(AccessSales.NotYet.selector);
        sales.applyPayout(planA);
        vm.warp(effective - 1);
        vm.prank(founderA);
        vm.expectRevert(AccessSales.NotYet.selector);
        sales.applyPayout(planA);
        vm.warp(effective);
        vm.expectEmit(true, true, false, true, address(sales));
        emit PayoutApplied(planA, payee, founderA, 0);
        vm.prank(founderA);
        sales.applyPayout(planA);
        bool counts;
        (to, by, counts) = sales.payoutOf(planA);
        assertEq(to, payee);
        assertEq(by, founderA);
        assertTrue(counts);
        (to,,, at) = sales.pendingPayoutOf(planA);
        assertEq(at, 0, "the proposal is spent");
        vm.prank(founderA);
        vm.expectRevert(AccessSales.NothingPending.selector);
        sales.applyPayout(planA);
    }

    function test_whileTheNoticeRunsClaimStillPaysThePot() public {
        _back(treasuryA, bob, 100 * DOLLAR);
        _aliceBuys(4 * uint64(DOLLAR));
        vm.prank(founderA);
        sales.proposePayout(planA, payee);
        _advanceTo(vm.getBlockTimestamp() + 7 days - 1);
        vm.expectEmit(true, true, false, true, address(sales));
        emit Claimed(planA, address(treasuryA), 3_800_000, true);
        sales.claim(planA);
        assertEq(usd.balanceOf(payee), 0);
    }

    /// @dev Everything accrued before the address counted, and every sale after, goes to the address: accrual is per plan,
    /// the route is decided when `claim` runs.
    function test_onceAnAddressCountsClaimPaysItEverythingOwedAtOnceAndNeedsNoBackers() public {
        // no backer joined plan A: the pot route would not work, the address route does
        uint32 n = _aliceBuys(4 * uint64(DOLLAR));
        _setPayout(payee);
        _fund(carol, 4 * DOLLAR);
        vm.prank(founderA);
        sales.publishItem(planA, n + 1, 4 * uint64(DOLLAR), 0, _lock(planA, n + 1), _list(planA, n + 1));
        _buy(carol, planA, n + 1, carol);
        assertEq(sales.owedOf(planA), 7_600_000);
        vm.expectEmit(true, true, false, true, address(sales));
        emit Claimed(planA, payee, 7_600_000, false);
        vm.prank(dave);
        assertEq(sales.claim(planA), 7_600_000);
        assertEq(usd.balanceOf(payee), 7_600_000);
        assertEq(sales.owedOf(planA), 0);
    }

    function test_aNewerProposalReplacesAnOlderOneAndRestartsTheNotice() public {
        vm.prank(founderA);
        sales.proposePayout(planA, payee);
        _advanceTo(vm.getBlockTimestamp() + 5 days);
        address other = makeAddr("other");
        vm.prank(founderA);
        sales.proposePayout(planA, other);
        _advanceTo(vm.getBlockTimestamp() + 5 days); // ten days since the first, five since the second
        vm.prank(founderA);
        vm.expectRevert(AccessSales.NotYet.selector);
        sales.applyPayout(planA);
        _advanceTo(vm.getBlockTimestamp() + 2 days);
        vm.prank(founderA);
        sales.applyPayout(planA);
        (address to,,) = sales.payoutOf(planA);
        assertEq(to, other, "the newer address, not the first");
    }

    function test_onlyTheRunnerProposesOrAppliesAndTheAddressesAreSane() public {
        vm.prank(alice);
        vm.expectRevert(AccessSales.NotSeller.selector);
        sales.proposePayout(planA, alice);
        vm.prank(alice);
        vm.expectRevert(AccessSales.NotSeller.selector);
        sales.applyPayout(planA);
        vm.prank(founderB); // the runner of another plan
        vm.expectRevert(AccessSales.NotSeller.selector);
        sales.proposePayout(planA, founderB);
        vm.startPrank(founderA);
        vm.expectRevert(AccessSales.BadAddress.selector);
        sales.proposePayout(planA, address(sales));
        vm.expectRevert(AccessSales.BadAddress.selector);
        sales.proposePayout(planA, address(usd));
        vm.expectRevert(AccessSales.UnknownPlan.selector);
        sales.proposePayout(keccak256("nobody"), payee);
        vm.expectRevert(AccessSales.NothingPending.selector);
        sales.applyPayout(planA);
        vm.stopPrank();
    }

    function test_proposingZeroSwitchesBackToThePotAfterTheSameNotice() public {
        _back(treasuryA, bob, 100 * DOLLAR);
        _setPayout(payee);
        _aliceBuys(4 * uint64(DOLLAR));
        _setPayout(address(0));
        (address to,, bool counts) = sales.payoutOf(planA);
        assertEq(to, address(0));
        assertFalse(counts, "no address: the pot");
        sales.claim(planA);
        assertEq(usd.balanceOf(payee), 0);
        assertEq(usd.balanceOf(address(treasuryA)) > 3_800_000, true);
    }

    /// @dev "The payout address belongs to the runner who set it": after `handOver` and `takeSeat`, everything accrued and
    /// every later sale goes to the pot, not to the old runner's address.
    function test_afterAHandOverClaimPaysThePotNotTheOldRunnersAddress() public {
        _back(treasuryA, bob, 100 * DOLLAR);
        uint32 n = _aliceBuys(4 * uint64(DOLLAR));
        _setPayout(payee);
        (,, bool counts) = sales.payoutOf(planA);
        assertTrue(counts);
        vm.prank(founderA);
        treasuryA.handOver(carol, false);
        vm.prank(carol);
        treasuryA.takeSeat();
        (address to, address setBy, bool stillCounts) = sales.payoutOf(planA);
        assertEq(to, payee, "it is still written down");
        assertEq(setBy, founderA);
        assertFalse(stillCounts, "but it no longer counts");
        _fund(dave, 4 * DOLLAR);
        vm.prank(carol);
        sales.publishItem(planA, n + 1, 4 * uint64(DOLLAR), 0, _lock(planA, n + 1), _list(planA, n + 1));
        _buy(dave, planA, n + 1, dave); // a later sale
        uint256 potBefore = usd.balanceOf(address(treasuryA));
        vm.expectEmit(true, true, false, true, address(sales));
        emit Claimed(planA, address(treasuryA), 7_600_000, true);
        assertEq(sales.claim(planA), 7_600_000);
        assertEq(usd.balanceOf(payee), 0, "the old runner's address gets nothing");
        assertEq(usd.balanceOf(address(treasuryA)) - potBefore, 7_600_000);
    }

    /// @dev The seat count, not only the person: A sets an address, hands the seat to B, B hands it back to A. A is runner
    /// again but it is a new seat, so the old address does not come back to life.
    function test_aRunnerWhoGetsTheSeatBackDoesNotReviveTheirOldAddress() public {
        _back(treasuryA, bob, 100 * DOLLAR);
        _setPayout(payee);
        vm.prank(founderA);
        treasuryA.handOver(carol, false);
        vm.prank(carol);
        treasuryA.takeSeat();
        vm.prank(carol);
        treasuryA.handOver(founderA, false);
        vm.prank(founderA);
        treasuryA.takeSeat();
        assertEq(treasuryA.runner(), founderA);
        assertEq(treasuryA.agentEpoch(), 2);
        (address to, address setBy, bool counts) = sales.payoutOf(planA);
        assertEq(to, payee);
        assertEq(setBy, founderA, "the same person");
        assertFalse(counts, "a different seat");
        _aliceBuys(4 * uint64(DOLLAR));
        sales.claim(planA);
        assertEq(usd.balanceOf(payee), 0);
        // and the returning runner can set one again, which counts in the new seat
        _setPayout(payee);
        _fund(carol, 4 * DOLLAR);
        vm.prank(founderA);
        sales.publishItem(planA, 1, 4 * uint64(DOLLAR), 0, _lock(planA, 1), _list(planA, 1));
        _buy(carol, planA, 1, carol);
        sales.claim(planA);
        assertEq(usd.balanceOf(payee), 3_800_000);
    }

    /// @dev A proposal dies with the seat it was made in: a new runner cannot apply the old runner's address, and the old
    /// runner cannot apply it any more.
    function test_aProposalMadeBeforeAHandOverCanBeAppliedByNobody() public {
        vm.prank(founderA);
        sales.proposePayout(planA, payee);
        vm.prank(founderA);
        treasuryA.handOver(carol, false);
        vm.prank(carol);
        treasuryA.takeSeat();
        vm.warp(vm.getBlockTimestamp() + 8 days);
        vm.prank(carol);
        vm.expectRevert(AccessSales.NothingPending.selector);
        sales.applyPayout(planA);
        vm.prank(founderA);
        vm.expectRevert(AccessSales.NotSeller.selector);
        sales.applyPayout(planA);
    }

    /// @dev The two halves of the "still counts" test, one at a time. The real pot only moves the runner by moving the seat
    /// count too, so a pot that changes one without the other (the mock) pins each half on its own.
    function test_theAddressNeedsTheSameRunnerAndTheSameSeatEachOnItsOwn() public {
        (AccessSales s, MoneyPlan mp, address runner0) = _moneyPlan();
        bytes32 key = mp.KEY();
        vm.prank(runner0);
        s.proposePayout(key, payee);
        vm.warp(vm.getBlockTimestamp() + 7 days);
        vm.prank(runner0);
        s.applyPayout(key);
        _publishMoney(s, mp, 4 * uint64(DOLLAR));
        (,, bool counts) = s.payoutOf(key);
        assertTrue(counts);

        mp.setSeat(carol, 0); // another runner, the same seat count
        (,, counts) = s.payoutOf(key);
        assertFalse(counts, "the runner moved");
        mp.setSeat(runner0, 1); // the same runner, a new seat
        (,, counts) = s.payoutOf(key);
        assertFalse(counts, "the seat moved");
        mp.setSeat(runner0, 0);
        (,, counts) = s.payoutOf(key);
        assertTrue(counts, "both back as they were");

        mp.setSeat(carol, 0);
        s.claim(key);
        assertEq(usd.balanceOf(payee), 0, "runner moved: the pot");
        assertEq(mp.received(), 3_800_000);

        usd.mint(address(this), 4 * DOLLAR);
        usd.approve(address(s), 4 * DOLLAR);
        s.buyItem(key, 0, alice, type(uint256).max, 10_000);
        mp.setSeat(runner0, 1);
        s.claim(key);
        assertEq(usd.balanceOf(payee), 0, "seat moved: the pot");
        assertEq(mp.received(), 7_600_000);
    }

    function test_aPairRunProjectHasNoWayToSetAnAddressSoItsMoneyGoesToThePot() public {
        _back(treasuryA, bob, 100 * DOLLAR);
        uint32 n = _publish(4 * uint64(DOLLAR), 0);
        _makePair(planA, treasuryA, founderA, bob);
        vm.prank(founderA);
        vm.expectRevert(AccessSales.NotSeller.selector);
        sales.proposePayout(planA, payee);
        _fund(alice, 4 * DOLLAR);
        _buy(alice, planA, n, alice);
        sales.claim(planA);
        assertEq(usd.balanceOf(payee), 0);
        assertGt(usd.balanceOf(address(treasuryA)), 3_800_000);
    }

    // ================================================== buying never waits on a payee ==================================

    /// @dev A recipient that reverts cannot block a sale: the buy pays nobody. Only that recipient's own claim waits, and
    /// the runner can switch to the pot.
    function test_aPayoutAddressThatRefusesTheDollarNeverBlocksABuy() public {
        _back(treasuryA, bob, 100 * DOLLAR);
        uint32 n = _publish(4 * uint64(DOLLAR), 0);
        _setPayout(payee);
        usd.setBlocked(payee, true);
        _fund(alice, 4 * DOLLAR);
        _buy(alice, planA, n, alice);
        assertTrue(sales.hasAccess(alice, sales.itemId(planA, n)), "the sale went through");
        vm.expectRevert();
        sales.claim(planA);
        assertEq(sales.owedOf(planA), 3_800_000, "and what is owed is still owed");
        _setPayout(address(0)); // the runner switches to the pot (7 days)
        assertEq(sales.claim(planA), 3_800_000);
    }

    function test_aPlatformSinkThatRefusesTheDollarNeverBlocksABuy() public {
        AccessSales s = _deploySales(
            ILauncherPlans(address(launcher)),
            access,
            AccessSales.Split(500, 0, 0),
            AccessSales.Sinks(payee, address(0), address(0))
        );
        usd.setBlocked(payee, true);
        uint32 n = _publishOn(s, 4 * uint64(DOLLAR), 0);
        _fundFor(s, alice, 4 * DOLLAR);
        vm.prank(alice);
        s.buyItem(planA, n, alice, type(uint256).max, 10_000);
        assertTrue(s.owns(planA, alice, n));
    }

    // ================================================== the dollar balance =============================================

    function test_dollarsSentStraightToTheContractAreOwedToNobodyAndOnlyRaiseTheBalance() public {
        _back(treasuryA, bob, 100 * DOLLAR);
        _aliceBuys(4 * uint64(DOLLAR));
        usd.mint(address(sales), 5 * DOLLAR); // a mistaken transfer
        uint256 owed = sales.owedOf(planA) + sales.poolOf(AccessSales.Bucket.Platform);
        assertEq(usd.balanceOf(address(sales)), owed + 5 * DOLLAR);
        assertGe(usd.balanceOf(address(sales)), owed);
        assertEq(sales.claim(planA), 3_800_000, "a claim pays what is owed, never the stray dollars");
        assertEq(usd.balanceOf(address(sales)), 200_000 + 5 * DOLLAR);
    }

    function test_logTheGasOfABuyAndAClaimForTheStepSevenPins() public {
        _back(treasuryA, bob, 100 * DOLLAR);
        uint32 n = _publish(4 * uint64(DOLLAR), 0);
        _fund(alice, 4 * DOLLAR);
        vm.prank(alice);
        uint256 g = gasleft();
        sales.buyItem(planA, n, alice, type(uint256).max, 10_000);
        emit log_named_uint("gas: buyItem, first ever sale of a plan", g - gasleft());
        uint32 m = _publish(4 * uint64(DOLLAR), 0);
        _fund(bob, 4 * DOLLAR);
        vm.prank(bob);
        g = gasleft();
        sales.buyItem(planA, m, bob, type(uint256).max, 10_000);
        emit log_named_uint("gas: buyItem, second sale, same bitmap word", g - gasleft());
        g = gasleft();
        sales.claim(planA);
        emit log_named_uint("gas: claim into the pot", g - gasleft());
        emit log_named_uint("code size (bytes, limit 24576)", address(sales).code.length);
    }

    // ================================================== a token that re-enters =========================================

    /// @dev The dollar calls back into this contract in the middle of the pull (as a hostile token could). Every function a
    /// stranger can call is tried; the lock refuses each one, and the buy itself goes through with exactly one price taken.
    function test_aTokenThatCallsBackIntoABuyFindsEveryDoorLocked() public {
        uint32 n = _publish(4 * uint64(DOLLAR), 0);
        uint32 m = _publish(4 * uint64(DOLLAR), 0);
        Reenterer r = new Reenterer(sales, usd);
        r.aim(planA, m);
        usd.mint(address(r), 8 * DOLLAR);
        _fund(alice, 4 * DOLLAR);
        usd.armCallback(address(sales), address(r), abi.encodeCall(Reenterer.go, ()));
        _buy(alice, planA, n, alice);
        assertTrue(usd.callbackFired(), "the token did call back");
        _assertAllRefused(r);
        assertTrue(sales.owns(planA, alice, n), "the outer buy went through");
        assertFalse(sales.owns(planA, address(r), m), "the inner one did not");
        assertEq(usd.balanceOf(address(sales)), 4 * DOLLAR, "one price taken, once");
        assertEq(sales.owedOf(planA), 3_800_000);
        assertEq(usd.balanceOf(address(r)), 8 * DOLLAR, "the intruder paid nothing");
    }

    /// @dev A payer that is a contract the token calls before the balances move tries to buy the very same item again
    /// from inside its own payment: it would pay twice for one item if the second call got in.
    function test_aPayerWhoReEntersFromItsOwnPaymentPaysOnce() public {
        uint32 n = _publish(4 * uint64(DOLLAR), 0);
        Reenterer r = new Reenterer(sales, usd);
        r.aim(planA, n);
        usd.mint(address(r), 8 * DOLLAR);
        usd.setHooked(address(r), true);
        r.buy(planA, n);
        assertTrue(r.fired(), "the token did call the payer back");
        _assertAllRefused(r);
        assertTrue(sales.owns(planA, address(r), n));
        assertEq(usd.balanceOf(address(r)), 4 * DOLLAR, "paid 4.00 once, not twice");
        assertEq(usd.balanceOf(address(sales)), 4 * DOLLAR);
        assertEq(sales.owedOf(planA), 3_800_000);
    }

    /// @dev The payout address is a contract that gets called when the dollars land. What is owed is already zero by then
    /// (effects before the call), and nothing it tries gets in.
    function test_aPayoutAddressThatReEntersWhileBeingPaidFindsTheStateSettledAndTheDoorsLocked() public {
        uint32 n = _publish(4 * uint64(DOLLAR), 0);
        Reenterer r = new Reenterer(sales, usd);
        usd.mint(address(r), 8 * DOLLAR);
        r.aim(planA, n);
        _setPayout(address(r));
        _fund(alice, 4 * DOLLAR);
        _buy(alice, planA, n, alice);
        usd.armCallback(address(r), address(r), abi.encodeCall(Reenterer.go, ()));
        assertEq(sales.claim(planA), 3_800_000);
        assertTrue(usd.callbackFired());
        _assertAllRefused(r);
        assertEq(r.owedSeen(), 0, "owed was already zero when the dollars landed");
        assertEq(usd.balanceOf(address(r)), 8 * DOLLAR + 3_800_000, "paid once");
        assertEq(sales.owedOf(planA), 0);
        assertEq(usd.balanceOf(address(sales)), 200_000);
    }

    function test_aSinkThatReEntersWhileBeingSweptFindsTheDoorsLocked() public {
        Reenterer r = new Reenterer(sales, usd); // pointed at the real contract once it exists (it needs the sink's address)
        AccessSales s = _deploySales(
            ILauncherPlans(address(launcher)),
            access,
            AccessSales.Split(500, 0, 0),
            AccessSales.Sinks(address(r), address(0), address(0))
        );
        r.setSales(s);
        uint32 n = _publishOn(s, 4 * uint64(DOLLAR), 0);
        r.aim(planA, n);
        usd.mint(address(r), 8 * DOLLAR);
        _fundFor(s, alice, 4 * DOLLAR);
        vm.prank(alice);
        s.buyItem(planA, n, alice, type(uint256).max, 10_000);
        usd.armCallback(address(r), address(r), abi.encodeCall(Reenterer.go, ()));
        assertEq(s.sweep(AccessSales.Bucket.Platform), 200_000);
        assertTrue(usd.callbackFired());
        _assertAllRefused(r);
        assertEq(s.poolOf(AccessSales.Bucket.Platform), 0, "the bucket was already empty when the sink was paid");
        assertEq(usd.balanceOf(address(r)), 8 * DOLLAR + 200_000, "paid once");
    }

    /// @dev A Treasury that calls back into `claim` while it takes the money.
    function test_aPotThatCallsBackIntoClaimFindsItLocked() public {
        (AccessSales s, MoneyPlan mp,) = _moneyPlan();
        bytes32 key = mp.KEY();
        mp.setMode(3, 1);
        _publishMoney(s, mp, 4 * uint64(DOLLAR));
        assertEq(s.claim(key), 3_800_000);
        assertTrue(mp.calledBack());
        assertFalse(mp.callBackOk(), "the call back got nowhere");
        assertEq(mp.callBackSelector(), AccessSales.Reentrancy.selector);
        assertEq(mp.received(), 3_800_000, "the pot was paid once");
    }

    function _assertAllRefused(Reenterer r) internal view {
        assertEq(r.attempts(), 5, "every door was tried");
        for (uint256 i; i < r.attempts(); ++i) {
            assertFalse(r.ok(i), "no call got in");
            assertEq(r.selector(i), AccessSales.Reentrancy.selector, "and each was refused by the lock");
        }
    }

    // ================================================== guards found missing by mutation ==============================
    // Each of these fails when the one line it names is taken out of AccessSales.sol (checked by hand, see the report).

    /// @dev A dollar that takes more than it was told to from the contract on the way out leaves less behind than the books
    /// say is owed: `claim` (to an address and to the pot) and `sweep` refuse, and nothing moves.
    function test_guard_aDollarThatTakesAnExtraFeeOnTheWayOutIsRefusedByClaimAndSweep() public {
        AccessSales target = _targetSales(AccessSales.Split(500, 200, 300));
        uint32 n = _publishOn(target, 4 * uint64(DOLLAR), 0);
        _fundFor(target, alice, 8 * DOLLAR);
        vm.prank(alice);
        target.buyItem(planA, n, alice, type(uint256).max, 10_000);
        uint256 owed = target.owedOf(planA);
        uint256 heldBefore = usd.balanceOf(address(target));
        _back(treasuryA, bob, 100 * DOLLAR); // the pot has a holder: the pot route can be tried
        usd.setFees(0, 100); // the sender is charged 1% on top of every transfer: the contract is the sender on the way out

        vm.expectRevert(AccessSales.TokenMisbehaved.selector);
        target.sweep(AccessSales.Bucket.Platform);
        assertEq(target.poolOf(AccessSales.Bucket.Platform), 200_000, "the bucket is whole");

        // The pot route: the pot pulls the dollars (and the extra) from the contract.
        vm.expectRevert(AccessSales.TokenMisbehaved.selector);
        target.claim(planA);
        assertEq(target.owedOf(planA), owed, "still owed in full");

        // The address route: a plain transfer out.
        usd.setFees(0, 0);
        vm.prank(founderA);
        target.proposePayout(planA, payee);
        _advanceTo(vm.getBlockTimestamp() + 7 days);
        vm.prank(founderA);
        target.applyPayout(planA);
        usd.setFees(0, 100);
        vm.expectRevert(AccessSales.TokenMisbehaved.selector);
        target.claim(planA);
        assertEq(target.owedOf(planA), owed, "still owed in full");
        assertEq(usd.balanceOf(address(target)), heldBefore, "nothing left the contract");
        assertEq(usd.balanceOf(payee), 0);

        usd.setFees(0, 0); // with an honest dollar the same calls go through
        assertEq(target.claim(planA), owed);
        assertEq(target.sweep(AccessSales.Bucket.Platform), 200_000);
    }

    /// @dev A dollar that hands over more than was asked is refused as well as one that hands over less: the books and the
    /// balance must agree to the unit.
    function test_guard_aDollarThatOverDeliversIsRefusedAndNothingIsTaken() public {
        GenerousDollar g = new GenerousDollar();
        MoneyPlan mp = new MoneyPlan(QuoteToken(address(g)), makeAddr("moneyRunner"));
        PlanAccess pa = new PlanAccess(ILauncherPlans(address(mp)), MONTH);
        AccessSales s =
            new AccessSales(ILauncherPlans(address(mp)), pa, salesOwner, AccessSales.Split(500, 0, 0), _noSinks());
        bytes32 key = mp.KEY();
        address runner0 = mp.runner();
        vm.prank(runner0);
        s.publishItem(key, 0, 4 * uint64(DOLLAR), 0, _lock(key, 0), _list(key, 0));
        g.mint(alice, 4 * DOLLAR);
        vm.prank(alice);
        g.approve(address(s), type(uint256).max);
        g.setBonus(1);
        vm.prank(alice);
        vm.expectRevert(AccessSales.TokenMisbehaved.selector);
        s.buyItem(key, 0, alice, type(uint256).max, 10_000);
        assertEq(g.balanceOf(alice), 4 * DOLLAR);
        assertEq(s.owedOf(key), 0);
        g.setBonus(0); // exactly what was asked goes through
        vm.prank(alice);
        s.buyItem(key, 0, alice, type(uint256).max, 10_000);
        assertTrue(s.owns(key, alice, 0));
    }

    /// @dev A proposal dies with the seat it was made in, even when the same runner holds the seat again: the seat count
    /// moved on twice, and the runner and the proposer are the same person.
    function test_guard_aPayoutProposalDiesEvenWhenTheSameRunnerGetsTheSeatBack() public {
        vm.prank(founderA);
        sales.proposePayout(planA, payee);
        vm.prank(founderA);
        treasuryA.handOver(carol, false);
        vm.prank(carol);
        treasuryA.takeSeat();
        vm.prank(carol);
        treasuryA.handOver(founderA, false);
        vm.prank(founderA);
        treasuryA.takeSeat();
        assertEq(treasuryA.runner(), founderA);
        assertEq(treasuryA.agentEpoch(), 2);
        vm.warp(vm.getBlockTimestamp() + 7 days);
        vm.prank(founderA);
        vm.expectRevert(AccessSales.NothingPending.selector);
        sales.applyPayout(planA);
        (address to,,) = sales.payoutOf(planA);
        assertEq(to, address(0));
    }

    // ================================================== mocks and plumbing =============================================

    function _moneyPlan() internal returns (AccessSales s, MoneyPlan mp, address runner0) {
        runner0 = makeAddr("moneyRunner");
        mp = new MoneyPlan(usd, runner0);
        PlanAccess pa = new PlanAccess(ILauncherPlans(address(mp)), MONTH);
        s = new AccessSales(ILauncherPlans(address(mp)), pa, salesOwner, AccessSales.Split(500, 0, 0), _noSinks());
    }

    /// @dev The mock plan's runner puts up item 0 and this test contract buys it.
    function _publishMoney(AccessSales s, MoneyPlan mp, uint64 price) internal {
        bytes32 key = mp.KEY();
        address runner0 = mp.runner();
        uint32 n = s.itemCount(key);
        vm.prank(runner0);
        s.publishItem(key, n, price, 0, _lock(key, n), _list(key, n));
        usd.mint(address(this), price);
        usd.approve(address(s), price);
        s.buyItem(key, n, address(this), type(uint256).max, 10_000);
    }
}

/// @notice Does everything a crowd could do to AccessSales in any order: publish, change prices, buy for themselves and for
/// others, claim, sweep, set payout addresses, hand seats over, and send stray dollars. It keeps its own books of every
/// dollar in and out, from the contract's own `splitOf`, so the invariants compare the contract with an independent count.
contract MoneyHandler is Test {
    AccessSales public sales;
    QuoteToken public usd;
    bytes32[2] public plans;
    Treasury[2] public pots;
    address[2] public runners;
    address[2] public spares;
    address[4] public buyers;
    address[3] public payees;

    uint256 public dollarsIn;
    uint256 public dollarsOut;
    uint256 public strayIn;
    uint256[2] public creatorIn;
    uint256[2] public claimed;
    uint256[3] public poolIn;
    uint256[3] public swept;
    uint256 public buys;
    uint256 public passBuys;
    uint256 public claims;

    constructor(
        AccessSales sales_,
        QuoteToken usd_,
        bytes32[2] memory plans_,
        Treasury[2] memory pots_,
        address[2] memory runners_,
        address[2] memory spares_,
        address[4] memory buyers_,
        address[3] memory payees_
    ) {
        (sales, usd, plans, pots, runners, spares, buyers, payees) =
        (sales_, usd_, plans_, pots_, runners_, spares_, buyers_, payees_);
    }

    function publish(uint256 p, uint64 price, uint8 flags) external {
        p %= 2;
        price = uint64(bound(price, sales.MIN_PRICE(), 5 * 1e6)); // always for sale: the run is about money moving
        uint32 next = sales.itemCount(plans[p]); // read before the prank: a call in the arguments would use it up
        vm.prank(runners[p]);
        try sales.publishItem(plans[p], next, price, flags & 2, _lock(plans[p], next), _list(plans[p], next)) {}
            catch {}
    }

    function reprice(uint256 p, uint256 n, uint64 price, uint8 flags) external {
        p %= 2;
        uint32 count = sales.itemCount(plans[p]);
        if (count == 0) return;
        price = uint64(bound(price, 0, 5 * 1e6));
        if (price != 0 && price < sales.MIN_PRICE()) price = sales.MIN_PRICE();
        vm.prank(runners[p]);
        // forge-lint: disable-next-line(unsafe-typecast)
        try sales.setItem(plans[p], uint32(n % count), price, flags % 8) {} catch {}
    }

    function buy(uint256 p, uint256 n, uint256 payer, uint256 to) external {
        p %= 2;
        uint32 count = sales.itemCount(plans[p]);
        if (count == 0) return;
        // forge-lint: disable-next-line(unsafe-typecast)
        uint32 number = uint32(n % count);
        address from = buyers[payer % 4];
        (, uint64 price,) = sales.itemOf(plans[p], number);
        usd.mint(from, price);
        vm.prank(from);
        usd.approve(address(sales), price);
        (uint256 creator, uint256 platform, uint256 key, uint256 store) = sales.splitOf(price);
        vm.prank(from);
        try sales.buyItem(plans[p], number, buyers[to % 4], price, 10_000) {
            dollarsIn += price;
            creatorIn[p] += creator;
            poolIn[0] += platform;
            poolIn[1] += key;
            poolIn[2] += store;
            ++buys;
        } catch {}
    }

    function setPassPrices(uint256 p, uint64 a, uint64 b, uint64 c) external {
        p %= 2;
        uint64[3] memory v = [a, b, c];
        for (uint256 i; i < 3; ++i) {
            v[i] = uint64(bound(v[i], 0, 5 * 1e6));
            if (v[i] != 0 && v[i] < sales.MIN_PRICE()) v[i] = sales.MIN_PRICE();
        }
        vm.prank(runners[p]);
        try sales.setPassPrices(plans[p], v[0], v[1], v[2]) {} catch {}
    }

    function buyPass(uint256 p, uint256 scope, uint256 payer, uint256 to) external {
        p %= 2;
        AccessSales.Scope sc = AccessSales.Scope(uint8(scope % 3));
        (uint64 a, uint64 b, uint64 c) = sales.passPricesOf(plans[p]);
        uint64 price = sc == AccessSales.Scope.SoFar ? a : sc == AccessSales.Scope.SoFarPlusYear ? b : c;
        address from = buyers[payer % 4];
        usd.mint(from, price);
        vm.prank(from);
        usd.approve(address(sales), price);
        (uint256 creator, uint256 platform, uint256 key, uint256 store) = sales.splitOf(price);
        vm.prank(from);
        try sales.buyPass(plans[p], sc, buyers[to % 4], price, 10_000) {
            dollarsIn += price;
            creatorIn[p] += creator;
            poolIn[0] += platform;
            poolIn[1] += key;
            poolIn[2] += store;
            ++buys;
            ++passBuys;
        } catch {}
    }

    function claim(uint256 p) external {
        p %= 2;
        try sales.claim(plans[p]) returns (uint256 paid) {
            dollarsOut += paid;
            claimed[p] += paid;
            ++claims;
        } catch {}
    }

    function sweep(uint256 b) external {
        b %= 3;
        try sales.sweep(AccessSales.Bucket(uint8(b))) returns (uint256 paid) {
            dollarsOut += paid;
            swept[b] += paid;
        } catch {}
    }

    function proposeAndApplyPayout(uint256 p, uint256 who) external {
        p %= 2;
        address to = who % 4 == 3 ? address(0) : payees[who % 3];
        vm.prank(runners[p]);
        try sales.proposePayout(plans[p], to) {}
        catch {
            return;
        }
        wait(7 days);
        vm.prank(runners[p]);
        try sales.applyPayout(plans[p]) {} catch {}
    }

    function handOver(uint256 p) external {
        p %= 2;
        address from = runners[p];
        address next = spares[p];
        vm.prank(from);
        try pots[p].handOver(next, false) {}
        catch {
            return;
        }
        vm.prank(next);
        try pots[p].takeSeat() {
            (runners[p], spares[p]) = (next, from);
        } catch {}
    }

    function stray(uint256 amount) external {
        amount = bound(amount, 0, 3 * 1e6);
        usd.mint(address(sales), amount);
        strayIn += amount;
    }

    function wait(uint256 secs) public {
        secs = bound(secs, 0, 8 days);
        vm.warp(vm.getBlockTimestamp() + secs);
        for (uint256 i; i < 2; ++i) {
            vm.prank(runners[i]);
            try pots[i].checkIn(bytes32(0)) {} catch {}
        }
    }
}

contract AccessSalesInvariantTest is AccessSalesFixture {
    MoneyHandler internal handler;
    AccessSales internal target;

    function setUp() public override {
        super.setUp();
        target = _deploySales(
            ILauncherPlans(address(launcher)),
            access,
            AccessSales.Split(500, 200, 300),
            AccessSales.Sinks(makeAddr("platformSink"), address(new EmptySink()), address(new EmptySink()))
        );
        _back(treasuryA, bob, 100e6);
        _back(treasuryB, bob, 100e6);
        handler = new MoneyHandler(
            target,
            usd,
            [planA, planB],
            [treasuryA, treasuryB],
            [founderA, founderB],
            [alice, carol],
            [alice, bob, carol, dave],
            [makeAddr("payee0"), makeAddr("payee1"), makeAddr("payee2")]
        );
        targetContract(address(handler));
        bytes4[] memory selectors = new bytes4[](11);
        selectors[0] = MoneyHandler.publish.selector;
        selectors[1] = MoneyHandler.reprice.selector;
        selectors[2] = MoneyHandler.buy.selector;
        selectors[3] = MoneyHandler.claim.selector;
        selectors[4] = MoneyHandler.sweep.selector;
        selectors[5] = MoneyHandler.proposeAndApplyPayout.selector;
        selectors[6] = MoneyHandler.handOver.selector;
        selectors[7] = MoneyHandler.stray.selector;
        selectors[8] = MoneyHandler.wait.selector;
        selectors[9] = MoneyHandler.setPassPrices.selector;
        selectors[10] = MoneyHandler.buyPass.selector;
        targetSelector(FuzzSelector({addr: address(handler), selectors: selectors}));
    }

    function _owedAndHeld() internal view returns (uint256) {
        return target.owedOf(planA) + target.owedOf(planB) + target.poolOf(AccessSales.Bucket.Platform)
            + target.poolOf(AccessSales.Bucket.Key) + target.poolOf(AccessSales.Bucket.Storage);
    }

    /// forge-config: default.invariant.runs = 100
    /// forge-config: default.invariant.depth = 200
    function invariant_theBalanceIsAtLeastEverythingOwedAndHeld() public view {
        assertGe(usd.balanceOf(address(target)), _owedAndHeld());
    }

    /// forge-config: default.invariant.runs = 100
    /// forge-config: default.invariant.depth = 200
    function invariant_everyDollarIsAccountedFor() public view {
        assertEq(
            usd.balanceOf(address(target)),
            handler.dollarsIn() + handler.strayIn() - handler.dollarsOut(),
            "balance = bought + stray - claimed - swept"
        );
        assertEq(
            _owedAndHeld() + handler.strayIn(),
            usd.balanceOf(address(target)),
            "the rest is only what was sent in by mistake"
        );
    }

    /// forge-config: default.invariant.runs = 100
    /// forge-config: default.invariant.depth = 200
    function invariant_eachPlansOwedAndEachBucketMatchTheSplitOfWhatWasBought() public view {
        assertEq(target.owedOf(planA), handler.creatorIn(0) - handler.claimed(0));
        assertEq(target.owedOf(planB), handler.creatorIn(1) - handler.claimed(1));
        assertEq(target.poolOf(AccessSales.Bucket.Platform), handler.poolIn(0) - handler.swept(0));
        assertEq(target.poolOf(AccessSales.Bucket.Key), handler.poolIn(1) - handler.swept(1));
        assertEq(target.poolOf(AccessSales.Bucket.Storage), handler.poolIn(2) - handler.swept(2));
    }

    function afterInvariant() public {
        emit log_named_uint("buys in this run (items and passes)", handler.buys());
        emit log_named_uint("pass buys in this run", handler.passBuys());
        emit log_named_uint("claims in this run", handler.claims());
    }
}
