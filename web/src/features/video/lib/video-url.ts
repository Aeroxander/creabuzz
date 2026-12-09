/**
 * Which video addresses a post may name: only files on this community's own media path, the same rule as pictures.
 * Anything else is never read.
 */

import { serverMediaUrl } from "@/shared/lib/mediaUrl";
import { relayHttpBaseUrl } from "@/shared/lib/relay-url";

/** True when `url` is on this community's own media path. */
export function keepVideoUrl(url: string): boolean {
  try {
    return serverMediaUrl(url, relayHttpBaseUrl()) !== null;
  } catch {
    return false;
  }
}

/** The server to read a video's files from: the origin of an address `keepVideoUrl` allowed. */
export function videoHostOf(url: string): string {
  return new URL(url).origin;
}
