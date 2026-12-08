// SPDX-License-Identifier: MIT
pragma solidity 0.8.37;

/// @notice The part of a pot Treasury (`contracts/pot/src/Treasury.sol`) the stake contracts use.
interface IPotTreasury {
    /// @notice The pot's backer Shares: for Creaton's own pot, CREATE.
    function shares() external view returns (address);

    /// @notice The pot's dollar.
    function quote() external view returns (address);

    /// @notice Burn `n` of the caller's own Shares for their slice of the pot, paid to `to`.
    function leave(uint256 n, uint256 minCash, address to) external returns (uint256 cash);
}

/// @notice Where slashed CREATE goes.
interface ISlashPayout {
    /// @notice Write down a slash whose CREATE has just been sent here. Only the stake contract that made this payout.
    function record(address operator, uint256 amount, address harmed, uint256 owed, address prover)
        external
        returns (uint256 id);
}
