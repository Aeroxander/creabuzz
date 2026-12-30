import { useEffect, useRef, useState } from "react";
import { Animation, Scene, World, type Geometry } from "one/game";
import {
  OPEN_AIR_LOOKS,
  OPEN_AIR_PRESETS,
  resolveOpenAirPreset,
  type OpenAirLook,
  type OpenAirPresetId,
} from "./look";
import { grassWind, toonLight } from "./shaders";
import { meadowTufts } from "../world/meadow";
import { RainField } from "../world/rain-field";

/**
 * Windworn Vale — an original open-air light study.
 *
 * This lab is deliberately separate from /lab/world: it does not read the host,
 * a save, or farm content. It tests whether the existing original art can be
 * pushed toward a larger, quieter, painterly open-air direction with:
 *   - layered ridges, a valley floor and a grass ridge underfoot,
 *   - a low wide camera and a very small HUD,
 *   - a custom TypeGPU light hook for banded direct light,
 *   - a custom vertex hook for wind through the tall grass,
 *   - sky, aerial fog, bloom and a mild grade driven by four light presets.
 *
 * Everything on screen is original procedural work already in this repo
 * (CC0 Quaternius nature, CC0 HM nature and the original HM cast) plus new
 * geometry built here from One Game primitives. No external game, ROM, code,
 * texture, font, logo or UI is used.
 */

type Orbit = { yaw: number; pitch: number; radius: number };

const INITIAL_ORBIT: Orbit = { yaw: 0.16, pitch: 0.085, radius: 14 };
const CAMERA_TARGET: readonly [number, number, number] = [0, 2.2, -1.5];
const CAMERA_FOV = 0.9;
const MIN_PITCH = 0.045;
const MAX_PITCH = 0.72;
const MIN_RADIUS = 7;
const MAX_RADIUS = 22;

const ARCH_X = -5.8;
const ARCH_Z = -5.6;
const WREN_X = 2.2;
const WREN_Z = 0.8;

interface Hill {
  x: number;
  z: number;
  rx: number;
  ry: number;
  rz: number;
  cy: number;
  color: string;
}

/** The first hill is the foreground ridge; the rest step back into the valley. */
const HILLS: readonly Hill[] = [
  { x: 0, z: 0, rx: 46, ry: 9, rz: 46, cy: -8, color: "#6f9253" },
  { x: -40, z: -35, rx: 40, ry: 15, rz: 40, cy: -9, color: "#5f7e58" },
  { x: 36, z: -56, rx: 52, ry: 20, rz: 52, cy: -10, color: "#5c7868" },
  { x: -6, z: -98, rx: 86, ry: 27, rz: 86, cy: -12, color: "#546d68" },
];
const MAIN_HILL = HILLS[0]!;

interface Peak {
  x: number;
  z: number;
  radius: number;
  height: number;
  yaw: number;
  color: string;
}

/** Faceted far ridges. Their bases sit on the valley floor and their tops stay inside the quiet upper frame. */
const PEAKS: readonly Peak[] = [
  { x: -210, z: -250, radius: 82, height: 48, yaw: 2.2, color: "#7a95a0" },
  { x: -90, z: -160, radius: 48, height: 33, yaw: 0.5, color: "#67837c" },
  { x: 80, z: -180, radius: 55, height: 38, yaw: 1.9, color: "#6a8580" },
  { x: -10, z: -150, radius: 70, height: 26, yaw: 0.2, color: "#66827a" },
  { x: 25, z: -300, radius: 100, height: 66, yaw: 0.2, color: "#6f8998" },
  { x: 150, z: -250, radius: 82, height: 54, yaw: 1.1, color: "#75919d" },
];

type TreeKind = "oak" | "pine";
type PropKind = "rock" | "bush" | "flower-bush" | "flowers";

interface Placement {
  kind: string;
  x: number;
  z: number;
  scale: number;
  yaw: number;
}

const TREES: readonly (Placement & { kind: TreeKind })[] = [
  { kind: "oak", x: 8.2, z: -3.2, scale: 0.95, yaw: 0.4 },
  { kind: "oak", x: -12.6, z: -3.0, scale: 1.05, yaw: 1.7 },
  { kind: "pine", x: -14.2, z: -12.0, scale: 1.05, yaw: 0.9 },
  { kind: "pine", x: -18.2, z: -16.4, scale: 1.3, yaw: 2.3 },
  { kind: "pine", x: -8.0, z: -18.0, scale: 1.15, yaw: 0.2 },
  { kind: "pine", x: 14.0, z: -14.0, scale: 1.2, yaw: 1.1 },
  { kind: "pine", x: 18.5, z: -18.0, scale: 1.35, yaw: 2.7 },
  { kind: "pine", x: 3.0, z: -25.0, scale: 1.65, yaw: 0.5 },
  { kind: "oak", x: 22.0, z: -24.0, scale: 1.6, yaw: 2.1 },
  { kind: "pine", x: -42, z: -34, scale: 1.7, yaw: 0.4 },
  { kind: "oak", x: -35, z: -42, scale: 1.6, yaw: 1.2 },
  { kind: "pine", x: 43, z: -53, scale: 1.9, yaw: 2.0 },
  { kind: "pine", x: 51, z: -61, scale: 2.1, yaw: 0.8 },
  { kind: "oak", x: 30, z: -63, scale: 1.8, yaw: 2.6 },
  { kind: "pine", x: 4, z: -96, scale: 2.4, yaw: 0.2 },
  { kind: "pine", x: -18, z: -102, scale: 2.3, yaw: 1.5 },
];

const PROPS: readonly (Placement & { kind: PropKind })[] = [
  { kind: "rock", x: -9.2, z: -8.4, scale: 1.5, yaw: 0.4 },
  { kind: "rock", x: 5.8, z: -7.0, scale: 1.1, yaw: 2.0 },
  { kind: "rock", x: 11.0, z: 1.0, scale: 0.85, yaw: 1.0 },
  { kind: "bush", x: 2.8, z: -2.9, scale: 0.95, yaw: 0.6 },
  { kind: "flower-bush", x: -3.8, z: -1.6, scale: 0.9, yaw: 2.2 },
  { kind: "bush", x: -10.8, z: -5.2, scale: 1.2, yaw: 1.1 },
  { kind: "flowers", x: 4.4, z: 0.1, scale: 0.75, yaw: 0.2 },
  { kind: "flowers", x: -2.8, z: 1.8, scale: 0.6, yaw: 1.3 },
];

const GRASS_SHADES = ["#82a952", "#759c47", "#8eb45d", "#668c3f"] as const;

const ASSET_URLS = {
  grass: "/world-assets/hm/nature/grass-tall.glb",
  oak: "/world-assets/nature/oak-tree.glb",
  pine: "/world-assets/nature/pine-tree.glb",
  rock: "/world-assets/nature/rock.glb",
  bush: "/world-assets/nature/bush.glb",
  flowerBush: "/world-assets/nature/flower-bush.glb",
  flowers: "/world-assets/nature/flowers.glb",
  wren: "/world-assets/hm/characters/wren.glb",
} as const;

type AssetKey = keyof typeof ASSET_URLS;

const TREE_ASSETS: Readonly<Record<TreeKind, AssetKey>> = { oak: "oak", pine: "pine" };
const PROP_ASSETS: Readonly<Record<PropKind, AssetKey>> = {
  rock: "rock",
  bush: "bush",
  "flower-bush": "flowerBush",
  flowers: "flowers",
};

function readInitialPreset(): OpenAirPresetId {
  if (typeof window === "undefined") return "day";
  return resolveOpenAirPreset(new URLSearchParams(window.location.search).get("light"));
}

function readInitialUiHidden(): boolean {
  if (typeof window === "undefined") return false;
  const ui = new URLSearchParams(window.location.search).get("ui");
  return ui === "0" || ui === "false";
}

function hillHeight(hill: Hill, x: number, z: number): number {
  const dx = (x - hill.x) / hill.rx;
  const dz = (z - hill.z) / hill.rz;
  const radiusSquared = dx * dx + dz * dz;
  if (radiusSquared >= 1) return Number.NEGATIVE_INFINITY;
  return hill.cy + hill.ry * Math.sqrt(1 - radiusSquared);
}

/** Highest walkable surface at x/z, or the valley floor when no hill covers the point. */
function heightAt(x: number, z: number): number {
  let height = -9;
  for (const hill of HILLS) height = Math.max(height, hillHeight(hill, x, z));
  return height;
}

function cameraEye(orbit: Orbit): [number, number, number] {
  const horizontal = Math.cos(orbit.pitch) * orbit.radius;
  return [
    CAMERA_TARGET[0] + horizontal * Math.sin(orbit.yaw),
    CAMERA_TARGET[1] + Math.sin(orbit.pitch) * orbit.radius,
    CAMERA_TARGET[2] + horizontal * Math.cos(orbit.yaw),
  ];
}

function fetchBytes(url: string): Promise<ArrayBuffer> {
  return fetch(url, { cache: "no-store" }).then(async (response) => {
    if (!response.ok) throw new Error(`${url} HTTP ${response.status}`);
    return response.arrayBuffer();
  });
}

/**
 * A simple original trilithon on the ridge: two weathered uprights, a heavy
 * lintel and a fallen cap fragment. It is intentionally not modelled on any
 * specific game's iconography.
 */
function createWaystoneGeometry(): Geometry {
  const left = Scene.geometry.place(Scene.geometry.box({ size: [0.95, 4.0, 0.95] }), {
    position: [-2.55, 2.0, 0],
    rotation: [0, 0, 0.045],
  });
  const right = Scene.geometry.place(Scene.geometry.box({ size: [0.86, 3.85, 0.9] }), {
    position: [2.55, 1.925, 0.04],
    rotation: [0, 0, -0.035],
  });
  const lintel = Scene.geometry.place(Scene.geometry.box({ size: [6.15, 0.68, 1.08] }), {
    position: [0.04, 4.34, 0],
    rotation: [0, 0.035, -0.025],
  });
  const brokenCap = Scene.geometry.place(Scene.geometry.box({ size: [1.8, 0.42, 0.94] }), {
    position: [1.8, 4.88, 0.1],
    rotation: [0.04, 0.12, -0.08],
  });
  const leftPlinth = Scene.geometry.place(Scene.geometry.box({ size: [1.55, 0.5, 1.45] }), {
    position: [-2.55, 0.2, 0],
    rotation: [0, 0.04, 0],
  });
  const rightPlinth = Scene.geometry.place(Scene.geometry.box({ size: [1.45, 0.42, 1.35] }), {
    position: [2.55, 0.16, 0.05],
    rotation: [0, -0.05, 0],
  });
  const threshold = Scene.geometry.place(Scene.geometry.box({ size: [7.7, 0.18, 2.35] }), {
    position: [0, 0.05, 0.35],
    rotation: [0, 0.015, 0],
  });
  return Scene.geometry.merge(left, right, lintel, brokenCap, leftPlinth, rightPlinth, threshold);
}

interface BaseWorld {
  world: ReturnType<typeof World.create>;
  camera: number;
  sunEntity: number;
  atmosphereEntity: number;
  terrainMaterial: number;
  grassMaterial: number;
}

function buildBaseWorld(initialLook: OpenAirLook): BaseWorld {
  const world = World.create();
  world.use(Scene.defaults());

  const camera = world.spawn(
    Scene.Transform(Scene.lookAt(cameraEye(INITIAL_ORBIT), CAMERA_TARGET)),
    Scene.PerspectiveCamera({ fov: CAMERA_FOV }),
  );

  const sunEntity = world.spawn(
    Scene.Transform({ rotation: Scene.aim(initialLook.sunDirection) }),
    Scene.DirectionalLight({
      color: [...initialLook.sunColor],
      illuminance: initialLook.sunIlluminance,
    }),
    Scene.Shadow({ size: 2048, softness: 2.5 }),
  );

  const atmosphereEntity = world.spawn(
    Scene.Volume(),
    Scene.Sky({
      zenith: [...initialLook.skyZenith],
      horizon: [...initialLook.skyHorizon],
      ground: [...initialLook.skyGround],
      clouds: initialLook.clouds,
      cloudSpeed: [...initialLook.cloudSpeed],
    }),
    Scene.Ambient({
      color: [...initialLook.ambientColor],
      intensity: initialLook.ambientIntensity,
    }),
    Scene.Fog({
      color: [...initialLook.fogColor],
      near: initialLook.fogNear,
      far: initialLook.fogFar,
    }),
    Scene.Tonemap(),
    Scene.ColorGrade(initialLook.grade),
    Scene.Bloom(initialLook.bloom),
    Scene.Vignette({ intensity: 0.13, smoothness: 0.55 }),
    Scene.FilmGrain({ intensity: 0.01, size: 1.5 }),
  );

  // Terrain and stone share a hand-banded direct-light response; the PBR trees
  // and traveller sit beside it under the same sky and aerial fog.
  const terrainMaterial = Scene.material({
    color: Scene.color("#ffffff"),
    roughness: 0.95,
    metalness: 0,
    light: toonLight,
  });
  const grassMaterial = Scene.material({
    color: Scene.color("#ffffff"),
    roughness: 0.92,
    metalness: 0,
    vertex: grassWind,
    light: toonLight,
  });

  const hillMesh = Scene.mesh(Scene.geometry.sphere({ radius: 1, segments: 48, rings: 24, flat: false }));
  const peakMesh = Scene.mesh(Scene.geometry.prism({ sides: 7, radius: 1, top: 0.045, height: 1, smooth: true }));
  const valleyMesh = Scene.mesh(Scene.geometry.plane({ size: 900, segments: 1 }));

  for (const hill of HILLS) {
    world.spawn(
      Scene.Transform({ position: [hill.x, hill.cy, hill.z], scale: [hill.rx, hill.ry, hill.rz] }),
      Scene.Model({ mesh: hillMesh, material: terrainMaterial, color: Scene.color(hill.color) }),
      Scene.NoShadowCast(),
    );
  }
  world.spawn(
    Scene.Transform({ position: [0, -9, 0] }),
    Scene.Model({ mesh: valleyMesh, material: terrainMaterial, color: Scene.color("#566e58") }),
    Scene.NoShadowCast(),
  );

  for (const peak of PEAKS) {
    world.spawn(
      Scene.Transform({
        position: [peak.x, -9, peak.z],
        rotation: Scene.turn(peak.yaw),
        scale: [peak.radius, peak.height, peak.radius],
      }),
      Scene.Model({ mesh: peakMesh, material: terrainMaterial, color: Scene.color(peak.color) }),
      Scene.NoShadowCast(),
    );
  }

  world.spawn(
    Scene.Transform({ position: [ARCH_X, heightAt(ARCH_X, ARCH_Z), ARCH_Z] }),
    Scene.Model({
      mesh: Scene.mesh(createWaystoneGeometry()),
      material: terrainMaterial,
      color: Scene.color("#c5baa3"),
    }),
  );

  return { world, camera, sunEntity, atmosphereEntity, terrainMaterial, grassMaterial };
}

/** Write a light preset into the ECS columns. Called only when the preset changes. */
function applyOpenAirLook(base: BaseWorld, look: OpenAirLook): void {
  const sunTransform = base.world.entity(base.sunEntity).get(Scene.Transform);
  const sunLight = base.world.entity(base.sunEntity).get(Scene.DirectionalLight);
  sunTransform.rotation.set(...Scene.aim(look.sunDirection));
  sunLight.color.set(...look.sunColor);
  sunLight.illuminance = look.sunIlluminance;

  const sky = base.world.entity(base.atmosphereEntity).get(Scene.Sky);
  sky.zenith.set(...look.skyZenith);
  sky.horizon.set(...look.skyHorizon);
  sky.ground.set(...look.skyGround);
  sky.clouds = look.clouds;
  sky.cloudSpeed.set(...look.cloudSpeed);

  const ambient = base.world.entity(base.atmosphereEntity).get(Scene.Ambient);
  ambient.color.set(...look.ambientColor);
  ambient.intensity = look.ambientIntensity;

  const fog = base.world.entity(base.atmosphereEntity).get(Scene.Fog);
  fog.color.set(...look.fogColor);
  fog.near = look.fogNear;
  fog.far = look.fogFar;

  const grade = base.world.entity(base.atmosphereEntity).get(Scene.ColorGrade);
  grade.temperature = look.grade.temperature;
  grade.tint = look.grade.tint;
  grade.saturation = look.grade.saturation;
  grade.contrast = look.grade.contrast;
  grade.lift.set(...look.grade.lift);
  grade.gamma.set(...look.grade.gamma);
  grade.gain.set(...look.grade.gain);

  const bloom = base.world.entity(base.atmosphereEntity).get(Scene.Bloom);
  bloom.intensity = look.bloom.intensity;
  bloom.threshold = look.bloom.threshold;
  bloom.knee = look.bloom.knee;
  bloom.radius = look.bloom.radius;
}

interface SceneCounts {
  grass: number;
  trees: number;
  props: number;
  characters: number;
}

export function OpenAirLab() {
  const [preset, setPreset] = useState<OpenAirPresetId>(readInitialPreset);
  const [uiHidden, setUiHidden] = useState<boolean>(readInitialUiHidden);
  const [viewReady, setViewReady] = useState(false);
  const [assetsReady, setAssetsReady] = useState(false);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [engineError, setEngineError] = useState<string | null>(null);
  const [base] = useState<BaseWorld>(() => buildBaseWorld(OPEN_AIR_LOOKS[readInitialPreset()]));

  const orbitRef = useRef<Orbit>({ ...INITIAL_ORBIT });
  const dragRef = useRef<{ id: number; x: number; y: number; moved: number } | null>(null);
  const lookSurfaceRef = useRef<HTMLDivElement | null>(null);
  const rainCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const perfRef = useRef({ fps: 0, frameMs: 0, draws: 0, instances: 0, lastTimestamp: 0 });
  const sceneCountsRef = useRef<SceneCounts>({ grass: 0, trees: 0, props: 0, characters: 0 });

  const selectedLook = OPEN_AIR_LOOKS[preset];
  const ready = viewReady && assetsReady && engineError === null;

  // Apply the chosen sky/sun/grade. Initial ECS values already use the URL's
  // preset; this effect covers later button/key changes.
  useEffect(() => {
    applyOpenAirLook(base, OPEN_AIR_LOOKS[preset]);
  }, [base, preset]);

  // Update the camera from the orbit on mount and whenever the user moves it.
  const updateCamera = () => {
    const pose = Scene.lookAt(cameraEye(orbitRef.current), CAMERA_TARGET);
    const transform = base.world.entity(base.camera).get(Scene.Transform);
    transform.position.set(...pose.position);
    transform.rotation.set(...pose.rotation);
  };

  useEffect(() => {
    updateCamera();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base]);

  useEffect(() => {
    const surface = lookSurfaceRef.current;
    if (!surface) return;

    const onPointerDown = (event: PointerEvent) => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      event.preventDefault();
      dragRef.current = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: 0 };
      try {
        surface.setPointerCapture(event.pointerId);
      } catch {
        // Pointer capture is a convenience; window listeners still receive the drag.
      }
    };
    const onPointerMove = (event: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || drag.id !== event.pointerId) return;
      const dx = event.clientX - drag.x;
      const dy = event.clientY - drag.y;
      drag.x = event.clientX;
      drag.y = event.clientY;
      drag.moved += Math.abs(dx) + Math.abs(dy);
      if (drag.moved < 1) return;
      const orbit = orbitRef.current;
      orbit.yaw -= dx * 0.0042;
      orbit.pitch = Math.min(MAX_PITCH, Math.max(MIN_PITCH, orbit.pitch + dy * 0.0028));
      updateCamera();
    };
    const onPointerUp = (event: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || drag.id !== event.pointerId) return;
      dragRef.current = null;
      try {
        surface.releasePointerCapture(event.pointerId);
      } catch {
        // Already released.
      }
      // A tap (rather than a drag) toggles the study interface. That keeps the
      // clean photo view available on touch devices without adding a second HUD.
      if (drag.moved < 5) setUiHidden((hidden) => !hidden);
    };
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const orbit = orbitRef.current;
      orbit.radius = Math.min(MAX_RADIUS, Math.max(MIN_RADIUS, orbit.radius + event.deltaY * 0.012));
      updateCamera();
    };
    const onPointerCancel = () => {
      dragRef.current = null;
    };

    surface.addEventListener("pointerdown", onPointerDown);
    surface.addEventListener("pointermove", onPointerMove);
    surface.addEventListener("pointerup", onPointerUp);
    surface.addEventListener("pointercancel", onPointerCancel);
    surface.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      surface.removeEventListener("pointerdown", onPointerDown);
      surface.removeEventListener("pointermove", onPointerMove);
      surface.removeEventListener("pointerup", onPointerUp);
      surface.removeEventListener("pointercancel", onPointerCancel);
      surface.removeEventListener("wheel", onWheel);
    };
    // updateCamera uses stable refs and the stable ECS world.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base]);

  const selectPreset = (next: OpenAirPresetId) => {
    setPreset(next);
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("light", next);
      window.history.replaceState(null, "", url);
    } catch {
      // URL state is a sharing convenience only.
    }
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
      if (event.key === "h" || event.key === "H") {
        event.preventDefault();
        setUiHidden((hidden) => !hidden);
        return;
      }
      const index = Number(event.key) - 1;
      if (Number.isInteger(index) && index >= 0 && index < OPEN_AIR_PRESETS.length) {
        event.preventDefault();
        selectPreset(OPEN_AIR_PRESETS[index]!);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Load the original GLBs once, then spawn the story around the procedural
  // terrain. A missing optional asset becomes a warning, not a dead lab.
  useEffect(() => {
    let cancelled = false;
    const warnings: string[] = [];
    const counts: SceneCounts = { grass: 0, trees: 0, props: 0, characters: 0 };

    void (async () => {
      try {
        const keys = Object.keys(ASSET_URLS) as AssetKey[];
        const bytes = new Map<AssetKey, ArrayBuffer>();
        await Promise.all(
          keys.map(async (key) => {
            try {
              bytes.set(key, await fetchBytes(ASSET_URLS[key]));
            } catch (cause) {
              warnings.push(`${ASSET_URLS[key]}: ${cause instanceof Error ? cause.message : "load failed"}`);
            }
          }),
        );
        if (cancelled) return;

        const prefabs = new Map<AssetKey, number>();
        for (const key of ["oak", "pine", "rock", "bush", "flowerBush", "flowers"] as const) {
          const data = bytes.get(key);
          if (!data) continue;
          try {
            prefabs.set(key, Scene.prefab(data));
          } catch (cause) {
            warnings.push(`${ASSET_URLS[key]}: ${cause instanceof Error ? cause.message : "prefab failed"}`);
          }
        }

        for (const tree of TREES) {
          const prefab = prefabs.get(TREE_ASSETS[tree.kind]);
          if (prefab === undefined) continue;
          const y = heightAt(tree.x, tree.z);
          if (!Number.isFinite(y)) continue;
          base.world.spawn(
            Scene.Transform({
              position: [tree.x, y + 0.02, tree.z],
              rotation: Scene.turn(tree.yaw),
              scale: [tree.scale, tree.scale, tree.scale],
            }),
            Scene.Instance({ prefab }),
          );
          counts.trees += 1;
        }

        for (const prop of PROPS) {
          const prefab = prefabs.get(PROP_ASSETS[prop.kind]);
          if (prefab === undefined) continue;
          const y = heightAt(prop.x, prop.z);
          if (!Number.isFinite(y)) continue;
          base.world.spawn(
            Scene.Transform({
              position: [prop.x, y + 0.02, prop.z],
              rotation: Scene.turn(prop.yaw),
              scale: [prop.scale, prop.scale, prop.scale],
            }),
            Scene.Instance({ prefab }),
          );
          counts.props += 1;
        }

        const grassBytes = bytes.get("grass");
        if (grassBytes) {
          try {
            const parts = Scene.glb(grassBytes);
            const geometries = parts
              .map((part) => Scene.geometry.read(part.mesh))
              .filter((geometry): geometry is Geometry => geometry !== undefined);
            if (geometries.length === 0) throw new Error("no readable mesh geometry");
            const blade = Scene.geometry.merge(...geometries);
            const tufts = meadowTufts({
              halfExtent: 16.5,
              spacing: 1.3,
              gapChance: 0.07,
              edgeMargin: 0.2,
              spawn: { x: WREN_X, z: WREN_Z },
              spawnRadius: 1.3,
              seed: 0x51a7e,
            });
            const buckets: Geometry[][] = GRASS_SHADES.map(() => []);
            for (const tuft of tufts) {
              if (Math.hypot(tuft.x - ARCH_X, tuft.z - ARCH_Z) < 3.4) continue;
              const y = hillHeight(MAIN_HILL, tuft.x, tuft.z);
              if (!Number.isFinite(y)) continue;
              const placed = Scene.geometry.place(blade, {
                position: [tuft.x, y - 0.04, tuft.z],
                rotation: [0, tuft.yaw, 0],
                scale: tuft.scale * 1.42,
              });
              buckets[tuft.shade % GRASS_SHADES.length]!.push(placed);
              counts.grass += 1;
            }
            for (let index = 0; index < buckets.length; index += 1) {
              const placed = buckets[index]!;
              if (placed.length === 0) continue;
              base.world.spawn(
                Scene.Transform(),
                Scene.Model({
                  mesh: Scene.mesh(Scene.geometry.merge(...placed)),
                  material: base.grassMaterial,
                  color: Scene.color(GRASS_SHADES[index]!),
                }),
                Scene.NoShadowCast(),
              );
            }
          } catch (cause) {
            warnings.push(`grass: ${cause instanceof Error ? cause.message : "build failed"}`);
          }
        }

        const wrenBytes = bytes.get("wren");
        if (wrenBytes) {
          try {
            const prefab = Scene.prefab(wrenBytes);
            const idle = Animation.clip({ glb: wrenBytes, animation: "Idle" });
            base.world.spawn(
              Scene.Transform({
                position: [WREN_X, heightAt(WREN_X, WREN_Z), WREN_Z],
                rotation: Scene.turn(Math.PI + 0.12),
                scale: [1, 1, 1],
              }),
              Scene.Instance({ prefab }),
              Animation.Player({ clip: idle, loop: true, playing: true, speed: 0.82 }),
            );
            counts.characters = 1;
          } catch (cause) {
            warnings.push(`traveller: ${cause instanceof Error ? cause.message : "build failed"}`);
          }
        }
      } catch (cause) {
        warnings.push(cause instanceof Error ? cause.message : "scene assets failed");
      } finally {
        if (!cancelled) {
          sceneCountsRef.current = counts;
          setWarnings(warnings);
          setAssetsReady(true);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [base]);

  // Rain is a canvas field over the 3D scene, only while the rain preset is selected.
  useEffect(() => {
    if (preset !== "rain") return;
    const canvas = rainCanvasRef.current;
    if (!canvas) return;
    const rain = new RainField(canvas, {
      phase: "day",
      darkness: 0.2,
      hour: 14,
      weatherId: "rain",
      lowPower: false,
    });
    rain.start();
    return () => rain.dispose();
  }, [preset]);

  useEffect(() => {
    const host = window as unknown as {
      __openAirLab?: { snapshot: () => Record<string, unknown> };
    };
    host.__openAirLab = {
      snapshot: () => ({
        ready,
        viewReady,
        assetsReady,
        preset,
        uiHidden,
        orbit: { ...orbitRef.current },
        camera: { target: [...CAMERA_TARGET], fov: CAMERA_FOV },
        perf: { ...perfRef.current },
        warnings,
        count: { ...sceneCountsRef.current },
        engineError,
      }),
    };
    return () => {
      if (host.__openAirLab) delete host.__openAirLab;
    };
  }, [ready, viewReady, assetsReady, preset, uiHidden, warnings, engineError]);

  const titleShadow = { textShadow: "0 2px 28px rgba(0, 8, 5, 0.68), 0 1px 3px rgba(0, 6, 3, 0.45)" };

  return (
    <main
      className="relative min-h-dvh overflow-hidden bg-[#0b120e] font-sans text-white select-none"
      data-testid="open-air-lab"
    >
      <Scene.View
        cameras={base.camera}
        onError={(error) => setEngineError(error.message)}
        onFrame={(stats) => {
          const perf = perfRef.current;
          perf.draws = stats.draws;
          perf.instances = stats.instances;
          perf.frameMs = stats.interval;
          if (perf.lastTimestamp > 0 && stats.timestamp > perf.lastTimestamp) {
            const instant = 1000 / (stats.timestamp - perf.lastTimestamp);
            perf.fps = perf.fps === 0 ? instant : perf.fps * 0.9 + instant * 0.1;
          }
          perf.lastTimestamp = stats.timestamp;
        }}
        onReady={() => setViewReady(true)}
        quality={Scene.quality.medium}
        style={{ position: "fixed", inset: 0, zIndex: 0 }}
        world={base.world}
      />

      {preset === "rain" ? (
        <canvas
          ref={rainCanvasRef}
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-[5] h-full w-full"
        />
      ) : null}

      {/* Transparent camera surface. UI controls sit above it, so they never move the camera. */}
      <div
        ref={lookSurfaceRef}
        aria-hidden="true"
        className="fixed inset-0 z-10 cursor-grab touch-none active:cursor-grabbing"
        data-testid="openair-look-surface"
      />

      {!ready && !engineError ? (
        <div className="pointer-events-none fixed inset-0 z-30 flex items-center justify-center bg-[#0b120e]/60">
          <p
            className="rounded-full border border-white/15 bg-black/25 px-5 py-2 text-xs tracking-[0.22em] text-white/80 uppercase backdrop-blur-md"
            data-testid="openair-status"
            role="status"
          >
            Gathering the vale…
          </p>
        </div>
      ) : null}

      {engineError ? (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#0b120e]/85 p-6">
          <div className="max-w-md text-center">
            <p className="text-sm tracking-[0.18em] text-white/60 uppercase">The vale could not open</p>
            <p className="mt-3 text-lg text-white" data-testid="openair-error" role="alert">
              {engineError}
            </p>
            <p className="mt-3 text-sm leading-6 text-white/65">
              This study needs a WebGPU-capable browser. Try the current desktop build of Chrome or Edge.
            </p>
          </div>
        </div>
      ) : null}

      {!uiHidden && !engineError ? (
        <div className="pointer-events-none fixed inset-0 z-20" data-testid="openair-ui">
          <div className="absolute inset-x-0 top-0 h-48 bg-gradient-to-b from-black/35 to-transparent" />
          <div className="absolute inset-x-0 bottom-0 h-64 bg-gradient-to-t from-black/55 via-black/20 to-transparent" />

          <header className="absolute top-5 left-5 max-w-[min(80vw,32rem)] sm:top-8 sm:left-9">
            <p
              className="text-[10px] font-medium tracking-[0.34em] text-[#f4e7c8]/85 uppercase"
              style={titleShadow}
            >
              An open-air light study
            </p>
            <h1
              className="mt-2 text-3xl leading-none font-normal tracking-[0.02em] text-[#fff8e7] sm:text-5xl"
              data-testid="openair-title"
              style={{
                fontFamily: '"Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif',
                ...titleShadow,
              }}
            >
              Windworn Vale
            </h1>
            <p
              aria-live="polite"
              className="mt-3 max-w-xs text-sm leading-6 text-white/85"
              data-testid="openair-caption"
              style={titleShadow}
            >
              {selectedLook.caption}
            </p>
          </header>

          <button
            aria-label="Hide interface"
            className="pointer-events-auto absolute top-5 right-5 h-11 rounded-full border border-white/20 bg-black/25 px-4 text-[11px] tracking-[0.18em] text-white/80 uppercase backdrop-blur-md transition-colors hover:bg-black/40 sm:top-8 sm:right-9"
            data-testid="openair-hide"
            onClick={() => setUiHidden(true)}
            type="button"
          >
            <span className="sm:hidden">Hide</span>
            <span className="hidden sm:inline">Hide interface</span>
          </button>

          <div className="pointer-events-auto absolute bottom-5 left-1/2 flex w-[calc(100%-2.5rem)] max-w-[34rem] -translate-x-1/2 flex-col items-center sm:bottom-8">
            <div
              aria-label="Light"
              className="flex max-w-full flex-wrap items-center justify-center gap-1 rounded-full border border-white/15 bg-black/35 p-1 backdrop-blur-md"
              role="group"
            >
              {OPEN_AIR_PRESETS.map((id) => {
                const active = id === preset;
                return (
                  <button
                    aria-pressed={active}
                    className={`h-11 rounded-full px-4 text-[11px] font-medium tracking-[0.16em] uppercase transition-colors sm:px-5 sm:text-xs ${
                      active
                        ? "bg-[#f2e7c9] text-[#22301f]"
                        : "text-white/70 hover:bg-white/10 hover:text-white"
                    }`}
                    data-testid={`openair-preset-${id}`}
                    key={id}
                    onClick={() => selectPreset(id)}
                    type="button"
                  >
                    {OPEN_AIR_LOOKS[id].label}
                  </button>
                );
              })}
            </div>
            <p
              className="mt-3 text-center text-[11px] tracking-[0.06em] text-white/65"
              data-testid="openair-hint"
              style={titleShadow}
            >
              <span className="hidden sm:inline">
                Drag to look · Scroll to move closer · 1–4 change light · H hides the interface
              </span>
              <span className="sm:hidden">Drag to look · Tap to hide or show the interface</span>
            </p>
            {warnings.length > 0 ? (
              <p className="mt-2 text-center text-[11px] text-amber-200/80" data-testid="openair-warning">
                Some scene assets did not load; the ridge is still here.
              </p>
            ) : null}
          </div>
        </div>
      ) : null}
    </main>
  );
}
