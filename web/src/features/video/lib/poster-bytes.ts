/**
 * The poster as the server takes it. The browser's own JPEG encoder writes a colour profile into the picture, and the
 * server refuses a picture that carries any hidden detail (a colour profile included), so a poster sent as the browser
 * made it is refused and the whole video fails to upload. Every poster goes through here: it is rebuilt from only the parts
 * that draw the picture (`scrubPicture`) before its bytes are named and sent.
 *
 * Alias-free on purpose: `poster-bytes.test.mjs` drives it under `node --test`.
 */
import { scrubPicture } from "@creaton/core/social/picture-bytes.ts";

/** The poster's type: the only one the video's list and the page's encoder use. */
const POSTER_MIME = "image/jpeg";

/**
 * `poster` with no hidden detail in it, as a new JPEG blob; null when it cannot be made clean (a video with no poster is
 * better than a video the server refuses).
 */
export async function cleanPoster(poster: Blob): Promise<Blob | null> {
  try {
    const clean = scrubPicture(
      new Uint8Array(await poster.arrayBuffer()),
      POSTER_MIME,
    );
    return new Blob([clean as BlobPart], { type: POSTER_MIME });
  } catch {
    return null;
  }
}
