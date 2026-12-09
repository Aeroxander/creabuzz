/**
 * The app's one server-picture cache, wired to the reader's signer.
 *
 * Signing never creates an identity: `signAsUser` would mint a key for a
 * signed-out visitor, so a read is only signed when there already is someone
 * (a stored key, a passkey, or a signer extension), and never while the
 * passkey is locked. Such a reader sees the picture's fallback instead.
 */

import { existingUserPubkey, signAsUser } from "@/shared/lib/identity";
import {
  getUserSigningBlockedReason,
  hasNip07Provider,
} from "@/shared/lib/nostr-signer";
import {
  createMediaTokenSource,
  createServerMediaCache,
  type MediaSignerState,
  type MediaTokenSource,
  type ServerMediaCache,
} from "@/shared/lib/server-media";
import { timedFetchStreamed } from "@/shared/lib/timed-fetch";

function signerState(): MediaSignerState {
  if (getUserSigningBlockedReason()) return { blocked: "locked" };
  const pubkey = existingUserPubkey();
  if (pubkey) return { key: pubkey };
  if (hasNip07Provider()) return { key: "extension" };
  return { blocked: "signed-out" };
}

let tokens: MediaTokenSource | null = null;
let cache: ServerMediaCache | null = null;

/**
 * The page's one source of signed read headers, shared by the picture cache and the video player, so a page signs one
 * token per server at a time whichever of them asks.
 */
export function serverMediaTokens(): MediaTokenSource {
  tokens ??= createMediaTokenSource({ sign: signAsUser, signerState });
  return tokens;
}

/**
 * Sign-out, switching identity and switching community all reload the page,
 * so one cache per page load never mixes readers or servers.
 */
export function serverMediaCache(): ServerMediaCache {
  cache ??= createServerMediaCache({
    tokens: serverMediaTokens(),
    // A picture whose server never answers, or stalls part way through, ends like any other failed read instead of
    // loading forever: the 30 s deadline covers the picture's bytes as well as the headers.
    fetch: (url, init) =>
      timedFetchStreamed(url, { ...init, timeoutMs: 30_000 }),
    createObjectURL: (blob) => URL.createObjectURL(blob),
    revokeObjectURL: (url) => URL.revokeObjectURL(url),
  });
  return cache;
}
