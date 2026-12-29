import { Link } from "one";
import { Animation, Audio, Input, Scene, World, type ModelViewerPart } from "one/game";
import { useEffect, useRef, useState } from "react";
import {
  AnimationStateMachine,
  CharacterController,
  FarmModel,
  InteractionManager,
  NavigationGrid,
  PathFollower,
  type CharacterEvents,
  type CollisionWorld,
  type FarmPlotSnapshot,
  type InteractionPoint,
} from "@creaton/game-play";

/**
 * One Game gameplay slice (branch `gameframework`).
 *
 * The engine spike (`/lab/engine`) proved the rendering/input/animation/audio primitives in one file. This lab moves the
 * reusable gameplay logic into the shared `@creaton/game-play` package (`packages/game-play`) and wires it into a small cozy loop:
 * - CharacterController + CollisionWorld: camera-relative movement, sprint, jump/gravity, circle-vs-box/circle collision,
 *   wall sliding and a ground-height seam;
 * - AnimationStateMachine: Idle / Walk / Run / Jump / Use driven by the simulated character, crossfaded on one avatar;
 * - InteractionManager: nearest-in-range prompts for four farm plots and the café bell;
 * - FarmModel: till -> plant -> water -> grow -> harvest with an inventory count (local lab state, not the host Garden);
 * - NavigationGrid + PathFollower: an NPC sprout walks the scene using A* paths around the café, crate and tree.
 *
 * One Game has no built-in character controller/navigation/state machine (`one/game/physics` is not resolvable in this
 * web build), so these are app-level, engine-agnostic modules. The reference host protocol remains separate and
 * authoritative; this lab is the gameplay layer seam that the real game can reuse.
 */

const SPIKE_ROOT = "/world-assets/spike";
const WORLD_LIMIT = 17;
const GRAVITY = 16;
const CAFE_AT = [5.2, 0, -2.8] as const;
const TREE_AT = [-6.5, 0, -2.2] as const;
const CRATE_AT = [3.2, 0.6, 4.5] as const;
const START_X = 0;
const START_Z = 5.6;
const DEFAULT_HINT = "WASD move · Shift run · Space jump · E interact · drag to orbit · wheel to zoom";
const DEFAULT_YAW = 0;
const DEFAULT_PITCH = 0.55;
const DEFAULT_RADIUS = 11.5;
const MIN_PITCH = 0.22;
const MAX_PITCH = 1.28;
const MIN_RADIUS = 5.5;
const MAX_RADIUS = 18;
const INTRO_CLOSED_KEY = "creaton.play.lab.introClosed";

const CAFE_BOX = { id: "cafe", minX: 1.76, maxX: 8.98, minZ: -5.42, maxZ: -0.43 };
const CRATE_BOX = { id: "crate", minX: 2.6, maxX: 3.8, minZ: 3.9, maxZ: 5.1 };
const TREE_TRUNK = { id: "tree", x: TREE_AT[0], z: TREE_AT[2], radius: 0.82 };

const COLLISION_WORLD: CollisionWorld = {
  bounds: { minX: -WORLD_LIMIT, maxX: WORLD_LIMIT, minZ: -WORLD_LIMIT, maxZ: WORLD_LIMIT },
  boxes: [CAFE_BOX, CRATE_BOX],
  circles: [TREE_TRUNK],
};

const PLOTS = [
  { id: "plot-north-west", x: -3.3, z: 2.1 },
  { id: "plot-north-east", x: -1.5, z: 2.1 },
  { id: "plot-south-west", x: -3.3, z: 3.9 },
  { id: "plot-south-east", x: -1.5, z: 3.9 },
] as const;

const GROW_SECONDS = 8;
const PLOT_INTERACTION_RADIUS = 1.35;
const CAFE_INTERACTION: InteractionPoint = {
  id: "cafe:bell",
  kind: "bell",
  x: 5.0,
  z: 0.9,
  radius: 2.8,
  prompt: "Ring the café bell",
};

const NPC_ROUTE = [
  { x: -9, z: 4 },
  { x: -9, z: -6 },
  { x: 0, z: -7 },
  { x: 0, z: 1 },
  { x: -1, z: 7 },
  { x: -9, z: 7 },
] as const;

type GlbPart = ModelViewerPart;

interface PlayState {
  playerId: number;
  npcId: number;
  cameraId: number;
  status: string;
  engineError: string | null;
  rendererReady: boolean;
  loaded: { tree: boolean; cafe: boolean; sprout: boolean; crops: boolean; npc: boolean };
  controller: CharacterController;
  animation: AnimationStateMachine;
  interaction: InteractionManager;
  navGrid: NavigationGrid;
  npcFollower: PathFollower;
  npcAnimation: AnimationStateMachine;
  npcWaypointIndex: number;
  npcPathLength: number;
  currentClip: string;
  npcCurrentClip: string;
  blending: boolean;
  npcBlending: boolean;
  animSwitches: number;
  npcAnimSwitches: number;
  animTime: number;
  clips: Record<string, number> | null;
  cameraYaw: number;
  cameraPitch: number;
  cameraRadius: number;
  focus: InteractionPoint | null;
  notice: string;
  lastEvents: CharacterEvents;
  blocked: boolean;
  interactions: number;
  audioPlays: number;
  audioClip: number;
  cropEntities: Map<string, { signature: string; ids: number[] }>;
  cropParts: { growing: GlbPart[] | null; ready: GlbPart[] | null };
  draws: number;
  instances: number;
  fps: number;
  lastFrameAt: number;
}

interface Hud {
  status: string;
  engineError: string | null;
  rendererReady: boolean;
  loaded: { tree: boolean; cafe: boolean; sprout: boolean; crops: boolean; npc: boolean };
  x: number;
  y: number;
  z: number;
  speed: number;
  grounded: boolean;
  blocked: boolean;
  animState: string;
  clip: string;
  blending: boolean;
  animSwitches: number;
  animTime: number;
  playerBusyWithUse: boolean;
  npcX: number;
  npcZ: number;
  npcMoving: boolean;
  npcClip: string;
  focusPrompt: string;
  focusKind: string;
  notice: string;
  inventory: Record<string, number>;
  plots: FarmPlotSnapshot[];
  interactions: number;
  audioPlays: number;
  draws: number;
  instances: number;
  fps: number;
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function makeChimeWav(): ArrayBuffer {
  const sampleRate = 22_050;
  const seconds = 0.6;
  const samples = Math.round(sampleRate * seconds);
  const buffer = new ArrayBuffer(44 + samples * 2);
  const view = new DataView(buffer);
  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
  };
  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + samples * 2, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, "data");
  view.setUint32(40, samples * 2, true);
  for (let i = 0; i < samples; i += 1) {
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

function createState(): PlayState {
  const navObstacles = [
    { ...CAFE_BOX },
    { ...CRATE_BOX },
    {
      id: "tree-trunk",
      minX: TREE_AT[0] - 0.95,
      maxX: TREE_AT[0] + 0.95,
      minZ: TREE_AT[2] - 0.95,
      maxZ: TREE_AT[2] + 0.95,
    },
  ];
  return {
    playerId: 0,
    npcId: 0,
    cameraId: 0,
    status: "Preparing the gameplay slice…",
    engineError: null,
    rendererReady: false,
    loaded: { tree: false, cafe: false, sprout: false, crops: false, npc: false },
    controller: new CharacterController(COLLISION_WORLD, {
      walkSpeed: 3.2,
      runSpeed: 5.2,
      jumpSpeed: 5.4,
      gravity: GRAVITY,
      radius: 0.38,
      spawn: { x: START_X, z: START_Z },
    }),
    animation: new AnimationStateMachine(),
    interaction: new InteractionManager(),
    navGrid: new NavigationGrid({
      minX: -WORLD_LIMIT,
      maxX: WORLD_LIMIT,
      minZ: -WORLD_LIMIT,
      maxZ: WORLD_LIMIT,
      cellSize: 1,
      obstacles: navObstacles,
      padding: 0.5,
    }),
    npcFollower: new PathFollower({ speed: 1.45, arrivalRadius: 0.15 }),
    npcAnimation: new AnimationStateMachine(),
    npcWaypointIndex: 0,
    npcPathLength: 0,
    currentClip: "Idle",
    npcCurrentClip: "Idle",
    blending: false,
    npcBlending: false,
    animSwitches: 0,
    npcAnimSwitches: 0,
    animTime: 0,
    clips: null,
    cameraYaw: DEFAULT_YAW,
    cameraPitch: DEFAULT_PITCH,
    cameraRadius: DEFAULT_RADIUS,
    focus: null,
    notice: "Walk to a plot and press E to start the farm loop, or ring the café bell.",
    lastEvents: { jumped: false, landed: false, collided: false },
    blocked: false,
    interactions: 0,
    audioPlays: 0,
    audioClip: 0,
    cropEntities: new Map(),
    cropParts: { growing: null, ready: null },
    draws: 0,
    instances: 0,
    fps: 0,
    lastFrameAt: 0,
  };
}

function snapshotHud(state: PlayState, farm: FarmModel): Hud {
  const player = state.controller.state;
  const snap = state.animation.snapshot;
  const npc = state.npcFollower.state;
  return {
    status: state.status,
    engineError: state.engineError,
    rendererReady: state.rendererReady,
    loaded: { ...state.loaded },
    x: player.x,
    y: player.y,
    z: player.z,
    speed: player.speed,
    grounded: player.grounded,
    blocked: state.blocked,
    animState: snap.state,
    clip: state.currentClip,
    blending: state.blending,
    animSwitches: state.animSwitches,
    animTime: state.animTime,
    playerBusyWithUse: snap.oneShot,
    npcX: npc.x,
    npcZ: npc.z,
    npcMoving: npc.speed > 0,
    npcClip: state.npcCurrentClip,
    focusPrompt: state.focus ? state.focus.prompt : "",
    focusKind: state.focus ? state.focus.kind : "",
    notice: state.notice,
    inventory: { ...farm.inventory },
    plots: farm.list(),
    interactions: state.interactions,
    audioPlays: state.audioPlays,
    draws: state.draws,
    instances: state.instances,
    fps: state.fps,
  };
}

export function OneGamePlayLab() {
  const [farm] = useState(() => new FarmModel(PLOTS, { growSeconds: GROW_SECONDS }));
  const stateRef = useRef<PlayState | null>(null);
  if (stateRef.current === null) stateRef.current = createState();
  const state = stateRef.current;
  const [hud, setHud] = useState<Hud>(() => snapshotHud(state, farm));
  const [infoOpen, setInfoOpen] = useState(() => {
    try {
      return window.localStorage.getItem(INTRO_CLOSED_KEY) !== "1";
    } catch {
      return true;
    }
  });
  const dragRef = useRef<{ id: number; x: number; y: number } | null>(null);

  const setInfo = (open: boolean) => {
    setInfoOpen(open);
    try {
      window.localStorage.setItem(INTRO_CLOSED_KEY, open ? "0" : "1");
    } catch {
      // Storage may be unavailable; the toggle still works for this page session.
    }
  };

  const [{ world, camera }] = useState(() => {
    const world = World.create();
    world.use(Scene.defaults());

    const cameraId = world.spawn(
      Scene.Transform(Scene.lookAt([0, 7, 14], [0, 1, 5])),
      Scene.PerspectiveCamera({ fov: 0.8 }),
      Audio.Listener({ gain: 1 }),
    );
    state.cameraId = cameraId;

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

    // A warm path from the start toward the café, purely visual.
    const path = Scene.mesh(Scene.geometry.box({ size: [2.2, 0.05, 12] }));
    world.spawn(
      Scene.Transform({ position: [4.6, 0.026, 2.2] }),
      Scene.Model({ mesh: path, material: Scene.standard, color: Scene.color("#b39a70") }),
    );

    // Four soil plots for the farm loop (the crops are added/removed as the FarmModel changes).
    const soil = Scene.mesh(Scene.geometry.box({ size: [1.7, 0.12, 1.7] }));
    for (const plot of PLOTS) {
      world.spawn(
        Scene.Transform({ position: [plot.x, 0.06, plot.z] }),
        Scene.Model({ mesh: soil, material: Scene.standard, color: Scene.color("#6b4a33") }),
      );
    }

    // A low fence around the garden edge is decorative only; it has no collision and is not in the nav grid.
    const post = Scene.mesh(Scene.geometry.box({ size: [0.12, 0.55, 0.12] }));
    for (const [x, z] of [
      [-4.4, 1.2],
      [-4.4, 4.8],
      [-0.4, 1.2],
      [-0.4, 4.8],
    ] as const) {
      world.spawn(
        Scene.Transform({ position: [x, 0.275, z] }),
        Scene.Model({ mesh: post, material: Scene.standard, color: Scene.color("#8f6b46") }),
      );
    }

    world.set(Audio.Bus, { ...world.get(Audio.Bus), master: 0.9, ui: 0.8, sfx: 0.8 });

    // --- FixedUpdate: reusable gameplay modules drive the player, NPC, focus and E interactions. ---
    world.systems(
      World.system(
        (w, dt) => {
          const current = state;
          const keys = w.get(Input.keys);
          const step = Math.min(Math.max(dt, 0), 0.05);

          const forward =
            (keys.pressed("KeyW") || keys.pressed("ArrowUp") ? 1 : 0) -
            (keys.pressed("KeyS") || keys.pressed("ArrowDown") ? 1 : 0);
          const strafe =
            (keys.pressed("KeyD") || keys.pressed("ArrowRight") ? 1 : 0) -
            (keys.pressed("KeyA") || keys.pressed("ArrowLeft") ? 1 : 0);
          const fx = -Math.sin(current.cameraYaw);
          const fz = -Math.cos(current.cameraYaw);
          const rx = Math.cos(current.cameraYaw);
          const rz = -Math.sin(current.cameraYaw);
          const moveX = fx * forward + rx * strafe;
          const moveZ = fz * forward + rz * strafe;
          const sprint = keys.pressed("ShiftLeft") || keys.pressed("ShiftRight");
          const jump = keys.justPressed("Space");
          const playerState = current.controller.update(step, { moveX, moveZ, sprint, jump });
          current.lastEvents = { ...current.controller.events };
          current.blocked = current.controller.events.collided;

          if (current.playerId && w.alive(current.playerId)) {
            const transform = w.entity(current.playerId).get(Scene.Transform);
            transform.position.set(playerState.x, playerState.y, playerState.z);
            transform.rotation.set(...Scene.turn(playerState.yaw));
          }

          // NPC: follow an A* route between fixed waypoints, wrapping around the garden.
          if (current.npcId && w.alive(current.npcId)) {
            const follower = current.npcFollower;
            if (follower.state.done) {
              const nextIndex = (current.npcWaypointIndex + 1) % NPC_ROUTE.length;
              const target = NPC_ROUTE[nextIndex]!;
              const path = current.navGrid.findPath({ x: follower.state.x, z: follower.state.z }, target);
              if (path.length > 0) {
                follower.setPath(path);
                current.npcWaypointIndex = nextIndex;
                current.npcPathLength = path.length;
              }
            }
            follower.update(step);
            const transform = w.entity(current.npcId).get(Scene.Transform);
            transform.position.set(follower.state.x, 0, follower.state.z);
            transform.rotation.set(...Scene.turn(follower.state.yaw));
          }

          // Interaction focus: nearest grass plot or the café bell within range.
          const targets: InteractionPoint[] = farm.list().map((plot) => {
            const info = farm.nextAction(plot.id);
            return {
              id: `plot:${plot.id}`,
              kind: "plot",
              x: plot.x,
              z: plot.z,
              radius: PLOT_INTERACTION_RADIUS,
              prompt: info ? info.prompt : "Turnip is growing…",
            };
          });
          targets.push(CAFE_INTERACTION);
          current.interaction.setTargets(targets);
          current.focus = current.interaction.update({ x: playerState.x, z: playerState.z });

          if (keys.justPressed("KeyE") && current.focus) {
            const focused = current.focus;
            if (focused.kind === "plot") {
              const plotId = focused.id.slice("plot:".length);
              const info = farm.nextAction(plotId);
              if (!info) {
                current.notice = "The turnip is still growing. Give it a moment.";
              } else {
                const result = farm.apply(plotId, info.action);
                if (result.ok) {
                  current.animation.triggerUse();
                  current.interactions += 1;
                  current.notice =
                    info.action === "harvest"
                      ? `Harvested a turnip! Inventory: ${farm.inventory.turnip ?? 0}.`
                      : `${info.prompt} done.`;
                  if (current.audioClip) {
                    Audio.play(w, current.audioClip, { at: [focused.x, 0.7, focused.z], volume: 0.5, bus: "ui" });
                    current.audioPlays += 1;
                  }
                } else {
                  current.notice = `Could not ${info.action}: ${result.error ?? "unavailable"}.`;
                }
              }
            } else if (focused.kind === "bell") {
              current.animation.triggerUse();
              current.interactions += 1;
              current.notice = "Rang the café bell. A spatial chime played on the ui bus.";
              if (current.audioClip) {
                Audio.play(w, current.audioClip, { at: [5.2, 1.4, 0.4], volume: 0.65, bus: "ui" });
                current.audioPlays += 1;
              }
            }
          }
        },
        { schedule: World.Schedule.FixedUpdate },
      ),
    );

    // --- Update: follow/orbit camera and the animation state machines driving real Animation.Blend transitions. ---
    world.systems(
      World.system(
        (w, dt) => {
          const current = state;
          const step = Math.min(Math.max(dt, 0), 0.05);
          const player = current.controller.state;

          const tx = player.x;
          const ty = player.y + 1.05;
          const tz = player.z;
          const cosPitch = Math.cos(current.cameraPitch);
          const eye: [number, number, number] = [
            tx + Math.sin(current.cameraYaw) * cosPitch * current.cameraRadius,
            ty + Math.sin(current.cameraPitch) * current.cameraRadius,
            tz + Math.cos(current.cameraYaw) * cosPitch * current.cameraRadius,
          ];
          const pose = Scene.lookAt(eye, [tx, ty, tz]);
          if (current.cameraId && w.alive(current.cameraId)) {
            const cameraTransform = w.entity(current.cameraId).get(Scene.Transform);
            cameraTransform.position.set(pose.position[0], pose.position[1], pose.position[2]);
            cameraTransform.rotation.set(pose.rotation[0], pose.rotation[1], pose.rotation[2], pose.rotation[3]);
          }

          const clips = current.clips;
          if (clips && current.playerId && w.alive(current.playerId)) {
            const snap = current.animation.update(step, {
              speed: player.speed,
              grounded: player.grounded,
              verticalVelocity: player.vy,
            });
            const blending = w.has(current.playerId, Animation.Blend);
            current.blending = blending;
            if (!blending && snap.clip !== current.currentClip) {
              const to = clips[snap.clip] ?? clips.Idle;
              if (to !== undefined) {
                w.add(current.playerId, Animation.Blend({ to, duration: Math.max(snap.fade, 0.12) }));
                current.currentClip = snap.clip;
                current.animSwitches += 1;
                current.blending = true;
              }
            }
            const playerClip = w.entity(current.playerId).get(Animation.Player);
            if (playerClip) {
              playerClip.speed = snap.playbackRate;
              current.animTime = playerClip.time;
            }
          }

          if (clips && current.npcId && w.alive(current.npcId)) {
            const npcSnap = current.npcAnimation.update(step, {
              speed: current.npcFollower.state.speed,
              grounded: true,
            });
            const blending = w.has(current.npcId, Animation.Blend);
            current.npcBlending = blending;
            if (!blending && npcSnap.clip !== current.npcCurrentClip) {
              const to = clips[npcSnap.clip] ?? clips.Idle;
              if (to !== undefined) {
                w.add(current.npcId, Animation.Blend({ to, duration: Math.max(npcSnap.fade, 0.12) }));
                current.npcCurrentClip = npcSnap.clip;
                current.npcAnimSwitches += 1;
                current.npcBlending = true;
              }
            }
            const npcClip = w.entity(current.npcId).get(Animation.Player);
            if (npcClip) npcClip.speed = npcSnap.playbackRate;
          }
        },
        { schedule: World.Schedule.Update },
      ),
    );

    return { world, camera: cameraId };
  });

  // Load the avatar (five clips), Baku tree/café, crop stages and spawn the player + NPC.
  useEffect(() => {
    let cancelled = false;
    const current = state;
    void (async () => {
      try {
        current.audioClip = Audio.clip(makeChimeWav());
      } catch (error) {
        current.notice = `Could not register the chime: ${error instanceof Error ? error.message : String(error)}`;
      }

      try {
        const response = await fetch(`${SPIKE_ROOT}/sprout.glb`, { cache: "no-store" });
        if (!response.ok) throw new Error(`sprout HTTP ${response.status}`);
        const bytes = await response.arrayBuffer();
        if (cancelled) return;
        const clips: Record<string, number> = {
          Idle: Animation.clip({ glb: bytes, animation: "Idle" }),
          Walk: Animation.clip({ glb: bytes, animation: "Walk" }),
          Run: Animation.clip({ glb: bytes, animation: "Run" }),
          Jump: Animation.clip({ glb: bytes, animation: "Jump" }),
          Use: Animation.clip({ glb: bytes, animation: "Use" }),
        };
        current.clips = clips;
        const prefab = Scene.prefab(bytes);
        if (!current.playerId) {
          current.playerId = world.spawn(
            Scene.Transform({ position: [START_X, 0, START_Z] }),
            Scene.Instance({ prefab }),
            Animation.Player({ clip: clips.Idle, loop: true, playing: true, speed: 1 }),
          );
        }
        current.loaded.sprout = true;
        if (!current.npcId) {
          current.npcFollower.setPath([NPC_ROUTE[0]]);
          current.npcId = world.spawn(
            Scene.Transform({ position: [NPC_ROUTE[0].x, 0, NPC_ROUTE[0].z] }),
            Scene.Instance({ prefab }),
            Animation.Player({ clip: clips.Idle, loop: true, playing: true, speed: 1 }),
          );
          current.loaded.npc = true;
        }
      } catch (error) {
        current.engineError = `Avatar could not load: ${error instanceof Error ? error.message : String(error)}`;
      }

      const loadParts = async (file: string): Promise<GlbPart[]> => {
        const response = await fetch(`${SPIKE_ROOT}/${file}`, { cache: "no-store" });
        if (!response.ok) throw new Error(`${file} HTTP ${response.status}`);
        return Scene.glb(await response.arrayBuffer());
      };
      const spawnStatic = (parts: GlbPart[], origin: readonly [number, number, number]) => {
        for (const part of parts) {
          const position = part.position ?? ([0, 0, 0] as const);
          const scale = part.scale ?? ([1, 1, 1] as const);
          world.spawn(
            Scene.Transform({
              position: [position[0] + origin[0], position[1] + origin[1], position[2] + origin[2]],
              rotation: part.rotation,
              scale: [scale[0], scale[1], scale[2]],
            }),
            Scene.Model({ mesh: part.mesh, material: part.material, color: part.color }),
          );
        }
      };

      try {
        const [treeParts, cafeParts] = await Promise.all([loadParts("tree.glb"), loadParts("cafe-set.glb")]);
        if (cancelled) return;
        spawnStatic(treeParts, TREE_AT);
        spawnStatic(cafeParts, CAFE_AT);
        current.loaded.tree = true;
        current.loaded.cafe = true;
      } catch (error) {
        current.engineError = `Scenery could not load: ${error instanceof Error ? error.message : String(error)}`;
      }

      try {
        const [growing, ready] = await Promise.all([
          loadParts("crop-turnip-stage-2.glb"),
          loadParts("crop-turnip-stage-5.glb"),
        ]);
        if (cancelled) return;
        current.cropParts = { growing, ready };
        current.loaded.crops = true;
      } catch (error) {
        current.engineError = `Crops could not load: ${error instanceof Error ? error.message : String(error)}`;
      }

      if (cancelled) return;
      current.status = "Gameplay slice running: controller, animation states, farm plots, interactions and NPC A* navigation.";
    })().catch((error: unknown) => {
      current.engineError = error instanceof Error ? error.message : String(error);
      current.status = "The gameplay lab could not finish loading.";
    });
    return () => {
      cancelled = true;
    };
  }, [state, world]);

  // Pointer orbit + wheel zoom (canvas only, so the HUD stays scrollable and clickable).
  useEffect(() => {
    const isCanvas = (target: EventTarget | null): target is HTMLCanvasElement => target instanceof HTMLCanvasElement;
    const down = (event: PointerEvent) => {
      if (event.button !== 0 || !isCanvas(event.target)) return;
      event.preventDefault();
      dragRef.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
    };
    const move = (event: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || drag.id !== event.pointerId) return;
      const dx = event.clientX - drag.x;
      const dy = event.clientY - drag.y;
      drag.x = event.clientX;
      drag.y = event.clientY;
      state.cameraYaw -= dx * 0.008;
      state.cameraPitch = clamp(state.cameraPitch + dy * 0.005, MIN_PITCH, MAX_PITCH);
    };
    const up = (event: PointerEvent) => {
      if (dragRef.current?.id === event.pointerId) dragRef.current = null;
    };
    const wheel = (event: WheelEvent) => {
      if (!isCanvas(event.target)) return;
      event.preventDefault();
      state.cameraRadius = clamp(state.cameraRadius * Math.exp(event.deltaY * 0.0012), MIN_RADIUS, MAX_RADIUS);
    };
    window.addEventListener("pointerdown", down);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    window.addEventListener("wheel", wheel, { passive: false });
    return () => {
      window.removeEventListener("pointerdown", down);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      window.removeEventListener("wheel", wheel);
    };
  }, [state]);

  // Tick growth + keep crop entities and the React HUD in sync at 10 Hz (no per-frame React renders).
  useEffect(() => {
    const spawnCrop = (parts: GlbPart[], x: number, z: number): number[] => {
      const ids: number[] = [];
      for (const part of parts) {
        const position = part.position ?? ([0, 0, 0] as const);
        const scale = part.scale ?? ([1, 1, 1] as const);
        ids.push(
          world.spawn(
            Scene.Transform({
              position: [x + position[0] * 1.3, position[1] * 1.3, z + position[2] * 1.3],
              rotation: part.rotation,
              scale: [scale[0] * 1.3, scale[1] * 1.3, scale[2] * 1.3],
            }),
            Scene.Model({ mesh: part.mesh, material: part.material, color: part.color }),
          ),
        );
      }
      return ids;
    };

    const sync = () => {
      farm.tick();
      const plots = farm.list();
      const parts = state.cropParts;
      for (const plot of plots) {
        const desired = plot.state === "ready" ? "ready" : plot.state === "seeded" || plot.state === "watered" ? "growing" : "none";
        const existing = state.cropEntities.get(plot.id);
        if (existing && existing.signature === desired) continue;
        if (existing) for (const id of existing.ids) world.despawn(id);
        if (desired === "none") {
          state.cropEntities.delete(plot.id);
          continue;
        }
        const source = desired === "ready" ? parts.ready : parts.growing;
        if (!source) {
          state.cropEntities.delete(plot.id);
          continue;
        }
        state.cropEntities.set(plot.id, { signature: desired, ids: spawnCrop(source, plot.x, plot.z) });
      }
      setHud(snapshotHud(state, farm));
    };
    sync();
    const timer = window.setInterval(sync, 100);
    return () => window.clearInterval(timer);
  }, [farm, state, world]);

  // Read-only test hook for browser verification (state, never controls).
  useEffect(() => {
    const scope = window as unknown as {
      __oneGamePlayLab?: { snapshot: () => Record<string, unknown> };
    };
    scope.__oneGamePlayLab = {
      snapshot: () => {
        const current = state;
        const player = current.controller.state;
        const npc = current.npcFollower.state;
        return {
          status: current.status,
          engineError: current.engineError,
          rendererReady: current.rendererReady,
          loaded: { ...current.loaded },
          player: {
            x: player.x,
            y: player.y,
            z: player.z,
            yaw: player.yaw,
            speed: player.speed,
            grounded: player.grounded,
            events: { ...current.lastEvents },
          },
          animation: {
            state: current.animation.snapshot.state,
            clip: current.currentClip,
            blending: current.blending,
            switches: current.animSwitches,
            time: current.animTime,
          },
          npc: {
            x: npc.x,
            z: npc.z,
            yaw: npc.yaw,
            speed: npc.speed,
            done: npc.done,
            animation: current.npcCurrentClip,
            waypointIndex: current.npcWaypointIndex,
            pathLength: current.npcPathLength,
          },
          focus: current.focus ? { id: current.focus.id, kind: current.focus.kind, prompt: current.focus.prompt } : null,
          notice: current.notice,
          inventory: { ...farm.inventory },
          plots: farm.list(),
          interactions: current.interactions,
          audioPlays: current.audioPlays,
          draws: current.draws,
          instances: current.instances,
          fps: current.fps,
          keys: {
            w: world.get(Input.keys).pressed("KeyW"),
            shift: world.get(Input.keys).pressed("ShiftLeft") || world.get(Input.keys).pressed("ShiftRight"),
            space: world.get(Input.keys).pressed("Space"),
            e: world.get(Input.keys).pressed("KeyE"),
          },
        };
      },
    };
    return () => {
      delete scope.__oneGamePlayLab;
    };
  }, [state, world, farm]);

  const resetPosition = () => {
    state.controller.teleport(START_X, START_Z, 0);
    state.animation.reset();
    state.notice = "Moved back to the garden start.";
    // A focused button would otherwise swallow Space (it activates the button instead of jumping).
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  };

  return (
    <main className="relative min-h-dvh overflow-hidden bg-night" data-testid="one-game-play-lab">
      <Scene.View
        cameras={camera}
        onError={(error) => {
          state.engineError = error.message;
        }}
        onFrame={(stats) => {
          state.draws = stats.draws;
          state.instances = stats.instances;
          if (state.lastFrameAt > 0 && stats.timestamp > state.lastFrameAt) {
            const instant = 1000 / (stats.timestamp - state.lastFrameAt);
            state.fps = state.fps === 0 ? instant : state.fps * 0.9 + instant * 0.1;
          }
          state.lastFrameAt = stats.timestamp;
        }}
        onReady={() => {
          state.rendererReady = true;
        }}
        quality={Scene.quality.medium}
        style={{ position: "fixed", inset: 0 }}
        world={world}
      />
      <div className="pointer-events-none fixed inset-0 bg-gradient-to-b from-black/65 via-transparent to-black/75" />

      <div className="pointer-events-none relative z-10 mx-auto flex min-h-dvh max-w-4xl flex-col gap-3 p-4 pb-8">
        <div className="flex items-center justify-between gap-2">
          <Link className="btn btn-ghost btn-sm pointer-events-auto text-ink" href="/lab/world">
            ← World lab
          </Link>
          <div className="flex items-center gap-2">
            {!infoOpen ? (
              <button
                className="btn btn-ghost btn-sm pointer-events-auto text-ink"
                data-testid="play-info-open"
                onClick={() => setInfo(true)}
                type="button"
              >
                Show info
              </button>
            ) : null}
            <span className="rounded-full bg-white/10 px-3 py-1 text-2xs font-semibold tracking-wide text-mint-ink uppercase">
              one/game × gameplay layer
            </span>
          </div>
        </div>

        {infoOpen ? (
          <section className="glass pointer-events-auto max-w-xl rounded-2xl p-4" data-testid="play-intro">
            <div className="flex items-start justify-between gap-3">
              <h1 className="headline text-3xl">Sprout Hollow</h1>
              <button
                aria-label="Close intro"
                className="btn btn-ghost btn-sm shrink-0 text-ink"
                data-testid="play-info-close"
                onClick={() => setInfo(false)}
                title="Close intro"
                type="button"
              >
                <span aria-hidden="true">×</span>
              </button>
            </div>
            <p className="mt-1 text-sm text-muted">
              A small cozy gameplay slice on the reusable layer in <span className="font-mono text-ink">@creaton/game-play</span>:
              camera-relative controller, collision, Idle/Walk/Run/Jump/Use animation states, farm interaction loop and an
              NPC walking A* paths. One Game renders it; the host protocol is not connected in this solo lab.
            </p>
            <p className="mt-2 font-mono text-xs text-mint-ink" data-testid="play-status">
              {hud.status}
            </p>
            {hud.engineError ? (
              <p className="mt-1 text-xs text-warn" data-testid="play-error">
                {hud.engineError}
              </p>
            ) : null}
            <p className="mt-2 text-2xs text-muted" data-testid="play-controls">
              {DEFAULT_HINT}
            </p>
            <p className="mt-2 font-mono text-xs text-mint-ink" data-testid="play-hint">
              {hud.focusPrompt ? `E — ${hud.focusPrompt}` : DEFAULT_HINT}
            </p>
            <p className="mt-1 text-xs text-mint-ink" data-testid="play-notice">
              {hud.notice}
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button className="btn btn-ghost btn-sm pointer-events-auto text-ink" data-testid="play-reset" onClick={resetPosition} type="button">
                Back to start
              </button>
              <span className="text-2xs text-muted">
                {hud.rendererReady ? "WebGPU ready" : "starting renderer…"} · {hud.instances} instances · {Math.round(hud.draws)} draws ·{" "}
                {Math.round(hud.fps)} fps
              </span>
            </div>
          </section>
        ) : (
          <section className="glass pointer-events-auto max-w-xl rounded-2xl px-3 py-2" data-testid="play-compact-hud">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-mono text-xs text-mint-ink" data-testid="play-hint">
                {hud.focusPrompt ? `E — ${hud.focusPrompt}` : DEFAULT_HINT}
              </p>
              <button className="btn btn-ghost btn-sm pointer-events-auto text-ink" data-testid="play-reset" onClick={resetPosition} type="button">
                Back to start
              </button>
            </div>
            {hud.engineError ? (
              <p className="mt-1 text-xs text-warn" data-testid="play-error">
                {hud.engineError}
              </p>
            ) : null}
            {hud.notice ? (
              <p className="mt-1 text-xs text-mint-ink" data-testid="play-notice">
                {hud.notice}
              </p>
            ) : null}
            <p className="mt-1 text-2xs text-muted">
              {hud.rendererReady ? "WebGPU ready" : "starting renderer…"} · {hud.instances} instances · {Math.round(hud.draws)} draws ·{" "}
              {Math.round(hud.fps)} fps
            </p>
          </section>
        )}

        <div className="grid gap-3 sm:grid-cols-3">
          <section className="glass pointer-events-auto rounded-2xl p-4">
            <h2 className="text-xs font-semibold tracking-wide text-muted uppercase">Sprout</h2>
            <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
              <dt className="text-muted">State</dt>
              <dd data-testid="play-state">
                {hud.animState} · {hud.clip}
                {hud.blending ? " (blending)" : ""}
              </dd>
              <dt className="text-muted">Position</dt>
              <dd className="font-mono" data-testid="play-position">
                {hud.x.toFixed(1)} / {hud.y.toFixed(1)} / {hud.z.toFixed(1)}
              </dd>
              <dt className="text-muted">Speed</dt>
              <dd className="font-mono">{hud.speed.toFixed(2)} m/s</dd>
              <dt className="text-muted">Grounded</dt>
              <dd data-testid="play-grounded">
                {hud.grounded ? "yes" : "no"}
                {hud.blocked ? " · blocked" : ""}
              </dd>
              <dt className="text-muted">Switches</dt>
              <dd className="font-mono">{hud.animSwitches}</dd>
            </dl>
          </section>

          <section className="glass pointer-events-auto rounded-2xl p-4">
            <h2 className="text-xs font-semibold tracking-wide text-muted uppercase">Garden &amp; pockets</h2>
            <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
              <dt className="text-muted">Turnips</dt>
              <dd className="font-mono" data-testid="play-inventory">
                {hud.inventory.turnip ?? 0}
              </dd>
              <dt className="text-muted">Focus</dt>
              <dd data-testid="play-focus">{hud.focusPrompt || "—"}</dd>
              <dt className="text-muted">Actions</dt>
              <dd className="font-mono">{hud.interactions}</dd>
              <dt className="text-muted">Chimes</dt>
              <dd className="font-mono">{hud.audioPlays}</dd>
            </dl>
            <ul className="mt-3 flex flex-col gap-1 text-2xs" data-testid="play-plots">
              {hud.plots.map((plot) => (
                <li className="flex items-center justify-between gap-2" data-testid={`play-plot-${plot.id}`} key={plot.id}>
                  <span className="truncate">{plot.id}</span>
                  <span className="font-mono text-muted">{plot.state}</span>
                </li>
              ))}
            </ul>
          </section>

          <section className="glass pointer-events-auto rounded-2xl p-4">
            <h2 className="text-xs font-semibold tracking-wide text-muted uppercase">Neighbour</h2>
            <p className="mt-1 text-xs text-muted">The second sprout follows A* paths between garden waypoints.</p>
            <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
              <dt className="text-muted">Position</dt>
              <dd className="font-mono" data-testid="play-npc">
                {hud.npcX.toFixed(1)} / {hud.npcZ.toFixed(1)}
              </dd>
              <dt className="text-muted">Walk</dt>
              <dd>{hud.npcMoving ? "walking" : "waiting"} · {hud.npcClip}</dd>
              <dt className="text-muted">Assets</dt>
              <dd className="font-mono text-2xs">
                {hud.loaded.tree ? "tree" : "—"} / {hud.loaded.cafe ? "café" : "—"} / {hud.loaded.sprout ? "sprout" : "—"} /{" "}
                {hud.loaded.crops ? "crops" : "—"}
              </dd>
            </dl>
            <p className="mt-3 text-2xs text-muted">
              Collision: café footprint, produce crate and tree trunk. Plots + café bell are proximity prompts. Farm state is
              local to this lab; Garden claims/crops remain host-authoritative in <span className="font-mono">/lab/world</span>.
            </p>
          </section>
        </div>
      </div>
    </main>
  );
}
