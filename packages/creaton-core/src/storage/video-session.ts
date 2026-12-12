// One person watching one stored video: which piece to fetch next, at which size, and from whom.
//
// The page that shows the video owns the screen and the browser's own video machinery. This module owns everything
// before that: it reads the video's list and indexes, chooses a size for each segment from how the connection has
// been doing, fetches the piece from a server, checks it, and hands it over. The page calls `step` whenever it wants
// more loaded, and `seek` when the person jumps.
//
// What it guarantees:
// - Every piece handed over has been checked against the hash the video's list leads to. A server cannot slip in a
//   different picture.
// - A size whose index cannot be read, does not add up, or is cut at different moments from the others is never
//   played. The other sizes still are.
// - After a jump, a piece that was being fetched for the old place is dropped, not handed over, and counts for
//   nothing.
// - The opening part of a size is handed over with the first piece of that size and again whenever the size changes.
// - A private video (list version 2) is opened only with a key the video's own list accepts, and a segment is
//   unscrambled only AFTER it matched the list's hash, so changed bytes are refused before any key touches them. A
//   public video takes exactly the path it always took: no desk is asked and nothing is unscrambled.

import {
  type Cuts,
  cutsOf,
  initRange,
  LENGTH_SLACK_MS,
  MAX_LIST_BYTES,
  type Part,
  parseSizeIndex,
  parseVideoList,
  type SizeIndex,
  sameCuts,
  segmentAtMs,
  segmentRange,
  type Track,
  type VideoList,
  type VideoSize,
} from "./video-list.ts";
import {
  type Download,
  pickSize,
  playableSizes,
  throughputOf,
} from "./video-pick.ts";
import { chosenPlace, offeredSizes, type Quality } from "./video-quality.ts";
import { type FetchBytes, readPart, ServerBook } from "./video-read.ts";
import { type KeyDesk, type KeyRefusal, refusalMessage } from "./key-desk.ts";
import { type Access, accessTail } from "./video-access.ts";
import { SealError } from "./video-seal.ts";
import {
  openVideoKey,
  previewUnsealerFor,
  type Unsealer,
  unsealerFor,
} from "./video-unseal.ts";

/** Why a video cannot be opened at all. */
export type OpenFailure =
  /** The list is not one this player can read. */
  | "bad-list"
  /** The device can play none of the sizes. */
  | "cannot-play"
  /** No size has an index that can be used. */
  | "bad-index"
  /** A private video, and no key for it: no key desk was given, or it refused (`refusal` says why). */
  | "locked"
  /** A segment matched the list's hash but is not a segment of this video once unscrambled. Asking again does not help. */
  | "bad-segment";

export class VideoOpenError extends Error {
  readonly failure: OpenFailure;
  /** For `locked`: why the key desk did not give the key. The message is already in plain words. */
  readonly refusal: KeyRefusal | null;
  /** For `locked` when the list was read: the plan its key belongs to, so a page can tell the creator from a viewer. */
  readonly plan: string | null;
  /** For `locked` with the refusal `needs-purchase`: what the desk said the thing costs (the dollar's smallest unit), or null. */
  readonly price: bigint | null;
  /** For `locked` when the list was read and its key belongs to one post (a post for sale): that post's number, else null. */
  readonly item: number | null;
  /**
   * For `locked` when the list was read: the raw 4-byte number its key is asked for (a period, or `0x80000000 + item`),
   * so a page can look for the lock of this very content before it offers to sell it.
   */
  readonly tail: number | null;
  constructor(
    failure: OpenFailure,
    refusal: KeyRefusal | null = null,
    plan: string | null = null,
    price: bigint | null = null,
    item: number | null = null,
    tail: number | null = null,
  ) {
    super(
      failure === "cannot-play"
        ? "This device cannot play this video."
        : failure === "locked" && refusal
          ? refusalMessage(refusal)
          : "This video's files cannot be read.",
    );
    this.name = "VideoOpenError";
    this.failure = failure;
    this.refusal = refusal;
    this.plan = plan;
    this.price = price;
    this.item = item;
    this.tail = tail;
  }
}

/** The raw 4-byte number an access block's key is asked for, or null with no block. */
function tailOfAccess(access: Access | undefined): number | null {
  return access ? accessTail(access) : null;
}

/** The item number an access block's key belongs to, or null for a period's key. */
function itemOfAccess(access: Access | undefined): number | null {
  return access?.scope === "item" ? access.item : null;
}

export interface SessionInput {
  /** The list's file, as the record its uploader signed names it. */
  list: Part;
  /**
   * How long the record says the video plays. A list whose length is more than `LENGTH_SLACK_MS` from it is refused,
   * so a list cannot claim a far longer video (and with it far larger indexes) than its post shows.
   */
  durationMs?: number;
  /** The servers that may hold the video, in the order to prefer them. */
  hosts: readonly string[];
  fetchBytes: FetchBytes;
  /** Whether this device plays a codec, as the browser answers it. */
  canPlay: (codec: string) => boolean;
  /**
   * Where to ask for the key of a private video. Not asked for a public one. Without it (or when it gives no key) a
   * private video with no free opening is refused (`locked`, "not-held"); one with a free opening opens for that
   * opening only (see `previewOnly`).
   */
  desk?: KeyDesk;
  /**
   * Stops the wait for the desk's answer. Used for nothing else. The wait also ends by itself after a deadline, for a
   * desk that never answers and never looks at this.
   */
  signal?: AbortSignal;
  /** Tests only: the clock of that deadline. It is not `wait`, which times the retries of file reads. */
  deskWait?: (ms: number, signal: AbortSignal) => Promise<void>;
  now?: () => number;
  wait?: (ms: number, signal: AbortSignal) => Promise<void>;
}

/** What the page knows when it asks for more. */
export interface View {
  /** How much is loaded ahead of what is on screen, in milliseconds. */
  loadedMs: number;
  /** The player's shorter side in the screen's own pixels. */
  viewLines: number;
  saveData?: boolean;
  /**
   * The size the person chose, by its lines, or null/absent for Auto. Read at every piece, so a change takes effect
   * at the next piece: what was already fetched stays as it was. A choice no size of this video matches is Auto.
   */
  quality?: Quality;
}

/** One checked piece, ready to give to the browser. */
export interface Piece {
  /** Which segment, counted from 0. */
  number: number;
  startMs: number;
  ms: number;
  /** The opening part, given when what follows needs it: with the first piece and after a change of size. */
  init: Uint8Array | null;
  data: Uint8Array;
}

export interface PicturePiece extends Piece {
  /** The size it is in: its place in the session's `sizes`. */
  size: number;
}

interface Loaded {
  index: SizeIndex;
  cuts: Cuts;
  init: Uint8Array | null;
}

/** What a session with no key may read: the free opening segments of each track, and why there is no key. */
interface Preview {
  segments: number;
  because: KeyRefusal;
  /** What the desk said the thing costs, for `needs-purchase`. */
  price: bigint | null;
}

/** How many of the latest downloads are kept for the measure. */
const KEEP_DOWNLOADS = 20;

export class VideoSession {
  readonly list: VideoList;
  /** The sizes this device can play, smallest first. */
  readonly sizes: readonly VideoSize[];
  /** When each segment starts: the same for every size. */
  readonly timeline: Cuts;

  private readonly book: ServerBook;
  private readonly fetchBytes: FetchBytes;
  private readonly now: (() => number) | undefined;
  private readonly wait:
    | ((ms: number, signal: AbortSignal) => Promise<void>)
    | undefined;
  private readonly base: SizeIndex;
  /** Unscrambles the segments of a private video; null for a public one. */
  private readonly unsealer: Unsealer | null;
  /** Set when the video is private and this session holds no key: only the free opening segments can be read. */
  private readonly preview: Preview | null;
  /** By pack hash: the loaded index, or null for one that cannot be used. */
  private readonly loaded = new Map<string, Loaded | null>();
  private readonly unusable = new Set<number>();
  private downloads: Download[] = [];
  private generation = 0;
  private stopper = new AbortController();
  private stepping: number | null = null;
  private soundStepping: number | null = null;
  private next = 0;
  private current: number | null = null;
  private soundNext = 0;
  private soundFromMs: number | null = null;
  private soundStarted = false;

  private constructor(
    input: SessionInput,
    book: ServerBook,
    list: VideoList,
    sizes: VideoSize[],
    base: Loaded,
    loaded: Map<string, Loaded | null>,
    downloads: Download[],
    unsealer: Unsealer | null,
    preview: Preview | null,
  ) {
    this.unsealer = unsealer;
    this.preview = preview;
    this.book = book;
    this.fetchBytes = input.fetchBytes;
    this.now = input.now;
    this.wait = input.wait;
    this.list = list;
    this.sizes = sizes;
    this.base = base.index;
    this.timeline = base.cuts;
    for (const [hash, entry] of loaded) this.loaded.set(hash, entry);
    this.downloads = downloads;
  }

  /**
   * Open a video: read its list, keep the sizes this device can play, and read the index of the smallest usable one
   * (which gives the moments every size is cut at). Throws `VideoOpenError` when the video cannot be played here and
   * `VideoReadError` when the servers did not give its files.
   */
  static async open(input: SessionInput): Promise<VideoSession> {
    // Nothing is fetched for a list larger than any real one: it would be read whole.
    if (input.list.bytes > MAX_LIST_BYTES) throw new VideoOpenError("bad-list");
    const book = new ServerBook(input.hosts);
    const downloads: Download[] = [];
    const read = await readPart({
      book,
      file: input.list,
      range: null,
      expect: input.list,
      fetchBytes: input.fetchBytes,
      now: input.now,
      wait: input.wait,
    });
    downloads.push(read.download);
    const list = parseVideoList(jsonOf(read.data));
    if (!list) throw new VideoOpenError("bad-list");
    if (
      input.durationMs !== undefined &&
      Math.abs(list.durationMs - input.durationMs) > LENGTH_SLACK_MS
    ) {
      throw new VideoOpenError("bad-list");
    }
    const sizes = playableSizes(list.sizes, input.canPlay);
    if (sizes.length === 0) throw new VideoOpenError("cannot-play");
    // A private video's segments are scrambled. The key comes before any index or segment is fetched, so a person
    // without it costs the servers nothing, and a key the list does not accept never reaches a segment.
    let unsealer: Unsealer | null = null;
    let preview: Preview | null = null;
    if (list.access) {
      let refusal: KeyRefusal | null = null;
      let price: bigint | null = null;
      if (!input.desk) {
        refusal = "not-held";
      } else {
        const opened = await openVideoKey(
          input.desk,
          list.access,
          input.signal,
          input.deskWait,
        );
        if (opened.ok) unsealer = unsealerFor(list.access, opened.videoKey);
        else {
          refusal = opened.reason;
          price = opened.price ?? null;
        }
      }
      if (refusal !== null) {
        // Without a key a video with a free opening still opens, for that opening only. One without, or a person who
        // stopped the wait, gets the refusal now.
        if (refusal === "stopped" || list.access.clearSegments === 0) {
          throw new VideoOpenError(
            "locked",
            refusal,
            list.access.plan,
            price,
            itemOfAccess(list.access),
            tailOfAccess(list.access),
          );
        }
        unsealer = previewUnsealerFor(list.access);
        preview = {
          segments: list.access.clearSegments,
          because: refusal,
          price,
        };
      }
    }
    const loaded = new Map<string, Loaded | null>();
    // The first size with a usable index gives the moments every size is cut at. One that is not usable is
    // remembered as such, and set aside the first time it would be chosen.
    for (const size of sizes) {
      const entry = await loadIndex(
        size,
        list.durationMs,
        book,
        input,
        undefined,
        downloads,
      );
      loaded.set(size.pack.hash, entry);
      if (entry) {
        return new VideoSession(
          input,
          book,
          list,
          sizes,
          entry,
          loaded,
          downloads,
          unsealer,
          preview,
        );
      }
    }
    throw new VideoOpenError("bad-index");
  }

  get durationMs(): number {
    return this.list.durationMs;
  }

  /**
   * True when the video is private and no key was given: the free opening can be read, and `step` and `stepSound`
   * throw `VideoOpenError("locked")` (with the desk's reason) at the first segment past it, before fetching it.
   */
  get previewOnly(): boolean {
    return this.preview !== null;
  }

  /** For a session with no key: what the desk said the thing costs (the dollar's smallest unit), or null. */
  get refusalPrice(): bigint | null {
    return this.preview?.price ?? null;
  }

  /** How many segments the video has. */
  get segmentCount(): number {
    return this.base.segments.length;
  }

  /** True when the video has sound of its own to fetch with `stepSound`. */
  get hasSound(): boolean {
    return this.list.audio !== null;
  }

  /** The sizes a person may choose from: the playable ones, and for a private video only those its key lock names. */
  get qualitySizes(): readonly VideoSize[] {
    return offeredSizes(this.sizes, this.list.access);
  }

  /** The connection's speed as measured so far, in bits a second; null before anything was fetched. */
  get bitsPerSecond(): number | null {
    return throughputOf(this.downloads);
  }

  /** Jump: the next pieces are the ones playing at `ms`. A piece being fetched for the old place is dropped. */
  seek(ms: number): void {
    this.callOff();
    this.next = segmentAtMs(this.timeline, ms);
    this.soundFromMs = ms;
  }

  /**
   * Start again from the beginning for a new player: anything in flight is dropped, and the next pieces (picture and
   * sound) come with their opening parts, as a new player needs them.
   */
  restart(): void {
    this.callOff();
    this.next = 0;
    this.current = null;
    this.soundNext = 0;
    this.soundFromMs = null;
    this.soundStarted = false;
  }

  /** Stop: nothing more is fetched, and anything in flight is dropped. */
  close(): void {
    this.callOff();
  }

  private callOff(): void {
    this.generation += 1;
    this.stopper.abort();
    this.stopper = new AbortController();
    this.stepping = null;
    this.soundStepping = null;
  }

  /**
   * The next piece of the picture: "end" after the last segment, null when a jump or a stop made this piece
   * unwanted while it was being fetched. One call at a time. Throws `VideoReadError` when the servers did not give
   * the piece; calling again tries again.
   */
  async step(view: View): Promise<PicturePiece | "end" | null> {
    const generation = this.generation;
    if (this.stepping === generation) {
      throw new Error("the picture is already being fetched");
    }
    this.stepping = generation;
    const signal = this.stopper.signal;
    try {
      const number = this.next;
      if (number >= this.segmentCount) return "end";
      this.keepToPreview(number);
      // A jump stops every read below, which then throws and is dropped in the catch. The check after the last read
      // is for a jump that lands once the bytes have arrived.
      const { place, entry } = await this.choose(view, signal);
      const size = this.sizes[place];
      let init: Uint8Array | null = null;
      if (this.current !== place) {
        init = entry.init ?? (await this.readInit(size, entry, signal));
      }
      const read = await readPart({
        book: this.book,
        file: size.pack,
        range: segmentRange(entry.cuts, number),
        expect: entry.index.segments[number],
        fetchBytes: this.fetchBytes,
        signal,
        now: this.now,
        wait: this.wait,
      });
      const data = await this.unscrambled(size, number, read.data);
      if (generation !== this.generation) return null;
      this.measured(read.download);
      this.current = place;
      this.next = number + 1;
      return {
        number,
        startMs: this.timeline.startMs[number],
        ms: entry.index.segments[number].ms,
        size: place,
        init,
        data,
      };
    } catch (error) {
      // Whatever went wrong with a piece nobody wants any more is nobody's problem.
      if (generation !== this.generation) return null;
      throw error;
    } finally {
      if (this.stepping === generation) this.stepping = null;
    }
  }

  /**
   * The next piece of the sound, in the same way as `step`. The sound has one size and its own cuts. Returns "end"
   * for a video with no sound of its own.
   */
  async stepSound(): Promise<Piece | "end" | null> {
    const track = this.list.audio;
    if (!track) return "end";
    const generation = this.generation;
    if (this.soundStepping === generation) {
      throw new Error("the sound is already being fetched");
    }
    this.soundStepping = generation;
    const signal = this.stopper.signal;
    try {
      const entry = await this.load(track, signal);
      if (!entry) throw new VideoOpenError("bad-index");
      if (this.soundFromMs !== null) {
        this.soundNext = segmentAtMs(entry.cuts, this.soundFromMs);
        this.soundFromMs = null;
      }
      const number = this.soundNext;
      if (number >= entry.index.segments.length) return "end";
      this.keepToPreview(number);
      let init: Uint8Array | null = null;
      if (!this.soundStarted) {
        init = entry.init ?? (await this.readInit(track, entry, signal));
      }
      const read = await readPart({
        book: this.book,
        file: track.pack,
        range: segmentRange(entry.cuts, number),
        expect: entry.index.segments[number],
        fetchBytes: this.fetchBytes,
        signal,
        now: this.now,
        wait: this.wait,
      });
      const data = await this.unscrambled(track, number, read.data);
      if (generation !== this.generation) return null;
      this.soundStarted = true;
      this.soundNext = number + 1;
      return {
        number,
        startMs: entry.cuts.startMs[number],
        ms: entry.index.segments[number].ms,
        init,
        data,
      };
    } catch (error) {
      if (generation !== this.generation) return null;
      throw error;
    } finally {
      if (this.soundStepping === generation) this.soundStepping = null;
    }
  }

  /** With no key, a segment past the free opening is refused before it is fetched. `number` counts from 0. */
  private keepToPreview(number: number): void {
    if (this.preview && number >= this.preview.segments) {
      throw new VideoOpenError(
        "locked",
        this.preview.because,
        this.list.access?.plan ?? null,
        this.preview.price,
        itemOfAccess(this.list.access),
        tailOfAccess(this.list.access),
      );
    }
  }

  /** The size to fetch next, with its index loaded: a size that turns out unusable is set aside and another chosen. */
  private async choose(
    view: View,
    signal: AbortSignal,
  ): Promise<{ place: number; entry: Loaded }> {
    // Each pass either returns or sets one more size aside, so this ends.
    for (let pass = 0; pass <= this.sizes.length; pass++) {
      const places = this.sizes
        .map((_, place) => place)
        .filter((place) => !this.unusable.has(place));
      if (places.length === 0) break;
      const currentAt =
        this.current === null ? -1 : places.indexOf(this.current);
      const candidates = places.map((place) => this.sizes[place]);
      // A chosen size must be one that is offered and still usable; otherwise this piece is picked as in Auto.
      const offered = new Set<VideoSize>(this.qualitySizes);
      const choosable = candidates.filter((size) => offered.has(size));
      const at = chosenPlace(choosable, view.quality ?? null);
      const fixed = at === null ? null : candidates.indexOf(choosable[at]);
      const picked = pickSize({
        sizes: candidates,
        fixed,
        current: currentAt === -1 ? null : currentAt,
        bitsPerSecond: this.bitsPerSecond,
        loadedMs: view.loadedMs,
        viewLines: view.viewLines,
        saveData: view.saveData,
      });
      const place = places[picked];
      const entry = await this.load(this.sizes[place], signal);
      if (entry && sameCuts(entry.index, this.base)) return { place, entry };
      this.unusable.add(place);
    }
    throw new VideoOpenError("bad-index");
  }

  private async load(
    track: Track,
    signal: AbortSignal,
  ): Promise<Loaded | null> {
    const known = this.loaded.get(track.pack.hash);
    if (known !== undefined) return known;
    const entry = await loadIndex(
      track,
      this.list.durationMs,
      this.book,
      { fetchBytes: this.fetchBytes, now: this.now, wait: this.wait },
      signal,
      this.downloads,
    );
    this.loaded.set(track.pack.hash, entry);
    this.downloads = this.downloads.slice(-KEEP_DOWNLOADS);
    return entry;
  }

  private async readInit(
    track: Track,
    entry: Loaded,
    signal: AbortSignal,
  ): Promise<Uint8Array> {
    const read = await readPart({
      book: this.book,
      file: track.pack,
      range: initRange(entry.index),
      expect: entry.index.init,
      fetchBytes: this.fetchBytes,
      signal,
      now: this.now,
      wait: this.wait,
    });
    entry.init = read.data;
    return read.data;
  }

  /**
   * A segment `readPart` has already checked against the list's hash, unscrambled when the video is private (and
   * unchanged, the very same bytes, when it is public). Segments count from 1 once scrambled, from 0 here. A segment
   * that cannot be unscrambled after matching its hash is the uploader's fault, not a server's: not tried again.
   */
  private async unscrambled(
    track: Track,
    number: number,
    checked: Uint8Array,
  ): Promise<Uint8Array> {
    if (!this.unsealer) return checked;
    try {
      return await this.unsealer.unseal(track.pack.hash, number + 1, checked);
    } catch (error) {
      if (error instanceof SealError) throw new VideoOpenError("bad-segment");
      throw error;
    }
  }

  private measured(download: Download): void {
    this.downloads = [...this.downloads, download].slice(-KEEP_DOWNLOADS);
  }
}

function jsonOf(data: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(data));
  } catch {
    return null;
  }
}

/**
 * A track's index, read and checked; null when the file the list names is there but is not a usable index (that does
 * not change by asking again). A failure to fetch it is thrown, since asking again may work.
 */
async function loadIndex(
  track: Track,
  durationMs: number,
  book: ServerBook,
  deps: Pick<SessionInput, "fetchBytes" | "now" | "wait">,
  signal: AbortSignal | undefined,
  downloads: Download[],
): Promise<Loaded | null> {
  const read = await readPart({
    book,
    file: track.index,
    range: null,
    expect: track.index,
    fetchBytes: deps.fetchBytes,
    signal,
    now: deps.now,
    wait: deps.wait,
  });
  downloads.push(read.download);
  const index = parseSizeIndex(jsonOf(read.data), track, durationMs);
  return index ? { index, cuts: cutsOf(index), init: null } : null;
}
