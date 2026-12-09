/** Bytes as the browser's file and encoder interfaces want them. */

/** Bytes an encoder gave for its setup, copied out of whatever buffer it used. */
export function setupBytes(
  description: AllowSharedBufferSource | undefined,
): Uint8Array | undefined {
  if (!description) return undefined;
  return ArrayBuffer.isView(description)
    ? new Uint8Array(
        description.buffer,
        description.byteOffset,
        description.byteLength,
      ).slice()
    : new Uint8Array(description).slice();
}

/** A Blob holding `bytes`. The bytes written here always sit on a plain ArrayBuffer. */
export function blobOf(bytes: Uint8Array): Blob {
  return new Blob([bytes as Uint8Array<ArrayBuffer>]);
}
