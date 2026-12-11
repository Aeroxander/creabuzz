// What the pages of scripts/seal-unlock-proof.mjs import: the creator's sealing, the viewer's desk, and the existing
// private-video code that builds a sealed video and opens it. Bundled with the repository's bundler, not hand-served.
export { keySigner } from "../packages/creaton-core/src/storage/seal-request.ts";
export {
  sealPeriodKey,
  verifyServiceInfo,
} from "../packages/creaton-core/src/storage/seal-ibe.ts";
export { SealDesk } from "../packages/creaton-core/src/storage/seal-unlock.ts";
export {
  bytesFromHex,
  fromBase64,
  toBase64,
  toHex,
} from "../packages/creaton-core/src/storage/seal-math.ts";
export {
  openVideoKey,
  unsealerFor,
} from "../packages/creaton-core/src/storage/video-unseal.ts";
export {
  pair,
  segmentsOf,
} from "../packages/creaton-core/src/storage/video-seal-testing.mjs";
