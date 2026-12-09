// SPDX-License-Identifier: MIT
pragma solidity 0.8.37;

import {NetworkBase} from "./helpers/NetworkBase.sol";
import {ChunkTree} from "./helpers/ChunkTree.sol";
import {StorageNetwork} from "../src/StorageNetwork.sol";
import {SlashPayout} from "../src/SlashPayout.sol";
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
        bytes32 name = sha256(file);
        bytes32 tree = ChunkTree.rootOf(file);
        bytes32 root = ChunkTree.dealRootOf(file);
        usd.mint(payer, 100e6);
        vm.startPrank(payer);
        usd.approve(address(net), 100e6);
        // the event carries the root the deal keeps (the tree's root and the length together), not the bare tree's
        vm.expectEmit(true, true, true, true, address(net));
        emit StorageNetwork.Opened(0, payer, name, root, uint64(file.length), 1, 5, 2, PRICE, 100e6);
        uint256 id = net.open(name, tree, uint64(file.length), 2, 5, PRICE);
        vm.stopPrank();
        StorageNetwork.Deal memory d = net.dealOf(id);
        assertEq(d.payer, payer);
        assertEq(d.file, sha256(file));
        // the deal keeps the tree's root and the length hashed together: what an operator builds from the file
        assertEq(d.root, ChunkTree.dealRootOf(file));
        assertEq(d.root, net.rootFor(ChunkTree.rootOf(file), uint64(file.length)));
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

    function test_open_aFileOfAtMostMaxSize_soNoClientReadsALengthOrChunkPastAPlainNumber() public {
        assertEq(net.MAX_SIZE(), 1 << 40);
        bytes32 name = sha256(file);
        bytes32 tree = ChunkTree.rootOf(file);
        usd.mint(payer, 2);
        vm.startPrank(payer);
        usd.approve(address(net), 2);
        // a length past the cap is refused, even for one dollar unit: it would cost nothing to open, and a client
        // reading it as a plain number would stop
        vm.expectRevert(StorageNetwork.BadDeal.selector);
        net.open(name, tree, uint64(1) << 60, 1, 1, 1);
        uint64 cap = net.MAX_SIZE();
        vm.expectRevert(StorageNetwork.BadDeal.selector);
        net.open(name, tree, cap + 1, 1, 1, 1);
        uint256 id = net.open(name, tree, cap, 1, 1, 1);
        vm.stopPrank();
        assertEq(net.dealOf(id).size, 1 << 40);
        // its chunk count, and so any chunk drawn from it, stays below 2^30
        _accept(op1, id);
        _toPeriod(1);
        net.poke();
        (bool ready,, uint256 index) = net.challengeOf(id, 0);
        assertTrue(ready);
        assertLt(index, 1 << 30);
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
        // the root a deal keeps: the length and the tree's root together (`fileRoot` in the client library)
        assertEq(ChunkTree.dealRootOf(_plain(1)), 0x96a39b81216fece5a3c569cd502e1b0bf6617a52518e6a55ff71ca0efb5a0540);
        assertEq(ChunkTree.dealRootOf(_plain(1024)), 0xc8cd2048e7f9c2dc805892ab6211656a918e5cd836dc09229ab771ded37fd9ca);
        assertEq(ChunkTree.dealRootOf(_plain(4096)), 0xf099664ac459aa19b49dfec262428bf87738097a2c5e65f63070ea41912c37a5);
        assertEq(ChunkTree.dealRootOf(_plain(5000)), 0xb05e68c9f4d7a03a572812e1f7677437157f5e338676f8b87444242d061df624);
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
        assertEq(net.dealOf(id).root, 0xb05e68c9f4d7a03a572812e1f7677437157f5e338676f8b87444242d061df624);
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
        assertEq(net.needed(op1), 1_666_666_667e12);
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

    function test_open_aDealThatNamesAnotherLength_hasAnotherRoot_soTheOperatorsCheckCatchesIt() public {
        // four whole chunks, and a payer that names the right tree but one byte less: the last chunk would never be the
        // length that deal expects, so whoever took its seat would be slashed the first time that chunk is drawn
        bytes memory whole = ChunkTree.fileOf(4096, 5);
        bytes32 tree = ChunkTree.rootOf(whole);
        usd.mint(payer, 60e6);
        vm.startPrank(payer);
        usd.approve(address(net), 60e6);
        uint256 lying = net.open(sha256(whole), tree, 4095, 1, 3, PRICE);
        uint256 honest = net.open(sha256(whole), tree, 4096, 1, 3, PRICE);
        vm.stopPrank();
        // what an operator builds from the file it fetched is the honest deal's root and not the lying one's
        assertEq(net.dealOf(honest).root, ChunkTree.dealRootOf(whole));
        assertTrue(net.dealOf(lying).root != ChunkTree.dealRootOf(whole));
        // so it takes the honest one, and proves it
        _accept(op1, honest);
        _toPeriod(1);
        assertEq(_prove(op1, honest, 0, whole), 9e6);
    }

    function test_prove_theLastChunkMustHaveTheLengthTheDealNamed() public {
        // an operator that took the seat on such a deal anyway: the first three chunks prove, the last never does
        bytes memory whole = ChunkTree.fileOf(4096, 5);
        usd.mint(payer, 40e6);
        vm.startPrank(payer);
        usd.approve(address(net), 40e6);
        uint256 id = net.open(sha256(whole), ChunkTree.rootOf(whole), 4095, 1, 40, 1e6);
        vm.stopPrank();
        _accept(op1, id);
        for (uint64 p = 1; p <= 40; ++p) {
            _toPeriod(p);
            net.poke();
            (,, uint256 index) = net.challengeOf(id, 0);
            bytes memory chunk = ChunkTree.chunkOf(whole, index);
            bytes32[] memory path = ChunkTree.pathOf(whole, index);
            if (index == 3) {
                vm.prank(op1);
                vm.expectRevert(StorageNetwork.BadProof.selector);
                net.prove(id, 0, chunk, path);
                return;
            }
            vm.prank(op1);
            net.prove(id, 0, chunk, path);
        }
        revert("the last chunk was never drawn");
    }

    function test_prove_aShortLastChunkMustHaveItsOwnLength() public {
        bytes memory two = ChunkTree.fileOf(1024 + 5, 3);
        uint256 id = _open(two, 1, 40, 1e6);
        _accept(op1, id);
        for (uint64 p = 1; p <= 40; ++p) {
            _toPeriod(p);
            net.poke();
            (,, uint256 index) = net.challengeOf(id, 0);
            if (index == 1) {
                // the last chunk with a byte added: the right path, the wrong length
                bytes memory long = abi.encodePacked(ChunkTree.chunkOf(two, 1), bytes1(0));
                bytes32[] memory path = ChunkTree.pathOf(two, 1);
                vm.prank(op1);
                vm.expectRevert(StorageNetwork.BadProof.selector);
                net.prove(id, 0, long, path);
                return;
            }
            _prove(op1, id, 0, two);
        }
        revert("the short chunk was never drawn");
    }

    function test_prove_notAfterTheDealsLastPeriod_evenWhileDollarsAreLeft() public {
        uint256 id = _deal();
        _accept(op1, id);
        _accept(op2, id); // op2 never proves, so the deal still holds its 50 dollars at the end
        for (uint64 p = 1; p <= 5; ++p) {
            _toPeriod(p);
            _prove(op1, id, 0, file);
        }
        // the last proof left the seat
        assertEq(net.seatOf(id, 0).operator, address(0));
        _toPeriod(6);
        net.poke();
        uint256 index = uint256(keccak256(abi.encode(net.seedOf(6), id, op1))) % ChunkTree.chunks(file);
        bytes memory chunk = ChunkTree.chunkOf(file, index);
        bytes32[] memory path = ChunkTree.pathOf(file, index);
        vm.prank(op1);
        vm.expectRevert(StorageNetwork.NotYourSeat.selector);
        net.prove(id, 0, chunk, path);
        // and a seat that is still held cannot prove past the end either
        index = uint256(keccak256(abi.encode(net.seedOf(6), id, op2))) % ChunkTree.chunks(file);
        chunk = ChunkTree.chunkOf(file, index);
        path = ChunkTree.pathOf(file, index);
        vm.prank(op2);
        vm.expectRevert(abi.encodeWithSelector(StorageNetwork.NotDue.selector, 1, 6));
        net.prove(id, 1, chunk, path);
        assertEq(net.dealOf(id).left, 50e6);
    }

    function test_prove_theLastPeriodsProofLeavesTheSeat_andNothingCanBeTakenForItAfterwards() public {
        uint256 id = _deal();
        _accept(op1, id);
        assertEq(net.committed(op1), PENALTY);
        assertEq(net.needed(op1), 111_111_112e12);
        for (uint64 p = 1; p <= 4; ++p) {
            _toPeriod(p);
            _prove(op1, id, 0, file);
        }
        assertEq(net.seatOf(id, 0).operator, op1);
        _toPeriod(5);
        net.poke();
        (,, uint256 index) = net.challengeOf(id, 0);
        bytes memory chunk = ChunkTree.chunkOf(file, index);
        bytes32[] memory path = ChunkTree.pathOf(file, index);
        vm.expectEmit(true, true, true, true, address(net));
        emit StorageNetwork.Released(id, 0, op1);
        vm.prank(op1);
        net.prove(id, 0, chunk, path);
        assertEq(usd.balanceOf(op1), 45e6);
        assertEq(net.seatOf(id, 0).operator, address(0));
        assertEq(net.committed(op1), 0);
        assertEq(net.needed(op1), 0);
        // the operator asks all its stake back at once, in the deal's last period and after it: nothing to evict or miss
        vm.prank(op1);
        stk.unstake(2000e18);
        vm.startPrank(watcher);
        vm.expectRevert(StorageNetwork.NothingMissed.selector);
        net.evict(id, 0);
        vm.expectRevert(StorageNetwork.NothingMissed.selector);
        net.miss(id, 0);
        _toPeriod(7);
        vm.expectRevert(StorageNetwork.NothingMissed.selector);
        net.evict(id, 0);
        vm.expectRevert(StorageNetwork.NothingMissed.selector);
        net.miss(id, 0);
        vm.stopPrank();
        assertEq(net.close(id), 50e6);
        assertEq(stk.slashableOf(op1), 2000e18);
        assertEq(pay.claimCount(), 0);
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
        // a miss says Missed, with the period that was missed
        vm.expectEmit(true, true, true, true, address(net));
        emit StorageNetwork.Missed(id, 0, op1, 1, 111_111_112e12, 1);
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
        // an eviction says Evicted
        vm.expectEmit(true, true, true, true, address(net));
        emit StorageNetwork.Evicted(id, 0, op1, 1_666_666_667e12, 1);
        vm.prank(watcher);
        (uint256 taken,) = net.evict(id, 0);
        // 1,666.67 CREATE: all 1,000 live and the rest from the wait
        assertEq(taken, 1_666_666_667e12);
        (uint256 active, uint256 leaving,) = stk.operatorOf(op1);
        assertEq(active, 0);
        assertEq(leaving, 2000e18 - 1_666_666_667e12);
        assertEq(net.committed(op1), 0);
        assertEq(net.needed(op1), 0);
    }

    function test_evict_notForAFallInValue_whateverIsInTheWait() public {
        uint256 id = _open(file, 1, 10, 75e6); // a 1,500 dollar penalty: 1,666.67 CREATE at one dollar a Share
        _accept(op1, id);
        vm.prank(op1);
        stk.unstake(300e18); // 1,700 live still covers; 300 of surplus is in its wait
        vm.expectRevert(StorageNetwork.NotLeaving.selector);
        net.evict(id, 0);
        _force(95_000e6, 100_000e6, 0, 0, 0); // a Share now pays 95 cents: 1,615 dollars of live stake, under 1,666.67
        assertLt(net.stakeValue(op1), net.coverFor(net.committed(op1)));
        vm.prank(watcher);
        vm.expectRevert(StorageNetwork.NotLeaving.selector);
        net.evict(id, 0);
        // the same once the wait is over and the surplus is out
        vm.warp(block.timestamp + WAIT);
        vm.prank(op1);
        stk.withdraw(op1);
        vm.prank(watcher);
        vm.expectRevert(StorageNetwork.NotLeaving.selector);
        net.evict(id, 0);
        assertEq(stk.weightOf(op1), 1700e18);
    }

    function test_evict_stillAfterTheStakeAskedBackWasWithdrawn() public {
        uint256 id = _open(file, 1, 40, 22_500_000); // a 1,800 dollar penalty: 2,000 CREATE
        _accept(op1, id);
        _toPeriod(1);
        _prove(op1, id, 0, file);
        vm.prank(op1);
        stk.unstake(1000e18);
        for (uint64 p = 2; p <= 23; ++p) {
            _toPeriod(p);
            _prove(op1, id, 0, file);
        }
        vm.prank(op1);
        stk.withdraw(op1); // nothing in its wait any more, 1,000 live behind a seat that needs 2,000
        vm.prank(watcher);
        (uint256 taken,) = net.evict(id, 0);
        assertEq(taken, 1000e18);
        assertEq(net.seatOf(id, 0).operator, address(0));
    }

    function test_evict_anOperatorThatAskedBackWhatItsSeatSetAside_evenWhileWhatIsLeftIsWorthMore() public {
        uint256 id = _open(file, 1, 10, 75e6); // a 1,500 dollar penalty: 1,666.67 CREATE at one dollar a Share
        _accept(op1, id);
        _force(200_000e6, 100_000e6, 0, 0, 0); // a Share now pays two dollars
        vm.prank(op1);
        stk.unstake(1000e18); // 1,000 CREATE live: fewer than the seat set aside, though worth 2,000 dollars
        assertGt(net.stakeValue(op1), net.coverFor(net.committed(op1)));
        // evictable at once, while what it asked back is still in its wait: if CREATE fell back after the wait, that
        // CREATE would be gone and the payer paid short
        vm.prank(watcher);
        (uint256 taken, uint256 claimId) = net.evict(id, 0);
        // what the penalty and the prover's part come to at two dollars a Share, not all the seat set aside
        assertEq(taken, 833_333_333_500_000_000_000);
        (, uint256 toHarmed,) = pay.payOut(claimId);
        assertEq(toHarmed, 1500e6);
    }

    function test_evict_aRiseThenAnAskBack_theRealPayerIsPaidInFull_evenThroughADealOfTheOperatorsOwn() public {
        // op1 stakes 10,000 CREATE, opens a deal for itself whose seat sets aside 9,000 of them (an 8,100 dollar
        // penalty), and takes a real payer's seat that sets aside the other 1,000 (a 900 dollar penalty)
        _stake(op1, 8000e18);
        usd.mint(op1, 4050e6);
        bytes32 name = sha256(file);
        bytes32 tree = ChunkTree.rootOf(file);
        vm.startPrank(op1);
        usd.approve(address(net), 4050e6);
        uint256 own = net.open(name, tree, uint64(file.length), 1, 10, 405e6);
        vm.stopPrank();
        uint256 real = _open(file, 1, 10, 45e6);
        _accept(op1, own);
        _accept(op1, real);
        assertEq(net.needed(op1), 10_000e18);
        // a Share rises to 1.25 dollars and op1 asks back 2,000: the 8,000 left are worth exactly what its seats
        // promise in dollars, but 2,000 short of what they set aside
        _force(125_000e6, 100_000e6, 0, 0, 0);
        vm.prank(op1);
        stk.unstake(2000e18);
        assertEq(net.stakeValue(op1), net.coverFor(net.committed(op1)));
        uint256 snap = vm.snapshotState();

        // a watcher evicts the real seat at once: its payer is paid the whole penalty
        vm.prank(watcher);
        (uint256 taken, uint256 claimId) = net.evict(real, 0);
        assertEq(taken, 800e18);
        (, uint256 toHarmed,) = pay.payOut(claimId);
        assertEq(toHarmed, 900e6);

        // or CREATE falls part of the way back during the wait and op1 empties its own seat first: what it asked back
        // is still in its wait, so the real seat still has its CREATE behind it
        vm.revertToState(snap);
        _force(112_500e6, 100_000e6, 0, 0, 0);
        _toPeriod(5);
        vm.prank(op1);
        (uint256 ownTaken,) = net.evict(own, 0);
        assertEq(ownTaken, 8000e18);
        vm.prank(watcher);
        (taken, claimId) = net.evict(real, 0);
        assertEq(taken, 888_888_888_888_888_888_889);
        (, toHarmed,) = pay.payOut(claimId);
        assertEq(toHarmed, 900e6);
        assertEq(usd.balanceOf(payer), 900e6);
    }

    function test_miss_afterARise_aMissLeavesTheOtherSeatsCovered_andAnyAskBackMakesThemEvictable() public {
        // two 10,000 dollar penalties, and stake of exactly what they set aside at one dollar a Share
        _stake(op1, 20_222_222_224e12);
        uint256 a = _open(file, 1, 40, 125e6);
        uint256 b = _open(file, 1, 40, 125e6);
        _accept(op1, a);
        _accept(op1, b);
        assertEq(stk.weightOf(op1), net.needed(op1));
        _force(200_000e6, 100_000e6, 0, 0, 0); // two dollars a Share
        uint256 snap = vm.snapshotState();
        // asking back even one unit of CREATE makes its seats evictable, though what is left is worth twice the cover
        vm.prank(op1);
        stk.unstake(1);
        vm.prank(watcher);
        net.evict(b, 0);
        vm.revertToState(snap);
        // a miss takes what the penalty comes to now, and the other seat keeps what it set aside
        _toPeriod(1);
        _prove(op1, b, 0, file);
        _toPeriod(2);
        vm.prank(watcher);
        (uint256 taken,) = net.miss(a, 0);
        assertEq(taken, 5_555_555_556e12);
        assertGe(stk.weightOf(op1), net.needed(op1));
        vm.prank(watcher);
        vm.expectRevert(StorageNetwork.NotLeaving.selector);
        net.evict(b, 0);
    }

    function test_miss_afterARise_takesWhatThePenaltyComesToNow_notAllTheSeatSetAside() public {
        uint256 id = _open(file, 1, 10, 75e6); // a 1,500 dollar penalty: 1,666.666667 CREATE at one dollar
        _accept(op1, id);
        assertEq(net.seatOf(id, 0).needs, 1_666_666_667e12);
        _force(200_000e6, 100_000e6, 0, 0, 0); // two dollars a Share
        _toPeriod(2);
        vm.prank(watcher);
        (uint256 taken, uint256 claimId) = net.miss(id, 0);
        assertEq(taken, 833_333_333_500_000_000_000);
        assertEq(stk.weightOf(op1), 2000e18 - 833_333_333_500_000_000_000);
        (uint256 cash, uint256 toHarmed, uint256 toProver) = pay.payOut(claimId);
        assertEq(toHarmed, 1500e6);
        assertEq(toProver, cash / 10);
    }

    function test_evict_notOnAStoppedDeal_evenWhenItsOperatorAskedAllItsStakeBack() public {
        uint256 id = _open(file, 1, 10, 75e6); // a 1,500 dollar penalty
        _accept(op1, id);
        bytes32 name = sha256(file); // first: a call to the hash would use up the prank
        vm.prank(moderator);
        net.setDenied(name, true);
        vm.prank(op1);
        stk.unstake(2000e18);
        vm.prank(watcher);
        vm.expectRevert(StorageNetwork.FileDenied.selector);
        net.evict(id, 0);
        assertEq(stk.slashableOf(op1), 2000e18);
    }

    function test_needed_isTheCreateEachSeatCameToWhenItWasTaken() public {
        uint256 a = _open(file, 1, 10, 30e6); // a 600 dollar penalty
        uint256 b = _open(file, 1, 10, 15e6); // a 300 dollar penalty
        _accept(op1, a);
        assertEq(net.needed(op1), 666_666_667e12);
        assertEq(net.seatOf(a, 0).needs, 666_666_667e12);
        _force(50_000e6, 100_000e6, 0, 0, 0); // half a dollar a Share: op1's 2,000 CREATE pay 1,000 dollars
        // a fall in value does not change what the first seat set aside
        assertEq(net.needed(op1), 666_666_667e12);
        _accept(op1, b); // 333.33 dollars at half a dollar a Share: 666.67 CREATE more
        assertEq(net.seatOf(b, 0).needs, 666_666_668e12);
        assertEq(net.needed(op1), 666_666_667e12 + 666_666_668e12);
        // leaving a seat takes off exactly what that seat set aside
        _toPeriod(2);
        vm.prank(watcher);
        net.miss(b, 0);
        assertEq(net.committed(op1), 600e6);
        assertEq(net.needed(op1), 666_666_667e12);
        assertEq(net.seatOf(b, 0).needs, 0);
    }

    function test_needed_roundsUp_andStakeOfExactlyThatMuchIsNotEvicted() public {
        _stake(op1, 1000e18); // 3,000 CREATE
        _force(70_000e6, 100_000e6, 0, 0, 0); // 70 cents a Share
        assertEq(t.leaveValue(), 700_000);
        uint256 id = _open(file, 1, 10, 75e6); // a 1,500 dollar penalty: 1,666.666667 dollars with the prover's part
        _accept(op1, id);
        // 1,666.666667 / 0.7 = 2,380.952381428571428571428...: rounded up, never down
        assertEq(net.seatOf(id, 0).needs, 2_380_952_381_428_571_428_572);
        assertEq(net.needed(op1), 2_380_952_381_428_571_428_572);
        // asking back everything above that is not the operator's doing, even once CREATE falls
        vm.prank(op1);
        stk.unstake(3000e18 - 2_380_952_381_428_571_428_572);
        _force(35_000e6, 100_000e6, 0, 0, 0);
        assertLt(net.stakeValue(op1), net.coverFor(net.committed(op1)));
        vm.prank(watcher);
        vm.expectRevert(StorageNetwork.NotLeaving.selector);
        net.evict(id, 0);
        // one unit of CREATE less is
        vm.prank(op1);
        stk.unstake(1);
        vm.prank(watcher);
        (uint256 taken,) = net.evict(id, 0);
        assertEq(taken, 2_380_952_381_428_571_428_572); // what the seat set aside, not all 3,000
    }

    function test_accept_aRiseInValueDoesNotLetSeatsSetAsideMoreCreateThanIsStaked() public {
        uint256 a = _open(file, 1, 10, 45e6); // a 900 dollar penalty: 1,000 CREATE at one dollar a Share
        _accept(op1, a);
        _force(200_000e6, 100_000e6, 0, 0, 0); // two dollars a Share: op1's 2,000 CREATE pay 4,000 dollars
        uint256 b = _open(file, 1, 10, 67_500_000); // a 1,350 dollar penalty: 1,500 dollars, 750 CREATE now
        _accept(op1, b);
        assertEq(net.needed(op1), 1750e18);
        // a third seat would be covered in dollars (3,500 of 4,000) but not in CREATE (2,250 of 2,000): if CREATE fell
        // back, the seats would be short without the operator having asked anything back
        uint256 c = _open(file, 1, 10, 45e6); // 1,000 dollars: 500 CREATE now
        vm.prank(op1);
        vm.expectRevert(abi.encodeWithSelector(StorageNetwork.NotEnoughStake.selector, 2000e18, 2250e18));
        net.accept(c);
    }

    function test_miss_whenTheSlashFallsShort_thePayerGetsWhatItBringsLessTheProversPart_neverTheReserve() public {
        uint256 id = _open(file, 1, 10, 75e6); // a 1,500 dollar penalty
        _accept(op1, id);
        // dollars already kept for people harmed elsewhere
        usd.mint(address(pay), 5000e6);
        _force(50_000e6, 100_000e6, 0, 0, 0); // a Share now pays half a dollar: op1's 2,000 CREATE pay 1,000 dollars
        _toPeriod(2);
        vm.prank(watcher);
        (uint256 taken, uint256 claimId) = net.miss(id, 0);
        assertEq(taken, 1_666_666_667e12); // what the seat set aside, not everything op1 has
        // the payer is owed the whole penalty; what the slash pays is settled at the pay-out
        assertEq(pay.claimOf(claimId).owed, 1500e6);
        // paid out at once: 833.33 dollars, the prover's tenth, and the payer the rest: 750, not 1,500
        vm.expectEmit(true, true, true, true, address(pay));
        emit SlashPayout.PaidOut(claimId, 833_333_333, 750_000_000, 83_333_333, 5000e6);
        (uint256 cash, uint256 toHarmed, uint256 toProver) = pay.payOut(claimId);
        assertEq(cash, 833_333_333);
        assertEq(toProver, 83_333_333);
        assertEq(toHarmed, 750_000_000);
        assertEq(pay.reserve(), 5000e6, "the reserve paid part of a penalty, or kept part of this slash");
    }

    function test_payOut_aPayerShortAtTheSlashIsPaidInFull_whenCreateRecoversBeforeThePayOut() public {
        uint256 id = _open(file, 1, 10, 75e6); // a 1,500 dollar penalty: 1,666.67 CREATE at one dollar a Share
        _accept(op1, id);
        _force(50_000e6, 100_000e6, 0, 0, 0); // half a dollar a Share at the slash
        _toPeriod(2);
        vm.prank(watcher);
        (uint256 taken, uint256 claimId) = net.miss(id, 0);
        assertEq(taken, 1_666_666_667e12);
        _force(100_000e6, 100_000e6, 0, 0, 0); // one dollar again before anyone pays it out
        (uint256 cash, uint256 toHarmed, uint256 toProver) = pay.payOut(claimId);
        assertEq(cash, 1_666_666_667);
        assertEq(toHarmed, 1500e6);
        assertEq(toProver, 166_666_666);
        assertEq(pay.reserve(), 1); // no more than rounding is left for the pot
    }

    function test_payOut_aPayerIsShortWhenCreatePaysLessAtThePayOutThanAtTheSlash_evenAboveWhenTheSeatWasTaken()
        public
    {
        uint256 id = _open(file, 1, 10, 75e6); // a 1,500 dollar penalty: 1,666.67 CREATE at one dollar a Share
        _accept(op1, id);
        _force(200_000e6, 100_000e6, 0, 0, 0); // two dollars a Share at the slash
        _toPeriod(2);
        vm.prank(watcher);
        (uint256 taken, uint256 claimId) = net.miss(id, 0);
        // the slash is sized at the slash: 1,666.67 dollars of cover at two dollars a Share
        assertEq(taken, 833_333_333_500_000_000_000);
        _force(150_000e6, 100_000e6, 0, 0, 0); // a dollar and a half when it is paid out, still above the seat's dollar
        (uint256 cash, uint256 toHarmed, uint256 toProver) = pay.payOut(claimId);
        assertEq(cash, 1_249_999_999); // 1,250 dollars, less the pot's rounding
        assertEq(toProver, cash / 10);
        // what the slash brings less the prover's part: about 375 dollars short of the penalty
        assertEq(toHarmed, cash - toProver);
        assertEq(toHarmed, 1_125_000_000);
    }

    function test_payOut_aPayerIsPaidInFullWhenCreatePaysAsMuchAtThePayOutAsAtTheSlash() public {
        uint256 id = _open(file, 1, 10, 75e6); // a 1,500 dollar penalty
        _accept(op1, id);
        _force(200_000e6, 100_000e6, 0, 0, 0); // two dollars a Share at the slash and at the pay-out
        _toPeriod(2);
        vm.prank(watcher);
        (, uint256 claimId) = net.miss(id, 0);
        (uint256 cash, uint256 toHarmed, uint256 toProver) = pay.payOut(claimId);
        assertEq(cash, 1_666_666_666);
        assertEq(toProver, 166_666_666);
        assertEq(toHarmed, 1500e6);
    }

    function test_evict_notWhileLiveStakeIsWhatTheSeatsNeeded() public {
        uint256 id = _deal(); // a 100 dollar penalty
        _accept(op1, id);
        vm.prank(op1);
        stk.unstake(500e18); // 1,500 live is far more than the 111.11 the seat needed
        vm.expectRevert(StorageNetwork.NotLeaving.selector);
        net.evict(id, 0);
    }

    function test_miss_neverTakesTheCreateOtherSeatsSetAside_notEvenThroughADealOfTheOperatorsOwn() public {
        // op1 stakes 10,000 CREATE, opens a deal for itself whose seat sets aside 9,000 of them, and takes a real
        // payer's seat that sets aside the other 1,000
        _stake(op1, 8000e18);
        usd.mint(op1, 4050e6);
        bytes32 name = sha256(file);
        bytes32 tree = ChunkTree.rootOf(file);
        vm.startPrank(op1);
        usd.approve(address(net), 4050e6);
        uint256 own = net.open(name, tree, uint64(file.length), 1, 10, 405e6); // an 8,100 dollar penalty
        vm.stopPrank();
        uint256 real = _open(file, 1, 10, 45e6); // a 900 dollar penalty
        _accept(op1, own);
        _accept(op1, real);
        assertEq(net.needed(op1), 10_000e18);
        _force(90_000e6, 100_000e6, 0, 0, 0); // CREATE falls a tenth
        _toPeriod(1);
        _prove(op1, real, 0, file);
        _toPeriod(2);
        _prove(op1, real, 0, file);
        // it reports its own seat: at today's value the penalty would come to all 10,000 CREATE
        vm.prank(op1);
        (uint256 taken,) = net.miss(own, 0);
        assertEq(taken, 9000e18);
        // the real seat still has all it set aside behind it, and its operator cannot be evicted from it
        assertEq(stk.weightOf(op1), 1000e18);
        assertEq(net.needed(op1), 1000e18);
        vm.prank(watcher);
        vm.expectRevert(StorageNetwork.NotLeaving.selector);
        net.evict(real, 0);
        // and when op1 then drops the real file, the payer is paid what its own 1,000 CREATE are worth
        _toPeriod(4);
        vm.prank(watcher);
        (uint256 again, uint256 claimId) = net.miss(real, 0);
        assertEq(again, 1000e18);
        (, uint256 toHarmed,) = pay.payOut(claimId);
        assertEq(toHarmed, 810e6);
        assertEq(usd.balanceOf(payer), 810e6);
    }

    function test_miss_withStakeOfExactlyWhatTheSeatsSetAside_aSmallFallCostsOneSeatNotAll() public {
        address op3 = makeAddr("op3");
        t.forceShares(op3, 2_222_222_225e12);
        _force(102_222_222_225, 102_222_222_225, 0, 0, 0); // still one dollar a Share
        _stake(op3, 2_222_222_225e12); // exactly what five 400 dollar penalties set aside
        uint256[5] memory ids;
        for (uint256 i; i < 5; ++i) {
            ids[i] = _open(file, 1, 10, 20e6);
            _accept(op3, ids[i]);
        }
        assertEq(net.needed(op3), 2_222_222_225e12);
        _toPeriod(1);
        for (uint256 i = 1; i < 5; ++i) {
            _prove(op3, ids[i], 0, file);
        }
        _force(102_222_122_225, 102_222_222_225, 0, 0, 0); // a Share pays a millionth of a dollar less
        assertEq(t.leaveValue(), 999_999);
        _toPeriod(2);
        vm.prank(watcher);
        (uint256 taken,) = net.miss(ids[0], 0);
        assertEq(taken, 444_444_445e12); // what the seat set aside, not the 444.444889 the penalty now comes to
        for (uint256 i = 1; i < 5; ++i) {
            vm.prank(watcher);
            vm.expectRevert(StorageNetwork.NotLeaving.selector);
            net.evict(ids[i], 0);
        }
    }

    function test_evict_anOperatorASlashLeftUnderTheMinimum_fromItsOtherSeats() public {
        address op3 = makeAddr("op3");
        t.forceShares(op3, 1100e18);
        _force(101_100e6, 101_100e6, 0, 0, 0); // still one dollar a Share
        _stake(op3, 1100e18);
        uint256 a = _deal(); // 100 dollar penalties: 111.11 CREATE each
        uint256 b = _deal();
        _accept(op3, a);
        _accept(op3, b);
        _toPeriod(1);
        _prove(op3, b, 0, file);
        _toPeriod(2);
        vm.prank(watcher);
        net.miss(a, 0);
        // 988.89 CREATE are left, under the 1,000 minimum: all of it goes into the wait and none of it is weight
        (uint256 active, uint256 leaving,) = stk.operatorOf(op3);
        assertEq(active, 0);
        assertEq(leaving, 1100e18 - 111_111_112e12);
        vm.prank(watcher);
        (uint256 taken,) = net.evict(b, 0);
        assertEq(taken, 111_111_112e12);
    }

    function test_payOut_aPenaltyIsPaidFromItsOwnSlash_evenWhenCreateFallsBeforeItIsPaidOut() public {
        uint256 id = _open(file, 1, 10, 75e6); // a 1,500 dollar penalty
        _accept(op1, id);
        usd.mint(address(pay), 5000e6); // dollars kept from earlier slashes
        _toPeriod(2);
        vm.prank(watcher);
        (uint256 taken, uint256 claimId) = net.miss(id, 0);
        assertEq(taken, 1_666_666_667e12);
        assertEq(pay.claimOf(claimId).owed, 1500e6);
        // nobody pays the claim out, and a Share falls to 90 cents
        _force(90_000e6, 100_000e6, 0, 0, 0);
        (uint256 cash, uint256 toHarmed, uint256 toProver) = pay.payOut(claimId);
        assertEq(cash, 1500e6);
        // the prover keeps its tenth and the payer gets the rest
        assertEq(toProver, 150e6);
        assertEq(toHarmed, 1350e6);
        assertEq(pay.reserve(), 5000e6, "the reserve paid part of a penalty");
        assertEq(usd.balanceOf(payer), toHarmed);
    }

    function test_payOut_aSlashTakenWhileCreatePaidNothing_isPaidFromItsOwnCashLater() public {
        uint256 id = _open(file, 1, 10, 75e6); // a 1,500 dollar penalty
        _accept(op1, id);
        usd.mint(address(pay), 5000e6);
        _force(0, 100_000e6, 0, 0, 0); // the pot is empty: a Share pays nothing
        _toPeriod(2);
        vm.prank(watcher);
        (uint256 taken, uint256 claimId) = net.miss(id, 0);
        assertEq(taken, 1_666_666_667e12); // everything the seat set aside
        vm.expectRevert();
        pay.payOut(claimId); // nothing to pay yet; the claim stays open
        _force(50_000e6, 100_000e6, 0, 0, 0);
        usd.mint(address(t), 50_000e6);
        (uint256 cash, uint256 toHarmed, uint256 toProver) = pay.payOut(claimId);
        assertEq(cash, 833_333_333);
        assertEq(toProver, cash / 10);
        assertEq(toHarmed, cash - cash / 10);
        assertEq(pay.reserve(), 5000e6, "the reserve paid part of a penalty");
    }

    function test_sweepReserve_whatSlashesLeaveOverGoesToCreatonsPot() public {
        assertFalse(pay.topsUp());
        uint256 id = _open(file, 1, 10, 75e6);
        _accept(op1, id);
        _toPeriod(2);
        vm.prank(watcher);
        (, uint256 claimId) = net.miss(id, 0);
        _force(120_000e6, 100_000e6, 0, 0, 0); // a Share rose: the slash pays more than the penalty and the prover's part
        usd.mint(address(t), 20_000e6);
        (uint256 cash, uint256 toHarmed, uint256 toProver) = pay.payOut(claimId);
        uint256 kept = cash - toHarmed - toProver;
        assertGt(kept, 1e6);
        assertEq(pay.reserve(), kept);
        uint256 before = usd.balanceOf(address(t));
        uint256 arriving = t.arriving();
        uint256 value = t.leaveValue();
        vm.expectEmit(true, true, true, true, address(pay));
        emit SlashPayout.ReserveSwept(kept);
        vm.prank(stranger);
        assertEq(pay.sweepReserve(), kept);
        assertEq(pay.reserve(), 0);
        assertEq(usd.balanceOf(address(t)) - before, kept);
        // counted by the pot as outside money, which lifts every Share once it has arrived
        assertEq(t.arriving() - arriving, kept, "the dollars reached the pot but were not counted");
        vm.warp(block.timestamp + UNIT + 1);
        assertGt(t.leaveValue(), value);
    }

    function test_payOut_onTheNetworksPayout_saysWhatItKeeps() public {
        uint256 id = _open(file, 1, 10, 75e6); // a 1,500 dollar penalty
        _accept(op1, id);
        usd.mint(address(pay), 5000e6); // dollars already kept: the event names all the payout holds afterwards
        _toPeriod(2);
        vm.prank(watcher);
        (, uint256 claimId) = net.miss(id, 0);
        vm.expectEmit(true, true, true, true, address(pay));
        emit SlashPayout.PaidOut(claimId, 1_666_666_667, 1500e6, 166_666_666, 5000e6 + 1);
        pay.payOut(claimId);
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

    function test_close_takesNoMoreThanTheSeatSetAside() public {
        uint256 id = _open(file, 1, 2, 375e6); // a 1,500 dollar penalty: 1,666.666667 CREATE at one dollar a Share
        _accept(op1, id);
        _force(50_000e6, 100_000e6, 0, 0, 0); // half a dollar a Share: the penalty now comes to 3,333.33 CREATE
        _toPeriod(3); // the deal ran periods one and two; nothing was proven
        vm.prank(watcher);
        net.close(id);
        assertEq(stk.slashableOf(op1), 2000e18 - 1_666_666_667e12);
        assertEq(pay.claimOf(1).owed, 1500e6);
    }

    function test_release_anyoneClearsASeatOnAStoppedDeal_andItsStakeIsFree() public {
        bytes memory other = ChunkTree.fileOf(2000, 9);
        uint256 x = _open(other, 1, 10, 75e6); // a 1,500 dollar penalty
        uint256 y = _deal(); // a 100 dollar penalty
        _accept(op1, x);
        _accept(op1, y);
        assertEq(net.committed(op1), 1600e6);
        // not while the deal runs, and not an empty seat
        vm.expectRevert(StorageNetwork.NotStopped.selector);
        net.release(x, 0);
        bytes32 name = sha256(other);
        vm.prank(moderator);
        net.setDenied(name, true);
        vm.expectRevert(StorageNetwork.NotStopped.selector);
        net.release(y, 0);

        vm.expectEmit(true, true, true, true, address(net));
        emit StorageNetwork.Released(x, 0, op1);
        vm.prank(stranger);
        net.release(x, 0);
        vm.expectRevert(StorageNetwork.SeatEmpty.selector);
        net.release(x, 0);
        assertEq(net.committed(op1), 100e6);
        assertEq(net.needed(op1), 111_111_112e12);
        assertEq(stk.weightOf(op1), 2000e18); // nothing taken

        // the stake that stood behind the stopped deal can be asked back, and the seat still held is still covered
        vm.prank(op1);
        stk.unstake(1000e18);
        vm.prank(watcher);
        vm.expectRevert(StorageNetwork.NotLeaving.selector);
        net.evict(y, 0);
        _toPeriod(1);
        _prove(op1, y, 0, file);
        // the stopped deal still closes and refunds
        assertEq(net.close(x), 750e6);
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
