import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";

/** SHA-256 of a file's bytes as lowercase hex. Done in the browser: the file never leaves it. Not crypto.subtle,
 * which a browser offers only on https. */
export async function sha256Hex(file: Blob): Promise<string> {
  return bytesToHex(sha256(new Uint8Array(await file.arrayBuffer())));
}
