/**
 * What a live is made from: a picture source that can paint "now" into a canvas, whenever it is asked.
 *
 * Two are here. The test picture with a clock needs no camera: moving shapes, the time as digits, and the time again as
 * a row of squares a page can read back (`clock-code.ts`), so the delay of a live can be measured from the picture
 * alone. The camera is the person's own, asked for the way the browser asks. Both give a fixed size and rate.
 *
 * A source holds nothing but its own picture: a camera's stream or a canvas. `close` lets go of it, and may be called
 * twice. A source that can end by itself (a camera unplugged, or taken back by the system) says so through `ended`: a
 * live whose picture ended is over, not a picture that stays on the last frame.
 */

import { CODE_CELLS, codeCells, codeLayout } from "./clock-code.ts";
import { VideoStop } from "./video-copy.ts";

export interface LiveSource {
  kind: "clock" | "camera";
  width: number;
  height: number;
  /** Frames a second the picture is made at. */
  frameRate: number;
  /** Paints the picture of this moment (`nowMs` is the page's clock) over the whole canvas. */
  paint: (pen: OffscreenCanvasRenderingContext2D, nowMs: number) => void;
  /** True once the picture can no longer be made (never for the test picture). */
  ended: () => boolean;
  close: () => void;
}

const TEST_PICTURE = {
  width: 1280,
  height: 720,
  frameRate: 30,
} as const;

/** The time as people read it: hours, minutes, seconds and thousandths. */
function clockText(nowMs: number): string {
  const when = new Date(nowMs);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${two(when.getHours())}:${two(when.getMinutes())}:${two(when.getSeconds())}.${String(when.getMilliseconds()).padStart(3, "0")}`;
}

/** The test picture with a clock. */
export function openClockSource(
  size: { width: number; height: number; frameRate: number } = TEST_PICTURE,
): LiveSource {
  const { width, height, frameRate } = size;
  return {
    kind: "clock",
    width,
    height,
    frameRate,
    paint(pen, nowMs) {
      // A slow drifting background, so the picture is never one flat colour.
      const drift = (nowMs / 40) % 64;
      pen.fillStyle = "#0d1b2a";
      pen.fillRect(0, 0, width, height);
      pen.fillStyle = "#1b3a57";
      for (let x = -64; x < width + 64; x += 64) {
        pen.fillRect(x + drift, height * 0.3, 24, height * 0.7);
      }
      // A square that crosses the picture in four seconds, and a bar that turns once a second.
      const across = (nowMs % 4000) / 4000;
      pen.fillStyle = "#f0c040";
      const side = height / 5;
      pen.fillRect(across * (width - side), height * 0.55, side, side);
      pen.save();
      pen.translate(width * 0.82, height * 0.3);
      pen.rotate(((nowMs % 1000) / 1000) * Math.PI * 2);
      pen.fillStyle = "#e05a4f";
      pen.fillRect(-side / 2, -side / 14, side, side / 7);
      pen.restore();
      // The time as digits.
      pen.fillStyle = "#ffffff";
      pen.font = `${Math.round(height / 7)}px monospace`;
      pen.textBaseline = "middle";
      pen.fillText(clockText(nowMs), width * 0.06, height * 0.38);
      // The squares: a black strip along the top, then the time.
      const { cell, x, y } = codeLayout(width);
      pen.fillStyle = "#000000";
      pen.fillRect(0, 0, width, Math.round(y + cell + y));
      const cells = codeCells(nowMs);
      pen.fillStyle = "#ffffff";
      for (let i = 0; i < CODE_CELLS; i++) {
        if (!cells[i]) continue;
        const left = Math.round(x + i * cell);
        pen.fillRect(
          left,
          Math.round(y),
          Math.round(x + (i + 1) * cell) - left,
          Math.round(cell),
        );
      }
    },
    ended: () => false,
    close() {},
  };
}

/** What a camera needs of the browser; the page gives the real ones (`browserCamera`), a test its own. */
export interface CameraEnv {
  /** Null where the browser has no camera interface. */
  getUserMedia:
    | ((constraints: MediaStreamConstraints) => Promise<MediaStream>)
    | null;
  makeVideo: () => HTMLVideoElement;
}

function browserCamera(): CameraEnv {
  const devices = navigator.mediaDevices;
  return {
    getUserMedia: devices?.getUserMedia
      ? (constraints) => devices.getUserMedia(constraints)
      : null,
    makeVideo: () => document.createElement("video"),
  };
}

/**
 * The camera, as the browser asks the person for it. Refused or missing: `cannot-read`. Once open, a camera that stops
 * (unplugged, permission taken back, or the system needing it) is `ended`, so the live ends instead of showing the last
 * picture for ever.
 */
export async function openCameraSource(
  signal: AbortSignal,
  size: { width: number; height: number; frameRate: number } = TEST_PICTURE,
  env: CameraEnv = browserCamera(),
): Promise<LiveSource> {
  signal.throwIfAborted();
  if (!env.getUserMedia) throw new VideoStop("cannot-read");
  let stream: MediaStream;
  try {
    stream = await env.getUserMedia({
      video: {
        width: { ideal: size.width },
        height: { ideal: size.height },
        frameRate: { ideal: size.frameRate },
      },
      audio: false,
    });
  } catch {
    throw new VideoStop("cannot-read");
  }
  const video = env.makeVideo();
  const track = stream.getVideoTracks()[0];
  let lost = false;
  const onEnded = () => {
    lost = true;
  };
  track?.addEventListener("ended", onEnded);
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    track?.removeEventListener("ended", onEnded);
    for (const each of stream.getTracks()) each.stop();
    video.srcObject = null;
  };
  try {
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    await video.play();
    signal.throwIfAborted();
    const settings = track?.getSettings() ?? {};
    // The size the camera really gave, made even: encoders want even sides.
    const width = Math.max(
      16,
      (settings.width ?? video.videoWidth ?? size.width) & ~1,
    );
    const height = Math.max(
      16,
      (settings.height ?? video.videoHeight ?? size.height) & ~1,
    );
    return {
      kind: "camera",
      width,
      height,
      frameRate: size.frameRate,
      paint(pen) {
        pen.drawImage(video, 0, 0, width, height);
      },
      ended: () => lost || track?.readyState === "ended",
      close,
    };
  } catch (error) {
    close();
    throw error;
  }
}
