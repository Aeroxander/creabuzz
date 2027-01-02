import * as THREE from "three";
import {
  DEFAULT_BOUNDS,
  DEFAULT_PROP_COLOR,
  normalizeYaw,
  type HubBounds,
  type HubPlan,
  type HubPlayerView,
  type HubPortal,
  type HubProp,
  type PropKind,
} from "./protocol";

/**
 * The Three.js view of the hub world.
 *
 * The scene is a pure renderer of host state: props and portals are rebuilt
 * from interest snapshots, remote players interpolate toward their latest
 * authoritative transform, and the local avatar follows the caller's predicted
 * position. No gameplay rule lives here.
 */

const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const PORTAL_PALETTE = [
  "#67e8f9",
  "#c084fc",
  "#f9a8d4",
  "#fcd34d",
  "#86efac",
  "#93c5fd",
] as const;
const FONT_STACK =
  'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

interface PropView {
  group: THREE.Group;
  signature: string;
}

interface PortalView {
  group: THREE.Group;
  ring: THREE.Mesh<THREE.TorusGeometry, THREE.MeshStandardMaterial>;
  disc: THREE.Mesh<THREE.CircleGeometry, THREE.MeshBasicMaterial>;
  pad: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  label: THREE.Sprite;
  signature: string;
  phase: number;
}

interface PlayerView {
  group: THREE.Group;
  body: THREE.Mesh<THREE.CapsuleGeometry, THREE.MeshStandardMaterial>;
  label: THREE.Sprite;
  labelSignature: string;
  targetX: number;
  targetZ: number;
  targetYaw: number;
  currentYaw: number;
  phase: number;
}

export interface HubSceneInit {
  bounds?: HubBounds;
  props?: HubProp[];
  portals?: HubPortal[];
}

function safeColor(color: string): string {
  return COLOR_RE.test(color) ? color : DEFAULT_PROP_COLOR;
}

function hashString(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function colorFromPubkey(pubkey: string): string {
  const color = new THREE.Color().setHSL(
    (hashString(pubkey) % 360) / 360,
    0.58,
    0.64,
  );
  return `#${color.getHexString()}`;
}

function portalColor(id: string, portals: readonly HubPortal[]): string {
  const ordered = [...portals].sort((a, b) => a.id.localeCompare(b.id));
  const index = ordered.findIndex((portal) => portal.id === id);
  return (
    PORTAL_PALETTE[Math.max(0, index) % PORTAL_PALETTE.length] ??
    PORTAL_PALETTE[0]
  );
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function disposeMaterial(material: THREE.Material): void {
  const maybeTextured = material as THREE.Material & {
    map?: THREE.Texture | null;
  };
  maybeTextured.map?.dispose();
  material.dispose();
}

function disposeObject(object: THREE.Object3D): void {
  object.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    const material = mesh.material as
      | THREE.Material
      | THREE.Material[]
      | undefined;
    if (Array.isArray(material)) {
      for (const entry of material) disposeMaterial(entry);
    } else if (material) {
      disposeMaterial(material);
    }
  });
}

function addPart(
  group: THREE.Group,
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  x: number,
  y: number,
  z: number,
): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);
  return mesh;
}

function standardMaterial(
  color: THREE.ColorRepresentation,
  options: {
    roughness?: number;
    metalness?: number;
    emissive?: THREE.ColorRepresentation;
    emissiveIntensity?: number;
  } = {},
): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: options.roughness ?? 0.62,
    metalness: options.metalness ?? 0.08,
    ...(options.emissive === undefined ? {} : { emissive: options.emissive }),
    ...(options.emissiveIntensity === undefined
      ? {}
      : { emissiveIntensity: options.emissiveIntensity }),
  });
}

type GhostStyle = "added" | "changed" | "removed";

const GHOST_TINT: Record<GhostStyle, string> = {
  added: "#ffd166",
  changed: "#67e8f9",
  removed: "#ef4444",
};

/** Translucent preview prop for the planner's plan card: never part of the authoritative world. */
function buildGhostProp(
  kind: PropKind,
  rawColor: string,
  style: GhostStyle,
): THREE.Group {
  const source = buildPropMesh(kind, rawColor);
  const tint = GHOST_TINT[style];
  const fill = new THREE.MeshBasicMaterial({
    color: tint,
    transparent: true,
    opacity: style === "added" ? 0.5 : style === "changed" ? 0.4 : 0.22,
    depthWrite: false,
    toneMapped: false,
  });
  const wire =
    style === "removed"
      ? new THREE.MeshBasicMaterial({
          color: tint,
          transparent: true,
          opacity: 0.9,
          depthWrite: false,
          toneMapped: false,
          wireframe: true,
        })
      : null;
  const outlines: Array<{ parent: THREE.Object3D; outline: THREE.Mesh }> = [];
  source.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    const original = mesh.material as
      | THREE.Material
      | THREE.Material[]
      | undefined;
    if (Array.isArray(original)) {
      for (const entry of original) disposeMaterial(entry);
    } else if (original) {
      disposeMaterial(original);
    }
    mesh.material = fill;
    if (wire && mesh.parent) {
      const outline = new THREE.Mesh(mesh.geometry, wire);
      outline.position.copy(mesh.position);
      outline.rotation.copy(mesh.rotation);
      outline.scale.copy(mesh.scale);
      outlines.push({ parent: mesh.parent, outline });
    }
  });
  for (const { parent, outline } of outlines) parent.add(outline);
  return source;
}

function makeGhostRing(
  tint: string,
  radius: number,
  opacity: number,
  x: number,
  z: number,
): THREE.Mesh {
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(Math.max(0.2, radius - 0.07), radius + 0.07, 40),
    new THREE.MeshBasicMaterial({
      color: tint,
      transparent: true,
      opacity,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.set(x, 0.06, z);
  return ring;
}

/** Build one primitive prop mesh scaled to a 1×1×1 footprint sitting on y=0. */
function buildPropMesh(kind: PropKind, rawColor: string): THREE.Group {
  const group = new THREE.Group();
  const base = new THREE.Color(safeColor(rawColor));
  const dark = base.clone().multiplyScalar(0.52);
  const material = standardMaterial(base, { roughness: 0.58, metalness: 0.1 });
  const darkMaterial = standardMaterial(dark, {
    roughness: 0.72,
    metalness: 0.12,
  });

  switch (kind) {
    case "cube": {
      addPart(group, new THREE.BoxGeometry(1, 1, 1), material, 0, 0.5, 0);
      break;
    }
    case "sphere": {
      addPart(
        group,
        new THREE.SphereGeometry(0.5, 28, 20),
        material,
        0,
        0.5,
        0,
      );
      break;
    }
    case "cylinder": {
      addPart(
        group,
        new THREE.CylinderGeometry(0.45, 0.45, 1.1, 28),
        material,
        0,
        0.55,
        0,
      );
      addPart(
        group,
        new THREE.CylinderGeometry(0.47, 0.47, 0.08, 28),
        darkMaterial,
        0,
        1.09,
        0,
      );
      break;
    }
    case "pillar": {
      addPart(
        group,
        new THREE.BoxGeometry(0.74, 0.18, 0.74),
        darkMaterial,
        0,
        0.09,
        0,
      );
      addPart(
        group,
        new THREE.CylinderGeometry(0.26, 0.33, 2.2, 22),
        material,
        0,
        1.28,
        0,
      );
      addPart(
        group,
        new THREE.BoxGeometry(0.7, 0.16, 0.7),
        darkMaterial,
        0,
        2.46,
        0,
      );
      addPart(
        group,
        new THREE.SphereGeometry(0.16, 16, 12),
        material,
        0,
        2.62,
        0,
      );
      break;
    }
    case "tree": {
      const trunk = standardMaterial("#6d4c33", {
        roughness: 0.92,
        metalness: 0,
      });
      const leaf = standardMaterial(base, { roughness: 0.88, metalness: 0 });
      addPart(
        group,
        new THREE.CylinderGeometry(0.14, 0.22, 1.35, 12),
        trunk,
        0,
        0.675,
        0,
      );
      const crown = addPart(
        group,
        new THREE.IcosahedronGeometry(0.72, 1),
        leaf,
        0,
        1.9,
        0,
      );
      crown.rotation.set(0.3, 0.6, 0.1);
      addPart(
        group,
        new THREE.IcosahedronGeometry(0.5, 1),
        leaf,
        0.46,
        1.62,
        0.18,
      );
      addPart(
        group,
        new THREE.IcosahedronGeometry(0.46, 1),
        leaf,
        -0.42,
        1.66,
        -0.2,
      );
      break;
    }
    case "bench": {
      const legMaterial = standardMaterial("#2b303b", {
        roughness: 0.5,
        metalness: 0.45,
      });
      for (const x of [-0.64, 0.64]) {
        for (const z of [-0.16, 0.16]) {
          addPart(
            group,
            new THREE.BoxGeometry(0.1, 0.5, 0.1),
            legMaterial,
            x,
            0.25,
            z,
          );
        }
      }
      addPart(
        group,
        new THREE.BoxGeometry(1.62, 0.12, 0.54),
        material,
        0,
        0.56,
        0,
      );
      addPart(
        group,
        new THREE.BoxGeometry(1.62, 0.46, 0.1),
        material,
        0,
        0.88,
        -0.23,
      );
      addPart(
        group,
        new THREE.BoxGeometry(1.62, 0.06, 0.16),
        darkMaterial,
        0,
        0.66,
        0.27,
      );
      break;
    }
    case "arch": {
      for (const x of [-0.92, 0.92]) {
        addPart(
          group,
          new THREE.BoxGeometry(0.36, 2.3, 0.36),
          material,
          x,
          1.15,
          0,
        );
        addPart(
          group,
          new THREE.BoxGeometry(0.52, 0.18, 0.52),
          darkMaterial,
          x,
          0.09,
          0,
        );
      }
      addPart(
        group,
        new THREE.BoxGeometry(2.56, 0.38, 0.52),
        material,
        0,
        2.49,
        0,
      );
      addPart(
        group,
        new THREE.BoxGeometry(0.62, 0.22, 0.6),
        darkMaterial,
        0,
        2.8,
        0,
      );
      break;
    }
    case "statue": {
      const stone = standardMaterial("#7c8494", {
        roughness: 0.86,
        metalness: 0.02,
      });
      addPart(
        group,
        new THREE.BoxGeometry(0.94, 0.28, 0.94),
        standardMaterial("#59606d", { roughness: 0.88 }),
        0,
        0.14,
        0,
      );
      addPart(
        group,
        new THREE.BoxGeometry(0.68, 0.62, 0.68),
        stone,
        0,
        0.59,
        0,
      );
      addPart(
        group,
        new THREE.CylinderGeometry(0.2, 0.34, 1.25, 22),
        material,
        0,
        1.52,
        0,
      );
      addPart(
        group,
        new THREE.SphereGeometry(0.32, 22, 16),
        material,
        0,
        2.02,
        0,
      );
      addPart(
        group,
        new THREE.SphereGeometry(0.2, 22, 16),
        material,
        0,
        2.42,
        0,
      );
      addPart(
        group,
        new THREE.CylinderGeometry(0.26, 0.3, 0.12, 22),
        darkMaterial,
        0,
        1.02,
        0,
      );
      break;
    }
  }
  return group;
}

function drawPill(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  fill: string,
  stroke: string,
  radius: number,
  inset: number,
): void {
  const x = inset;
  const y = inset;
  const w = width - inset * 2;
  const h = height - inset * 2;
  const r = Math.min(radius, h / 2, w / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = stroke;
  ctx.stroke();
}

function fitText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let cut = text;
  while (cut.length > 1 && ctx.measureText(`${cut}…`).width > maxWidth)
    cut = cut.slice(0, -1);
  return `${cut}…`;
}

function makeNameSprite(name: string, accent?: string): THREE.Sprite {
  const canvas = document.createElement("canvas");
  canvas.width = 384;
  canvas.height = 96;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("hubweb: 2D canvas is unavailable");
  drawPill(
    ctx,
    384,
    96,
    "rgba(10, 14, 26, 0.8)",
    accent ?? "rgba(255, 255, 255, 0.16)",
    34,
    10,
  );
  ctx.font = `700 38px ${FONT_STACK}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#f5f7ff";
  ctx.fillText(fitText(ctx, name, 336), 192, 50);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      depthWrite: false,
      depthTest: false,
    }),
  );
  sprite.scale.set(2.5, 0.625, 1);
  sprite.renderOrder = 10;
  return sprite;
}

function makePortalLabelSprite(
  label: string,
  gameName: string,
  color: string,
): THREE.Sprite {
  const canvas = document.createElement("canvas");
  canvas.width = 640;
  canvas.height = 240;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("hubweb: 2D canvas is unavailable");
  drawPill(ctx, 640, 240, "rgba(9, 13, 25, 0.84)", `${color}99`, 38, 10);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `800 54px ${FONT_STACK}`;
  ctx.fillStyle = "#ffffff";
  ctx.fillText(fitText(ctx, label, 560), 320, 96);
  ctx.font = `600 34px ${FONT_STACK}`;
  ctx.fillStyle = color;
  ctx.fillText(fitText(ctx, `▶ ${gameName}`, 560), 320, 164);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      depthWrite: false,
      depthTest: false,
    }),
  );
  sprite.scale.set(4.0, 1.5, 1);
  sprite.renderOrder = 11;
  return sprite;
}

function makeDustTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("hubweb: 2D canvas is unavailable");
  const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  gradient.addColorStop(0, "rgba(255, 244, 214, 1)");
  gradient.addColorStop(0.35, "rgba(255, 230, 176, 0.75)");
  gradient.addColorStop(1, "rgba(255, 230, 176, 0)");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 64, 64);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function makeGrassTexture(renderer: THREE.WebGLRenderer): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("hubweb: 2D canvas is unavailable");
  ctx.fillStyle = "#2f4538";
  ctx.fillRect(0, 0, 256, 256);
  const random = mulberry32(1337);
  const shades = ["#365040", "#2a3f33", "#3b5745", "#31493b", "#274035"];
  for (let i = 0; i < 900; i += 1) {
    const x = random() * 256;
    const y = random() * 256;
    const radius = 0.6 + random() * 1.8;
    ctx.fillStyle = shades[Math.floor(random() * shades.length)] ?? "#365040";
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  return texture;
}

function makeSkyTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 4;
  canvas.height = 512;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("hubweb: 2D canvas is unavailable");
  const gradient = ctx.createLinearGradient(0, 0, 0, 512);
  gradient.addColorStop(0, "#0c1224");
  gradient.addColorStop(0.42, "#232f52");
  gradient.addColorStop(0.68, "#5a4a70");
  gradient.addColorStop(0.86, "#b66f70");
  gradient.addColorStop(1, "#e7a56f");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 4, 512);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  return texture;
}

export class HubScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly canvas: HTMLCanvasElement;

  private bounds: HubBounds = { ...DEFAULT_BOUNDS };
  private readonly groundGroup = new THREE.Group();
  private readonly propGroup = new THREE.Group();
  private readonly portalGroup = new THREE.Group();
  private readonly playerGroup = new THREE.Group();
  private readonly ghostGroup = new THREE.Group();
  private dust: THREE.Points | null = null;

  private readonly propViews = new Map<string, PropView>();
  private readonly currentProps = new Map<string, HubProp>();
  private planPreviewCounts = { added: 0, removed: 0, changed: 0 };
  private readonly portalViews = new Map<string, PortalView>();
  private readonly remoteViews = new Map<string, PlayerView>();
  private readonly localView: PlayerView;
  private readonly localRing: THREE.Mesh<
    THREE.RingGeometry,
    THREE.MeshBasicMaterial
  >;

  private localX = 0;
  private localZ = 0;
  private localYaw = 0;

  private readonly cameraOffset = new THREE.Vector3(0, 13, 15.5);
  private readonly cameraLook = new THREE.Vector3(0, 1.15, 0);
  private readonly tmpDesired = new THREE.Vector3();
  private readonly tmpLook = new THREE.Vector3();

  private elapsed = 0;
  private lastFrame = performance.now();
  private raf = 0;
  private disposed = false;
  private readonly handleResize = (): void => this.resize();

  constructor(canvas: HTMLCanvasElement, init: HubSceneInit = {}) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: "high-performance",
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;

    this.scene = new THREE.Scene();
    this.scene.background = makeSkyTexture();
    this.scene.fog = new THREE.Fog("#2b3150", 44, 118);

    this.camera = new THREE.PerspectiveCamera(
      52,
      window.innerWidth / Math.max(1, window.innerHeight),
      0.1,
      260,
    );
    this.camera.position.set(0, 13, 15.5);
    this.camera.lookAt(this.cameraLook);

    const hemi = new THREE.HemisphereLight("#cfe0ff", "#3a2f2a", 1.15);
    this.scene.add(hemi);
    const sun = new THREE.DirectionalLight("#ffd9a8", 2.3);
    sun.position.set(22, 34, 16);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 110;
    sun.shadow.camera.left = -38;
    sun.shadow.camera.right = 38;
    sun.shadow.camera.top = 38;
    sun.shadow.camera.bottom = -38;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.025;
    this.scene.add(sun);
    this.scene.add(sun.target);
    const rim = new THREE.DirectionalLight("#8fb4ff", 0.55);
    rim.position.set(-18, 14, -22);
    this.scene.add(rim);

    this.scene.add(
      this.groundGroup,
      this.propGroup,
      this.portalGroup,
      this.playerGroup,
      this.ghostGroup,
    );

    const local = this.createPlayerView(
      "#ffd166",
      "You",
      "rgba(255, 209, 102, 0.85)",
    );
    this.localView = local;
    this.playerGroup.add(local.group);
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.62, 0.78, 48),
      new THREE.MeshBasicMaterial({
        color: "#ffd166",
        transparent: true,
        opacity: 0.85,
        side: THREE.DoubleSide,
      }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.04;
    this.localRing = ring;
    this.playerGroup.add(ring);

    this.buildGround(init.bounds ?? DEFAULT_BOUNDS);
    if (init.props) this.setProps(init.props);
    if (init.portals) this.setPortals(init.portals);

    window.addEventListener("resize", this.handleResize);
    this.lastFrame = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  private createPlayerView(
    bodyColor: string,
    name: string,
    accent?: string,
  ): PlayerView {
    const group = new THREE.Group();
    const material = standardMaterial(bodyColor, {
      roughness: 0.55,
      metalness: 0.08,
    });
    const body = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.36, 0.8, 8, 18),
      material,
    );
    body.position.y = 0.78;
    body.castShadow = true;
    body.receiveShadow = true;
    group.add(body);
    const visor = new THREE.Mesh(
      new THREE.SphereGeometry(0.13, 16, 12),
      new THREE.MeshBasicMaterial({ color: "#f8fbff" }),
    );
    visor.position.set(0, 1.12, -0.3);
    visor.scale.set(1.35, 0.75, 0.7);
    group.add(visor);
    const label = makeNameSprite(name, accent);
    label.position.set(0, 2.2, 0);
    group.add(label);
    return {
      group,
      body,
      label,
      labelSignature: name,
      targetX: 0,
      targetZ: 0,
      targetYaw: 0,
      currentYaw: 0,
      phase: (hashString(name) % 1000) / 1000,
    };
  }

  private buildGround(bounds: HubBounds): void {
    for (const child of [...this.groundGroup.children]) {
      this.groundGroup.remove(child);
      disposeObject(child);
    }
    if (this.dust) {
      this.scene.remove(this.dust);
      disposeObject(this.dust);
      this.dust = null;
    }
    const width = bounds.maxX - bounds.minX + 28;
    const depth = bounds.maxZ - bounds.minZ + 28;
    const centerX = (bounds.minX + bounds.maxX) / 2;
    const centerZ = (bounds.minZ + bounds.maxZ) / 2;

    const grassTexture = makeGrassTexture(this.renderer);
    grassTexture.repeat.set(width / 5, depth / 5);
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(width, depth),
      new THREE.MeshStandardMaterial({
        map: grassTexture,
        roughness: 1,
        metalness: 0,
      }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(centerX, 0, centerZ);
    ground.receiveShadow = true;
    this.groundGroup.add(ground);

    const plaza = new THREE.Mesh(
      new THREE.CircleGeometry(7.2, 64),
      standardMaterial("#575d69", { roughness: 0.9, metalness: 0.04 }),
    );
    plaza.rotation.x = -Math.PI / 2;
    plaza.position.set(0, 0.02, 0);
    plaza.receiveShadow = true;
    this.groundGroup.add(plaza);

    const plazaRim = new THREE.Mesh(
      new THREE.RingGeometry(7.2, 7.72, 64),
      standardMaterial("#8b92a3", { roughness: 0.78, metalness: 0.08 }),
    );
    plazaRim.rotation.x = -Math.PI / 2;
    plazaRim.position.set(0, 0.03, 0);
    plazaRim.receiveShadow = true;
    this.groundGroup.add(plazaRim);

    const plazaInlay = new THREE.Mesh(
      new THREE.RingGeometry(2.35, 2.6, 64),
      standardMaterial("#d9b36c", {
        roughness: 0.45,
        metalness: 0.35,
        emissive: "#6b4c1c",
        emissiveIntensity: 0.5,
      }),
    );
    plazaInlay.rotation.x = -Math.PI / 2;
    plazaInlay.position.set(0, 0.035, 0);
    this.groundGroup.add(plazaInlay);

    const gridSize = Math.ceil(Math.max(width, depth) / 2) * 2;
    const grid = new THREE.GridHelper(
      gridSize,
      gridSize / 2,
      "#b7d4c0",
      "#7fa08e",
    );
    grid.position.set(centerX, 0.06, centerZ);
    const gridMaterial = grid.material as THREE.LineBasicMaterial;
    gridMaterial.transparent = true;
    gridMaterial.opacity = 0.18;
    gridMaterial.depthWrite = false;
    this.groundGroup.add(grid);

    const random = mulberry32(4242);
    const count = 90;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i += 1) {
      positions[i * 3] = bounds.minX + random() * (bounds.maxX - bounds.minX);
      positions[i * 3 + 1] = 0.4 + random() * 5.5;
      positions[i * 3 + 2] =
        bounds.minZ + random() * (bounds.maxZ - bounds.minZ);
    }
    const dustGeometry = new THREE.BufferGeometry();
    dustGeometry.setAttribute(
      "position",
      new THREE.BufferAttribute(positions, 3),
    );
    const dust = new THREE.Points(
      dustGeometry,
      new THREE.PointsMaterial({
        map: makeDustTexture(),
        color: 0xffe6b0,
        size: 0.42,
        transparent: true,
        opacity: 0.7,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        sizeAttenuation: true,
      }),
    );
    this.dust = dust;
    this.scene.add(dust);

    const span = Math.max(width, depth);
    this.scene.fog = new THREE.Fog("#2b3150", span * 0.55, span * 1.35);
  }

  setBounds(bounds: HubBounds): void {
    if (
      bounds.minX === this.bounds.minX &&
      bounds.maxX === this.bounds.maxX &&
      bounds.minZ === this.bounds.minZ &&
      bounds.maxZ === this.bounds.maxZ
    ) {
      return;
    }
    this.bounds = { ...bounds };
    this.buildGround(this.bounds);
  }

  getBounds(): HubBounds {
    return { ...this.bounds };
  }

  /** Dim the world while the host is unreachable so stale state never looks live. */
  setStale(stale: boolean): void {
    this.canvas.classList.toggle("is-stale", stale);
  }

  setProps(props: HubProp[]): void {
    this.currentProps.clear();
    for (const prop of props) this.currentProps.set(prop.id, { ...prop });
    const nextIds = new Set(props.map((prop) => prop.id));
    for (const [id, view] of [...this.propViews]) {
      if (!nextIds.has(id)) {
        this.propGroup.remove(view.group);
        disposeObject(view.group);
        this.propViews.delete(id);
      }
    }
    for (const prop of props) {
      const signature = `${prop.kind}|${prop.color}`;
      let view = this.propViews.get(prop.id);
      if (view && view.signature !== signature) {
        this.propGroup.remove(view.group);
        disposeObject(view.group);
        this.propViews.delete(prop.id);
        view = undefined;
      }
      if (!view) {
        const group = buildPropMesh(prop.kind, prop.color);
        this.propGroup.add(group);
        view = { group, signature };
        this.propViews.set(prop.id, view);
      }
      view.group.position.set(prop.x, 0, prop.z);
      view.group.rotation.y = THREE.MathUtils.degToRad(prop.yaw);
      view.group.scale.setScalar(prop.scale);
    }
  }

  /**
   * Render a plan's ghost preview: added props as translucent accent meshes at
   * their planned transform, changed props as a lifted cyan ghost at the
   * after-transform, removed props as a red wireframe marker at the old spot.
   * Ghosts live in their own group and never enter the authoritative prop list.
   */
  setPlanPreview(plan: HubPlan | null): void {
    this.clearPlanPreview();
    if (plan?.status !== "ready" || plan.stale === true) return;
    const { diff } = plan;
    for (const item of diff.added) {
      const ghost = buildGhostProp(item.kind, item.color, "added");
      ghost.position.set(item.x, 0, item.z);
      ghost.rotation.y = THREE.MathUtils.degToRad(item.yaw);
      ghost.scale.setScalar(item.scale);
      this.ghostGroup.add(ghost);
      this.ghostGroup.add(
        makeGhostRing(GHOST_TINT.added, 0.6 * item.scale, 0.8, item.x, item.z),
      );
    }
    for (const item of diff.changed) {
      const ghost = buildGhostProp(item.kind, item.after.color, "changed");
      ghost.position.set(item.after.x, 0.22, item.after.z);
      ghost.rotation.y = THREE.MathUtils.degToRad(item.after.yaw);
      ghost.scale.setScalar(item.after.scale);
      this.ghostGroup.add(ghost);
      this.ghostGroup.add(
        makeGhostRing(
          GHOST_TINT.changed,
          0.62 * item.after.scale,
          0.8,
          item.after.x,
          item.after.z,
        ),
      );
    }
    for (const item of diff.removed) {
      const current = this.currentProps.get(item.id);
      const ghost = buildGhostProp(
        item.kind,
        current?.color ?? DEFAULT_PROP_COLOR,
        "removed",
      );
      ghost.position.set(item.x, 0, item.z);
      ghost.rotation.y = THREE.MathUtils.degToRad(current?.yaw ?? 0);
      ghost.scale.setScalar(current?.scale ?? 1);
      this.ghostGroup.add(ghost);
      this.ghostGroup.add(
        makeGhostRing(
          GHOST_TINT.removed,
          0.62 * (current?.scale ?? 1),
          0.85,
          item.x,
          item.z,
        ),
      );
    }
    this.planPreviewCounts = {
      added: diff.added.length,
      removed: diff.removed.length,
      changed: diff.changed.length,
    };
  }

  clearPlanPreview(): void {
    for (const child of [...this.ghostGroup.children]) {
      this.ghostGroup.remove(child);
      disposeObject(child);
    }
    this.planPreviewCounts = { added: 0, removed: 0, changed: 0 };
  }

  getPlanPreviewSnapshot(): {
    added: number;
    removed: number;
    changed: number;
  } {
    return { ...this.planPreviewCounts };
  }

  setPortals(portals: HubPortal[]): void {
    const nextIds = new Set(portals.map((portal) => portal.id));
    for (const [id, view] of [...this.portalViews]) {
      if (!nextIds.has(id)) {
        this.portalGroup.remove(view.group);
        disposeObject(view.group);
        this.portalViews.delete(id);
      }
    }
    portals.forEach((portal, index) => {
      const color = portalColor(portal.id, portals);
      const signature = `${portal.label}|${portal.target.gameName}|${portal.target.url}`;
      let view = this.portalViews.get(portal.id);
      if (view && view.signature !== signature) {
        view.group.remove(view.label);
        disposeObject(view.label);
        view.label = makePortalLabelSprite(
          portal.label,
          portal.target.gameName,
          color,
        );
        view.label.position.set(0, 4.35, 0);
        view.group.add(view.label);
        view.signature = signature;
      }
      if (!view) {
        const group = new THREE.Group();
        const colorHex = new THREE.Color(color);
        const ring = new THREE.Mesh(
          new THREE.TorusGeometry(1.72, 0.17, 16, 64),
          new THREE.MeshStandardMaterial({
            color: colorHex,
            emissive: colorHex,
            emissiveIntensity: 0.9,
            roughness: 0.28,
            metalness: 0.25,
            toneMapped: false,
          }),
        );
        ring.position.y = 2.05;
        ring.castShadow = true;
        group.add(ring);
        const disc = new THREE.Mesh(
          new THREE.CircleGeometry(1.58, 48),
          new THREE.MeshBasicMaterial({
            color: colorHex,
            transparent: true,
            opacity: 0.16,
            side: THREE.DoubleSide,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            toneMapped: false,
          }),
        );
        disc.position.y = 2.05;
        group.add(disc);
        const pad = new THREE.Mesh(
          new THREE.RingGeometry(1.85, 2.28, 56),
          new THREE.MeshBasicMaterial({
            color: colorHex,
            transparent: true,
            opacity: 0.5,
            side: THREE.DoubleSide,
            depthWrite: false,
            toneMapped: false,
          }),
        );
        pad.rotation.x = -Math.PI / 2;
        pad.position.y = 0.04;
        group.add(pad);
        const glow = new THREE.PointLight(colorHex, 6, 9, 1.8);
        glow.position.y = 2.1;
        group.add(glow);
        const label = makePortalLabelSprite(
          portal.label,
          portal.target.gameName,
          color,
        );
        label.position.y = 4.35;
        group.add(label);
        this.portalGroup.add(group);
        view = {
          group,
          ring,
          disc,
          pad,
          label,
          signature,
          phase: index * 1.37,
        };
        this.portalViews.set(portal.id, view);
      }
      view.group.position.set(portal.x, 0, portal.z);
      view.group.rotation.y = THREE.MathUtils.degToRad(portal.yaw);
    });
  }

  setRemotePlayers(players: HubPlayerView[]): void {
    const seen = new Set<string>();
    for (const player of players) {
      seen.add(player.pubkey);
      let view = this.remoteViews.get(player.pubkey);
      if (!view) {
        view = this.createPlayerView(
          colorFromPubkey(player.pubkey),
          player.name,
        );
        view.group.position.set(player.x, 0, player.z);
        view.targetX = player.x;
        view.targetZ = player.z;
        view.targetYaw = player.yaw;
        view.currentYaw = player.yaw;
        view.group.rotation.y = THREE.MathUtils.degToRad(player.yaw);
        this.remoteViews.set(player.pubkey, view);
        this.playerGroup.add(view.group);
      }
      if (view.labelSignature !== player.name) {
        view.group.remove(view.label);
        disposeObject(view.label);
        view.label = makeNameSprite(player.name);
        view.label.position.set(0, 2.2, 0);
        view.group.add(view.label);
        view.labelSignature = player.name;
      }
      view.targetX = player.x;
      view.targetZ = player.z;
      view.targetYaw = player.yaw;
    }
    for (const [pubkey, view] of [...this.remoteViews]) {
      if (!seen.has(pubkey)) {
        this.playerGroup.remove(view.group);
        disposeObject(view.group);
        this.remoteViews.delete(pubkey);
      }
    }
  }

  setLocalName(name: string): void {
    this.localView.group.remove(this.localView.label);
    disposeObject(this.localView.label);
    this.localView.label = makeNameSprite(name, "rgba(255, 209, 102, 0.85)");
    this.localView.label.position.set(0, 2.2, 0);
    this.localView.group.add(this.localView.label);
    this.localView.labelSignature = name;
  }

  setLocalPosition(x: number, z: number, yaw: number, snap = false): void {
    this.localX = x;
    this.localZ = z;
    this.localYaw = normalizeYaw(yaw);
    this.localView.group.position.set(x, 0, z);
    this.localView.group.rotation.y = THREE.MathUtils.degToRad(this.localYaw);
    this.localRing.position.set(x, 0.04, z);
    if (snap) {
      this.tmpLook.set(x, 1.15, z);
      this.cameraLook.copy(this.tmpLook);
      this.camera.position.set(
        x + this.cameraOffset.x,
        this.cameraOffset.y,
        z + this.cameraOffset.z,
      );
      this.camera.lookAt(this.cameraLook);
    }
  }

  getLocalPosition(): { x: number; z: number; yaw: number } {
    return { x: this.localX, z: this.localZ, yaw: this.localYaw };
  }

  private resize(): void {
    const width = window.innerWidth;
    const height = Math.max(1, window.innerHeight);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height, false);
  }

  private readonly frame = (now: number): void => {
    if (this.disposed) return;
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrame) / 1000));
    this.lastFrame = now;
    this.elapsed += dt;

    const alpha = 1 - Math.exp(-12 * dt);
    for (const view of this.remoteViews.values()) {
      const position = view.group.position;
      position.x += (view.targetX - position.x) * alpha;
      position.z += (view.targetZ - position.z) * alpha;
      position.y = Math.sin(this.elapsed * 2.1 + view.phase * 6.28) * 0.025;
      const delta = normalizeYaw(view.targetYaw - view.currentYaw);
      view.currentYaw = normalizeYaw(view.currentYaw + delta * alpha);
      view.group.rotation.y = THREE.MathUtils.degToRad(view.currentYaw);
    }

    for (const view of this.portalViews.values()) {
      const pulse = 0.5 + 0.5 * Math.sin(this.elapsed * 2.2 + view.phase);
      view.ring.rotation.z += dt * 0.35;
      view.ring.material.emissiveIntensity = 0.75 + pulse * 0.65;
      view.disc.material.opacity = 0.1 + pulse * 0.11;
      view.pad.material.opacity = 0.32 + pulse * 0.3;
      view.label.position.y =
        4.35 + Math.sin(this.elapsed * 1.4 + view.phase) * 0.08;
    }

    if (this.dust) {
      this.dust.rotation.y += dt * 0.02;
      this.dust.position.y = Math.sin(this.elapsed * 0.5) * 0.12;
    }

    const follow = 1 - Math.exp(-4.5 * dt);
    this.tmpDesired.set(
      this.localX + this.cameraOffset.x,
      this.cameraOffset.y,
      this.localZ + this.cameraOffset.z,
    );
    this.camera.position.lerp(this.tmpDesired, follow);
    this.tmpLook.set(this.localX, 1.15, this.localZ);
    this.cameraLook.lerp(this.tmpLook, 1 - Math.exp(-7 * dt));
    this.camera.lookAt(this.cameraLook);

    this.renderer.render(this.scene, this.camera);
    this.raf = requestAnimationFrame(this.frame);
  };

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    window.removeEventListener("resize", this.handleResize);
    disposeObject(this.scene);
    this.renderer.dispose();
    this.canvas.width = 0;
    this.canvas.height = 0;
  }
}
