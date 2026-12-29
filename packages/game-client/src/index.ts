/**
 * @creaton/game-client — browser-safe persistent-world client SDK.
 *
 * It owns verified `/worlds` and `/directory` discovery, single-use session
 * proofs and portal consent over a caller-supplied Nostr signer, a Colyseus
 * `WorldConnection` for join/commands/events, and the portal travel flow.
 * Gameplay, HUD and genre state interpretation stay in the calling app.
 */
export * from "./auth.js";
export * from "./connection.js";
export * from "./http.js";
export * from "./manifest.js";
export * from "./nonce.js";
export * from "./travel.js";
