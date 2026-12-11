/**
 * The sound of a video being prepared, taken from the same playback that gives the picture: the video element plays
 * into a sound graph whose only listener is a capture node (public/assets/video-sound-capture.js), never the speakers,
 * so nothing is heard. Each block of samples is encoded at once and written into the sound's pack, segment by segment.
 *
 * The video then has no sound track when the sound graph cannot start (a browser starts one only after the person
 * has pressed something on the page, and a dropped file is not such a press), or when the source turns out silent
 * (a video with no sound plays silence into the graph).
 */

import {
  PackWriter,
  type WrittenSound,
} from "@creaton/core/storage/video-build.ts";
import { soundSamplesToKeep } from "@creaton/core/storage/video-encode-plan.ts";
import { type Frame, soundInit } from "@creaton/core/storage/video-mux.ts";
import type { TrackSealer } from "@creaton/core/storage/video-sealing.ts";
import { blobOf, setupBytes } from "./bytes";
import { HoldEdges } from "./sound-gap";
import {
  SOUND_BITS,
  SOUND_CHANNELS,
  SOUND_RATE,
  type SoundChoice,
} from "./support";

const WORKLET_URL = "/assets/video-sound-capture.js";
const START_WAIT_MS = 1_000;
/** How far the captured sound may drift from the picture before it is put back in step: a quarter of a second. */
const DRIFT = SOUND_RATE / 4;
/** Quieter than this everywhere is silence. */
const HEARD = 1e-4;

/** The sound once written: what the list needs, and the pack's segments as Blobs. */
export interface CapturedSound extends WrittenSound {
  blobs: Blob[];
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(null), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export class SoundCapture {
  /** Samples are taken only while this is true: from the first play until the video ends. */
  accepting = false;
  /** The edges of each hold, cut to the sample (`sound-gap.ts`). Starts as if held: the first play is a resume. */
  private readonly edges = new HoldEdges();
  private readonly context: AudioContext;
  private readonly video: HTMLVideoElement;
  private readonly choice: SoundChoice;
  private readonly wanted: number;
  private readonly onFail: (error: unknown) => void;
  private readonly encoder: AudioEncoder;
  private source: MediaElementAudioSourceNode | null = null;
  private node: AudioWorkletNode | null = null;
  private writer: PackWriter | null = null;
  private readonly sealer: TrackSealer | null;
  /** Segments being scrambled, in order: each waits for the one before it. */
  private chain: Promise<void> = Promise.resolve();
  private blobs: Blob[] = [];
  private received = 0;
  private heard = false;
  private failed: unknown = null;
  private closed = false;

  private constructor(input: {
    context: AudioContext;
    video: HTMLVideoElement;
    choice: SoundChoice;
    pictureMs: number;
    onFail: (error: unknown) => void;
    sealer: TrackSealer | null;
  }) {
    this.sealer = input.sealer;
    this.context = input.context;
    this.video = input.video;
    this.choice = input.choice;
    this.onFail = input.onFail;
    this.wanted = soundSamplesToKeep(0, input.pictureMs, SOUND_RATE).padSilence;
    this.encoder = new AudioEncoder({
      output: (chunk, meta) => this.take(chunk, meta),
      error: (error) => this.fail(error),
    });
    this.encoder.configure({
      codec: input.choice.codecString,
      sampleRate: SOUND_RATE,
      numberOfChannels: SOUND_CHANNELS,
      bitrate: SOUND_BITS,
    });
    // Nothing plays yet: the silence before the first sound is the player starting, not the video.
    this.edges.held();
  }

  /**
   * Starts listening to `video`, or gives null when the sound graph cannot start here: the video is then made without
   * sound. Nothing is left open when it gives null.
   */
  static async start(input: {
    video: HTMLVideoElement;
    choice: SoundChoice;
    pictureMs: number;
    onFail: (error: unknown) => void;
    /** For a private video: scrambles the sound's pack as it is written. */
    sealer?: TrackSealer | null;
  }): Promise<SoundCapture | null> {
    if (typeof AudioContext === "undefined") return null;
    let context: AudioContext | null = null;
    let capture: SoundCapture | null = null;
    try {
      context = new AudioContext({ sampleRate: SOUND_RATE });
      if (context.state !== "running") {
        await withTimeout(context.resume(), START_WAIT_MS);
      }
      if (context.state !== "running") throw new Error("no sound graph");
      await context.audioWorklet.addModule(WORKLET_URL);
      capture = new SoundCapture({
        ...input,
        sealer: input.sealer ?? null,
        context,
      });
      capture.listen();
      return capture;
    } catch {
      if (capture) capture.close();
      else if (context && context.state !== "closed") void context.close();
      return null;
    }
  }

  private listen(): void {
    const source = this.context.createMediaElementSource(this.video);
    const node = new AudioWorkletNode(this.context, "video-sound-capture", {
      numberOfInputs: 1,
      numberOfOutputs: 0,
      channelCount: SOUND_CHANNELS,
      channelCountMode: "explicit",
      channelInterpretation: "speakers",
    });
    node.port.onmessage = (event: MessageEvent<Float32Array[]>) =>
      this.block(event.data);
    source.connect(node);
    this.source = source;
    this.node = node;
  }

  /** The video paused for the encoders: sound after the pause is not the video's. */
  held(): void {
    this.edges.held();
  }

  /** The video was asked to play again: real sound starts with the first sample that is not the paused silence. */
  resumed(): void {
    this.edges.resumed(this.position());
  }

  /** Where the video is, in samples. */
  private position(): number {
    return Math.round(this.video.currentTime * SOUND_RATE);
  }

  private block(all: Float32Array[]): void {
    if (this.closed || this.failed || !this.accepting || all.length === 0)
      return;
    try {
      const { from, to } = this.edges.keep(all, all[0].length, this.position());
      if (to <= from) return;
      const channels =
        from === 0 && to === all[0].length
          ? all
          : all.map((channel) => channel.subarray(from, to));
      // Kept in step with the picture: a block that arrives well ahead of where the video is, is dropped; one that
      // arrives after a gap is preceded by silence. The hold edges above keep this to rare repairs.
      const expected = this.position();
      if (this.received - expected > DRIFT) return;
      if (expected - this.received > DRIFT)
        this.silence(expected - this.received);
      if (!this.heard) {
        this.heard = channels.some((channel) =>
          channel.some((sample) => Math.abs(sample) > HEARD),
        );
      }
      this.encode(channels, channels[0].length);
    } catch (error) {
      this.fail(error);
    }
  }

  /** Encodes `frames` samples per channel, never past the picture's length. */
  private encode(channels: readonly Float32Array[], frames: number): void {
    const count = Math.min(frames, this.wanted - this.received);
    if (count <= 0) return;
    const planar = new Float32Array(count * SOUND_CHANNELS);
    for (let c = 0; c < SOUND_CHANNELS; c++) {
      const from = channels[Math.min(c, channels.length - 1)];
      planar.set(from.subarray(0, count), c * count);
    }
    const data = new AudioData({
      format: "f32-planar",
      sampleRate: SOUND_RATE,
      numberOfFrames: count,
      numberOfChannels: SOUND_CHANNELS,
      timestamp: Math.round((this.received * 1e6) / SOUND_RATE),
      data: planar,
    });
    try {
      this.encoder.encode(data);
    } finally {
      data.close();
    }
    this.received += count;
  }

  private silence(frames: number): void {
    const block = SOUND_RATE / 10;
    const quiet = [new Float32Array(block)];
    for (let left = frames; left > 0; left -= block) {
      this.encode(quiet, Math.min(block, left));
    }
  }

  private take(chunk: EncodedAudioChunk, meta?: EncodedAudioChunkMetadata) {
    if (this.closed || this.failed) return;
    try {
      if (!this.writer) {
        const description = setupBytes(meta?.decoderConfig?.description);
        if (this.choice.codec === "aac" && !description) {
          throw new Error("the sound encoder gave no setup bytes");
        }
        this.writer = new PackWriter({
          init: soundInit({
            codec: this.choice.codec,
            channels: SOUND_CHANNELS,
            sampleRate: SOUND_RATE,
            description,
          }),
          timescale: SOUND_RATE,
          kind: "sound",
          ...(this.sealer ? { sealer: this.sealer } : {}),
        });
      }
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      const usual = this.choice.codec === "aac" ? 1024 : 960;
      const duration = chunk.duration
        ? Math.max(1, Math.round((chunk.duration * SOUND_RATE) / 1e6))
        : usual;
      const frame = { data, duration, key: true };
      if (this.sealer) {
        const writer = this.writer;
        this.chain = this.chain.then(() => this.addSealed(writer, frame));
        return;
      }
      const segment = this.writer.add(frame);
      if (segment) this.blobs.push(blobOf(segment.data));
    } catch (error) {
      this.fail(error);
    }
  }

  /** One packet into the sealed writer. Never rejects: a failure goes to `fail`, and later packets are let go. */
  private async addSealed(writer: PackWriter, frame: Frame): Promise<void> {
    try {
      if (this.closed || this.failed) return;
      const segment = await writer.addSealed(frame);
      if (segment) this.blobs.push(blobOf(segment.data));
    } catch (error) {
      this.fail(error);
    }
  }

  private fail(error: unknown): void {
    if (this.failed || this.closed) return;
    this.failed = error;
    this.onFail(error);
  }

  /**
   * Ends the sound: pads it with silence to the picture's length, flushes the encoder and closes the pack. Null when
   * the source was silent: the video then has no sound track.
   */
  async finish(): Promise<CapturedSound | null> {
    this.accepting = false;
    this.silence(
      soundSamplesToKeep(this.received, this.wantedMs(), SOUND_RATE).padSilence,
    );
    await this.encoder.flush();
    // The encoder has handed over every chunk: the scrambler has them all queued.
    await this.chain;
    if (this.failed) throw this.failed;
    if (!this.heard || !this.writer) return null;
    const { last, written } = this.sealer
      ? await this.writer.finishSealed()
      : this.writer.finish();
    this.blobs.push(blobOf(last.data));
    return { codecString: this.choice.codecString, written, blobs: this.blobs };
  }

  private wantedMs(): number {
    return (this.wanted * 1000) / SOUND_RATE;
  }

  /** Lets go of everything: the graph, the encoder and the segments kept so far. Safe to call twice. */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.accepting = false;
    if (this.node) this.node.port.onmessage = null;
    try {
      this.source?.disconnect();
      this.node?.disconnect();
    } catch {
      // Already apart.
    }
    if (this.encoder.state !== "closed") this.encoder.close();
    if (this.context.state !== "closed") void this.context.close();
    this.blobs = [];
  }
}
