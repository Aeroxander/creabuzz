/**
 * The stream of heads a watcher reads, and what it does when the stream breaks. Browser-free apart from the stream it is
 * given (an `EventSource` by default), so the rules have tests (`live-stream.test.mjs`).
 *
 * - A head that skipped a number (`wantsResync`) closes the stream and opens it again after a pause, so a server that
 *   keeps dropping heads is asked no more than once a second.
 * - A stream the browser gave up on (`readyState` closed: the helper answered with an error, such as "this live is full"
 *   or no such live, and the browser does not try again by itself) is opened again after a wait that doubles each time
 *   up to a cap, `MAX_REOPENS` times in a row. After that it stops asking and says so (`gaveUp`); the viewer's "Back to
 *   live" (`revive`) starts it again. A stream that opens resets the count.
 * - A stream that is only reconnecting (`readyState` connecting) is the browser's own to retry: it is left alone.
 * - The session's own clocks (no head for fifteen seconds, for sixty) say what the viewer is told meanwhile.
 */

/** The parts of an `EventSource` this uses. */
export interface StreamLike {
  readonly readyState: number;
  close(): void;
  onopen: ((event: unknown) => void) | null;
  onerror: ((event: unknown) => void) | null;
  addEventListener(
    type: "head",
    listener: (event: { data: unknown }) => void,
  ): void;
}

const CLOSED = 2;
/** The pause before the stream is opened again after a head went missing. */
export const RESYNC_PAUSE_MS = 1_000;
/** The first wait before a stream the browser gave up on is opened again; it doubles up to `REOPEN_MAX_MS`. */
export const REOPEN_BASE_MS = 1_000;
export const REOPEN_MAX_MS = 10_000;
/** This many reopenings in a row, none of which got a stream open, and it stops asking. */
export const MAX_REOPENS = 12;

export interface HeadStreamInput {
  /** The address of the stream. */
  url: string;
  /** Called each time the stream is open (the first time and after each reconnection). */
  onOpen: () => void;
  /** Called with the text of each head. */
  onHead: (text: string) => void;
  /** Asked after each head: true when the stream should be opened again after a pause. */
  wantsResync: () => boolean;
  /** Called when the stream's state changed in a way the page may show (gave up, or revived). */
  onChange: () => void;
  make?: (url: string) => StreamLike;
  schedule?: (run: () => void, ms: number) => unknown;
  cancel?: (timer: unknown) => void;
}

export class HeadStream {
  private readonly input: HeadStreamInput;
  private readonly make: (url: string) => StreamLike;
  private readonly schedule: (run: () => void, ms: number) => unknown;
  private readonly cancel: (timer: unknown) => void;
  private stream: StreamLike | null = null;
  private timer: unknown = null;
  private reopens = 0;
  private stopped = false;
  private gave = false;

  constructor(input: HeadStreamInput) {
    this.input = input;
    this.make =
      input.make ?? ((url) => new EventSource(url) as unknown as StreamLike);
    this.schedule = input.schedule ?? ((run, ms) => setTimeout(run, ms));
    this.cancel =
      input.cancel ??
      ((timer) => clearTimeout(timer as ReturnType<typeof setTimeout>));
  }

  /** True after `MAX_REOPENS` tries in a row got no stream open: nothing is asked until `revive`. */
  get gaveUp(): boolean {
    return this.gave;
  }

  start(): void {
    this.open();
  }

  /** Asks again after the stream was given up on (the viewer pressed "Back to live"). Does nothing otherwise. */
  revive(): void {
    if (this.stopped || !this.gave) return;
    this.gave = false;
    this.reopens = 0;
    this.open();
    this.input.onChange();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer !== null) this.cancel(this.timer);
    this.timer = null;
    this.stream?.close();
    this.stream = null;
  }

  private open(): void {
    if (this.stopped) return;
    this.stream?.close();
    const stream = this.make(this.input.url);
    this.stream = stream;
    stream.onopen = () => {
      if (this.stream !== stream) return;
      this.reopens = 0;
      this.input.onOpen();
    };
    stream.onerror = () => {
      // Only a stream the browser has given up on is ours to open again.
      if (this.stream !== stream || stream.readyState !== CLOSED) return;
      if (this.timer !== null) return;
      this.reopens += 1;
      if (this.reopens > MAX_REOPENS) {
        this.stream = null;
        this.gave = true;
        this.input.onChange();
        return;
      }
      const wait = Math.min(
        REOPEN_MAX_MS,
        REOPEN_BASE_MS * 2 ** (this.reopens - 1),
      );
      this.reopenAfter(wait);
    };
    stream.addEventListener("head", (event) => {
      if (this.stream !== stream) return;
      this.input.onHead(String(event.data));
      // A head went missing: ask for the stream afresh, after a pause.
      if (this.input.wantsResync() && this.timer === null) {
        this.reopenAfter(RESYNC_PAUSE_MS);
      }
    });
  }

  private reopenAfter(ms: number): void {
    this.stream?.close();
    this.timer = this.schedule(() => {
      this.timer = null;
      this.open();
    }, ms);
  }
}
