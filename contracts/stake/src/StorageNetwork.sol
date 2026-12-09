// SPDX-License-Identifier: MIT
pragma solidity 0.8.37;

import {IERC20} from "oz5/token/ERC20/IERC20.sol";
import {SafeERC20} from "oz5/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "oz5/utils/ReentrancyGuard.sol";
import {Math} from "oz5/utils/math/Math.sol";
import {CreateStake} from "./CreateStake.sol";
import {IPotTreasury} from "./Interfaces.sol";

/// @title StorageNetwork
/// @notice Creaton's storage network: people pay dollars to have a file kept, operators who staked CREATE keep it and
/// prove it every period, and an operator that stops proving loses stake to the person who paid
/// (`docs/next-version/CREATE-STAKING.md`, section 8). This contract is the network's checker: it makes its own
/// `CreateStake` and is the only one that can slash it.
///
/// In plain words:
///  - A payer opens a deal: a file (its name on a Blossom server, its length of at most `MAX_SIZE` bytes, and the root
///    of a hash tree over its 1,024-byte chunks), how many operators should hold it, for how many periods, and the
///    price per operator per period. The dollars for the whole deal are paid in up front and held here. The deal keeps
///    one root made from the tree's root and the length together, so an operator that builds the same root from the
///    file it fetched knows the deal can be proven.
///  - An operator takes a seat on a deal. Each seat carries a penalty fixed when the deal opened (`penaltyX` times the
///    seat's price for the whole deal). An operator can only take a seat while its live stake, valued at what CREATE
///    pays if taken out now, covers the penalties of every seat it holds and the prover's part on top of each: the
///    network never promises more than the stake behind it. Each seat also sets aside the CREATE its penalty came
///    to when it was taken, and a seat is only taken while live stake is at least what all the operator's seats set
///    aside, this one included. The set-aside is real CREATE: an operator that asks back stake its seats set aside can
///    be evicted at once, while what it asked back is still in its wait and can still be slashed, however much CREATE
///    is worth.
///  - Every period each seat must show one chunk of the file with its path in the hash tree. Which chunk is drawn from a
///    seed fixed at the first call of the period, so it cannot be known before the period starts. A good proof pays the
///    operator that period's price, less `feeBps` that goes to Creaton's pot.
///  - A seat that let a period pass without a proof is missed: anyone can say so. The operator is slashed CREATE worth
///    the penalty (and the prover's part on top), the payer is owed the penalty from it, the caller is the prover, and
///    the seat is free for another operator. One miss ends the seat. A slash never takes more CREATE than the seat set
///    aside, so the CREATE behind an operator's other seats stays behind them. The payer is paid from that slash
///    alone, at what CREATE pays when the slash is paid out: up to the penalty, from what the slash brings less the
///    prover's part. The stake's payout never adds to it, and what a slash leaves over goes to Creaton's pot.
///  - A seat that proves its deal's last period is done: it leaves the seat with that proof, and its stake is free.
///  - An operator that lets its live stake drop below the CREATE its seats needed when it took them (it asked stake
///    back, or a slash left it under the stake's minimum) is evicted from them the same way: leaving does not undo a
///    promise. Whoever evicts is paid the prover's part. A change in what CREATE is worth never evicts anyone, up or
///    down, because what the seats needed is counted in CREATE.
///    A slash that leaves an operator under the stake's minimum takes away all its weight (the rest goes into its
///    wait), so its other seats can be evicted too: keep more than the minimum beyond the largest seat.
///  - Creaton's moderation can put a file on the deny list. Its deals stop for good: no proofs, no pay, no penalties,
///    and what is left of the payment goes back to the payer. Taking the file off the list lets new deals open; it never
///    restarts a stopped one, so nobody is slashed for periods they were not allowed to prove. Anyone can clear a seat
///    on a stopped deal, which frees the stake behind it.
///  - When a deal is over (or denied) anyone closes it: seats that missed their last periods are slashed, the rest are
///    released, and unspent dollars go back to the payer (periods a seat stood empty are never charged).
///
/// What this does not prove:
///  - That an operator serves the file to people who ask for it.
///  - That each seat keeps its own copy, or that the bytes were kept between proofs. A proof shows that the operator
///    could produce one chunk during the period; the chunk and its path are the same whoever shows them. What stands
///    behind a seat is its penalty.
///  - Whoever makes the first call of a period also picks the block its seed comes from, so an operator missing part
///    of a file has some room to wait for a kinder seed unless someone else makes that call first.
///  - That someone evicts in time. An operator that asks back CREATE its seats set aside and is not evicted before the
///    stake's wait is over can withdraw it, and then its seats have less behind them than they set aside.
contract StorageNetwork is ReentrancyGuard {
    using SafeERC20 for IERC20;

    /// @notice Bytes in one chunk of a file (the last chunk may be shorter).
    uint256 public constant CHUNK = 1024;
    /// @notice The longest file a deal may name: 2^40 bytes (1 TiB). Far longer than any file Creaton stores, and short
    /// enough that a length and a chunk index are exact as plain numbers in a client (below 2^53).
    uint64 public constant MAX_SIZE = 1 << 40;
    /// @notice The most seats one deal may have.
    uint16 public constant MAX_REPLICAS = 8;
    /// @notice The most periods one deal may run.
    uint32 public constant MAX_PERIODS = 1040;
    /// @notice The largest part of an operator's pay that may go to Creaton's pot.
    uint16 public constant MAX_FEE_BPS = 3000;
    /// @notice The largest penalty multiple.
    uint16 public constant MAX_PENALTY_X = 20;
    uint256 internal constant BPS = 10_000;
    uint256 internal constant SHARE = 1e18;

    /// @notice Creaton's own pot.
    IPotTreasury public immutable treasury;
    /// @notice The pot's dollar: what deals are paid in.
    IERC20 public immutable dollar;
    /// @notice The network's stake, made by this contract; this contract is its slasher.
    CreateStake public immutable stake;
    /// @notice Who may put a file on the deny list: Creaton's moderation.
    address public immutable moderator;
    /// @notice Seconds in one period.
    uint64 public immutable period;
    /// @notice When period zero began.
    uint64 public immutable genesis;
    /// @notice The part of every operator payment that goes to Creaton's pot, in basis points.
    uint16 public immutable feeBps;
    /// @notice A seat's penalty is this many times the seat's price for the whole deal.
    uint16 public immutable penaltyX;
    /// @notice The prover's part of what a slash brings in, as the stake's payout pays it. A slash is sized so that the
    /// payer still gets the whole penalty after it.
    uint16 public immutable proverBps;

    struct Deal {
        address payer;
        bytes32 file; // the file's name on a Blossom server (its sha256)
        bytes32 root; // the file's length and the root of the hash tree over its chunks, hashed together
        uint64 size; // bytes
        uint64 first; // first period that must be proven
        uint32 periods;
        uint16 replicas;
        uint32 seen; // how many times the file had been taken down when the deal opened
        uint128 price; // dollars per seat per period
        uint128 penalty; // dollars a seat's operator loses on a miss
        uint128 left; // dollars still held for this deal
        bool closed;
    }

    struct Seat {
        address operator;
        uint64 next; // the next period this seat must prove
        uint256 needs; // the CREATE this seat's penalty and the prover's part came to when the seat was taken
    }

    Deal[] internal _deals;
    mapping(uint256 dealId => mapping(uint256 seat => Seat)) internal _seats;
    /// @notice The penalties of every seat an operator holds, in dollars.
    mapping(address operator => uint256) public committed;
    /// @notice The CREATE an operator's seats needed, each at what CREATE paid when that seat was taken. A change in
    /// value never moves it, so live stake below this is the operator's own doing.
    mapping(address operator => uint256) public needed;
    /// @notice The seed each period's chunks are drawn from; zero until the first call of that period.
    mapping(uint64 period => bytes32) public seedOf;
    /// @notice Files Creaton's moderation took down: no new deals while true.
    mapping(bytes32 file => bool) public denied;
    /// @notice How many times a file was taken down. A deal opened before the latest one is stopped for good.
    mapping(bytes32 file => uint32) public takedowns;
    /// @notice Dollars owed to Creaton's pot from operator payments, until `sweepFees` sends them.
    uint256 public feesOwed;
    /// @notice Dollars held for deals that are still open.
    uint256 public held;

    event Opened(
        uint256 indexed dealId,
        address indexed payer,
        bytes32 indexed file,
        bytes32 root,
        uint64 size,
        uint64 first,
        uint32 periods,
        uint16 replicas,
        uint128 price,
        uint128 penalty
    );
    event Seated(uint256 indexed dealId, uint256 seat, address indexed operator, uint64 from);
    event Proven(
        uint256 indexed dealId, uint256 seat, address indexed operator, uint64 period, uint256 paid, uint256 fee
    );
    event Missed(
        uint256 indexed dealId, uint256 seat, address indexed operator, uint64 period, uint256 taken, uint256 claimId
    );
    event Evicted(uint256 indexed dealId, uint256 seat, address indexed operator, uint256 taken, uint256 claimId);
    event Released(uint256 indexed dealId, uint256 seat, address indexed operator);
    event Closed(uint256 indexed dealId, uint256 refunded);
    event Denied(bytes32 indexed file, bool on);
    event Seeded(uint64 indexed period, bytes32 seed);
    event FeesSwept(uint256 amount);

    error BadSetup();
    error BadDeal();
    error NoSuchDeal();
    error DealOver();
    error DealNotOver();
    error FileDenied();
    error NotModerator();
    error NoFreeSeat();
    error AlreadySeated();
    error NotCovered(uint256 stakeValue, uint256 needed);
    error NotEnoughStake(uint256 stake, uint256 needed);
    error NotYourSeat();
    error NotStopped();
    error SeatEmpty();
    error NotDue(uint64 next, uint64 current);
    error BadProof();
    error NothingMissed();
    error NotLeaving();
    error TokenMisbehaved();

    /// @param treasury_ Creaton's own pot.
    /// @param moderator_ Who may deny a file.
    /// @param period_ Seconds per period.
    /// @param feeBps_ The pot's part of operator pay.
    /// @param penaltyX_ Penalty multiple, at least one.
    /// @param wait_ The stake's wait; it must be longer than two periods, so a seat left by unstaking can be evicted
    /// in time.
    /// @param minStake_ The stake's minimum.
    /// @param proverBps_ The prover's part of a slash.
    constructor(
        IPotTreasury treasury_,
        address moderator_,
        uint64 period_,
        uint16 feeBps_,
        uint16 penaltyX_,
        uint64 wait_,
        uint256 minStake_,
        uint16 proverBps_
    ) {
        if (
            address(treasury_) == address(0) || moderator_ == address(0) || period_ == 0 || feeBps_ > MAX_FEE_BPS
                || penaltyX_ == 0 || penaltyX_ > MAX_PENALTY_X || wait_ <= 2 * period_ || proverBps_ >= BPS
        ) revert BadSetup();
        treasury = treasury_;
        dollar = IERC20(treasury_.quote());
        moderator = moderator_;
        period = period_;
        // forge-lint: disable-next-line(unsafe-typecast)
        genesis = uint64(block.timestamp); // a time fits 64 bits
        feeBps = feeBps_;
        penaltyX = penaltyX_;
        proverBps = proverBps_;
        // the payout never tops a penalty up: a payer is paid from the slash of its own seat alone
        stake = new CreateStake(treasury_, address(this), wait_, minStake_, proverBps_, false);
    }

    // ---------------------------------------------------------------- payers

    /// @notice Open a deal and pay for all of it: `replicas` seats for `periods` periods at `price` dollars per seat per
    /// period, starting with the next period. Approve the dollars first.
    /// @param file The file's name on a Blossom server (its sha256).
    /// @param tree The root of the hash tree over the file's chunks (see `rootOf` in the tests and the client library).
    /// @param size The file's length in bytes, from one to `MAX_SIZE`. The deal keeps `rootFor(tree, size)` as its root,
    /// so the length a deal names cannot disagree with the root an operator checks.
    function open(bytes32 file, bytes32 tree, uint64 size, uint16 replicas, uint32 periods, uint128 price)
        external
        nonReentrant
        returns (uint256 dealId)
    {
        if (
            size == 0 || size > MAX_SIZE || tree == bytes32(0) || replicas == 0 || replicas > MAX_REPLICAS
                || periods == 0 || periods > MAX_PERIODS || price == 0
        ) revert BadDeal();
        if (denied[file]) revert FileDenied();
        uint256 perSeat = uint256(price) * periods;
        uint256 total = perSeat * replicas;
        uint256 penalty = perSeat * penaltyX;
        if (total > type(uint128).max || penalty > type(uint128).max) revert BadDeal();
        uint256 before = dollar.balanceOf(address(this));
        dollar.safeTransferFrom(msg.sender, address(this), total);
        if (dollar.balanceOf(address(this)) - before != total) revert TokenMisbehaved();
        held += total;
        dealId = _deals.length;
        uint64 first = periodNow() + 1;
        bytes32 root = rootFor(tree, size);
        _deals.push(
            Deal({
                payer: msg.sender,
                file: file,
                root: root,
                size: size,
                first: first,
                periods: periods,
                replicas: replicas,
                seen: takedowns[file],
                price: price,
                // both were checked against the largest 128-bit number above
                // forge-lint: disable-next-line(unsafe-typecast)
                penalty: uint128(penalty),
                // forge-lint: disable-next-line(unsafe-typecast)
                left: uint128(total),
                closed: false
            })
        );
        // forge-lint: disable-next-line(unsafe-typecast)
        emit Opened(dealId, msg.sender, file, root, size, first, periods, replicas, price, uint128(penalty));
    }

    /// @notice Close a deal that is over or whose file was denied: seats that never missed are released, a seat that
    /// missed its last periods is slashed first, and the unspent dollars go back to the payer. Anyone.
    function close(uint256 dealId) external nonReentrant returns (uint256 refunded) {
        Deal storage d = _deal(dealId);
        if (d.closed) revert DealOver();
        bool off = _stopped(d);
        uint64 last = _last(d);
        if (!off && periodNow() <= last) revert DealNotOver();
        for (uint256 i; i < d.replicas; ++i) {
            Seat storage s = _seats[dealId][i];
            address op = s.operator;
            if (op == address(0)) continue;
            if (!off && s.next <= last) {
                _punish(dealId, i, d, s, false);
            } else {
                _vacate(d, s);
                emit Released(dealId, i, op);
            }
        }
        d.closed = true;
        refunded = d.left;
        d.left = 0;
        held -= refunded;
        if (refunded != 0) dollar.safeTransfer(d.payer, refunded);
        emit Closed(dealId, refunded);
    }

    // ---------------------------------------------------------------- operators

    /// @notice Take a free seat on a deal. The caller's live stake, at what CREATE pays if taken out now, must cover
    /// the penalties of every seat it holds, this one included, and the prover's part on top of each; and it must be
    /// at least the CREATE its seats set aside when they were taken, this one included. The seat must
    /// prove from the next period on. Fetch the file first and build its root, length included (`rootFor`, and
    /// `fileRoot` in the client library): a seat on a deal whose root is not the file's cannot be proven.
    function accept(uint256 dealId) external nonReentrant returns (uint256 seat) {
        Deal storage d = _deal(dealId);
        if (d.closed) revert DealOver();
        if (_stopped(d)) revert FileDenied();
        uint64 from = periodNow() + 1;
        if (from < d.first) from = d.first;
        if (from > _last(d)) revert DealOver();
        seat = type(uint256).max;
        for (uint256 i; i < d.replicas; ++i) {
            address op = _seats[dealId][i].operator;
            if (op == msg.sender) revert AlreadySeated();
            if (op == address(0) && seat == type(uint256).max) seat = i;
        }
        if (seat == type(uint256).max) revert NoFreeSeat();
        uint256 promised = committed[msg.sender] + d.penalty;
        uint256 cover = _cover(promised);
        uint256 each = treasury.leaveValue();
        uint256 weight = stake.weightOf(msg.sender);
        uint256 value = weight * each / SHARE;
        if (value < cover) revert NotCovered(value, cover);
        // what this seat's penalty and the prover's part come to in CREATE now; it stays this much whatever CREATE does
        uint256 needs = Math.mulDiv(_cover(d.penalty), SHARE, each, Math.Rounding.Ceil);
        uint256 inCreate = needed[msg.sender] + needs;
        if (weight < inCreate) revert NotEnoughStake(weight, inCreate);
        committed[msg.sender] = promised;
        needed[msg.sender] = inCreate;
        _seats[dealId][seat] = Seat({operator: msg.sender, next: from, needs: needs});
        emit Seated(dealId, seat, msg.sender, from);
    }

    /// @notice Prove this period for a seat: show the chunk this period drew, with its path in the file's hash tree.
    /// Pays the seat's operator this period's price, less the pot's part. Only the seat's operator, once per period.
    /// The proof of the deal's last period also leaves the seat: nothing is left to prove, and its stake is free.
    /// @param chunk The chunk's bytes, exactly as in the file.
    /// @param path The sibling hashes from the chunk up to the root.
    function prove(uint256 dealId, uint256 seat, bytes calldata chunk, bytes32[] calldata path)
        external
        nonReentrant
        returns (uint256 paid)
    {
        Deal storage d = _deal(dealId);
        if (d.closed) revert DealOver();
        if (_stopped(d)) revert FileDenied();
        Seat storage s = _seats[dealId][seat];
        if (s.operator != msg.sender) revert NotYourSeat();
        uint64 current = periodNow();
        if (s.next != current || current > _last(d)) revert NotDue(s.next, current);
        uint256 index = _draw(_seed(current), dealId, msg.sender, _chunks(d.size));
        if (!_holds(d, index, chunk, path)) revert BadProof();
        bool done = current == _last(d);
        if (done) _vacate(d, s);
        else s.next = current + 1;
        uint256 fee = uint256(d.price) * feeBps / BPS;
        paid = d.price - fee;
        d.left -= d.price;
        held -= d.price;
        feesOwed += fee;
        dollar.safeTransfer(msg.sender, paid);
        emit Proven(dealId, seat, msg.sender, current, paid, fee);
        if (done) emit Released(dealId, seat, msg.sender);
    }

    /// @notice Clear a seat on a deal that was stopped because its file was taken down, to free the stake behind it
    /// without waiting for the deal to be closed. Nothing is taken. Anyone: the seat's promise is void.
    function release(uint256 dealId, uint256 seat) external nonReentrant {
        Deal storage d = _deal(dealId);
        if (!_stopped(d)) revert NotStopped();
        Seat storage s = _seats[dealId][seat];
        address op = s.operator;
        if (op == address(0)) revert SeatEmpty();
        _vacate(d, s);
        emit Released(dealId, seat, op);
    }

    // ---------------------------------------------------------------- anyone

    /// @notice Say that a seat let a period pass without a proof. The seat's operator is slashed CREATE worth the
    /// seat's penalty and the prover's part at what CREATE pays now, but never more than the seat set aside; the payer
    /// is owed the penalty, the caller is the prover, and the seat is free again. Anyone, once the missed period is
    /// over.
    function miss(uint256 dealId, uint256 seat) external nonReentrant returns (uint256 taken, uint256 claimId) {
        Deal storage d = _deal(dealId);
        if (d.closed) revert DealOver();
        if (_stopped(d)) revert FileDenied();
        Seat storage s = _seats[dealId][seat];
        if (s.operator == address(0)) revert NothingMissed();
        uint64 current = periodNow();
        if (s.next >= current || s.next > _last(d)) revert NothingMissed();
        (taken, claimId) = _punish(dealId, seat, d, s, false);
    }

    /// @notice Evict an operator from a seat when its live stake is below the CREATE its seats set aside when it took
    /// them (`needed`), because it asked stake back or a slash left it under the stake's minimum. Slashed like a miss,
    /// and the slash still reaches stake that is in its wait. Anyone. What CREATE is worth plays no part: an operator
    /// whose CREATE only lost value cannot be evicted (it just cannot take new seats), and one whose CREATE rose cannot
    /// ask back what its seats set aside without being evictable. Seats on stopped deals still count until they are
    /// cleared (`release`, anyone), so clear them before asking stake back.
    function evict(uint256 dealId, uint256 seat) external nonReentrant returns (uint256 taken, uint256 claimId) {
        Deal storage d = _deal(dealId);
        if (d.closed) revert DealOver();
        if (_stopped(d)) revert FileDenied();
        Seat storage s = _seats[dealId][seat];
        address op = s.operator;
        if (op == address(0)) revert NothingMissed();
        if (stake.weightOf(op) >= needed[op]) revert NotLeaving();
        (taken, claimId) = _punish(dealId, seat, d, s, true);
    }

    /// @notice Fix this period's seed now, so nobody can pick a later block for it. Anyone.
    function poke() external returns (bytes32) {
        return _seed(periodNow());
    }

    /// @notice Send the pot's part of operator pay to Creaton's pot. Anyone. The pot refuses less than one dollar.
    function sweepFees() external nonReentrant returns (uint256 amount) {
        amount = feesOwed;
        feesOwed = 0;
        dollar.forceApprove(address(treasury), amount);
        treasury.addRevenue(amount);
        emit FeesSwept(amount);
    }

    // ---------------------------------------------------------------- moderation

    /// @notice Put a file on the deny list, or take it off. Only Creaton's moderation. A denied file's deals stop for
    /// good and can be closed at once; taking a file off the list only lets new deals open.
    function setDenied(bytes32 file, bool on) external {
        if (msg.sender != moderator) revert NotModerator();
        if (on && !denied[file]) takedowns[file] += 1;
        denied[file] = on;
        emit Denied(file, on);
    }

    // ---------------------------------------------------------------- views

    /// @notice The period it is now.
    function periodNow() public view returns (uint64) {
        // forge-lint: disable-next-line(unsafe-typecast)
        return uint64((block.timestamp - genesis) / period); // a count of periods since a time fits 64 bits
    }

    /// @notice What an operator's live stake is worth in dollars if taken out now.
    function stakeValue(address operator) public view returns (uint256) {
        return stake.weightOf(operator) * treasury.leaveValue() / SHARE;
    }

    /// @notice The root a deal keeps for a file: the file's length and the root of the hash tree over its chunks, hashed
    /// together as keccak256(0x02, length as 8 bytes, tree root). An operator builds this from the file it fetched and
    /// compares it with the deal's.
    function rootFor(bytes32 tree, uint64 size) public pure returns (bytes32) {
        return keccak256(abi.encodePacked(bytes1(0x02), size, tree));
    }

    /// @notice Whether a deal was stopped because its file was taken down after it opened.
    function stopped(uint256 dealId) external view returns (bool) {
        return _stopped(_deal(dealId));
    }

    /// @notice The stake, in dollars, it takes to hold seats with these penalties: the penalties and the prover's part.
    function coverFor(uint256 penalties) external view returns (uint256) {
        return _cover(penalties);
    }

    /// @notice How many deals were ever opened.
    function dealCount() external view returns (uint256) {
        return _deals.length;
    }

    function dealOf(uint256 dealId) external view returns (Deal memory) {
        return _deal(dealId);
    }

    function seatOf(uint256 dealId, uint256 seat) external view returns (Seat memory) {
        return _seats[dealId][seat];
    }

    /// @notice The chunk a seat's operator must show this period, once the period has a seed.
    /// @return ready False until the period's seed is fixed (`poke`), or when the seat is not due this period.
    function challengeOf(uint256 dealId, uint256 seat)
        external
        view
        returns (bool ready, uint64 current, uint256 index)
    {
        Deal storage d = _deal(dealId);
        Seat storage s = _seats[dealId][seat];
        current = periodNow();
        bytes32 seed = seedOf[current];
        if (
            seed == bytes32(0) || s.operator == address(0) || s.next != current || current > _last(d) || d.closed
                || _stopped(d)
        ) {
            return (false, current, 0);
        }
        return (true, current, _draw(seed, dealId, s.operator, _chunks(d.size)));
    }

    // ---------------------------------------------------------------- internals

    function _deal(uint256 dealId) internal view returns (Deal storage) {
        if (dealId >= _deals.length) revert NoSuchDeal();
        return _deals[dealId];
    }

    function _stopped(Deal storage d) internal view returns (bool) {
        return takedowns[d.file] != d.seen;
    }

    function _cover(uint256 penalties) internal view returns (uint256) {
        // the prover is paid `proverBps` of what a slash brings in, so a slash of p / (1 - prover's part) pays p in full
        return Math.mulDiv(penalties, BPS, BPS - proverBps, Math.Rounding.Ceil);
    }

    function _last(Deal storage d) internal view returns (uint64) {
        return d.first + d.periods - 1;
    }

    function _chunks(uint64 size) internal pure returns (uint256) {
        return (uint256(size) + CHUNK - 1) / CHUNK;
    }

    function _seed(uint64 p) internal returns (bytes32 seed) {
        seed = seedOf[p];
        if (seed == bytes32(0)) {
            seed = keccak256(abi.encode(blockhash(block.number - 1), block.prevrandao, p, address(this)));
            seedOf[p] = seed;
            emit Seeded(p, seed);
        }
    }

    function _draw(bytes32 seed, uint256 dealId, address operator, uint256 chunks) internal pure returns (uint256) {
        return uint256(keccak256(abi.encode(seed, dealId, operator))) % chunks;
    }

    /// @dev Whether `chunk` is chunk `index` of the deal's file. A leaf is the hash of a zero byte and the chunk; a node is
    /// the hash of a one byte and its two children; the tree is as deep as its chunk count needs and padded with zeros;
    /// the deal's root is the tree's root hashed with the file's length (`rootFor`).
    function _holds(Deal storage d, uint256 index, bytes calldata chunk, bytes32[] calldata path)
        internal
        view
        returns (bool)
    {
        uint256 chunks = _chunks(d.size);
        uint256 want = index + 1 == chunks ? uint256(d.size) - index * CHUNK : CHUNK;
        if (chunk.length != want) return false;
        uint256 depth = chunks <= 1 ? 0 : Math.log2(chunks - 1) + 1;
        if (path.length != depth) return false;
        bytes32 node = keccak256(abi.encodePacked(bytes1(0x00), chunk));
        for (uint256 i; i < depth; ++i) {
            node = (index >> i) & 1 == 0
                ? keccak256(abi.encodePacked(bytes1(0x01), node, path[i]))
                : keccak256(abi.encodePacked(bytes1(0x01), path[i], node));
        }
        return rootFor(node, d.size) == d.root;
    }

    function _vacate(Deal storage d, Seat storage s) internal {
        address op = s.operator;
        committed[op] -= d.penalty;
        needed[op] -= s.needs;
        s.needs = 0;
        s.operator = address(0);
        s.next = 0;
    }

    /// @dev Slash a seat's operator for its penalty (and the prover's part on top), owed to the payer, and free the seat.
    /// The slash is never more than the CREATE the seat set aside when it was taken, or than the operator still has.
    /// The payer is owed the whole penalty whatever the slash comes to; the stake's payout pays it from this slash's
    /// own take-out less the prover's part (it was made not to top up), so a penalty never draws on dollars from other
    /// slashes, whenever it is paid out: an operator cannot pay itself out of them when CREATE loses value.
    function _punish(uint256 dealId, uint256 seat, Deal storage d, Seat storage s, bool evicted)
        internal
        returns (uint256 taken, uint256 claimId)
    {
        address op = s.operator;
        uint64 missed = s.next;
        uint256 own = s.needs;
        _vacate(d, s);
        uint256 each = treasury.leaveValue();
        // a seat answers with the CREATE it set aside and no more, so a slash never takes what the operator's other
        // seats set aside (an operator could otherwise empty them through a seat on a deal of its own)
        uint256 reach = stake.slashableOf(op);
        if (reach > own) reach = own;
        // with nothing behind a Share, everything this seat can reach is taken
        uint256 amount = each == 0 ? reach : Math.mulDiv(_cover(d.penalty), SHARE, each, Math.Rounding.Ceil);
        if (amount > reach) amount = reach;
        // the payer is owed the whole penalty: what the slash pays is settled at the pay-out, at what CREATE pays then
        (taken, claimId) = stake.slash(op, amount, d.payer, d.penalty, msg.sender);
        if (evicted) emit Evicted(dealId, seat, op, taken, claimId);
        else emit Missed(dealId, seat, op, missed, taken, claimId);
    }
}
