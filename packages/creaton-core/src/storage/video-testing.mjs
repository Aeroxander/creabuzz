// A made-up video and a made-up network for the storage tests. Nothing here is real video: a "segment" is INVENTED
// bytes (byte i is (i * 31 + seed) mod 256), which is all the reading code looks at.
import { buildPack, fileBytes, hashOf } from "./video-list.ts";

export const bytesOf = (n, seed) =>
  Uint8Array.from({ length: n }, (_, i) => (i * 31 + seed) & 0xff);

function join(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** One encoded track: an opening part and `ms.length` segments of `bytes` each. */
export function track(seed, bytes, ms) {
  const encoded = {
    init: bytesOf(200, seed),
    segments: ms.map((length, i) => ({
      data: bytesOf(bytes, seed + 1 + i),
      ms: length,
    })),
  };
  const built = buildPack(encoded);
  const pack = join([encoded.init, ...encoded.segments.map((s) => s.data)]);
  return { encoded, built, pack };
}

/**
 * A video of twelve four-second segments at 360, 720 and 1080 lines with sound, and the files a server holds for it,
 * by hash. `change` may alter the tracks or the list before the files are made.
 */
export function video(change = () => {}) {
  const ms = Array.from({ length: 12 }, () => 4000);
  const tracks = {
    s360: track(1, 20_000, ms),
    s720: track(40, 60_000, ms),
    s1080: track(80, 120_000, ms),
    // The sound is cut at its own moments: six segments of eight seconds.
    sound: track(
      120,
      8_000,
      Array.from({ length: 6 }, () => 8000),
    ),
  };
  const size = (
    t,
    lines,
    width,
    height,
    bitsPerSecond,
    codec = "avc1.640028",
  ) => ({
    lines,
    width,
    height,
    framesPerSecond: 30,
    codec,
    bitsPerSecond,
    pack: t.built.pack,
    index: t.built.indexPart,
  });
  const list = {
    version: 1,
    durationMs: 48_000,
    sizes: [
      size(tracks.s360, 360, 640, 360, 1_000_000),
      size(tracks.s720, 720, 1280, 720, 2_700_000),
      size(tracks.s1080, 1080, 1920, 1080, 5_000_000),
    ],
    audio: {
      codec: "mp4a.40.2",
      bitsPerSecond: 128_000,
      pack: tracks.sound.built.pack,
      index: tracks.sound.built.indexPart,
    },
    poster: null,
  };
  const files = new Map();
  const put = (bytes) => {
    files.set(hashOf(bytes), bytes);
    return { hash: hashOf(bytes), bytes: bytes.length };
  };
  change({ tracks, list, put });
  for (const t of Object.values(tracks)) {
    files.set(t.built.pack.hash, t.pack);
    files.set(t.built.indexPart.hash, t.built.indexFile);
  }
  const listFile = fileBytes(list);
  return { tracks, list, files, listPart: put(listFile) };
}

/**
 * A network of named servers over one set of files. Each server is "good", "down" (every request fails), "wrong"
 * (answers with the right number of bytes, one of them changed), or a function of the request returning bytes or
 * throwing. Time is made up: a download of n bytes takes n * 8000 / bitsPerSecond milliseconds on the clock.
 */
export function network(files, servers, { bitsPerSecond = 8_000_000 } = {}) {
  const state = { now: 1_000_000, bitsPerSecond, asked: [], waits: [] };
  const slice = (request) => {
    const whole = files.get(request.file.hash);
    if (!whole) throw new Error("no such file");
    return request.range === null
      ? whole
      : whole.subarray(request.range.from, request.range.to + 1);
  };
  const fetchBytes = async (request) => {
    state.asked.push({
      host: request.host,
      file: request.file.hash,
      range: request.range,
      limit: request.limit,
    });
    const kind = servers[request.host];
    if (request.signal.aborted) throw new Error("aborted");
    if (kind === "down" || kind === undefined) throw new Error("no answer");
    const data =
      typeof kind === "function" ? await kind(request, slice) : slice(request);
    state.now += (data.length * 8000) / state.bitsPerSecond;
    if (kind === "wrong") {
      const changed = data.slice();
      changed[changed.length >> 1] ^= 1;
      return changed;
    }
    return data;
  };
  return {
    state,
    fetchBytes,
    now: () => state.now,
    wait: async (ms) => {
      state.waits.push(ms);
    },
    /** The servers asked since the last call, in order. */
    askedHosts: () => state.asked.splice(0).map((a) => a.host),
  };
}
