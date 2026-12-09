/**
 * Collects the sound of a video being prepared for posting (src/features/video/lib/sound-capture.ts).
 *
 * The video plays into this node only; it is not connected to the speakers, so nothing is heard. Every block of
 * samples is gathered into runs of BLOCK frames per channel and posted to the page, which encodes them. Kept as a file
 * served from the app itself, as the page's Content-Security-Policy allows scripts only from there.
 */
const BLOCK = 2048;

class VideoSoundCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.channels = null;
    this.filled = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) return true;
    if (!this.channels || this.channels.length !== input.length) {
      this.channels = input.map(() => new Float32Array(BLOCK));
      this.filled = 0;
    }
    const length = input[0].length;
    let at = 0;
    while (at < length) {
      const take = Math.min(length - at, BLOCK - this.filled);
      for (let c = 0; c < input.length; c++) {
        this.channels[c].set(input[c].subarray(at, at + take), this.filled);
      }
      this.filled += take;
      at += take;
      if (this.filled === BLOCK) {
        const full = this.channels;
        this.port.postMessage(
          full,
          full.map((channel) => channel.buffer),
        );
        this.channels = input.map(() => new Float32Array(BLOCK));
        this.filled = 0;
      }
    }
    return true;
  }
}

registerProcessor("video-sound-capture", VideoSoundCapture);
