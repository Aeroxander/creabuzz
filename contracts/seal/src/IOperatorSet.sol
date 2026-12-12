// SPDX-License-Identifier: MIT
pragma solidity 0.8.37;

/// @title IOperatorSet
/// @notice The list of renewal operators `AccessSales` asks (docs/next-version/OPERATOR-RENEWALS.md, section 3). A renewal
/// operator is an address that pulls subscription renewals for the platform's slice of the fee. `AccessSales` knows nothing
/// about how the list is kept: not its length, not its weights, not who may change it. It asks two questions, each through
/// one `staticcall` with a gas cap and a 32-byte answer, and treats anything else (a revert, no code, too little or too
/// much data, a stranger's word) as "nobody", so a broken set can cost an operator its fee but can never stop a renewal.
interface IOperatorSet {
    /// @notice Whether `who` is on the list now. Must not revert.
    /// @param who The address asked about.
    /// @return Whether `who` is an operator.
    function isOperator(address who) external view returns (bool);

    /// @notice The operator for `seed`, or zero when the list is empty. Must not revert and must cost under 100,000 gas.
    /// Over any `totalWeight` consecutive seeds each operator is returned exactly as often as its weight.
    /// @param seed The number the sales contract derives from the plan, the subscriber and how often it was renewed.
    /// @return The operator that goes first, or zero.
    function pick(uint256 seed) external view returns (address);
}
