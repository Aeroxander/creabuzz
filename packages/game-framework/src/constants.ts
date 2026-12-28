/** Protocol version carried by every signed object in v0. */
export const PROTOCOL_VERSION = "creaton-game-world/0.1";

/** Domain separation strings. Every signature hashes one of these, a newline and JCS(payload). */
export const DOMAINS = {
  manifest: "creaton-game-world-manifest-v1",
  portal: "creaton-game-world-portal-v1",
  playerConsent: "creaton-game-world-player-consent-v1",
  export: "creaton-game-world-export-v1",
  rotation: "creaton-game-world-rotation-v1",
  operatorBinding: "creaton-game-world-operator-binding-v1",
  offer: "creaton-game-world-offer-v1",
  ruleset: "creaton-game-world-ruleset-v1",
} as const;

/** Result shape used by protocol verifiers. Reasons are stable machine-readable strings. */
export type VerificationResult = { ok: true } | { ok: false; reason: string };

/** Convenience for verifiers. */
export function invalid(reason: string): VerificationResult {
  return { ok: false, reason };
}

/** Convenience for verifiers. */
export const VALID: VerificationResult = { ok: true };
