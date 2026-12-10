// Sealing and opening one segment of a private video.
//
// A segment is `moof` then `mdat` (video-mux.ts). Only the bytes INSIDE the `mdat` box are scrambled, with a cipher
// that keeps the length the same (AES-256 in counter mode). The `moof` and everything before it stay readable, so the
// server's pack check, which wants a pack of `ftyp`, `moov`, then `moof` + `mdat` pairs, passes a sealed pack as it
// passes a public one. The cost, said plainly in STORAGE-PRIVATE-AND-PAY.md section 6: the size of every frame stays
// public.
//
// The 16-byte counter block is fixed by rule and never stored: 4 bytes for the track's slot, 4 bytes for the segment's
// number, then an 8-byte block counter that starts at 0 on the first byte of the `mdat` payload. Two segments under
// one key therefore never share a counter value, as long as no (slot, number) pair is sealed twice under one key and a
// key is never reused for another encode (`Sealing` in video-sealing.ts enforces both).
//
// The segment number is the one the `moof` itself carries (its `mfhd` box), counted from 1: `segmentOf` writes it.
// Sealing and opening both check that the segment's own number is the number asked for, so a segment served in the
// wrong place (replayed, or swapped with another) is refused here even if everything else lined up; the player's hash
// check refuses it earlier, before anything is opened.
//
// Counter mode gives no error for a wrong key: it opens to noise. Whether the key is the right one is decided by the
// wrapped video key's own tag (video-access.ts), before any segment is opened.

import { MAX_SEGMENT_BYTES } from "./video-list.ts";
import { KEY_BYTES, owned, readU32, u32Bytes } from "./seal-lock.ts";

/** Why a segment was not sealed or opened. */
export type SealFailure =
  /** The bytes are not a `moof` followed by a `mdat`, or are larger than any segment. */
  | "not-a-segment"
  /** The segment carries another number than the one asked for. */
  | "wrong-segment"
  /** The track is not one the video's list knows. */
  | "unknown-track"
  /** The segment is scrambled and there is no key: only the free opening segments can be read without one. */
  | "past-preview";

export class SealError extends Error {
  readonly failure: SealFailure;
  constructor(failure: SealFailure) {
    super(
      failure === "not-a-segment"
        ? "These bytes are not a piece of video."
        : failure === "wrong-segment"
          ? "This piece of video is not the one that belongs here."
          : failure === "past-preview"
            ? "This part of the video needs a key."
            : "This track is not part of the video.",
    );
    this.name = "SealError";
    this.failure = failure;
  }
}

/** Bytes of one cipher block. */
const BLOCK = 16;
/** The size of a box's header: four bytes of length, four of name. */
const BOX_HEADER = 8;
/** `mfhd` is a header, four bytes of version and flags, and four of number. */
const MFHD_BYTES = BOX_HEADER + 4 + 4;

function nameAt(data: Uint8Array, at: number): string {
  return String.fromCharCode(
    data[at],
    data[at + 1],
    data[at + 2],
    data[at + 3],
  );
}

/**
 * Where the scrambled bytes of a segment start (just past the `mdat` header), after checking that it is a `moof` that
 * opens with an `mfhd` carrying `number`, then a `mdat` that runs to the segment's end. Throws `SealError`.
 */
function payloadStart(segment: Uint8Array, number: number): number {
  if (segment.length > MAX_SEGMENT_BYTES) throw new SealError("not-a-segment");
  const least = BOX_HEADER + MFHD_BYTES + BOX_HEADER + 1;
  if (segment.length < least) throw new SealError("not-a-segment");
  if (nameAt(segment, 4) !== "moof") throw new SealError("not-a-segment");
  const moofBytes = readU32(segment, 0);
  if (
    moofBytes < BOX_HEADER + MFHD_BYTES ||
    moofBytes > segment.length - BOX_HEADER - 1
  ) {
    throw new SealError("not-a-segment");
  }
  const mfhd = BOX_HEADER;
  if (
    readU32(segment, mfhd) !== MFHD_BYTES ||
    nameAt(segment, mfhd + 4) !== "mfhd"
  ) {
    throw new SealError("not-a-segment");
  }
  if (readU32(segment, mfhd + BOX_HEADER + 4) !== number) {
    throw new SealError("wrong-segment");
  }
  if (
    nameAt(segment, moofBytes + 4) !== "mdat" ||
    readU32(segment, moofBytes) !== segment.length - moofBytes
  ) {
    throw new SealError("not-a-segment");
  }
  return moofBytes + BOX_HEADER;
}

/** The counter block of a segment's first cipher block: its slot, its number, and a block count of zero. */
export function counterBlock(slot: number, number: number): Uint8Array {
  const block = new Uint8Array(BLOCK);
  block.set(u32Bytes(slot), 0);
  block.set(u32Bytes(number), 4);
  return block;
}

function checkPlace(slot: number, number: number): void {
  if (!Number.isSafeInteger(slot) || slot < 0 || slot > 0xffffffff) {
    throw new Error("a track's slot is a whole number from 0 to 4294967295");
  }
  if (!Number.isSafeInteger(number) || number < 1 || number > 0xffffffff) {
    throw new Error("a segment's number is a whole number from 1");
  }
}

/** Scrambles and unscrambles segments under one video key. Make one per video key and use it for every segment. */
export class SegmentCipher {
  private readonly key: Promise<CryptoKey>;

  constructor(videoKey: Uint8Array) {
    if (videoKey.length !== KEY_BYTES) throw new Error("a key is 32 bytes");
    const api = globalThis.crypto?.subtle;
    if (!api) throw new Error("this device cannot lock or unlock keys");
    this.key = api.importKey("raw", owned(videoKey), "AES-CTR", false, [
      "encrypt",
      "decrypt",
    ]);
  }

  /** The segment with its `mdat` payload scrambled. The input is not changed. Throws `SealError`. */
  seal(slot: number, number: number, segment: Uint8Array): Promise<Uint8Array> {
    return this.apply(slot, number, segment);
  }

  /** The segment as it was before `seal`. Counter mode cannot tell a wrong key: it gives noise. Throws `SealError`. */
  open(slot: number, number: number, segment: Uint8Array): Promise<Uint8Array> {
    return this.apply(slot, number, segment);
  }

  private async apply(
    slot: number,
    number: number,
    segment: Uint8Array,
  ): Promise<Uint8Array> {
    checkPlace(slot, number);
    const start = payloadStart(segment, number);
    const scrambled = new Uint8Array(
      await globalThis.crypto.subtle.encrypt(
        {
          name: "AES-CTR",
          counter: owned(counterBlock(slot, number)),
          length: 64,
        },
        await this.key,
        owned(segment.subarray(start)),
      ),
    );
    const out = segment.slice();
    out.set(scrambled, start);
    return out;
  }
}
