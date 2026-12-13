// What scripts/access-sales-proof.mjs borrows from the web app's own browser-test helpers, bundled for Node so the proof
// does not copy them: the stand-in community server (the one thing the proof does not run for real), its media store, the
// project records, the post tag a video post carries and the example project numbers. Nothing in the money or key path is here.
// The example numbers record is read from a path relative to the app's folder, when this module loads: the proof changes into
// `app/` for the import.
export { numbersV2Content } from "../app/tests/helpers/numbers-v2-fixture.ts";
export { createMockRelay } from "../web/tests/e2e/mock-relay.ts";
export {
  coordOf,
  event,
  install,
  now,
  projectPath,
  projectRecord,
  pubkeyOf,
} from "../web/tests/e2e/helpers/project-world.ts";
export { createMediaStore } from "../web/tests/helpers/media-store.ts";
export {
  chainKeyOf,
  projectIdOf,
} from "../packages/creaton-core/src/launchpad/project-chain.ts";
export { decodeCall } from "../packages/creaton-core/src/pot/abi-codec.ts";
export { ACCESS_SALES_ABI } from "../packages/creaton-core/src/storage/access-sales-abi.generated.ts";
export { storedVideoTag } from "../packages/creaton-core/src/social/post-video.ts";
export { buildLockFile } from "../packages/creaton-core/src/storage/lock-file.ts";
export { VIDEO_LIST_TYPE } from "../packages/creaton-core/src/storage/video-list.ts";
export { finalizeEvent } from "nostr-tools/pure";
