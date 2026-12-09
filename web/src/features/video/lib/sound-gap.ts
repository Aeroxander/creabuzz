/**
 * The edges of a hold in the captured sound, cut to the sample.
 *
 * While a video is prepared, playback pauses whenever the encoders fall behind (a "hold") and goes on when they catch
 * up. The sound is captured in blocks of samples, and a hold starts and ends in the middle of a block: the block being
 * filled when the video paused holds real sound up to the pause and then silence, and the first block after it plays
 * again starts with silence. Taking or dropping whole blocks would cut holes in the posted sound, or add silence, at
 * every hold, and drift it away from the picture.
 *
 * A paused video plays exact zeros into the sound graph (real sound, even when quiet, is almost never exactly zero).
 * So from a hold until real sound comes back: trailing exact zeros are dropped while held, and leading exact zeros once
 * playing again. A source that is truly silent there would never "come back", so the gap also ends once the video
 * itself has played `GAP_LIMIT` samples past where it started again, still silent; the sound's own drift repair then
 * evens out the rest. The limit counts the video's own position, not the zeros received: a busy page can take longer
 * than that to start playing again, and those zeros are still the paused video's.
 *
 * Alias-free: `sound-gap.test.mjs` drives it under `node --test`.
 */

/** Once the video has played this many samples past where it started again, silence is the source's own. */
export const GAP_LIMIT = 4096;

/** The part of a block to keep: samples `from` (included) to `to` (not included). Empty when from >= to. */
export interface Keep {
  from: number;
  to: number;
}

function firstHeard(channels: readonly Float32Array[], frames: number): number {
  for (let i = 0; i < frames; i++) {
    for (const channel of channels) if (channel[i] !== 0) return i;
  }
  return frames;
}

function lastHeard(channels: readonly Float32Array[], frames: number): number {
  for (let i = frames - 1; i >= 0; i--) {
    for (const channel of channels) if (channel[i] !== 0) return i;
  }
  return -1;
}

export class HoldEdges {
  /** Between a hold's start and the first real sound after it. */
  private inGap = false;
  private playing = true;
  /** The video's position, in samples, when it was asked to play again. */
  private resumedAt = 0;

  /** The video paused for the encoders. */
  held(): void {
    this.inGap = true;
    this.playing = false;
  }

  /** The video was asked to play again from `atSample` (its position, in samples). */
  resumed(atSample: number): void {
    this.playing = true;
    this.resumedAt = atSample;
  }

  /**
   * Which samples of the next block (`frames` per channel) are real sound to keep. `atSample` is the video's position,
   * in samples, as the block arrives.
   */
  keep(
    channels: readonly Float32Array[],
    frames: number,
    atSample: number,
  ): Keep {
    if (!this.inGap) return { from: 0, to: frames };
    if (!this.playing) {
      // Real sound up to the pause, then the paused video's zeros.
      return { from: 0, to: lastHeard(channels, frames) + 1 };
    }
    const first = firstHeard(channels, frames);
    if (first < frames) {
      this.inGap = false;
      return { from: first, to: frames };
    }
    if (atSample - this.resumedAt > GAP_LIMIT) {
      // A source silent here: the gap ends, and this silence is its own.
      this.inGap = false;
      return { from: 0, to: frames };
    }
    return { from: frames, to: frames };
  }
}
