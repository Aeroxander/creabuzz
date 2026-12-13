// The creator's side of the key servers: lock a period key so that any `threshold` of them can give it back.
//
// This is the only part that needs a pairing on the BLS12-381 curve, so it lives apart from the viewer's code
// (seal-math.ts, seal-unlock.ts), which needs none. It follows the Rust crate `buzz-sealed` (a vendored copy of Mysten
// Labs' Seal) byte for byte, so the key servers open what this makes; `seal-vectors.json` and the Rust example that
// writes it prove it both ways.
//
// How a key is sealed to n servers, t of which are needed:
// 1. A random base key is split into n Shamir shares (seal-math.ts).
// 2. One random number r is drawn. For the identity "namespace, plan and period" every server's public key gives a
//    one-time key, from a pairing with r folded in; each share is locked under its server's one-time key.
// 3. The box key and a key that locks r come from the base key and everything public about the shares.
// 4. The period key is locked in the box.
//
// Anyone may do this: it uses only the servers' PUBLIC keys. Only a server that holds its master key, and that the
// access contract says yes for, can give its share back (the viewer's side). Nothing the creator holds is needed later,
// so a creator who is away never blocks a new backer.
//
// The pairing library is `@noble/curves` (audited, already a dependency of this package). Nothing here talks to a network.

import { bls12_381 as bls } from "@noble/curves/bls12-381.js";
import { sha3_256 } from "@noble/hashes/sha3.js";
import { concatBytes } from "@noble/hashes/utils.js";

import { platformRandom, type RandomBytes } from "./seal-lock.ts";
import { itemTail } from "./access-ids.ts";
import {
  accessNamespace,
  bytesFromHex,
  combineShares,
  deriveKey,
  fullIdentity,
  G2_BYTES,
  headerFromBase64,
  headerToBase64,
  lockBox,
  openSealedKey,
  planContentId,
  type SealHeader,
  SEAL_KEY_BYTES,
  type Share,
  splitSecret,
  toHex,
} from "./seal-math.ts";

const { Fp12, Fr } = bls.fields;
const G1 = bls.G1.Point;
const G2 = bls.G2.Point;
const utf8 = (text: string) => new TextEncoder().encode(text);

const DST_ID = utf8("SUI-SEAL-IBE-BLS12381-00");
const DST_KDF = utf8("SUI-SEAL-IBE-BLS12381-H2-00");
const DST_POP = utf8("SUI-SEAL-IBE-BLS12381-POP-00");
/** The hash-to-curve tag Seal uses for points in the first group (the usual short-signature tag). */
const HASH_TO_G1 = "BLS_SIG_BLS12381G1_XMD:SHA-256_SSWU_RO_NUL_";
const POP_PREFIX = "creabuzz-key-server:";

/** A key server as the creator sees it: its id and its public key (96 bytes). */
export interface KeyServerKey {
  id: Uint8Array;
  publicKey: Uint8Array;
}

/** The first-group point an identity hashes to. */
function hashToG1(message: Uint8Array) {
  return bls.G1.hashToCurve(message, { DST: HASH_TO_G1 });
}

/** A target-group element as blst writes it: 576 bytes, twelve 48-byte numbers in a fixed order. */
function targetBytes(element: ReturnType<typeof bls.pairing>): Uint8Array {
  const out = new Uint8Array(576);
  let at = 0;
  for (let i = 0; i < 3; i++) {
    for (const six of [element.c0, element.c1]) {
      const two = [six.c0, six.c1, six.c2][i];
      for (const number of [two.c0, two.c1]) {
        out.set(
          bytesFromHex(number.toString(16).padStart(96, "0")) as Uint8Array,
          at,
        );
        at += 48;
      }
    }
  }
  return out;
}

/** The one-time key a pairing result gives one server and share index. */
function oneTimeKey(
  pairing: ReturnType<typeof bls.pairing>,
  nonce: Uint8Array,
  gid: Uint8Array,
  serverId: Uint8Array,
  index: number,
): Uint8Array {
  return sha3_256(
    concatBytes(
      DST_KDF,
      targetBytes(pairing),
      nonce,
      gid,
      serverId,
      Uint8Array.of(index),
    ),
  );
}

function xor(a: Uint8Array, b: Uint8Array): Uint8Array {
  return a.map((byte, i) => byte ^ b[i]);
}

/** A random number from 1 to the group order minus one. */
function randomScalar(random: RandomBytes): bigint {
  for (;;) {
    const value = BigInt(`0x${toHex(random(48))}`) % Fr.ORDER;
    if (value !== 0n) return value;
  }
}

/** What `sealPeriodKey` is given. `period` is the raw 4-byte number of the id: see `sealItemKey` for items. */
export interface SealPeriodKeyInput {
  chainId: number;
  /** The access contract the servers read, `0x` hex. */
  access: string;
  /** The plan's 32-byte id. */
  plan: Uint8Array;
  period: number;
  servers: readonly KeyServerKey[];
  threshold: number;
  periodKey: Uint8Array;
  random?: RandomBytes;
}

/** A sealed period key: what the creator publishes. */
export interface SealedPeriodKey {
  header: SealHeader;
  /** The header as base64: what a viewer sends to a key server. */
  headerBase64: string;
  /** The period key locked in its box, 48 bytes. */
  box: Uint8Array;
  /**
   * The servers' shares as the creator just made them, for the creator's own check that the header and the box open to the
   * key (`openSealedKey(header, box, shares)`), in the servers' order. They are the secret the servers hold between them:
   * never published, never stored, dropped when the check is done.
   */
  shares: Share[];
}

/**
 * Locks `periodKey` to the servers so that any `threshold` of them can give it back. Throws for a server key that is not
 * a point of the right group, a threshold that does not fit, or a key of the wrong length.
 */
export async function sealPeriodKey(
  input: SealPeriodKeyInput,
): Promise<SealedPeriodKey> {
  const random = input.random ?? platformRandom;
  const { servers, threshold } = input;
  if (input.periodKey.length !== SEAL_KEY_BYTES)
    throw new Error("a key is 32 bytes");
  if (servers.length === 0 || threshold < 1 || threshold > servers.length) {
    throw new Error("this threshold does not fit this many servers");
  }
  const seen = new Set<string>();
  for (const server of servers) {
    if (server.id.length !== 32) throw new Error("a server id is 32 bytes");
    const id = toHex(server.id);
    if (seen.has(id)) throw new Error("a server is listed twice");
    seen.add(id);
  }
  const namespace = accessNamespace(input.chainId, input.access);
  const contentId = planContentId(input.plan, input.period);
  const gid = hashToG1(concatBytes(DST_ID, fullIdentity(namespace, contentId)));
  const base = random(SEAL_KEY_BYTES);
  const shares = splitSecret(base, threshold, servers.length, random);
  const r = randomScalar(random);
  const gidR = gid.multiply(r);
  const nonce = G2.BASE.multiply(r).toBytes(true);
  const gidBytes = gid.toBytes(true);
  const lockedShares = servers.map((server, i) => {
    if (server.publicKey.length !== G2_BYTES)
      throw new Error("a server key is 96 bytes");
    const publicKey = G2.fromBytes(server.publicKey);
    publicKey.assertValidity();
    const pairing = bls.pairing(gidR, publicKey);
    return xor(
      oneTimeKey(pairing, nonce, gidBytes, server.id, shares[i].index),
      shares[i].share,
    );
  });
  const header: SealHeader = {
    namespace,
    contentId,
    servers: servers.map((s, i) => ({ id: s.id, index: shares[i].index })),
    threshold,
    nonce,
    lockedShares,
    lockedRandomness: new Uint8Array(32),
  };
  header.lockedRandomness = xor(
    deriveKey("randomness", base, header),
    bytesFromHex(r.toString(16).padStart(64, "0")) as Uint8Array,
  );
  const box = await lockBox(
    deriveKey("box", base, header),
    contentId,
    input.periodKey,
  );
  // A header nobody can read must never be published: the key is not kept, so the period would be lost.
  const headerBase64 = headerToBase64(header);
  if (!headerFromBase64(headerBase64))
    throw new Error("the sealed header does not read back");
  return { header, headerBase64, box, shares };
}

/** What `sealItemKey` is given: the same as `sealPeriodKey`, with the item number where the period was. */
export type SealItemKeyInput = Omit<SealPeriodKeyInput, "period"> & {
  /** The item number, 0 to 2,147,483,647. */
  item: number;
};

/**
 * Locks an item's key to the servers, for the id `itemContentId(plan, item)` (access-ids.ts): the same locking as
 * `sealPeriodKey`, and the header names the item's id. Throws for an item that is no item, and for what `sealPeriodKey` throws.
 */
export async function sealItemKey(
  input: SealItemKeyInput,
): Promise<SealedPeriodKey> {
  const { item, ...rest } = input;
  return sealPeriodKey({ ...rest, period: itemTail(item) });
}

/**
 * What a key server hands out in the pairing form: the key for one identity, a point of the first group (48 bytes).
 * Only a server (or a test standing in for one) holds the master number.
 */
export function userSecretKey(
  master: bigint,
  header: Pick<SealHeader, "namespace" | "contentId">,
): Uint8Array {
  const gid = hashToG1(
    concatBytes(DST_ID, fullIdentity(header.namespace, header.contentId)),
  );
  return gid.multiply(master).toBytes(true);
}

/** A server's public key for a master number: the base point of the second group times it, 96 bytes. */
export function publicKeyOf(master: bigint): Uint8Array {
  return G2.BASE.multiply(master).toBytes(true);
}

/**
 * One server's share of the key, opened with that server's secret key for this identity (the pairing form). `position`
 * is the server's place in the header.
 */
export function shareFromUserKey(
  header: SealHeader,
  position: number,
  usk: Uint8Array,
): Share {
  const gid = hashToG1(
    concatBytes(DST_ID, fullIdentity(header.namespace, header.contentId)),
  ).toBytes(true);
  const server = header.servers[position];
  const pairing = bls.pairing(G1.fromBytes(usk), G2.fromBytes(header.nonce));
  return {
    index: server.index,
    share: xor(
      header.lockedShares[position],
      oneTimeKey(pairing, header.nonce, gid, server.id, server.index),
    ),
  };
}

/**
 * The period key from the servers' secret keys for this identity (the pairing form of opening), by server id in hex.
 * Null when there are too few or the box does not open.
 */
export async function openWithUserKeys(
  header: SealHeader,
  box: Uint8Array,
  keys: ReadonlyMap<string, Uint8Array>,
): Promise<Uint8Array | null> {
  const shares: Share[] = [];
  header.servers.forEach((server, position) => {
    const usk = keys.get(toHex(server.id));
    if (usk && shares.length < header.threshold)
      shares.push(shareFromUserKey(header, position, usk));
  });
  return openSealedKey(header, box, shares);
}

/**
 * True when the shares agree with the header: the creator's random number, locked in the header, really makes the
 * header's nonce. It is the check that a creator did not seal different keys to different servers. Needs the pairing
 * library's multiplication, not a pairing.
 */
export function sharesMatchHeader(
  header: SealHeader,
  shares: readonly Share[],
): boolean {
  const base = combineShares(shares.slice(0, header.threshold));
  if (!base) return false;
  const r = xor(deriveKey("randomness", base, header), header.lockedRandomness);
  const scalar = BigInt(`0x${toHex(r)}`);
  if (scalar === 0n || scalar >= Fr.ORDER) return false;
  return toHex(G2.BASE.multiply(scalar).toBytes(true)) === toHex(header.nonce);
}

/** A key server's answer from `GET /v1/service`. */
export interface ServiceInfo {
  service_id: string;
  public_key: string;
  proof_of_possession: string;
}

/**
 * The server's key and id when its proof of possession checks out, else null. The proof shows the server holds the
 * secret number behind the public key, so nobody can publish a key made from someone else's.
 */
export function verifyServiceInfo(info: ServiceInfo): KeyServerKey | null {
  const id = bytesFromHex(info.service_id);
  const publicKey = bytesFromHex(info.public_key);
  const proof = bytesFromHex(info.proof_of_possession);
  if (
    id?.length !== 32 ||
    publicKey?.length !== G2_BYTES ||
    proof?.length !== 48
  )
    return null;
  try {
    const point = G2.fromBytes(publicKey);
    point.assertValidity();
    const signature = G1.fromBytes(proof);
    signature.assertValidity();
    const message = concatBytes(DST_POP, publicKey, utf8(POP_PREFIX), id);
    const left = bls.pairing(signature, G2.BASE);
    const right = bls.pairing(hashToG1(message), point);
    return Fp12.eql(left, right) ? { id, publicKey } : null;
  } catch {
    return null;
  }
}
