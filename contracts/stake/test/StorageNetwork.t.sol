// SPDX-License-Identifier: MIT
pragma solidity 0.8.37;

import {NetworkBase} from "./helpers/NetworkBase.sol";
import {ChunkTree} from "./helpers/ChunkTree.sol";
import {StorageNetwork} from "../src/StorageNetwork.sol";
import {IPotTreasury} from "../src/Interfaces.sol";

/// @notice The storage network on Creaton's real pot: deals, seats, proofs, misses, evictions, the deny list and refunds.
/// A deal here is two seats for five days at ten dollars a seat a day (100 dollars in all), so a seat's penalty is 100
/// dollars; the file is three and a bit chunks long.
contract StorageNetworkTest is NetworkBase {
    bytes internal file;
    uint128 internal constant PRICE = 10e6;
    uint256 internal constant PENALTY = 100e6;

    function setUp() public override {
        super.setUp();
        file = ChunkTree.fileOf(3 * 1024 + 77, 1);
        _stake(op1, 2000e18);
        _stake(op2, 2000e18);
    }

    function _deal() internal returns (uint256 id) {
        id = _open(file, 2, 5, PRICE);
    }

    // ------------------------------------------------------------ setup and opening

    function test_setup_refusesBadValues() public {
        IPotTreasury pot = IPotTreasury(address(t));
        vm.expectRevert(StorageNetwork.BadSetup.selector);
        new StorageNetwork(pot, address(0), PERIOD, FEE_BPS, PENALTY_X, WAIT, MIN, PROVER_BPS);
        vm.expectRevert(StorageNetwork.BadSetup.selector);
        new StorageNetwork(pot, moderator, 0, FEE_BPS, PENALTY_X, WAIT, MIN, PROVER_BPS);
        vm.expectRevert(StorageNetwork.BadSetup.selector);
        new StorageNetwork(pot, moderator, PERIOD, 3001, PENALTY_X, WAIT, MIN, PROVER_BPS);
        vm.expectRevert(StorageNetwork.BadSetup.selector);
        new StorageNetwork(pot, moderator, PERIOD, FEE_BPS, 0, WAIT, MIN, PROVER_BPS);
        // a wait no longer than two periods would let stake leave before an abandoned seat can be evicted
        vm.expectRevert(StorageNetwork.BadSetup.selector);
        new StorageNetwork(pot, moderator, PERIOD, FEE_BPS, PENALTY_X, 2 * PERIOD, MIN, PROVER_BPS);
    }

    function test_setup_theNetworkIsItsStakesOnlySlasher() public view {
        assertEq(stk.slasher(), address(net));
        assertEq(address(stk.token()), address(shares));
        assertEq(address(net.dollar()), address(usd));
    }

    function test_open_takesTheWholePaymentAndStartsNextPeriod() public {
        uint256 id = _deal();
        StorageNetwork.Deal memory d = net.dealOf(id);
        assertEq(d.payer, payer);
        assertEq(d.file, sha256(file));
        assertEq(d.first, 1);
        assertEq(d.left, 100e6);
        assertEq(d.penalty, PENALTY);
        assertEq(usd.balanceOf(address(net)), 100e6);
        assertEq(usd.balanceOf(payer), 0);
        _assertNetworkConserved();
    }

    function test_open_refusesBadDeals() public {
        bytes32 root = ChunkTree.rootOf(file);
        bytes32 name = sha256(file);
        vm.startPrank(payer);
        vm.expectRevert(StorageNetwork.BadDeal.selector);
        net.open(name, root, 0, 2, 5, PRICE);
        vm.expectRevert(StorageNetwork.BadDeal.selector);
        net.open(name, bytes32(0), 100, 2, 5, PRICE);
        vm.expectRevert(StorageNetwork.BadDeal.selector);
        net.open(name, root, 100, 0, 5, PRICE);
        vm.expectRevert(StorageNetwork.BadDeal.selector);
        net.open(name, root, 100, 9, 5, PRICE);
        vm.expectRevert(StorageNetwork.BadDeal.selector);
        net.open(name, root, 100, 2, 0, PRICE);
        vm.expectRevert(StorageNetwork.BadDeal.selector);
        net.open(name, root, 100, 2, 5, 0);
        vm.stopPrank();
    }

    // ------------------------------------------------------------ the hash tree

    /// @dev Byte i is (i * 31 + floor(i / 256) * 17 + 7) mod 256: the file the client library's test builds.
    function _plain(uint256 size) internal pure returns (bytes memory out) {
        out = new bytes(size);
        for (uint256 i; i < size; ++i) {
            // forge-lint: disable-next-line(unsafe-typecast)
            out[i] = bytes1(uint8((i * 31 + (i >> 8) * 17 + 7) & 0xff));
        }
    }

    /// @notice The same roots and paths that `packages/creaton-core/src/storage/chunk-tree.test.mjs` pins, so the
    /// client that opens deals and builds proofs and the contract that checks them cannot drift apart unnoticed.
    function test_chunkTree_matchesTheClientLibrary() public pure {
        assertEq(ChunkTree.rootOf(_plain(1)), 0x536de30aa2aad680c7e3512b12387344f306b6a0405517401959f8ff4a5e8cf7);
        assertEq(ChunkTree.rootOf(_plain(1024)), 0xdb832278aa1f9b7fab443453f095aa476124a1d7e69db0d736b9f275f7d610f8);
        assertEq(ChunkTree.rootOf(_plain(1025)), 0xfe50297859cbd8e08c127d7f785f31bdbca63704d9979170b1ef0c13f515704a);
        assertEq(ChunkTree.rootOf(_plain(3149)), 0x09dc4caa0a042279aa06b293353401cb2cd355839c276a678e6b3b2bea80ad2e);
        assertEq(ChunkTree.rootOf(_plain(4096)), 0x273f21515a4d9d2ea9f1e7cfa9bb2de2a3068bf31693d87ccea0f71e006f319d);
        assertEq(ChunkTree.rootOf(_plain(5000)), 0xd47e54293d40d161a35b3342f7c9244c25dc048666eba6548b321b8cfc04a3f8);
        bytes32[] memory path = ChunkTree.pathOf(_plain(5000), 4);
        assertEq(path.length, 3);
        assertEq(path[0], bytes32(0));
        assertEq(path[1], 0xc07a1e8b7e0057673fdc2affe190d8a960c5fe615663f27b7ce84f3d93ef92a6);
        assertEq(path[2], 0x273f21515a4d9d2ea9f1e7cfa9bb2de2a3068bf31693d87ccea0f71e006f319d);
        path = ChunkTree.pathOf(_plain(3149), 2);
        assertEq(path.length, 2);
        assertEq(path[0], 0x5dbb2444cfb2c944ba41ae4052eaeb6904d529057c2afc14e9ede6aa97942642);
        assertEq(path[1], 0xc9e8f42c21fa97892bbc5637b8b9588e36131e0216893b1d16cfcc543f48963e);
    }

    /// @notice The contract checks a proof built from the client library's pinned root, and draws the chunk the way
    /// the client library does: keccak256(abi.encode(seed, deal, operator)) modulo the file's chunk count.
    function test_prove_aDealOpenedWithTheClientLibrarysRoot_andTheDrawTheClientComputes() public {
        bytes memory plain = _plain(5000);
        usd.mint(payer, 30e6);
        vm.startPrank(payer);
        usd.approve(address(net), 30e6);
        uint256 id = net.open(
            sha256(plain), 0xd47e54293d40d161a35b3342f7c9244c25dc048666eba6548b321b8cfc04a3f8, 5000, 1, 3, PRICE
        );
        vm.stopPrank();
        _accept(op1, id);
        for (uint64 p = 1; p <= 3; ++p) {
            _toPeriod(p);
            net.poke();
            (bool ready,, uint256 index) = net.challengeOf(id, 0);
            assertTrue(ready);
            assertEq(index, uint256(keccak256(abi.encode(net.seedOf(p), id, op1))) % 5);
            _prove(op1, id, 0, plain);
        }
    }

    // ------------------------------------------------------------ seats

    function test_accept_needsStakeThatCoversEveryPenalty() public {
        // a seat with a 1,500 dollar penalty needs 1,666.67 dollars of stake (the prover takes a tenth of a slash, and
        // the payer must still get 1,500); op1 has 2,000, so one fits and a second does not
        uint256 a = _open(file, 1, 10, 75e6);
        uint256 b = _open(file, 1, 10, 75e6);
        _accept(op1, a);
        assertEq(net.committed(op1), 1500e6);
        vm.prank(op1);
        vm.expectRevert(abi.encodeWithSelector(StorageNetwork.NotCovered.selector, 2000e6, 3_333_333_334));
        net.accept(b);
        // nobody without stake takes a seat
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(StorageNetwork.NotCovered.selector, 0, 1_666_666_667));
        net.accept(b);
    }

    function test_accept_stakeMustCoverTheProversPartToo() public {
        address op3 = makeAddr("op3");
        t.forceShares(op3, 2000e18);
        _force(102_000e6, 102_000e6, 0, 0, 0); // still one dollar a Share
        uint256 id = _open(file, 1, 10, 90e6); // a 1,800 dollar penalty: 2,000 dollars of stake
        assertEq(net.coverFor(1800e6), 2000e6);
        _stake(op3, 1999e18);
        vm.prank(op3);
        vm.expectRevert(abi.encodeWithSelector(StorageNetwork.NotCovered.selector, 1999e6, 2000e6));
        net.accept(id);
        _stake(op3, 1e18);
        _accept(op3, id);
        // a miss takes exactly what was promised, and it pays the payer and the prover with nothing from the reserve
        usd.mint(address(pay), 5000e6);
        _toPeriod(2);
        vm.prank(watcher);
        (uint256 taken, uint256 claimId) = net.miss(id, 0);
        assertEq(taken, 2000e18);
        (uint256 cash, uint256 toHarmed, uint256 toProver) = pay.payOut(claimId);
        assertEq(toHarmed, 1800e6);
        assertEq(toProver, cash / 10);
        assertLe(toHarmed + toProver, cash, "the reserve paid part of a penalty");
    }

    function test_accept_oneSeatEach_andNoMoreThanTheDealHas() public {
        uint256 id = _deal();
        assertEq(_accept(op1, id), 0);
        vm.prank(op1);
        vm.expectRevert(StorageNetwork.AlreadySeated.selector);
        net.accept(id);
        assertEq(_accept(op2, id), 1);
        _stake(alice, 2000e18);
        vm.prank(alice);
        vm.expectRevert(StorageNetwork.NoFreeSeat.selector);
        net.accept(id);
    }

    function test_accept_refusedOnceNoPeriodIsLeftToServe() public {
        uint256 id = _deal(); // periods 1..5
        _toPeriod(5);
        vm.prank(op1);
        vm.expectRevert(StorageNetwork.DealOver.selector);
        net.accept(id);
    }

    // ------------------------------------------------------------ proofs

    function test_prove_paysThePriceLessThePotsPart_oncePerPeriod() public {
        uint256 id = _deal();
        _accept(op1, id);
        _toPeriod(1);
        uint256 paid = _prove(op1, id, 0, file);
        assertEq(paid, 9e6);
        assertEq(usd.balanceOf(op1), 9e6);
        assertEq(net.feesOwed(), 1e6);
        assertEq(net.dealOf(id).left, 90e6);
        _assertNetworkConserved();
        // not twice in one period
        (bool ready,,) = net.challengeOf(id, 0);
        assertFalse(ready);
        vm.prank(op1);
        vm.expectRevert(abi.encodeWithSelector(StorageNetwork.NotDue.selector, 2, 1));
        net.prove(id, 0, ChunkTree.chunkOf(file, 0), ChunkTree.pathOf(file, 0));
    }

    function test_prove_notBeforeTheSeatIsDue() public {
        uint256 id = _deal();
        _accept(op1, id);
        // still period zero: the deal starts with period one
        vm.prank(op1);
        vm.expectRevert(abi.encodeWithSelector(StorageNetwork.NotDue.selector, 1, 0));
        net.prove(id, 0, ChunkTree.chunkOf(file, 0), ChunkTree.pathOf(file, 0));
    }

    function test_prove_refusesAnotherChunk_aChangedChunk_aWrongPath_andAStranger() public {
        uint256 id = _deal();
        _accept(op1, id);
        _toPeriod(1);
        net.poke();
        (,, uint256 index) = net.challengeOf(id, 0);
        uint256 other = (index + 1) % 4;
        bytes memory chunk = ChunkTree.chunkOf(file, index);
        bytes32[] memory path = ChunkTree.pathOf(file, index);

        vm.startPrank(op1);
        // a real chunk of the file, but not the one drawn
        vm.expectRevert(StorageNetwork.BadProof.selector);
        net.prove(id, 0, ChunkTree.chunkOf(file, other), ChunkTree.pathOf(file, other));
        // the drawn chunk with one byte changed
        bytes memory bent = ChunkTree.chunkOf(file, index);
        bent[0] = bytes1(uint8(bent[0]) ^ 1);
        vm.expectRevert(StorageNetwork.BadProof.selector);
        net.prove(id, 0, bent, path);
        // the right chunk with a path that is too short
        bytes32[] memory short = new bytes32[](1);
        short[0] = path[0];
        vm.expectRevert(StorageNetwork.BadProof.selector);
        net.prove(id, 0, chunk, short);
        vm.stopPrank();

        vm.prank(op2);
        vm.expectRevert(StorageNetwork.NotYourSeat.selector);
        net.prove(id, 0, chunk, path);

        vm.prank(op1);
        assertEq(net.prove(id, 0, chunk, path), 9e6);
    }

    function test_prove_aFileOfOneChunk_andTheShortLastChunk() public {
        bytes memory tiny = ChunkTree.fileOf(300, 2);
        uint256 a = _open(tiny, 1, 3, PRICE);
        _accept(op1, a);
        _toPeriod(1);
        assertEq(_prove(op1, a, 0, tiny), 9e6);

        // two chunks: over enough periods both the full and the short one are drawn
        bytes memory two = ChunkTree.fileOf(1024 + 5, 3);
        uint256 b = _open(two, 1, 40, 1e6);
        _accept(op2, b);
        bool sawShort;
        bool sawFull;
        for (uint64 p = 2; p <= 41; ++p) {
            _toPeriod(p);
            net.poke();
            (,, uint256 index) = net.challengeOf(b, 0);
            if (index == 1) sawShort = true;
            else sawFull = true;
            _prove(op2, b, 0, two);
        }
        assertTrue(sawShort && sawFull, "both chunks should have been drawn");
    }

    function test_prove_theChunkMustHaveTheLengthTheDealNamed() public {
        // the right root, but the deal says the file is one byte longer than it is: its chunk is never the length the
        // deal expects, so the size a deal names is the file's size or the deal cannot be proven at all
        bytes memory small = ChunkTree.fileOf(300, 5);
        bytes32 name = sha256(small);
        bytes32 root = ChunkTree.rootOf(small);
        usd.mint(payer, 20e6);
        vm.startPrank(payer);
        usd.approve(address(net), 20e6);
        uint256 id = net.open(name, root, 301, 1, 2, PRICE);
        vm.stopPrank();
        _accept(op1, id);
        _toPeriod(1);
        vm.prank(op1);
        vm.expectRevert(StorageNetwork.BadProof.selector);
        net.prove(id, 0, small, new bytes32[](0));
    }

    function test_prove_notAfterTheDealsLastPeriod_evenWhileDollarsAreLeft() public {
        uint256 id = _deal();
        _accept(op1, id);
        _accept(op2, id); // op2 never proves, so the deal still holds its 50 dollars at the end
        for (uint64 p = 1; p <= 5; ++p) {
            _toPeriod(p);
            _prove(op1, id, 0, file);
        }
        _toPeriod(6);
        net.poke();
        assertEq(net.seatOf(id, 0).next, 6);
        uint256 index = uint256(keccak256(abi.encode(net.seedOf(6), id, op1))) % ChunkTree.chunks(file);
        bytes memory chunk = ChunkTree.chunkOf(file, index);
        bytes32[] memory path = ChunkTree.pathOf(file, index);
        vm.prank(op1);
        vm.expectRevert(abi.encodeWithSelector(StorageNetwork.NotDue.selector, 6, 6));
        net.prove(id, 0, chunk, path);
        assertEq(net.dealOf(id).left, 50e6);
    }

    function test_seed_isFixedByTheFirstCallOfThePeriod() public {
        _toPeriod(3);
        bytes32 seed = net.poke();
        assertTrue(seed != bytes32(0));
        vm.roll(block.number + 50);
        assertEq(net.poke(), seed);
        assertEq(net.seedOf(3), seed);
        _toPeriod(4);
        assertTrue(net.poke() != seed);
    }

    // ------------------------------------------------------------ misses

    function test_miss_slashesTheOperator_paysThePayerThePenalty_andFreesTheSeat() public {
        uint256 id = _deal();
        _accept(op1, id);
        _accept(op2, id);
        _toPeriod(1);
        _prove(op2, id, 1, file); // op2 proves, op1 does not
        // not while the period is still running
        vm.prank(watcher);
        vm.expectRevert(StorageNetwork.NothingMissed.selector);
        net.miss(id, 0);

        _toPeriod(2);
        vm.prank(watcher);
        (uint256 taken, uint256 claimId) = net.miss(id, 0);
        // 111.11 CREATE at one dollar a Share: 100 dollars for the payer once the prover has had its tenth
        assertEq(taken, 111_111_112e12);
        assertEq(stk.weightOf(op1), 2000e18 - 111_111_112e12);
        assertEq(net.committed(op1), 0);
        assertEq(net.seatOf(id, 0).operator, address(0));
        // a seat that proved cannot be missed
        vm.prank(watcher);
        vm.expectRevert(StorageNetwork.NothingMissed.selector);
        net.miss(id, 1);

        (uint256 cash, uint256 toHarmed, uint256 toProver) = pay.payOut(claimId);
        assertApproxEqAbs(cash, 111_111_112, 1);
        assertEq(toHarmed, PENALTY);
        assertEq(usd.balanceOf(payer), PENALTY);
        assertEq(toProver, cash / 10);
        assertEq(usd.balanceOf(watcher), toProver);
        assertLe(toHarmed + toProver, cash);
        _assertNetworkConserved();
    }

    function test_miss_theFreedSeatCanBeTakenAndPaidForTheRest() public {
        uint256 id = _deal();
        _accept(op1, id);
        _toPeriod(2);
        vm.prank(watcher);
        net.miss(id, 0);
        // op2 takes the seat in period two and proves periods three to five
        assertEq(_accept(op2, id), 0);
        for (uint64 p = 3; p <= 5; ++p) {
            _toPeriod(p);
            _prove(op2, id, 0, file);
        }
        assertEq(usd.balanceOf(op2), 27e6);
        _toPeriod(6);
        uint256 refunded = net.close(id);
        // seat zero was paid three of five periods, seat one stood empty: 100 - 30
        assertEq(refunded, 70e6);
        assertEq(net.committed(op2), 0);
        _assertNetworkConserved();
    }

    function test_miss_aSeatThatSkippedAPeriodCannotProveALaterOne() public {
        uint256 id = _deal();
        _accept(op1, id);
        _toPeriod(2); // period one passed without a proof
        net.poke();
        (bool ready,,) = net.challengeOf(id, 0);
        assertFalse(ready);
        vm.prank(op1);
        vm.expectRevert(abi.encodeWithSelector(StorageNetwork.NotDue.selector, 1, 2));
        net.prove(id, 0, ChunkTree.chunkOf(file, 0), ChunkTree.pathOf(file, 0));
    }

    // ------------------------------------------------------------ leaving

    function test_evict_anOperatorThatAskedStakeBackBelowItsSeats() public {
        uint256 id = _open(file, 1, 10, 75e6); // a 1,500 dollar penalty
        _accept(op1, id);
        // covered and nothing asked back: not evictable
        vm.expectRevert(StorageNetwork.NotLeaving.selector);
        net.evict(id, 0);
        vm.prank(op1);
        stk.unstake(1000e18); // 1,000 live, 1,000 in its wait: no longer covers 1,500
        vm.prank(watcher);
        (uint256 taken,) = net.evict(id, 0);
        // 1,666.67 CREATE: all 1,000 live and the rest from the wait
        assertEq(taken, 1_666_666_667e12);
        (uint256 active, uint256 leaving,) = stk.operatorOf(op1);
        assertEq(active, 0);
        assertEq(leaving, 2000e18 - 1_666_666_667e12);
        assertEq(net.committed(op1), 0);
    }

    function test_evict_anOperatorWithNoStakeLeftIsClearedOut() public {
        // nobody evicted op1 during its wait, it kept proving, and then it took all its stake out
        uint256 id = _open(file, 1, 40, 15e6); // a 1,200 dollar penalty
        _accept(op1, id);
        _toPeriod(1);
        _prove(op1, id, 0, file);
        vm.prank(op1);
        stk.unstake(2000e18);
        for (uint64 p = 2; p <= 23; ++p) {
            _toPeriod(p);
            _prove(op1, id, 0, file);
        }
        vm.prank(op1);
        stk.withdraw(op1);
        // nothing is left to take, but the seat is freed for an operator with stake behind it
        vm.prank(watcher);
        (uint256 taken, uint256 claimId) = net.evict(id, 0);
        assertEq(taken, 0);
        assertEq(claimId, 0);
        assertEq(net.seatOf(id, 0).operator, address(0));
        assertEq(net.committed(op1), 0);
        _accept(op2, id);
    }

    function test_evict_notAnOperatorWhoseStakeOnlyLostValue() public {
        uint256 id = _open(file, 1, 10, 75e6); // a 1,500 dollar penalty
        _accept(op1, id);
        _force(50_000e6, 100_000e6, 0, 0, 0); // a Share now pays half a dollar: 1,000 dollars of stake
        assertLt(net.stakeValue(op1), net.coverFor(net.committed(op1)));
        vm.expectRevert(StorageNetwork.NotLeaving.selector);
        net.evict(id, 0);
        // and it cannot take another seat
        uint256 other = _deal();
        vm.prank(op1);
        vm.expectRevert(abi.encodeWithSelector(StorageNetwork.NotCovered.selector, 1000e6, 1_777_777_778));
        net.accept(other);
    }

    function test_miss_whenTheStakeFallsShort_thePayerIsOwedWhatTheSlashIsWorth_neverTheReserve() public {
        uint256 id = _open(file, 1, 10, 75e6); // a 1,500 dollar penalty
        _accept(op1, id);
        // dollars already kept for people harmed elsewhere
        usd.mint(address(pay), 5000e6);
        _force(50_000e6, 100_000e6, 0, 0, 0); // a Share now pays half a dollar: op1's 2,000 CREATE pay 1,000 dollars
        _toPeriod(2);
        vm.prank(watcher);
        (uint256 taken, uint256 claimId) = net.miss(id, 0);
        assertEq(taken, 2000e18); // everything op1 has
        // 1,000 dollars less the prover's tenth: 900, not the 1,500 the deal named
        uint256 owed = pay.claimOf(claimId).owed;
        assertEq(owed, 900e6);
        (uint256 cash, uint256 toHarmed, uint256 toProver) = pay.payOut(claimId);
        assertEq(toHarmed, owed);
        assertLe(toHarmed + toProver, cash, "the reserve paid part of a penalty");
        assertGe(pay.reserve(), 5000e6);
    }

    function test_evict_notWhileLiveStakeStillCovers() public {
        uint256 id = _deal(); // a 100 dollar penalty
        _accept(op1, id);
        vm.prank(op1);
        stk.unstake(500e18); // 1,500 live still covers 100
        vm.expectRevert(StorageNetwork.StillCovered.selector);
        net.evict(id, 0);
    }

    // ------------------------------------------------------------ the deny list

    function test_deny_onlyModeration_stopsTheDeal_andRefundsWhatIsLeft() public {
        uint256 id = _deal();
        _accept(op1, id);
        _toPeriod(1);
        _prove(op1, id, 0, file);
        bytes32 name = sha256(file);
        vm.expectRevert(StorageNetwork.NotModerator.selector);
        net.setDenied(name, true);
        vm.prank(moderator);
        net.setDenied(name, true);

        _toPeriod(3); // op1 stopped holding the file, as it must: no proof for period two
        vm.prank(op1);
        vm.expectRevert(StorageNetwork.FileDenied.selector);
        net.prove(id, 0, ChunkTree.chunkOf(file, 0), ChunkTree.pathOf(file, 0));
        vm.expectRevert(StorageNetwork.FileDenied.selector);
        net.miss(id, 0);
        vm.prank(op2);
        vm.expectRevert(StorageNetwork.FileDenied.selector);
        net.accept(id);
        bytes32 root = ChunkTree.rootOf(file);
        vm.prank(payer);
        vm.expectRevert(StorageNetwork.FileDenied.selector);
        net.open(name, root, uint64(file.length), 1, 1, PRICE);

        uint256 refunded = net.close(id);
        assertEq(refunded, 90e6);
        assertEq(usd.balanceOf(payer), 90e6);
        assertEq(stk.weightOf(op1), 2000e18); // not slashed for dropping a denied file
        assertEq(net.committed(op1), 0);
        _assertNetworkConserved();
    }

    function test_deny_isFinalForDealsAlreadyOpen_takingItOffOnlyLetsNewOnesOpen() public {
        uint256 id = _deal();
        _accept(op1, id);
        bytes32 name = sha256(file);
        vm.startPrank(moderator);
        net.setDenied(name, true);
        net.setDenied(name, true); // saying it twice is one takedown
        assertEq(net.takedowns(name), 1);
        net.setDenied(name, false);
        vm.stopPrank();
        assertTrue(net.stopped(id));
        // op1 could not prove periods one and two while the file was down: it is not slashed for them now
        _toPeriod(3);
        vm.expectRevert(StorageNetwork.FileDenied.selector);
        net.miss(id, 0);
        (bool ready,,) = net.challengeOf(id, 0);
        assertFalse(ready);
        assertEq(net.close(id), 100e6);
        assertEq(stk.weightOf(op1), 2000e18);
        // a new deal for the same file is an ordinary deal
        uint256 again = _deal();
        assertFalse(net.stopped(again));
        _accept(op1, again);
        _toPeriod(4);
        _prove(op1, again, 0, file);
    }

    // ------------------------------------------------------------ closing

    function test_close_notEarly_notTwice_andReleasesSeatsThatProvedEverything() public {
        uint256 id = _deal();
        _accept(op1, id);
        for (uint64 p = 1; p <= 5; ++p) {
            _toPeriod(p);
            _prove(op1, id, 0, file);
        }
        vm.expectRevert(StorageNetwork.DealNotOver.selector);
        net.close(id);
        _toPeriod(6);
        uint256 refunded = net.close(id);
        assertEq(refunded, 50e6); // the second seat was never taken
        assertEq(usd.balanceOf(op1), 45e6);
        assertEq(net.committed(op1), 0);
        assertEq(stk.weightOf(op1), 2000e18);
        vm.expectRevert(StorageNetwork.DealOver.selector);
        net.close(id);
        _assertNetworkConserved();
    }

    function test_close_slashesASeatThatMissedItsLastPeriod() public {
        uint256 id = _deal();
        _accept(op1, id);
        for (uint64 p = 1; p <= 4; ++p) {
            _toPeriod(p);
            _prove(op1, id, 0, file);
        }
        _toPeriod(6); // period five passed without a proof
        vm.prank(watcher);
        net.close(id);
        assertEq(stk.weightOf(op1), 2000e18 - 111_111_112e12);
        assertEq(net.committed(op1), 0);
    }

    function test_release_freesTheStakeBehindAFinishedSeat() public {
        uint256 id = _deal();
        _accept(op1, id);
        vm.prank(op1);
        vm.expectRevert(StorageNetwork.DealNotOver.selector);
        net.release(id, 0);
        for (uint64 p = 1; p <= 5; ++p) {
            _toPeriod(p);
            _prove(op1, id, 0, file);
        }
        vm.prank(op2);
        vm.expectRevert(StorageNetwork.NotYourSeat.selector);
        net.release(id, 0);
        vm.prank(op1);
        net.release(id, 0); // still period five: the deal is not closed yet
        assertEq(net.committed(op1), 0);
    }

    // ------------------------------------------------------------ the pot's part

    function test_sweepFees_goesIntoCreatonsPot_andLiftsEveryShare() public {
        uint256 id = _open(file, 1, 5, 100e6);
        _accept(op1, id);
        for (uint64 p = 1; p <= 5; ++p) {
            _toPeriod(p);
            _prove(op1, id, 0, file);
        }
        assertEq(net.feesOwed(), 50e6);
        uint256 before = t.leaveValue();
        assertEq(net.sweepFees(), 50e6);
        assertEq(net.feesOwed(), 0);
        _assertNetworkConserved();
        // it arrives over the pot's time unit
        vm.warp(block.timestamp + UNIT + 1);
        assertGt(t.leaveValue(), before);
        _assertConserved();
    }
}
