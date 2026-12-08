// SPDX-License-Identifier: MIT
pragma solidity 0.8.37;

import {NetworkBase} from "./helpers/NetworkBase.sol";
import {ChunkTree} from "./helpers/ChunkTree.sol";
import {StorageNetwork} from "../src/StorageNetwork.sol";

/// @notice Random files and random deals through the two places that can go wrong quietly: the hash tree over a file's
/// chunks, and the split of a deal's dollars between operators, the pot and the payer.
contract StorageNetworkFuzzTest is NetworkBase {
    function setUp() public override {
        super.setUp();
        _stake(op1, 20_000e18);
        _stake(op2, 20_000e18);
    }

    /// @notice Whatever the file's length and whichever chunk a period draws, the chunk and its path prove.
    function testFuzz_anyChunkOfAnyFileProves(uint256 size, uint256 salt) public {
        size = bound(size, 1, 9 * 1024 + 5);
        bytes memory file = ChunkTree.fileOf(size, salt);
        uint256 id = _open(file, 1, 4, 10e6);
        _accept(op1, id);
        for (uint64 p = 1; p <= 4; ++p) {
            _toPeriod(p);
            assertEq(_prove(op1, id, 0, file), 9e6);
        }
        assertEq(net.dealOf(id).left, 0);
        _assertNetworkConserved();
    }

    /// @notice One changed bit, a chunk of another length, another chunk of the same file, or a path of another length:
    /// none of them proves.
    function testFuzz_nothingButTheDrawnChunkProves(uint256 size, uint256 salt, uint256 at, uint8 how) public {
        size = bound(size, 1, 9 * 1024 + 5);
        bytes memory file = ChunkTree.fileOf(size, salt);
        uint256 id = _open(file, 1, 2, 10e6);
        _accept(op1, id);
        _toPeriod(1);
        net.poke();
        (,, uint256 index) = net.challengeOf(id, 0);
        bytes memory chunk = ChunkTree.chunkOf(file, index);
        bytes32[] memory path = ChunkTree.pathOf(file, index);
        how = how % 4;
        if (how == 0) {
            at = at % chunk.length;
            chunk[at] = bytes1(uint8(chunk[at]) ^ uint8(1 << (salt % 8)));
        } else if (how == 1) {
            chunk = abi.encodePacked(chunk, bytes1(0));
        } else if (how == 2) {
            uint256 other = (index + 1 + at % ChunkTree.chunks(file)) % ChunkTree.chunks(file);
            vm.assume(other != index);
            chunk = ChunkTree.chunkOf(file, other);
            path = ChunkTree.pathOf(file, other);
        } else {
            bytes32[] memory more = new bytes32[](path.length + 1);
            for (uint256 i; i < path.length; ++i) {
                more[i] = path[i];
            }
            path = more;
        }
        vm.prank(op1);
        vm.expectRevert(StorageNetwork.BadProof.selector);
        net.prove(id, 0, chunk, path);
    }

    /// @notice Two seats that each prove some periods and then stop: every dollar of the deal ends with an operator, the
    /// pot or back with the payer, and each operator that stopped early lost its penalty and nothing more.
    function testFuzz_aDealsDollarsAddUp(uint256 periods, uint256 price, uint256 stop1, uint256 stop2) public {
        periods = bound(periods, 1, 12);
        price = bound(price, 1e6, 100e6);
        stop1 = bound(stop1, 0, periods); // how many periods op1 proves before it stops
        stop2 = bound(stop2, 0, periods);
        bytes memory file = ChunkTree.fileOf(2500, 7);
        // forge-lint: disable-next-line(unsafe-typecast)
        uint256 id = _open(file, 2, uint32(periods), uint128(price));
        _accept(op1, id);
        _accept(op2, id);
        uint256 paid;
        for (uint64 p = 1; p <= periods; ++p) {
            _toPeriod(p);
            if (p <= stop1) paid += _prove(op1, id, 0, file);
            if (p <= stop2) paid += _prove(op2, id, 1, file);
        }
        // forge-lint: disable-next-line(unsafe-typecast)
        _toPeriod(uint64(periods) + 1);
        uint256 refunded = net.close(id);

        uint256 proofs = stop1 + stop2;
        uint256 fee = price * FEE_BPS / 10_000;
        assertEq(paid, proofs * (price - fee));
        assertEq(net.feesOwed(), proofs * fee);
        assertEq(refunded, price * (2 * periods - proofs));
        assertEq(usd.balanceOf(payer), refunded);
        assertEq(net.held(), 0);
        _assertNetworkConserved();

        uint256 slash = net.coverFor(price * periods * PENALTY_X) * 1e12; // CREATE, at one dollar a Share
        assertEq(stk.slashableOf(op1), stop1 == periods ? 20_000e18 : 20_000e18 - slash);
        assertEq(stk.slashableOf(op2), stop2 == periods ? 20_000e18 : 20_000e18 - slash);
        assertEq(net.committed(op1), 0);
        assertEq(net.committed(op2), 0);
    }
}
