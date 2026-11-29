/**
 * Two checks on attachment data that arrives from a reporter or from the server. In the web app this dashboard runs on
 * the same address as the passkey, so what a hostile attachment could do there matters more than on its own page.
 */

/** A blob hash is 64 lowercase hex digits; anything else would change the path that was signed (`x?y=1`, `../..`). */
export function isBlobHash(value: string): boolean {
  return /^[0-9a-f]{64}$/.test(value);
}

const RASTER_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/avif",
]);

/** Only passive raster images open on their own; SVG and everything else is download-only, never a document. */
export function isRasterImageType(type: string | undefined): boolean {
  return type !== undefined && RASTER_TYPES.has(type.toLowerCase());
}
