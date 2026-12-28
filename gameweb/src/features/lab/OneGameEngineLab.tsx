import { Link } from "one";
import { Animation, Audio, Input, Scene, World } from "one/game";
import { useEffect, useRef, useState } from "react";

/**
 * One Game capability spike (branch `gameframework`).
 *
 * A runnable proof for the questions in docs/game-framework/ONE_GAME_CAPABILITY.md:
 * - a hand-built, two-joint skinned GLB (`SPROUT_GLB_BASE64`) with two glTF clips, clocked by `Animation.Player` and
 *   crossfaded by `Animation.Blend`;
 * - a custom character controller (WASD, gravity/jump, circle-vs-AABB and circle-vs-circle blocking with axis sliding)
 *   because the documented `one/game/physics` module has no character controller (and does not resolve in this One dev build);
 * - built-in pointer picking (`Scene.Pickable` + `world.read(Scene.Pointer)`), plus keyboard proximity interaction;
 * - synthesized chime through `Audio.clip` / `Audio.Source` / `Audio.play` and the ui bus, with a listener on the camera.
 *
 * Everything here is a lab. "Sprout" is the avatar; the Baku tree and café set are the existing spike assets.
 * There is no world host and no farm-game content.
 */

const SPIKE_ROOT = "/world-assets/spike";
const START: readonly [number, number, number] = [0, 0, 5];
const TREE_AT: readonly [number, number, number] = [-6.5, 0, -2.2];
const CAFE_AT: readonly [number, number, number] = [5.2, 0, -2.8];
const CRATE_AT: readonly [number, number, number] = [3.2, 0.6, 4.5];

const PLAYER_RADIUS = 0.38;
const PLAYER_SPEED = 4.2;
const GRAVITY = 16;
const JUMP_SPEED = 5.2;
const WORLD_LIMIT = 18;

// Obstacle footprints match the Baku assets' manifest bounds (cafe), the trunk, and the crate mesh.
const CAFE_BOX = { minX: 1.76, maxX: 8.98, minZ: -5.42, maxZ: -0.43 };
const CRATE_BOX = { minX: 2.6, maxX: 3.8, minZ: 3.9, maxZ: 5.1 };
const TREE_TRUNK = { x: TREE_AT[0], z: TREE_AT[2], radius: 0.82 };
const BOXES = [CAFE_BOX, CRATE_BOX];

const INITIAL_YAW = 0;
const INITIAL_PITCH = 0.55;
const INITIAL_RADIUS = 11;
const MIN_PITCH = 0.22;
const MAX_PITCH = 1.28;
const MIN_RADIUS = 5.5;
const MAX_RADIUS = 17;

type PickKind = "cafe" | "tree" | "crate";

const LABELS: Record<PickKind, string> = {
  cafe: "café terrace",
  tree: "apple tree",
  crate: "produce crate",
};

interface Interactable {
  kind: PickKind;
  x: number;
  z: number;
  range: number;
  hint: string;
  done: string;
  soundAt: [number, number, number];
}

const INTERACTABLES: Interactable[] = [
  {
    kind: "cafe",
    x: 5.0,
    z: 0.9,
    range: 3.2,
    hint: "Press E — ring the café bell",
    done: "Rang the café bell. A spatial chime played on the ui bus.",
    soundAt: [5.2, 1.4, 0.4],
  },
  {
    kind: "tree",
    x: TREE_AT[0],
    z: TREE_AT[2],
    range: 3.8,
    hint: "Press E — shake the apple tree",
    done: "Shook the apple tree. A spatial chime played at the trunk.",
    soundAt: [-6.5, 2.6, -2.2],
  },
  {
    kind: "crate",
    x: 3.2,
    z: 4.5,
    range: 2.0,
    hint: "Press E — inspect the produce crate",
    done: "Inspected the produce crate. A spatial chime played at the crate.",
    soundAt: [3.2, 1.1, 4.5],
  },
];

const DEFAULT_HINT = "Walk to the café terrace, produce crate or apple tree to interact.";

interface LabState {
  playerId: number;
  cameraId: number;
  status: string;
  engineError: string | null;
  rendererReady: boolean;
  loaded: { tree: boolean; cafe: boolean; sprout: boolean };
  pickLabels: Map<number, PickKind>;
  hover: string;
  pick: string;
  hint: string;
  action: string;
  yaw: number;
  pitch: number;
  radius: number;
  drag: { id: number; x: number; y: number } | null;
  vy: number;
  grounded: boolean;
  moving: boolean;
  blocked: boolean;
  cheerUntil: number;
  animTarget: "idle" | "wobble";
  blending: boolean;
  animTime: number;
  animSwitches: number;
  clips: { idle: number; wobble: number } | null;
  audioClip: number;
  audioPlays: number;
  interactions: number;
  px: number;
  py: number;
  pz: number;
  draws: number;
  instances: number;
  fps: number;
  lastFrameAt: number;
  lastPointer: {
    phase: string;
    target: number | null;
    hitEntity: number | null;
    hitDistance: number | null;
    x: number;
    y: number;
  } | null;
  pointerEvents: number;
  pointerHits: number;
  projected: { cafe: [number, number] | null; tree: [number, number] | null; crate: [number, number] | null };
}

interface Hud {
  status: string;
  engineError: string | null;
  rendererReady: boolean;
  loaded: { tree: boolean; cafe: boolean; sprout: boolean };
  hover: string;
  pick: string;
  hint: string;
  action: string;
  px: number;
  py: number;
  pz: number;
  grounded: boolean;
  moving: boolean;
  blocked: boolean;
  animTarget: "idle" | "wobble";
  blending: boolean;
  animTime: number;
  animSwitches: number;
  audioClip: number;
  audioPlays: number;
  interactions: number;
  draws: number;
  instances: number;
  fps: number;
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

/** 2D player circle against the walkable bounds, obstacle AABBs and the tree trunk circle. */
function collides(x: number, z: number): boolean {
  if (
    x < -WORLD_LIMIT + PLAYER_RADIUS ||
    x > WORLD_LIMIT - PLAYER_RADIUS ||
    z < -WORLD_LIMIT + PLAYER_RADIUS ||
    z > WORLD_LIMIT - PLAYER_RADIUS
  ) {
    return true;
  }
  for (const box of BOXES) {
    const cx = clamp(x, box.minX, box.maxX);
    const cz = clamp(z, box.minZ, box.maxZ);
    const dx = x - cx;
    const dz = z - cz;
    if (dx * dx + dz * dz < PLAYER_RADIUS * PLAYER_RADIUS) return true;
  }
  const tx = x - TREE_TRUNK.x;
  const tz = z - TREE_TRUNK.z;
  const reach = PLAYER_RADIUS + TREE_TRUNK.radius;
  return tx * tx + tz * tz < reach * reach;
}

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

/**
 * A short three-partial chime synthesized as a 16-bit mono WAV. This exercises the real encoded-bytes path of
 * `Audio.clip` (Web Audio `decodeAudioData`) without shipping a binary asset.
 */
function makeChimeWav(): ArrayBuffer {
  const sampleRate = 22_050;
  const seconds = 0.6;
  const samples = Math.round(sampleRate * seconds);
  const buffer = new ArrayBuffer(44 + samples * 2);
  const view = new DataView(buffer);
  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + samples * 2, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, "data");
  view.setUint32(40, samples * 2, true);
  for (let i = 0; i < samples; i++) {
    const t = i / sampleRate;
    const attack = Math.min(1, t / 0.008);
    const value =
      attack *
      Math.exp(-5.5 * t) *
      (0.42 * Math.sin(2 * Math.PI * 660 * t) +
        0.26 * Math.sin(2 * Math.PI * 990 * t) +
        0.16 * Math.sin(2 * Math.PI * 1320 * t));
    view.setInt16(44 + i * 2, Math.round(clamp(value, -1, 1) * 32_760), true);
  }
  return buffer;
}

function snapshotHud(s: LabState): Hud {
  return {
    status: s.status,
    engineError: s.engineError,
    rendererReady: s.rendererReady,
    loaded: { ...s.loaded },
    hover: s.hover,
    pick: s.pick,
    hint: s.hint,
    action: s.action,
    px: s.px,
    py: s.py,
    pz: s.pz,
    grounded: s.grounded,
    moving: s.moving,
    blocked: s.blocked,
    animTarget: s.animTarget,
    blending: s.blending,
    animTime: s.animTime,
    animSwitches: s.animSwitches,
    audioClip: s.audioClip,
    audioPlays: s.audioPlays,
    interactions: s.interactions,
    draws: s.draws,
    instances: s.instances,
    fps: s.fps,
  };
}

// A two-joint skinned sprout with two glTF clips ("Idle" and "Wobble"), generated for this spike.
// Nodes: RigRoot -> Root (joint 0) -> Tip (joint 1), plus the skinned SproutBody mesh.
// See docs/game-framework/ONE_GAME_CAPABILITY.md for how it was built and what it proves.
const SPROUT_GLB_BASE64 = "Z2xURgIAAABYHgAAvA8AAEpTT057ImFzc2V0Ijp7InZlcnNpb24iOiIyLjAiLCJnZW5lcmF0b3IiOiJDcmVhdG9uIGVuZ2luZSBzcGlrZSBoYW5kLWJ1aWx0IHNraW5uZWQgR0xCIn0sInNjZW5lIjowLCJzY2VuZXMiOlt7Im5hbWUiOiJTcHJvdXRTY2VuZSIsIm5vZGVzIjpbMCwzXX1dLCJub2RlcyI6W3sibmFtZSI6IlJpZ1Jvb3QiLCJjaGlsZHJlbiI6WzFdfSx7Im5hbWUiOiJSb290IiwiY2hpbGRyZW4iOlsyXX0seyJuYW1lIjoiVGlwIiwidHJhbnNsYXRpb24iOlswLjAsMC41LDAuMF19LHsibmFtZSI6IlNwcm91dEJvZHkiLCJtZXNoIjowLCJza2luIjowfV0sInNraW5zIjpbeyJuYW1lIjoiU3Byb3V0U2tpbiIsImpvaW50cyI6WzEsMl0sInNrZWxldG9uIjoxLCJpbnZlcnNlQmluZE1hdHJpY2VzIjoxNX1dLCJtZXNoZXMiOlt7Im5hbWUiOiJTcHJvdXQiLCJwcmltaXRpdmVzIjpbeyJhdHRyaWJ1dGVzIjp7IlBPU0lUSU9OIjowLCJOT1JNQUwiOjEsIkpPSU5UU18wIjoyLCJXRUlHSFRTXzAiOjN9LCJpbmRpY2VzIjo0LCJtYXRlcmlhbCI6MH0seyJhdHRyaWJ1dGVzIjp7IlBPU0lUSU9OIjo1LCJOT1JNQUwiOjYsIkpPSU5UU18wIjo3LCJXRUlHSFRTXzAiOjh9LCJpbmRpY2VzIjo5LCJtYXRlcmlhbCI6MH0seyJhdHRyaWJ1dGVzIjp7IlBPU0lUSU9OIjoxMCwiTk9STUFMIjoxMSwiSk9JTlRTXzAiOjEyLCJXRUlHSFRTXzAiOjEzfSwiaW5kaWNlcyI6MTQsIm1hdGVyaWFsIjoxfV19XSwibWF0ZXJpYWxzIjpbeyJuYW1lIjoiU3Byb3V0U3RlbSIsInBick1ldGFsbGljUm91Z2huZXNzIjp7ImJhc2VDb2xvckZhY3RvciI6WzAuMjIsMC40OCwwLjI1LDEuMF0sIm1ldGFsbGljRmFjdG9yIjowLjAsInJvdWdobmVzc0ZhY3RvciI6MC44fX0seyJuYW1lIjoiU3Byb3V0SGVhZCIsInBick1ldGFsbGljUm91Z2huZXNzIjp7ImJhc2VDb2xvckZhY3RvciI6WzAuODYsMC40OCwwLjIyLDEuMF0sIm1ldGFsbGljRmFjdG9yIjowLjAsInJvdWdobmVzc0ZhY3RvciI6MC42NX19XSwiYW5pbWF0aW9ucyI6W3sibmFtZSI6IklkbGUiLCJjaGFubmVscyI6W3sic2FtcGxlciI6MCwidGFyZ2V0Ijp7Im5vZGUiOjIsInBhdGgiOiJyb3RhdGlvbiJ9fV0sInNhbXBsZXJzIjpbeyJpbnB1dCI6MTYsIm91dHB1dCI6MTcsImludGVycG9sYXRpb24iOiJMSU5FQVIifV19LHsibmFtZSI6IldvYmJsZSIsImNoYW5uZWxzIjpbeyJzYW1wbGVyIjowLCJ0YXJnZXQiOnsibm9kZSI6MiwicGF0aCI6InJvdGF0aW9uIn19XSwic2FtcGxlcnMiOlt7ImlucHV0IjoxOCwib3V0cHV0IjoxOSwiaW50ZXJwb2xhdGlvbiI6IkxJTkVBUiJ9XX1dLCJhY2Nlc3NvcnMiOlt7ImJ1ZmZlclZpZXciOjAsImNvbXBvbmVudFR5cGUiOjUxMjYsImNvdW50IjoyNCwidHlwZSI6IlZFQzMiLCJtaW4iOlstMC4wOCwwLjEyNSwtMC4wOF0sIm1heCI6WzAuMDgsMC4zNzUsMC4wOF19LHsiYnVmZmVyVmlldyI6MSwiY29tcG9uZW50VHlwZSI6NTEyNiwiY291bnQiOjI0LCJ0eXBlIjoiVkVDMyJ9LHsiYnVmZmVyVmlldyI6MiwiY29tcG9uZW50VHlwZSI6NTEyMSwiY291bnQiOjI0LCJ0eXBlIjoiVkVDNCJ9LHsiYnVmZmVyVmlldyI6MywiY29tcG9uZW50VHlwZSI6NTEyNiwiY291bnQiOjI0LCJ0eXBlIjoiVkVDNCJ9LHsiYnVmZmVyVmlldyI6NCwiY29tcG9uZW50VHlwZSI6NTEyMywiY291bnQiOjM2LCJ0eXBlIjoiU0NBTEFSIn0seyJidWZmZXJWaWV3Ijo1LCJjb21wb25lbnRUeXBlIjo1MTI2LCJjb3VudCI6MjQsInR5cGUiOiJWRUMzIiwibWluIjpbLTAuMDY1LDAuNjc5OTk5OTk5OTk5OTk5OSwtMC4wNjVdLCJtYXgiOlswLjA2NSwxLjA0LDAuMDY1XX0seyJidWZmZXJWaWV3Ijo2LCJjb21wb25lbnRUeXBlIjo1MTI2LCJjb3VudCI6MjQsInR5cGUiOiJWRUMzIn0seyJidWZmZXJWaWV3Ijo3LCJjb21wb25lbnRUeXBlIjo1MTIxLCJjb3VudCI6MjQsInR5cGUiOiJWRUM0In0seyJidWZmZXJWaWV3Ijo4LCJjb21wb25lbnRUeXBlIjo1MTI2LCJjb3VudCI6MjQsInR5cGUiOiJWRUM0In0seyJidWZmZXJWaWV3Ijo5LCJjb21wb25lbnRUeXBlIjo1MTIzLCJjb3VudCI6MzYsInR5cGUiOiJTQ0FMQVIifSx7ImJ1ZmZlclZpZXciOjEwLCJjb21wb25lbnRUeXBlIjo1MTI2LCJjb3VudCI6MjQsInR5cGUiOiJWRUMzIiwibWluIjpbLTAuMDk1LDEuMzE5OTk5OTk5OTk5OTk5OCwtMC4wOTVdLCJtYXgiOlswLjA5NSwxLjUyLDAuMDk1XX0seyJidWZmZXJWaWV3IjoxMSwiY29tcG9uZW50VHlwZSI6NTEyNiwiY291bnQiOjI0LCJ0eXBlIjoiVkVDMyJ9LHsiYnVmZmVyVmlldyI6MTIsImNvbXBvbmVudFR5cGUiOjUxMjEsImNvdW50IjoyNCwidHlwZSI6IlZFQzQifSx7ImJ1ZmZlclZpZXciOjEzLCJjb21wb25lbnRUeXBlIjo1MTI2LCJjb3VudCI6MjQsInR5cGUiOiJWRUM0In0seyJidWZmZXJWaWV3IjoxNCwiY29tcG9uZW50VHlwZSI6NTEyMywiY291bnQiOjM2LCJ0eXBlIjoiU0NBTEFSIn0seyJidWZmZXJWaWV3IjoxNSwiY29tcG9uZW50VHlwZSI6NTEyNiwiY291bnQiOjIsInR5cGUiOiJNQVQ0In0seyJidWZmZXJWaWV3IjoxNiwiY29tcG9uZW50VHlwZSI6NTEyNiwiY291bnQiOjUsInR5cGUiOiJTQ0FMQVIiLCJtaW4iOlswLjBdLCJtYXgiOlsyLjBdfSx7ImJ1ZmZlclZpZXciOjE3LCJjb21wb25lbnRUeXBlIjo1MTI2LCJjb3VudCI6NSwidHlwZSI6IlZFQzQifSx7ImJ1ZmZlclZpZXciOjE4LCJjb21wb25lbnRUeXBlIjo1MTI2LCJjb3VudCI6NSwidHlwZSI6IlNDQUxBUiIsIm1pbiI6WzAuMF0sIm1heCI6WzEuMF19LHsiYnVmZmVyVmlldyI6MTksImNvbXBvbmVudFR5cGUiOjUxMjYsImNvdW50Ijo1LCJ0eXBlIjoiVkVDNCJ9XSwiYnVmZmVyVmlld3MiOlt7ImJ1ZmZlciI6MCwiYnl0ZU9mZnNldCI6MCwiYnl0ZUxlbmd0aCI6Mjg4LCJ0YXJnZXQiOjM0OTYyfSx7ImJ1ZmZlciI6MCwiYnl0ZU9mZnNldCI6Mjg4LCJieXRlTGVuZ3RoIjoyODgsInRhcmdldCI6MzQ5NjJ9LHsiYnVmZmVyIjowLCJieXRlT2Zmc2V0Ijo1NzYsImJ5dGVMZW5ndGgiOjk2LCJ0YXJnZXQiOjM0OTYyfSx7ImJ1ZmZlciI6MCwiYnl0ZU9mZnNldCI6NjcyLCJieXRlTGVuZ3RoIjozODQsInRhcmdldCI6MzQ5NjJ9LHsiYnVmZmVyIjowLCJieXRlT2Zmc2V0IjoxMDU2LCJieXRlTGVuZ3RoIjo3MiwidGFyZ2V0IjozNDk2M30seyJidWZmZXIiOjAsImJ5dGVPZmZzZXQiOjExMjgsImJ5dGVMZW5ndGgiOjI4OCwidGFyZ2V0IjozNDk2Mn0seyJidWZmZXIiOjAsImJ5dGVPZmZzZXQiOjE0MTYsImJ5dGVMZW5ndGgiOjI4OCwidGFyZ2V0IjozNDk2Mn0seyJidWZmZXIiOjAsImJ5dGVPZmZzZXQiOjE3MDQsImJ5dGVMZW5ndGgiOjk2LCJ0YXJnZXQiOjM0OTYyfSx7ImJ1ZmZlciI6MCwiYnl0ZU9mZnNldCI6MTgwMCwiYnl0ZUxlbmd0aCI6Mzg0LCJ0YXJnZXQiOjM0OTYyfSx7ImJ1ZmZlciI6MCwiYnl0ZU9mZnNldCI6MjE4NCwiYnl0ZUxlbmd0aCI6NzIsInRhcmdldCI6MzQ5NjN9LHsiYnVmZmVyIjowLCJieXRlT2Zmc2V0IjoyMjU2LCJieXRlTGVuZ3RoIjoyODgsInRhcmdldCI6MzQ5NjJ9LHsiYnVmZmVyIjowLCJieXRlT2Zmc2V0IjoyNTQ0LCJieXRlTGVuZ3RoIjoyODgsInRhcmdldCI6MzQ5NjJ9LHsiYnVmZmVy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FAAVABYAFAAWABcAXI/CPcP1qD9cj8I9XI/CPcP1qD9cj8K9XI/CPVyPwj9cj8K9XI/CPVyPwj9cj8I9XI/CvcP1qD9cj8K9XI/CvcP1qD9cj8I9XI/CvVyPwj9cj8I9XI/CvVyPwj9cj8K9XI/CvcP1qD9cj8I9XI/CPcP1qD9cj8I9XI/CPVyPwj9cj8I9XI/CvVyPwj9cj8I9XI/CPcP1qD9cj8K9XI/CvcP1qD9cj8K9XI/CvVyPwj9cj8K9XI/CPVyPwj9cj8K9XI/CvVyPwj9cj8I9XI/CPVyPwj9cj8I9XI/CPVyPwj9cj8K9XI/CvVyPwj9cj8K9XI/CvcP1qD9cj8K9XI/CPcP1qD9cj8K9XI/CPcP1qD9cj8I9XI/CvcP1qD9cj8I9AACAPwAAAAAAAAAAAACAPwAAAAAAAAAAAACAPwAAAAAAAAAAAACAPwAAAAAAAAAAAACAvwAAAAAAAAAAAACAvwAAAAAAAAAAAACAvwAAAAAAAAAAAACAvwAAAAAAAAAAAAAAAAAAAAAAAIA/AAAAAAAAAAAAAIA/AAAAAAAAAAAAAIA/AAAAAAAAAAAAAIA/AAAAAAAAAAAAAIC/AAAAAAAAAAAAAIC/AAAAAAAAAAAAAIC/AAAAAAAAAAAAAIC/AAAAAAAAgD8AAAAAAAAAAAAAgD8AAAAAAAAAAAAAgD8AAAAAAAAAAAAAgD8AAAAAAAAAAAAAgL8AAAAAAAAAAAAAgL8AAAAAAAAAAAAAgL8AAAAAAAAAAAAAgL8AAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAACAPwAAAAAAAAAAAAAAAAAAgD8AAAAAAAAAAAAAAAAAAIA/AAAAAAAAAAAAAAAAAACAPwAAAAAAAAAAAAAAAAAAgD8AAAAAAAAAAAAAAAAAAIA/AAAAAAAAAAAAAAAAAACAPwAAAAAAAAAAAAAAAAAAgD8AAAAAAAAAAAAAAAAAAIA/AAAAAAAAAAAAAAAAAACAPwAAAAAAAAAAAAAAAAAAgD8AAAAAAAAAAAAAAAAAAIA/AAAAAAAAAAAAAAAAAACAPwAAAAAAAAAAAAAAAAAAgD8AAAAAAAAAAAAAAAAAAIA/AAAAAAAAAAAAAAAAAACAPwAAAAAAAAAAAAAAAAAAgD8AAAAAAAAAAAAAAAAAAIA/AAAAAAAAAAAAAAAAAACAPwAAAAAAAAAAAAAAAAAAgD8AAAAAAAAAAAAAAAAAAIA/AAAAAAAAAAAAAAAAAACAPwAAAAAAAAAAAAAAAAAAgD8AAAAAAAAAAAAAAAAAAIA/AAAAAAAAAAAAAAAAAAABAAIAAAACAAMABAAFAAYABAAGAAcACAAJAAoACAAKAAsADAANAA4ADAAOAA8AEAARABIAEAASABMAFAAVABYAFAAWABcAAACAPwAAAAAAAAAAAAAAAAAAAAAAAIA/AAAAAAAAAAAAAAAAAAAAAAAAgD8AAAAAAAAAAAAAAAAAAAAAAACAPwAAgD8AAAAAAAAAAAAAAAAAAAAAAACAPwAAAAAAAAAAAAAAAAAAAAAAAIA/AAAAAAAAAAAAAAC/AAAAAAAAgD8AAAAAAAAAPwAAgD8AAMA/AAAAQAAAAAAAAAAAAAAAAAAAgD8AAAAAAAAAAPW2TD0Zrn8/AAAAAAAAAAAAAAAAAACAPwAAAAAAAAAA9bZMvRmufz8AAAAAAAAAAAAAAAAAAIA/AAAAAAAAgD4AAAA/AABAPwAAgD8AAAAAAAAAAAAAAAAAAIA/AAAAAAAAAAAQoIM+VWV3PwAAAAAAAAAAAAAAAAAAgD8AAAAAAAAAABCgg75VZXc/AAAAAAAAAAAAAAAAAACAPw==";

export function OneGameEngineLab() {
  const stateRef = useRef<LabState>({
    playerId: 0,
    cameraId: 0,
    status: "Booting One Game world…",
    engineError: null,
    rendererReady: false,
    loaded: { tree: false, cafe: false, sprout: false },
    pickLabels: new Map(),
    hover: "",
    pick: "",
    hint: DEFAULT_HINT,
    action: "",
    yaw: INITIAL_YAW,
    pitch: INITIAL_PITCH,
    radius: INITIAL_RADIUS,
    drag: null,
    vy: 0,
    grounded: true,
    moving: false,
    blocked: false,
    cheerUntil: 0,
    animTarget: "idle",
    blending: false,
    animTime: 0,
    animSwitches: 0,
    clips: null,
    audioClip: 0,
    audioPlays: 0,
    interactions: 0,
    px: START[0],
    py: START[1],
    pz: START[2],
    draws: 0,
    instances: 0,
    fps: 0,
    lastFrameAt: 0,
    lastPointer: null,
    pointerEvents: 0,
    pointerHits: 0,
    projected: { cafe: null, tree: null, crate: null },
  });
  const [hud, setHud] = useState<Hud>(() => snapshotHud(stateRef.current));

  const [{ world, camera }] = useState(() => {
    const s = stateRef.current;
    const world = World.create();
    world.use(Scene.defaults());

    const cameraId = world.spawn(
      Scene.Transform(Scene.lookAt([0, 6.7, 14.4], [0, 1.05, 5])),
      Scene.PerspectiveCamera({ fov: 0.8 }),
      Audio.Listener({ gain: 1 }),
    );
    s.cameraId = cameraId;

    world.spawn(
      Scene.Transform({ rotation: Scene.aim([-0.55, -1, 0.35]) }),
      Scene.DirectionalLight({ color: [1, 0.95, 0.85], illuminance: 68_000 }),
      Scene.Shadow({ size: 1024, softness: 2 }),
    );
    world.spawn(Scene.Volume(), Scene.Sky({ clouds: 0.55 }), Scene.Ambient(), Scene.Tonemap());

    const ground = Scene.mesh(Scene.geometry.box({ size: [44, 0.3, 44] }));
    world.spawn(
      Scene.Transform({ position: [0, -0.15, 0] }),
      Scene.Model({ mesh: ground, material: Scene.standard, color: Scene.color("#40573a") }),
    );

    // A warm path from the avatar's start toward the café; purely visual.
    const path = Scene.mesh(Scene.geometry.box({ size: [2.2, 0.05, 10] }));
    world.spawn(
      Scene.Transform({ position: [4.6, 0.026, 1.6] }),
      Scene.Model({ mesh: path, material: Scene.standard, color: Scene.color("#b39a70") }),
    );

    // The crate is a real obstacle for the controller and a pickable entity for pointer ray-picking.
    const crate = Scene.mesh(Scene.geometry.box({ size: [1.2, 1.2, 1.2] }));
    const crateId = world.spawn(
      Scene.Transform({ position: CRATE_AT }),
      Scene.Model({ mesh: crate, material: Scene.standard, color: Scene.color("#a8783f") }),
      Scene.Pickable({ shape: "box", halfExtents: [0.62, 0.62, 0.62], offset: [0, 0, 0] }),
      Scene.PointerTarget(),
    );
    s.pickLabels.set(crateId, "crate");

    // Audio buses exist even before a clip is loaded; keep one-shot chimes on the ui bus.
    world.set(Audio.Bus, { ...world.get(Audio.Bus), master: 0.9, ui: 0.8, sfx: 0.8 });

    // --- Custom character controller. one/game's physics API (docs/types) has no character controller. ---
    world.systems(
      World.system(
        (w, dt) => {
          const current = stateRef.current;
          const id = current.playerId;
          if (!id || !w.alive(id)) return;
          const keys = w.get(Input.keys);
          const transform = w.entity(id).get(Scene.Transform);
          const position = transform.position;
          const step = Math.min(dt, 0.05);

          const forward = (keys.pressed("KeyW") || keys.pressed("ArrowUp") ? 1 : 0) - (keys.pressed("KeyS") || keys.pressed("ArrowDown") ? 1 : 0);
          const strafe = (keys.pressed("KeyD") || keys.pressed("ArrowRight") ? 1 : 0) - (keys.pressed("KeyA") || keys.pressed("ArrowLeft") ? 1 : 0);
          const length = Math.hypot(forward, strafe);
          let blocked = false;

          if (length > 0) {
            const nf = forward / length;
            const ns = strafe / length;
            const fx = -Math.sin(current.yaw);
            const fz = -Math.cos(current.yaw);
            const rx = Math.cos(current.yaw);
            const rz = -Math.sin(current.yaw);
            const dx = (fx * nf + rx * ns) * PLAYER_SPEED * step;
            const dz = (fz * nf + rz * ns) * PLAYER_SPEED * step;

            // Resolve X then Z so pushing into a wall slides along it instead of stopping dead.
            if (dx !== 0) {
              if (collides(position.x + dx, position.z)) blocked = true;
              else position.x += dx;
            }
            if (dz !== 0) {
              if (collides(position.x, position.z + dz)) blocked = true;
              else position.z += dz;
            }
          }

          if (keys.justPressed("Space") && current.grounded) {
            current.vy = JUMP_SPEED;
            current.grounded = false;
          }
          current.vy -= GRAVITY * step;
          position.y += current.vy * step;
          if (position.y <= 0) {
            position.y = 0;
            current.vy = 0;
            current.grounded = true;
          }

          current.moving = length > 0;
          current.blocked = blocked;
          current.px = position.x;
          current.py = position.y;
          current.pz = position.z;
        },
        { schedule: World.Schedule.FixedUpdate },
      ),
    );

    // --- Camera follow/orbit, pointer picking, proximity interaction, animation control. ---
    world.systems(
      World.system(
        (w) => {
          const current = stateRef.current;

          for (const event of w.read(Scene.Pointer)) {
            const hitEntity = event.hit?.entity ?? null;
            const hitKind = hitEntity !== null ? current.pickLabels.get(hitEntity) : undefined;
            current.pointerEvents += 1;
            current.lastPointer = {
              phase: event.phase,
              target: event.target,
              hitEntity,
              hitDistance: event.hit ? Math.round(event.hit.distance * 100) / 100 : null,
              x: Math.round(event.viewport[0]),
              y: Math.round(event.viewport[1]),
            };
            if (event.phase === "down") {
              // An event that hits a Pickable must not start an orbit drag. In this One build the picked entity
              // arrives in `hit.entity`; `target` stayed null for Pickable entities in our test.
              if (event.target === null && hitEntity === null && event.button === 0) {
                current.drag = { id: event.pointerId, x: event.viewport[0], y: event.viewport[1] };
              }
            } else if (event.phase === "move") {
              if (current.drag && current.drag.id === event.pointerId) {
                const dx = event.viewport[0] - current.drag.x;
                const dy = event.viewport[1] - current.drag.y;
                current.drag.x = event.viewport[0];
                current.drag.y = event.viewport[1];
                current.yaw -= dx * 0.008;
                current.pitch = clamp(current.pitch + dy * 0.005, MIN_PITCH, MAX_PITCH);
              } else if (hitKind) {
                current.hover = LABELS[hitKind];
              }
            } else if (event.phase === "up" || event.phase === "cancel") {
              const wasDragging = current.drag?.id === event.pointerId;
              if (wasDragging) current.drag = null;
              if (event.phase === "up" && !wasDragging && hitEntity !== null) {
                const label = hitKind ? LABELS[hitKind] : `entity ${hitEntity}`;
                const distance = event.hit ? ` at ${event.hit.distance.toFixed(1)} m` : "";
                current.pointerHits += 1;
                current.hover = label;
                current.pick = `ray-picked ${label}${distance}`;
                current.action = "Pointer pick recorded. Press E near the café, tree or crate to interact.";
              }
            }
          }

          const playerAlive = current.playerId !== 0 && w.alive(current.playerId);
          const playerTransform = playerAlive ? w.entity(current.playerId).get(Scene.Transform) : undefined;
          const tx = playerTransform ? playerTransform.position.x : START[0];
          const ty = (playerTransform ? playerTransform.position.y : START[1]) + 1.05;
          const tz = playerTransform ? playerTransform.position.z : START[2];

          // Custom follow-orbit camera. Scene.orbitControls owns its target in a closure, so a follow target is
          // simpler as a system; it also lets a drag that starts on a pickable stay a click instead of orbiting.
          const cosPitch = Math.cos(current.pitch);
          const eye: [number, number, number] = [
            tx + Math.sin(current.yaw) * cosPitch * current.radius,
            ty + Math.sin(current.pitch) * current.radius,
            tz + Math.cos(current.yaw) * cosPitch * current.radius,
          ];
          const pose = Scene.lookAt(eye, [tx, ty, tz]);
          if (current.cameraId && w.alive(current.cameraId)) {
            const cameraTransform = w.entity(current.cameraId).get(Scene.Transform);
            cameraTransform.position.set(pose.position[0], pose.position[1], pose.position[2]);
            cameraTransform.rotation.set(pose.rotation[0], pose.rotation[1], pose.rotation[2], pose.rotation[3]);
          }

          // Scene.project exposes where a world point lands in CSS pixels; the test hook uses it to aim clicks.
          if (current.cameraId && w.alive(current.cameraId)) {
            current.projected = {
              cafe: Scene.project(w, current.cameraId, [CAFE_AT[0], 2.2, CAFE_AT[2]]),
              tree: Scene.project(w, current.cameraId, [TREE_AT[0], 3.0, TREE_AT[2]]),
              crate: Scene.project(w, current.cameraId, [CRATE_AT[0], 0.6, CRATE_AT[2]]),
            };
          }

          // Proximity interaction and the E key live in the focused canvas/window input, not in React handlers.
          let nearest: Interactable | null = null;
          if (playerTransform) {
            let best = Number.POSITIVE_INFINITY;
            for (const candidate of INTERACTABLES) {
              const distance = Math.hypot(playerTransform.position.x - candidate.x, playerTransform.position.z - candidate.z);
              if (distance <= candidate.range && distance < best) {
                best = distance;
                nearest = candidate;
              }
            }
          }
          current.hint = nearest ? nearest.hint : DEFAULT_HINT;

          if (nearest && w.get(Input.keys).justPressed("KeyE")) {
            if (current.audioClip !== 0) {
              Audio.play(w, current.audioClip, { at: nearest.soundAt, volume: 0.6, bus: "ui" });
              current.audioPlays += 1;
            }
            current.interactions += 1;
            current.cheerUntil = w.time + 1.1;
            current.action = nearest.done;
          }

          // Animated avatar: Idle while still, Wobble while moving or just after an interaction, with a 0.28 s crossfade.
          if (playerAlive && current.clips) {
            const blending = w.has(current.playerId, Animation.Blend);
            current.blending = blending;
            const desired: "idle" | "wobble" = current.moving || w.time < current.cheerUntil ? "wobble" : "idle";
            if (!blending && desired !== current.animTarget) {
              w.add(
                current.playerId,
                Animation.Blend({ to: desired === "wobble" ? current.clips.wobble : current.clips.idle, duration: 0.28 }),
              );
              current.animTarget = desired;
              current.animSwitches += 1;
              current.blending = true;
            }
            const player = w.entity(current.playerId).get(Animation.Player);
            current.animTime = player.time;
          }
        },
        { schedule: World.Schedule.Update },
      ),
    );

    return { world, camera: cameraId };
  });

  // Synthesize the chime, decode the embedded skinned GLB into clips + prefab, then load the two Baku GLBs.
  useEffect(() => {
    let cancelled = false;
    const s = stateRef.current;

    void (async () => {
      try {
        s.audioClip = Audio.clip(makeChimeWav());
      } catch (error) {
        s.action = `Could not register the chime clip: ${error instanceof Error ? error.message : String(error)}`;
      }
      if (cancelled) return;

      s.status = "Loading the skinned sprout GLB and Baku tree/café GLBs…";
      try {
        const sproutBytes = base64ToArrayBuffer(SPROUT_GLB_BASE64);
        const idle = Animation.clip({ glb: sproutBytes, animation: "Idle" });
        const wobble = Animation.clip({ glb: sproutBytes, animation: "Wobble" });
        const prefab = Scene.prefab(sproutBytes);
        s.clips = { idle, wobble };
        if (!s.playerId) {
          s.playerId = world.spawn(
            Scene.Transform({ position: START }),
            Scene.Instance({ prefab }),
            Animation.Player({ clip: idle, loop: true, playing: true, speed: 1 }),
          );
        }
        s.loaded.sprout = true;
      } catch (error) {
        s.action = `Skinned avatar failed: ${error instanceof Error ? error.message : String(error)}`;
      }

      const loadBaku = async (kind: "tree" | "cafe", origin: readonly [number, number, number], file: string, pick: Parameters<typeof Scene.Pickable>[0]) => {
        if (cancelled) return;
        try {
          const response = await fetch(`${SPIKE_ROOT}/${file}`, { cache: "no-store" });
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          const parts = Scene.glb(await response.arrayBuffer());
          if (parts.length === 0) throw new Error("no drawable parts");
          for (const part of parts) {
            const position = part.position ?? ([0, 0, 0] as const);
            const scale = part.scale ?? ([1, 1, 1] as const);
            const id = world.spawn(
              Scene.Transform({
                position: [position[0] + origin[0], position[1] + origin[1], position[2] + origin[2]],
                rotation: part.rotation,
                scale: [scale[0], scale[1], scale[2]],
              }),
              Scene.Model({ mesh: part.mesh, material: part.material, color: part.color }),
              Scene.Pickable(pick),
              Scene.PointerTarget(),
            );
            s.pickLabels.set(id, kind);
          }
          s.loaded[kind] = true;
        } catch (error) {
          s.action = `${kind} GLB failed: ${error instanceof Error ? error.message : String(error)}`;
        }
      };

      await Promise.all([
        loadBaku("tree", TREE_AT, "tree.glb", { shape: "cylinder", radius: 2.5, height: 6.6, offset: [0, 3.3, 0] }),
        loadBaku("cafe", CAFE_AT, "cafe-set.glb", { shape: "box", halfExtents: [3.7, 2.25, 2.6], offset: [0, 2.25, 0] }),
      ]);
      if (cancelled) return;
      const loadedCount = Number(s.loaded.tree) + Number(s.loaded.cafe);
      s.status =
        loadedCount === 2
          ? "One Game world running: 2 Baku GLBs + 1 skinned GLB (Idle/Wobble), custom controller, pointer picking, audio."
          : `One Game world running with ${loadedCount}/2 Baku GLBs loaded.`;
    })().catch((error) => {
      if (cancelled) return;
      s.engineError = error instanceof Error ? error.message : String(error);
      s.status = "The engine lab could not finish loading.";
    });

    return () => {
      cancelled = true;
    };
  }, [world]);

  // Wheel zoom only when the pointer is over the WebGPU canvas, so the HUD can still scroll on small screens.
  useEffect(() => {
    const onWheel = (event: WheelEvent) => {
      if (!(event.target instanceof HTMLCanvasElement)) return;
      event.preventDefault();
      const s = stateRef.current;
      s.radius = clamp(s.radius * Math.exp(event.deltaY * 0.0012), MIN_RADIUS, MAX_RADIUS);
    };
    window.addEventListener("wheel", onWheel, { passive: false });
    return () => window.removeEventListener("wheel", onWheel);
  }, []);

  // Poll the simulated state into React at 10 Hz; no per-frame React renders.
  useEffect(() => {
    const timer = window.setInterval(() => setHud(snapshotHud(stateRef.current)), 100);
    return () => window.clearInterval(timer);
  }, []);

  // Read-only test hook for the Playwright smoke test (see ONE_GAME_CAPABILITY.md). It exposes state, not controls.
  useEffect(() => {
    const scope = window as unknown as {
      __oneGameEngineLab?: { snapshot: () => Record<string, unknown> };
    };
    scope.__oneGameEngineLab = {
      snapshot: () => {
        const s = stateRef.current;
        return {
          status: s.status,
          engineError: s.engineError,
          rendererReady: s.rendererReady,
          loaded: { ...s.loaded },
          hover: s.hover,
          pick: s.pick,
          hint: s.hint,
          action: s.action,
          playerId: s.playerId,
          cameraId: s.cameraId,
          x: s.px,
          y: s.py,
          z: s.pz,
          grounded: s.grounded,
          moving: s.moving,
          blocked: s.blocked,
          animTarget: s.animTarget,
          blending: s.blending,
          animTime: s.animTime,
          animSwitches: s.animSwitches,
          audioPlays: s.audioPlays,
          interactions: s.interactions,
          lastPointer: s.lastPointer,
          pointerEvents: s.pointerEvents,
          pointerHits: s.pointerHits,
          projected: s.projected,
          keys: {
            w: world.get(Input.keys).pressed("KeyW"),
            d: world.get(Input.keys).pressed("KeyD"),
            space: world.get(Input.keys).pressed("Space"),
            e: world.get(Input.keys).pressed("KeyE"),
          },
        };
      },
    };
    return () => {
      delete scope.__oneGameEngineLab;
    };
  }, []);

  // One-shot chime from a real button click: a user gesture, so the browser may unlock the AudioContext.
  const playChime = () => {
    const s = stateRef.current;
    if (!s.audioClip) {
      s.action = "The chime clip is not registered yet.";
      return;
    }
    Audio.play(world, s.audioClip, { volume: 0.7, bus: "ui" });
    s.audioPlays += 1;
    s.action = `Chime queued on the ui bus (play ${s.audioPlays}).`;
  };

  const { loaded } = hud;
  const allLoaded = loaded.tree && loaded.cafe && loaded.sprout;

  return (
    <main className="relative min-h-dvh overflow-hidden bg-night" data-testid="one-game-engine-lab">
      <Scene.View
        cameras={camera}
        onError={(error) => {
          const s = stateRef.current;
          s.engineError = error.message;
        }}
        onFrame={(stats) => {
          const s = stateRef.current;
          s.draws = stats.draws;
          s.instances = stats.instances;
          if (s.lastFrameAt > 0 && stats.timestamp > s.lastFrameAt) {
            const instant = 1000 / (stats.timestamp - s.lastFrameAt);
            s.fps = s.fps === 0 ? instant : s.fps * 0.9 + instant * 0.1;
          }
          s.lastFrameAt = stats.timestamp;
        }}
        onReady={() => {
          stateRef.current.rendererReady = true;
        }}
        quality={Scene.quality.medium}
        style={{ position: "fixed", inset: 0 }}
        world={world}
      />
      <div className="pointer-events-none fixed inset-0 bg-gradient-to-b from-black/65 via-transparent to-black/75" />

      <div className="pointer-events-none relative z-10 mx-auto flex min-h-dvh max-w-6xl flex-col gap-3 p-4 pb-6">
        <div className="flex items-center justify-between gap-2">
          <Link className="btn btn-ghost btn-sm pointer-events-auto text-ink" href="/lab/world">
            ← World lab
          </Link>
          <span className="rounded-full bg-white/10 px-3 py-1 text-2xs font-semibold tracking-wide text-mint-ink uppercase">
            one/game × engine spike
          </span>
        </div>

        <section className="glass pointer-events-auto max-w-md rounded-2xl p-4">
          <h1 className="headline text-3xl">One Game engine spike</h1>
          <p className="mt-1 text-sm text-muted">
            A sprout avatar, a custom character controller, pointer ray-picking, skinned GLB clips and a chime — all in one
            live <span className="font-mono text-xs">one/game</span> world. WebGPU is required; there is no WebGL fallback.
          </p>
          <p className="mt-2 font-mono text-xs text-mint-ink" data-testid="engine-lab-status">
            {hud.status}
          </p>
          <p className="mt-1 font-mono text-2xs text-muted">
            {hud.rendererReady ? "renderer ready" : "renderer starting"} · {allLoaded ? "3/3 GLBs" : `${Number(loaded.tree) + Number(loaded.cafe) + Number(loaded.sprout)}/3 GLBs`} ·{" "}
            {Math.round(hud.fps)} fps · {hud.draws} draws · {hud.instances} instances
          </p>
          {hud.engineError ? (
            <p className="mt-1 text-xs text-warn" data-testid="engine-lab-error">
              Engine error: {hud.engineError}. Without WebGPU the 3D view cannot start; the HUD and controls remain visible.
            </p>
          ) : null}
        </section>

        <div className="flex flex-1 items-end">
          <section className="glass pointer-events-auto w-full max-w-md rounded-2xl p-4">
            <h2 className="text-2xs font-semibold tracking-wide text-muted uppercase">Controls</h2>
            <p className="mt-1 text-xs text-muted">
              <span className="text-ink">WASD / arrows</span> move · <span className="text-ink">Space</span> jump ·{" "}
              <span className="text-ink">drag</span> orbit · <span className="text-ink">wheel</span> zoom ·{" "}
              <span className="text-ink">E</span> interact · <span className="text-ink">click</span> a café / tree / crate to ray-pick.
            </p>
            <p className="mt-2 font-mono text-xs text-mint-ink" data-testid="engine-lab-hint">
              {hud.hint}
            </p>

            <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1 font-mono text-2xs">
              <dt className="text-muted">player x, y, z</dt>
              <dd data-testid="engine-lab-player">
                {hud.px.toFixed(2)}, {hud.py.toFixed(2)}, {hud.pz.toFixed(2)}
              </dd>
              <dt className="text-muted">grounded / moving / blocked</dt>
              <dd>
                <span data-testid="engine-lab-grounded">{hud.grounded ? "yes" : "no"}</span> /{" "}
                {hud.moving ? "yes" : "no"} / {hud.blocked ? "yes" : "no"}
              </dd>
              <dt className="text-muted">skinned glTF animation</dt>
              <dd data-testid="engine-lab-animation">
                {hud.animTarget === "idle" ? "Idle" : "Wobble"} · t={hud.animTime.toFixed(2)}s
                {hud.blending ? " · blending" : ""} · {hud.animSwitches} switches
              </dd>
              <dt className="text-muted">pointer pick</dt>
              <dd data-testid="engine-lab-pick">{hud.pick || "none yet"}</dd>
              <dt className="text-muted">hover</dt>
              <dd data-testid="engine-lab-hover">{hud.hover || "—"}</dd>
              <dt className="text-muted">audio</dt>
              <dd data-testid="engine-lab-audio">
                {hud.audioClip ? "chime clip registered" : "chime pending"} · plays {hud.audioPlays} · interactions {hud.interactions}
              </dd>
              <dt className="text-muted">built-in physics</dt>
              <dd data-testid="engine-lab-physics">
                Jolt subpath documented but not importable in this One build — see capability report
              </dd>
            </dl>

            {hud.action ? (
              <p className="mt-2 text-xs text-mint-ink" data-testid="engine-lab-action">
                {hud.action}
              </p>
            ) : null}

            <div className="mt-3 flex flex-wrap gap-2">
              <button
                className="btn btn-primary btn-sm pointer-events-auto"
                data-testid="engine-lab-sound-button"
                onClick={playChime}
                type="button"
              >
                Play chime (ui bus)
              </button>
            </div>

            <p className="mt-3 text-2xs text-muted">
              Character controller is app-level: a 0.38 m circle resolved against the café footprint, crate AABB, tree trunk
              and walkable bounds, with gravity, jump and axis sliding. Jolt supplies rigid bodies, colliders and raycasts,
              not a character controller.
            </p>
          </section>
        </div>
      </div>
    </main>
  );
}
