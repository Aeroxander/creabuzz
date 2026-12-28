export {
  CLAIM_ROLE_RANK,
  DEFAULT_CLAIM_PERMISSIONS,
  type BoundsValidationResult,
  type ClaimAction,
  type ClaimAtPointOptions,
  type ClaimBounds,
  type ClaimFailure,
  type ClaimMutationResult,
  type ClaimMutationSuccess,
  type ClaimPoint,
  type ClaimPolicy,
  type ClaimRecord,
  type ClaimRole,
  type ClaimStore,
  type CreateClaimInput,
  type LeaveClaimResult,
  type LeaveClaimSuccess,
  type ReclaimInactiveSuccess,
} from "./types.js";
export { canPerform, effectiveRole } from "./policy.js";
export {
  claimAtPoint,
  findOverlappingClaim,
  rectanglesOverlap,
  validateClaimBounds,
} from "./geometry.js";
export {
  assignRole,
  claimsForPlayer,
  createClaim,
  findInactiveClaims,
  leaveClaim,
  reclaimInactive,
  removeMember,
  touchClaim,
  transferClaim,
} from "./claims.js";
