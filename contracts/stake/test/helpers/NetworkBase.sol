// SPDX-License-Identifier: MIT
pragma solidity 0.8.37;

import {PotBase} from "potTest/helpers/PotBase.sol";
import {CreateStake} from "../../src/CreateStake.sol";
import {SlashPayout} from "../../src/SlashPayout.sol";
import {StorageNetwork} from "../../src/StorageNetwork.sol";
import {IPotTreasury} from "../../src/Interfaces.sol";
import {ChunkTree} from "./ChunkTree.sol";

/// @notice Creaton's own pot (the real Treasury, one dollar a Share, no allowance and no Team pool) with the storage
/// network and its stake on it. Periods are a day, the pot's part of pay is 10%, a seat's penalty is twice its price for
/// the whole deal, and a prover gets 10% of a slash.
abstract contract NetworkBase is PotBase {
    uint64 internal constant PERIOD = 1 days;
    uint64 internal constant WAIT = 21 days;
    uint256 internal constant MIN = 1000e18;
    uint16 internal constant PROVER_BPS = 1000;
    uint16 internal constant FEE_BPS = 1000;
    uint16 internal constant PENALTY_X = 2;

    StorageNetwork internal net;
    CreateStake internal stk;
    SlashPayout internal pay;

    address internal moderator = makeAddr("moderator");
    address internal op1 = makeAddr("op1");
    address internal op2 = makeAddr("op2");
    address internal payer = makeAddr("payer");
    address internal watcher = makeAddr("watcher");

    function setUp() public virtual override {
        super.setUp();
        _relaunch(0, 0);
        t.forceShares(alice, 40_000e18);
        t.forceShares(op1, 30_000e18);
        t.forceShares(op2, 30_000e18);
        _force(100_000e6, 100_000e6, 0, 0, 0);
        net = new StorageNetwork(IPotTreasury(address(t)), moderator, PERIOD, FEE_BPS, PENALTY_X, WAIT, MIN, PROVER_BPS);
        stk = net.stake();
        pay = stk.payout();
    }

    function _stake(address who, uint256 n) internal {
        vm.startPrank(who);
        shares.approve(address(stk), n);
        stk.stake(n);
        vm.stopPrank();
    }

    function _open(bytes memory file, uint16 replicas, uint32 periods, uint128 price) internal returns (uint256 id) {
        uint256 total = uint256(price) * periods * replicas;
        usd.mint(payer, total);
        vm.startPrank(payer);
        usd.approve(address(net), total);
        id = net.open(sha256(file), ChunkTree.rootOf(file), uint64(file.length), replicas, periods, price);
        vm.stopPrank();
    }

    function _accept(address op, uint256 id) internal returns (uint256 seat) {
        vm.prank(op);
        seat = net.accept(id);
    }

    /// @dev Move to the start of period `p` (a second in, and a block on, so the period's seed is its own).
    function _toPeriod(uint64 p) internal {
        vm.warp(uint256(net.genesis()) + uint256(p) * PERIOD + 1);
        vm.roll(block.number + 1);
    }

    /// @dev The seat's operator shows the chunk this period drew.
    function _prove(address op, uint256 id, uint256 seat, bytes memory file) internal returns (uint256 paid) {
        net.poke();
        (bool ready,, uint256 index) = net.challengeOf(id, seat);
        require(ready, "seat is not due");
        vm.prank(op);
        paid = net.prove(id, seat, ChunkTree.chunkOf(file, index), ChunkTree.pathOf(file, index));
    }

    /// @dev Every dollar the network holds is for an open deal or owed to the pot.
    function _assertNetworkConserved() internal view {
        assertEq(usd.balanceOf(address(net)), net.held() + net.feesOwed(), "network dollars not conserved");
    }
}
