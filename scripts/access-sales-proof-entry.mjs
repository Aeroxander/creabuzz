// What the creator's page of scripts/access-sales-proof.mjs imports: the pieces that seal a post for sale to the key servers
// and build a sealed video from real encoded pictures (the web app has no screen for this yet, so the proof makes the post the
// way the future publish step will: with the shared code, in a browser). Bundled with the repository's bundler.
export {
  sealItemKey,
  sealPeriodKey,
  verifyServiceInfo,
} from "../packages/creaton-core/src/storage/seal-ibe.ts";
export {
  bytesFromHex,
  toBase64,
} from "../packages/creaton-core/src/storage/seal-math.ts";
export { joinPieces } from "../packages/creaton-core/src/storage/file-pieces.ts";
export { buildSealedVideo } from "../packages/creaton-core/src/storage/video-build-sealed.ts";
export {
  SegmentClock,
  segmentTicks,
} from "../packages/creaton-core/src/storage/video-build.ts";
