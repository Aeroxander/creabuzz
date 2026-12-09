// SPDX-License-Identifier: MIT
pragma solidity 0.8.37;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "oz5/token/ERC20/IERC20.sol";
import {Math} from "oz5/utils/math/Math.sol";
import {QuoteToken} from "potTest/mocks/QuoteToken.sol";
import {TreasuryHarness} from "potTest/helpers/TreasuryHarness.sol";
import {CreateStake} from "../../src/CreateStake.sol";
import {SlashPayout} from "../../src/SlashPayout.sol";
import {StorageNetwork} from "../../src/StorageNetwork.sol";
import {ChunkTree} from "./ChunkTree.sol";

/// @notice Drives the storage network from several operators, one payer and one watcher: deals open and close (some
/// opened by an operator for itself), seats are taken, proven (rightly and wrongly), missed, evicted and cleared, stake
/// comes and goes, files are taken down, what a Share is worth moves, and time passes. Keeps ghost sums of the dollars
/// so the invariant file can check none is made or lost, and writes down any rule a single step broke.
contract NetworkHandler is Test {
    StorageNetwork internal net;
    CreateStake internal stk;
    SlashPayout internal pay;
    TreasuryHarness internal t;
    QuoteToken internal usd;
    IERC20 internal create;
    address internal moderator;
    address[] internal ops;
    address internal payer = makeAddr("handler-payer");
    address internal watcher = makeAddr("handler-watcher");
    bytes[] internal files;
    mapping(bytes32 name => uint256) internal fileAt;

    uint256 public ghostPaidIn; // dollars payers put in
    uint256 public ghostToOperators; // dollars paid for proofs
    uint256 public ghostFees; // the pot's part of those payments
    uint256 public ghostRefunded; // dollars sent back to payers
    uint256 public ghostSwept; // dollars sent on to the pot
    mapping(uint256 dealId => uint256) public ghostProofs; // proofs paid, per deal
    uint64[] internal seeded;
    mapping(uint64 period => bytes32) internal seedSeen;
    // a rule broken inside a step, if any
    string public violation;
    // operators whose live stake is below what their seats set aside because they asked stake back or a slash left them
    // under the minimum; cleared after every step once live stake is back at what the seats set aside. Only they can be
    // evicted, and nobody else may have less live stake than its seats set aside.
    mapping(address operator => bool) public loweredStake;
    // how often each kind of step did its work, so a test can tell the steps still reach the contract
    uint256 public proofsPaid;
    uint256 public singleProofs;
    uint256 public wrongProofsRefused;
    uint256 public pokes;
    uint256 public stakes;
    uint256 public ownSeats;
    uint256 public valueRises;
    uint256 public valueFalls;
    uint256 public feeSweeps;
    uint256 public closeSlashes;
    uint256 public limitBites; // slashes held to what their seat set aside, below what the penalty came to then
    uint256 public seatsFinished;
    uint256 public misses;
    uint256 public evictions;
    uint256 public releases;
    uint256 public takedowns;
    uint256 public stoppedCloses;
    uint256 public payOuts;
    uint256 public withdrawals;
    uint256 public reserveSweeps;

    constructor(StorageNetwork net_, TreasuryHarness t_, QuoteToken usd_, address moderator_, address[] memory ops_) {
        net = net_;
        stk = net_.stake();
        pay = stk.payout();
        create = stk.token();
        t = t_;
        usd = usd_;
        moderator = moderator_;
        ops = ops_;
        // one chunk, exactly two chunks, and three and a bit
        files.push(ChunkTree.fileOf(300, 11));
        files.push(ChunkTree.fileOf(2048, 12));
        files.push(ChunkTree.fileOf(3 * 1024 + 77, 13));
        for (uint256 i; i < files.length; ++i) {
            fileAt[sha256(files[i])] = i;
        }
    }

    // ------------------------------------------------------------ helpers

    /// @dev After every step: an operator's live stake is below what its seats set aside only by its own doing.
    modifier synced() {
        _;
        for (uint256 k; k < ops.length; ++k) {
            address o = ops[k];
            if (stk.weightOf(o) >= net.needed(o)) {
                loweredStake[o] = false;
            } else if (!loweredStake[o]) {
                violation = "live stake fell under what the seats set aside by no doing of its own";
            }
        }
    }

    function _op(uint256 seed) internal view returns (address) {
        return ops[seed % ops.length];
    }

    function _dealAt(uint256 seed) internal view returns (bool any, uint256 id) {
        uint256 n = net.dealCount();
        if (n == 0) return (false, 0);
        return (true, seed % n);
    }

    function _seatOf(uint256 id, address o) internal view returns (bool found, uint256 seat) {
        uint256 n = net.dealOf(id).replicas;
        for (uint256 i; i < n; ++i) {
            if (net.seatOf(id, i).operator == o) return (true, i);
        }
    }

    /// @dev Fix this period's seed and check no earlier period's seed has changed.
    function _poke() internal {
        bytes32 seed = net.poke();
        uint64 p = net.periodNow();
        if (seedSeen[p] == bytes32(0)) {
            seedSeen[p] = seed;
            seeded.push(p);
        }
        for (uint256 i; i < seeded.length; ++i) {
            if (net.seedOf(seeded[i]) != seedSeen[seeded[i]]) violation = "a period's seed changed";
        }
    }

    // ------------------------------------------------------------ payers

    function open(uint256 fileSeed, uint256 replicas, uint256 periods, uint256 price) external synced {
        bytes memory f = files[fileSeed % files.length];
        replicas = bound(replicas, 1, 3);
        periods = bound(periods, 1, 8);
        price = bound(price, 1e6, 300e6);
        uint256 total = price * periods * replicas;
        usd.mint(payer, total);
        // one prank for each call, and the name first (a call to the hash would use the prank up): a prank left on by
        // an open that is refused would make every later step do nothing
        bytes32 name = sha256(f);
        bytes32 tree = ChunkTree.rootOf(f);
        vm.prank(payer);
        usd.approve(address(net), total);
        vm.prank(payer);
        // forge-lint: disable-next-line(unsafe-typecast)
        net.open(name, tree, uint64(f.length), uint16(replicas), uint32(periods), uint128(price));
        ghostPaidIn += total;
    }

    /// @dev An operator pays for a one-seat deal of its own and takes the seat when it can, so one operator often holds
    /// several seats and one of them on its own deal. The seat's penalty takes half or more of the stake the operator
    /// still has free, so an operator often has little beyond what its seats set aside: the state in which a slash that
    /// took more than its seat set aside would leave live stake under what the other seats set aside.
    function openOwn(uint256 opSeed, uint256 fileSeed, uint256 periods, uint256 price) external synced {
        address o = _op(opSeed);
        bytes memory f = files[fileSeed % files.length];
        periods = bound(periods, 1, 8);
        uint256 each = t.leaveValue();
        uint256 w = stk.weightOf(o);
        uint256 n = net.needed(o);
        uint256 cover = w > n ? (w - n) * each / 1e18 * bound(price, 50, 99) / 100 : 0;
        price = cover * (10_000 - net.proverBps()) / 10_000 / (periods * net.penaltyX());
        if (price < 1e6) price = 1e6;
        uint256 total = price * periods;
        usd.mint(o, total);
        bytes32 name = sha256(f);
        bytes32 tree = ChunkTree.rootOf(f);
        vm.prank(o);
        usd.approve(address(net), total);
        vm.prank(o);
        // forge-lint: disable-next-line(unsafe-typecast)
        uint256 id = net.open(name, tree, uint64(f.length), 1, uint32(periods), uint128(price));
        ghostPaidIn += total;
        vm.prank(o);
        try net.accept(id) {
            ++ownSeats;
        } catch {}
    }

    function close(uint256 dealSeed) external synced {
        (bool any, uint256 id) = _dealAt(dealSeed);
        if (!any) return;
        address dealPayer = net.dealOf(id).payer;
        uint256 before = usd.balanceOf(dealPayer);
        bool off = net.stopped(id);
        uint256[] memory reach = new uint256[](ops.length);
        uint256[] memory needs = new uint256[](ops.length);
        for (uint256 k; k < ops.length; ++k) {
            reach[k] = stk.slashableOf(ops[k]);
            (bool found, uint256 seat) = _seatOf(id, ops[k]);
            if (found) needs[k] = net.seatOf(id, seat).needs;
        }
        vm.prank(watcher);
        uint256 refunded = net.close(id);
        for (uint256 k; k < ops.length; ++k) {
            if (stk.slashableOf(ops[k]) == reach[k]) continue;
            ++closeSlashes;
            if (reach[k] - stk.slashableOf(ops[k]) > needs[k]) {
                violation = "a close took more CREATE than the seat set aside";
            }
            if (stk.weightOf(ops[k]) == 0) loweredStake[ops[k]] = true;
            if (off) violation = "closing a stopped deal slashed a seat";
        }
        if (off) ++stoppedCloses;
        if (usd.balanceOf(dealPayer) - before != refunded) violation = "a close refunded other than it said";
        StorageNetwork.Deal memory d = net.dealOf(id);
        if (!d.closed || d.left != 0) violation = "a closed deal still holds dollars";
        for (uint256 i; i < d.replicas; ++i) {
            if (net.seatOf(id, i).operator != address(0)) violation = "a closed deal still has a seat taken";
        }
        ghostRefunded += refunded;
    }

    // ------------------------------------------------------------ operators

    function accept(uint256 opSeed, uint256 dealSeed) external synced {
        (bool any, uint256 id) = _dealAt(dealSeed);
        if (!any) return;
        address o = _op(opSeed);
        vm.prank(o);
        net.accept(id);
        if (net.stakeValue(o) < net.coverFor(net.committed(o))) {
            violation = "a seat was taken without stake to cover it";
        }
        if (stk.weightOf(o) < net.needed(o)) violation = "a seat was taken with less CREATE than it is said to need";
    }

    function prove(uint256 opSeed, uint256 dealSeed) external synced {
        (bool any, uint256 id) = _dealAt(dealSeed);
        if (!any) return;
        address o = _op(opSeed);
        (bool found, uint256 seat) = _seatOf(id, o);
        if (!found) return;
        if (_prove(id, seat, o)) ++singleProofs;
    }

    /// @dev Every seat that is due this period proves, so runs of proofs, deals served to the end and finished seats
    /// happen; `seed` leaves some seats out now and then so misses still do.
    function proveAll(uint256 seed) external synced {
        uint256 n = net.dealCount();
        _poke();
        for (uint256 id; id < n; ++id) {
            uint256 seats = net.dealOf(id).replicas;
            for (uint256 i; i < seats; ++i) {
                (bool ready,,) = net.challengeOf(id, i);
                if (!ready) continue;
                if (uint256(keccak256(abi.encode(seed, id, i))) % 8 == 0) continue;
                _prove(id, i, net.seatOf(id, i).operator);
            }
        }
    }

    function _prove(uint256 id, uint256 seat, address o) internal returns (bool paidOut) {
        _poke();
        (bool ready,, uint256 index) = net.challengeOf(id, seat);
        StorageNetwork.Deal memory d = net.dealOf(id);
        bytes memory f = files[fileAt[d.file]];
        if (!ready) {
            // not due (too early, a period skipped, the deal over, closed or stopped): even the chunk this period would
            // draw must not be paid
            index = uint256(keccak256(abi.encode(net.seedOf(net.periodNow()), id, o))) % ChunkTree.chunks(f);
            bytes memory c = ChunkTree.chunkOf(f, index);
            bytes32[] memory q = ChunkTree.pathOf(f, index);
            vm.prank(o);
            try net.prove(id, seat, c, q) {
                violation = "a seat was paid when it was not due";
            } catch {}
            return false;
        }
        bytes memory chunk = ChunkTree.chunkOf(f, index);
        bytes32[] memory path = ChunkTree.pathOf(f, index);
        uint256 before = usd.balanceOf(o);
        vm.prank(o);
        uint256 paid = net.prove(id, seat, chunk, path);
        uint256 fee = uint256(d.price) * net.feeBps() / 10_000;
        if (paid != d.price - fee) violation = "a proof paid other than the price less the pot's part";
        if (usd.balanceOf(o) - before != paid) violation = "a proof paid other than it said";
        ghostToOperators += paid;
        ghostFees += fee;
        ghostProofs[id] += 1;
        ++proofsPaid;
        paidOut = true;
        if (net.periodNow() == d.first + d.periods - 1) {
            ++seatsFinished;
            if (net.seatOf(id, seat).operator != address(0)) {
                violation = "a seat that proved its last period is still held";
            }
        }
        // the same period cannot be paid twice
        vm.prank(o);
        try net.prove(id, seat, chunk, path) {
            violation = "a period was paid twice";
        } catch {}
    }

    /// @dev A seat that is due shows a chunk with one bit changed, or with a path that is one hash short.
    function proveWrongly(uint256 opSeed, uint256 dealSeed, uint256 at, bool shortPath) external synced {
        (bool any, uint256 id) = _dealAt(dealSeed);
        if (!any) return;
        address o = _op(opSeed);
        (bool found, uint256 seat) = _seatOf(id, o);
        if (!found) return;
        _poke();
        (bool ready,, uint256 index) = net.challengeOf(id, seat);
        if (!ready) return;
        bytes memory f = files[fileAt[net.dealOf(id).file]];
        bytes memory chunk = ChunkTree.chunkOf(f, index);
        bytes32[] memory path = ChunkTree.pathOf(f, index);
        if (shortPath && path.length != 0) {
            bytes32[] memory less = new bytes32[](path.length - 1);
            for (uint256 i; i < less.length; ++i) {
                less[i] = path[i];
            }
            path = less;
        } else {
            at = at % chunk.length;
            chunk[at] = bytes1(uint8(chunk[at]) ^ 0x01);
        }
        vm.prank(o);
        try net.prove(id, seat, chunk, path) {
            violation = "a wrong proof was paid";
        } catch {
            ++wrongProofsRefused;
        }
    }

    function release(uint256 opSeed, uint256 dealSeed) external synced {
        (bool any, uint256 id) = _dealAt(dealSeed);
        if (!any) return;
        address o = _op(opSeed);
        (bool found, uint256 seat) = _seatOf(id, o);
        if (!found) return;
        uint256 before = stk.slashableOf(o);
        uint256 promised = net.committed(o);
        bool off = net.stopped(id);
        vm.prank(watcher);
        net.release(id, seat);
        if (!off) violation = "a seat was cleared on a deal that was not stopped";
        if (stk.slashableOf(o) != before) violation = "a release moved stake";
        if (net.committed(o) != promised - net.dealOf(id).penalty) {
            violation = "a cleared seat's penalty is still counted";
        }
        ++releases;
    }

    function stake(uint256 opSeed, uint256 amount) external synced {
        address o = _op(opSeed);
        uint256 bal = create.balanceOf(o);
        (uint256 active,,) = stk.operatorOf(o);
        uint256 lo = active >= stk.minStake() ? 1 : stk.minStake() - active;
        if (bal < lo) return;
        amount = bound(amount, lo, bal);
        vm.prank(o);
        create.approve(address(stk), amount);
        vm.prank(o);
        stk.stake(amount);
        ++stakes;
    }

    function unstake(uint256 opSeed, uint256 amount, bool all) external synced {
        address o = _op(opSeed);
        (uint256 active,,) = stk.operatorOf(o);
        if (active == 0) return;
        if (all) {
            amount = active;
        } else {
            if (active < 2 * stk.minStake()) return;
            amount = bound(amount, 1, active - stk.minStake());
        }
        vm.prank(o);
        stk.unstake(amount);
        loweredStake[o] = true;
    }

    function withdraw(uint256 opSeed) external synced {
        address o = _op(opSeed);
        vm.prank(o);
        stk.withdraw(o);
        ++withdrawals;
    }

    // ------------------------------------------------------------ anyone

    function miss(uint256 dealSeed, uint256 seat) external synced {
        (bool any, uint256 id) = _dealAt(dealSeed);
        if (!any) return;
        StorageNetwork.Deal memory d = net.dealOf(id);
        seat = seat % d.replicas;
        StorageNetwork.Seat memory s = net.seatOf(id, seat);
        uint256 reach = stk.slashableOf(s.operator);
        uint256 promised = net.committed(s.operator);
        bool off = net.stopped(id);
        vm.prank(watcher);
        (uint256 taken, uint256 claimId) = net.miss(id, seat);
        if (s.operator == address(0) || s.next >= net.periodNow()) {
            violation = "a seat that missed nothing was slashed";
        }
        if (off) violation = "a seat on a stopped deal was missed";
        ++misses;
        _afterPunish(id, seat, s, d, reach, promised, taken, claimId);
    }

    function evict(uint256 dealSeed, uint256 seat) external synced {
        (bool any, uint256 id) = _dealAt(dealSeed);
        if (!any) return;
        StorageNetwork.Deal memory d = net.dealOf(id);
        seat = seat % d.replicas;
        StorageNetwork.Seat memory s = net.seatOf(id, seat);
        uint256 reach = stk.slashableOf(s.operator);
        uint256 promised = net.committed(s.operator);
        bool ownDoing = stk.weightOf(s.operator) < net.needed(s.operator);
        bool off = net.stopped(id);
        vm.prank(watcher);
        (uint256 taken, uint256 claimId) = net.evict(id, seat);
        if (s.operator == address(0) || !ownDoing) violation = "an operator was evicted without cause";
        if (off) violation = "a seat on a stopped deal was evicted";
        // however a Share's value moved: only an operator that asked stake back or was slashed can be evicted
        if (!loweredStake[s.operator]) violation = "an operator was evicted for a change in value";
        if (s.next > d.first + d.periods - 1) violation = "a seat with nothing left to prove was evicted";
        ++evictions;
        _afterPunish(id, seat, s, d, reach, promised, taken, claimId);
    }

    function _afterPunish(
        uint256 id,
        uint256 seat,
        StorageNetwork.Seat memory s,
        StorageNetwork.Deal memory d,
        uint256 reach,
        uint256 promised,
        uint256 taken,
        uint256 claimId
    ) internal {
        address o = s.operator;
        if (net.seatOf(id, seat).operator != address(0)) violation = "a slashed seat was not freed";
        if (taken > s.needs) violation = "a slash took more CREATE than its seat set aside";
        // the least of: the penalty and the prover's part at what CREATE pays now, the seat's set-aside, all it has
        uint256 each = t.leaveValue();
        uint256 sized =
            each == 0 ? type(uint256).max : Math.mulDiv(net.coverFor(d.penalty), 1e18, each, Math.Rounding.Ceil);
        uint256 expect = sized < s.needs ? sized : s.needs;
        if (reach < expect) expect = reach;
        if (taken != expect) {
            violation = "a slash took other than the penalty now, its seat's set-aside or all there was";
        }
        if (sized > s.needs && reach >= s.needs) ++limitBites;
        if (net.committed(o) != promised - d.penalty) violation = "a slashed seat's penalty is still counted";
        if (stk.slashableOf(o) != reach - taken) violation = "a slash moved more than it took";
        if (net.committed(o) == 0 && net.needed(o) != 0) violation = "CREATE is still needed for no seat";
        if (taken == 0) return;
        // a slash alone never leaves less live stake than the other seats set aside, unless it leaves the operator under
        // the stake's minimum, which takes all its weight away
        if (stk.weightOf(o) == 0) loweredStake[o] = true;
        SlashPayout.Claim memory c = pay.claimOf(claimId);
        if (c.harmed != d.payer || c.prover != watcher) violation = "a slash named the wrong people";
        // what the slash pays is settled at the pay-out
        if (c.owed != d.penalty) violation = "a payer was owed other than the penalty";
        if (c.amount != taken) violation = "a claim holds other than what the slash took";
    }

    function poke() external synced {
        _poke();
        ++pokes;
    }

    function sweepFees() external synced {
        uint256 amount = net.sweepFees();
        ghostSwept += amount;
        ++feeSweeps;
    }

    function payOut(uint256 idSeed) external synced {
        uint256 n = pay.claimCount();
        if (n == 0) return;
        uint256 id = bound(idSeed, 1, n);
        SlashPayout.Claim memory c = pay.claimOf(id);
        if (c.paid) return;
        uint256 reserve = pay.reserve();
        (uint256 cash, uint256 toHarmed, uint256 toProver) = pay.payOut(id);
        if (toHarmed > c.owed) violation = "the payer was paid more than they were owed";
        if (toHarmed + toProver > cash || pay.reserve() < reserve) violation = "the reserve paid part of a penalty";
        // the prover's part of the take-out, and the payer the penalty or the rest of the take-out, whichever is less
        uint256 cut = cash * pay.proverBps() / 10_000;
        uint256 room = cash - cut;
        if (toProver != cut) violation = "the prover was paid other than its part";
        if (toHarmed != (c.owed < room ? c.owed : room)) violation = "the payer was paid other than its slash allows";
        if (pay.reserve() != reserve + cash - toHarmed - toProver) violation = "the payout kept other than the rest";
        ++payOuts;
    }

    /// @dev What the payout keeps goes to the pot, all of it, as outside money the pot counts.
    function sweepReserve() external synced {
        uint256 kept = pay.reserve();
        uint256 before = usd.balanceOf(address(t));
        uint256 counted = t.pot() + t.arriving();
        uint256 amount = pay.sweepReserve();
        if (amount != kept || pay.reserve() != 0 || usd.balanceOf(address(t)) - before != kept) {
            violation = "a sweep of the payout did not send the pot all it kept";
        }
        if (t.pot() + t.arriving() != counted + kept) violation = "a sweep of the payout was not counted by the pot";
        ++reserveSweeps;
    }

    /// @dev Dollars already kept from other slashes: no penalty may draw on them.
    function fillReserve(uint256 amount) external synced {
        usd.mint(address(pay), bound(amount, 1e6, 5000e6));
    }

    // ------------------------------------------------------------ the world

    function deny(uint256 fileSeed, bool on, uint256 rarely) external synced {
        if (rarely % 5 != 0) return;
        // the name first: a call to the hash would use up the prank
        bytes32 name = sha256(files[fileSeed % files.length]);
        bool was = net.denied(name);
        vm.prank(moderator);
        net.setDenied(name, on);
        if (on && !was) ++takedowns;
    }

    /// @dev What a Share is worth moves between half and one and a half times what was paid in for it.
    function moveValue(uint256 seed) external synced {
        uint256 paidIn = t.paidIn();
        uint256 pot = bound(seed, paidIn / 2, paidIn * 3 / 2);
        uint256 was = t.leaveValue();
        t.force(pot, paidIn, 0, 0, 0);
        uint256 need = pot + t.feesOwed();
        uint256 bal = usd.balanceOf(address(t));
        if (need > bal) usd.mint(address(t), need - bal);
        uint256 now_ = t.leaveValue();
        if (now_ > was) ++valueRises;
        else if (now_ < was) ++valueFalls;
    }

    function warp(uint256 secs) external synced {
        // seldom more than one period, so a seat can prove period after period
        vm.warp(block.timestamp + bound(secs, 1 hours, 30 hours));
        vm.roll(block.number + 1);
    }

    /// @dev Now and then, past the stake's wait, so stake that was asked back can be withdrawn.
    function warpPastWait(uint256 rarely) external synced {
        if (rarely % 6 != 0) return;
        vm.warp(block.timestamp + stk.wait() + 1 hours);
        vm.roll(block.number + 1);
    }

    function opCount() external view returns (uint256) {
        return ops.length;
    }

    function opAt(uint256 i) external view returns (address) {
        return ops[i];
    }
}
