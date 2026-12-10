// A fixed, public seed: test data, never a key for anything. The Foundry registry test uses the same one
// (contracts/pq/test/Registry.t.sol), so the expanded key made here and the one the registry derives on chain are
// compared byte for byte.
export const SEED = Uint8Array.from({ length: 32 }, (_, i) => i + 1);
