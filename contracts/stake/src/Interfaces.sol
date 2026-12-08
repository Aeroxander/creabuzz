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

    /// @notice What one whole Share (1e18) pays if taken out now, in dollar units.
    function leaveValue() external view returns (uint256);

    /// @notice Add outside money to the pot (approve first). It arrives evenly over one time unit.
    function addRevenue(uint256 amount) external;
}

/// @notice Where slashed CREATE goes.
interface ISlashPayout {
    /// @notice Write down a slash whose CREATE has just been sent here. Only the stake contract that made this payout.
    function record(address operator, uint256 amount, address harmed, uint256 owed, address prover)
        external
        returns (uint256 id);
}
