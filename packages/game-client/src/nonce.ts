/**
 * Browser-safe random nonce for single-use session proofs and portal consents.
 * Uses Web Crypto (`crypto.getRandomValues`), never a Node module.
 */
export function randomNonce(bytes = 16): string {
  const cryptoApi = globalThis.crypto;
  if (!cryptoApi || typeof cryptoApi.getRandomValues !== "function") {
    throw new Error("game-client: Web Crypto getRandomValues is unavailable");
  }
  const data = new Uint8Array(bytes);
  cryptoApi.getRandomValues(data);
  return Array.from(data, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
