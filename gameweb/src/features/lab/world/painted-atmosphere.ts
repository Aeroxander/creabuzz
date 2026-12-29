/**
 * Hand-painted 2D atmosphere drawn over the 3D world: layered cloud banks, a warm sun/moon glow,
 * soft light shafts, drifting pollen, dusk fireflies, twinkling stars and a meadow-frond foreground
 * frame. Everything is original procedural canvas art (no external art assets beyond our own grain
 * tile), deterministic per viewport, and cheap: the clouds are rasterised once into an offscreen
 * layer and only drifted afterwards.
 */
import {
  type AtmosphereScene,
  type PaintedPalette,
  type Rgb,
  buildPaintedPalette,
  clampFinite,
  rgba,
  staticAtmosphereKey,
} from "./atmosphere-palette";

interface CloudSeed {
  cx: number;
  baseY: number;
  width: number;
  height: number;
  seed: number;
}

interface Blade {
  baseX: number;
  height: number;
  lean: number;
  width: number;
  phase: number;
  sway: number;
  side: -1 | 1;
  rim: boolean;
}

interface Flower {
  baseX: number;
  height: number;
  lean: number;
  side: -1 | 1;
  phase: number;
  radius: number;
  sway: number;
  tint: Rgb;
}

interface MoteSeed {
  x: number;
  y: number;
  size: number;
  phase: number;
  speed: number;
  drift: number;
  twinkle: number;
}

interface TwinkleSeed {
  x: number;
  y: number;
  size: number;
  phase: number;
  twinkle: number;
}

interface RadialStop {
  at: number;
  alpha: number;
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function softCircle(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  color: Rgb,
  alpha: number,
  stops: readonly RadialStop[],
): void {
  if (radius <= 0 || alpha <= 0) return;
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
  for (const stop of stops) gradient.addColorStop(stop.at, rgba(color, alpha * stop.alpha));
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
}

const CLOUD_BODY: readonly RadialStop[] = [
  { at: 0, alpha: 0.94 },
  { at: 0.58, alpha: 0.78 },
  { at: 0.84, alpha: 0.32 },
  { at: 1, alpha: 0 },
];
const CLOUD_CORE: readonly RadialStop[] = [
  { at: 0, alpha: 0.86 },
  { at: 0.5, alpha: 0.66 },
  { at: 0.82, alpha: 0.24 },
  { at: 1, alpha: 0 },
];
const SOFT_ELLIPSE: readonly RadialStop[] = [
  { at: 0, alpha: 0.8 },
  { at: 0.55, alpha: 0.52 },
  { at: 1, alpha: 0 },
];

/** PaintedAtmosphere owns one full-viewport canvas and its animation loop. */
export class PaintedAtmosphere {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private scene: AtmosphereScene;
  private palette: PaintedPalette;
  private width = 0;
  private height = 0;
  private dpr = 1;
  private cloudOffset = 0;
  private time = 0;
  private lastDraw = 0;
  private lastFrame = 0;
  private raf = 0;
  private running = false;
  private failed = false;
  private dirty = true;
  private reduced = false;
  private readonly motionQuery: MediaQueryList | null = null;
  private staticCanvas: HTMLCanvasElement | null = null;
  private staticKey = "";
  private blades: Blade[] = [];
  private flowers: Flower[] = [];
  private moteSeeds: MoteSeed[] = [];
  private fireflySeeds: MoteSeed[] = [];
  private twinkleSeeds: TwinkleSeed[] = [];

  constructor(canvas: HTMLCanvasElement, scene: AtmosphereScene) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.scene = scene;
    this.palette = buildPaintedPalette(scene);
    if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
      this.motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
      this.reduced = this.motionQuery.matches;
    }
  }

  setScene(scene: AtmosphereScene): void {
    this.scene = scene;
    this.palette = buildPaintedPalette(scene);
    this.dirty = true;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    if (this.motionQuery && typeof this.motionQuery.addEventListener === "function") {
      this.motionQuery.addEventListener("change", this.onMotionChange);
    }
    this.raf = requestAnimationFrame(this.loop);
  }

  dispose(): void {
    this.running = false;
    cancelAnimationFrame(this.raf);
    if (this.motionQuery && typeof this.motionQuery.removeEventListener === "function") {
      this.motionQuery.removeEventListener("change", this.onMotionChange);
    }
  }

  private readonly onMotionChange = (event: MediaQueryListEvent): void => {
    this.reduced = event.matches;
    this.dirty = true;
  };

  private readonly loop = (timestamp: number): void => {
    if (!this.running) return;
    this.raf = requestAnimationFrame(this.loop);
    // The painted layer is deliberately low-frequency: clouds and glow only need a handful of
    // frames per second, which leaves the 60 fps budget to the 3D scene and the rain.
    const interval = this.reduced ? 250 : this.scene.lowPower ? 110 : 50;
    if (timestamp - this.lastDraw < interval) return;
    this.lastDraw = timestamp;
    if (this.reduced) {
      // Reduced motion: still redraw on resize/scene changes, but nothing moves.
      this.ensureSize();
      if (!this.dirty) return;
    }
    this.dirty = false;
    try {
      this.draw(timestamp);
    } catch {
      // Decorative layer only: never let a paint failure take the world down, and never spin on it.
      this.failed = true;
      this.running = false;
      cancelAnimationFrame(this.raf);
    }
  };

  private ensureSize(): boolean {
    const rect = this.canvas.getBoundingClientRect();
    const width = Math.max(1, Math.round(rect.width || window.innerWidth || 1));
    const height = Math.max(1, Math.round(rect.height || window.innerHeight || 1));
    const cap = this.scene.lowPower ? 1.25 : 1.5;
    const dpr = Math.min(Math.max(window.devicePixelRatio || 1, 1), cap);
    if (width === this.width && height === this.height && dpr === this.dpr && this.staticCanvas) return false;
    this.width = width;
    this.height = height;
    this.dpr = dpr;
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    this.staticKey = "";
    this.buildSeeds();
    this.dirty = true;
    return true;
  }

  private buildSeeds(): void {
    const { width, height } = this;
    const rng = mulberry32(0xc0ffee);
    this.moteSeeds = Array.from({ length: 26 }, () => ({
      x: 0.03 + rng() * 0.94,
      y: 0.32 + rng() * 0.56,
      size: 1.1 + rng() * 1.5,
      phase: rng() * Math.PI * 2,
      speed: 0.22 + rng() * 0.5,
      drift: 6 + rng() * 26,
      twinkle: 0.5 + rng() * 1.5,
    }));
    this.fireflySeeds = Array.from({ length: 12 }, () => ({
      x: 0.08 + rng() * 0.84,
      y: 0.42 + rng() * 0.46,
      size: 2.1 + rng() * 2.2,
      phase: rng() * Math.PI * 2,
      speed: 0.3 + rng() * 0.55,
      drift: -14 + rng() * 28,
      twinkle: 0.8 + rng() * 1.5,
    }));
    this.twinkleSeeds = Array.from({ length: 10 }, () => ({
      x: 0.02 + rng() * 0.96,
      y: 0.01 + rng() * 0.23,
      size: 0.7 + rng() * 1.1,
      phase: rng() * Math.PI * 2,
      twinkle: 0.8 + rng() * 1.8,
    }));

    this.blades = [];
    for (const side of [-1, 1] as const) {
      const count = side < 0 ? 26 : 22;
      const spread = side < 0 ? 0.165 : 0.145;
      for (let index = 0; index < count; index++) {
        const t = (index + 0.5) / count;
        const edge = 1 - t * 0.6;
        this.blades.push({
          baseX: side < 0 ? (0.004 + t * spread) * width : width - (0.004 + t * spread) * width,
          height: height * (0.032 + rng() * 0.058) * edge,
          lean: (side < 0 ? 1 : -1) * (0.01 + rng() * 0.042) * width,
          width: Math.max(2.2, width * 0.0028 * (0.65 + rng() * 0.8)),
          phase: rng() * Math.PI * 2,
          sway: 2 + rng() * 6,
          side,
          rim: rng() < 0.45,
        });
      }
    }
    this.flowers = [];
    for (const side of [-1, 1] as const) {
      for (let index = 0; index < 3; index++) {
        const t = 0.025 + rng() * 0.1;
        const baseX = side < 0 ? t * width : width - t * width;
        const palette = this.palette;
        this.flowers.push({
          baseX,
          height: height * (0.038 + rng() * 0.042),
          lean: (side < 0 ? 1 : -1) * (0.008 + rng() * 0.026) * width,
          side,
          phase: rng() * Math.PI * 2,
          radius: 1.7 + rng() * 1.7,
          sway: 2 + rng() * 4,
          tint: index % 2 === 0 ? palette.frondRim : [255, 236, 214],
        });
      }
    }
  }

  private ensureStatic(): void {
    if (!this.ctx) return;
    const key = staticAtmosphereKey(this.scene, this.width, this.height);
    if (key === this.staticKey && this.staticCanvas) return;
    if (!this.staticCanvas) this.staticCanvas = document.createElement("canvas");
    const layer = this.staticCanvas;
    layer.width = this.canvas.width;
    layer.height = this.canvas.height;
    const ctx = layer.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.width, this.height);
    this.paintStatic(ctx);
    this.staticKey = key;
  }

  private paintStatic(ctx: CanvasRenderingContext2D): void {
    const { width, height, palette } = this;
    const rng = mulberry32(0x51ed270b);

    // Stars first: clouds and haze sit in front of them.
    if (palette.stars > 0) {
      const maxStars = this.scene.lowPower ? 26 : 46;
      const fade = clampFinite(palette.stars / Math.max(1, maxStars), 0, 1, 0);
      for (let index = 0; index < palette.stars; index++) {
        const x = rng() * width;
        const y = Math.pow(rng(), 1.7) * height * 0.26;
        const radius = 0.45 + rng() * 1.0;
        const alpha = (0.3 + rng() * 0.6) * fade;
        ctx.fillStyle = rgba([228, 236, 255], alpha);
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // A soft overcast wash deepens the top of the frame while it rains.
    if (palette.rain) {
      const wash = ctx.createLinearGradient(0, 0, 0, height * 0.36);
      wash.addColorStop(0, rgba(palette.cloudShadow, 0.42 * palette.cloudOpacity));
      wash.addColorStop(0.5, rgba(palette.cloudShadow, 0.24 * palette.cloudOpacity));
      wash.addColorStop(1, rgba(palette.cloudShadow, 0));
      ctx.fillStyle = wash;
      ctx.fillRect(0, 0, width, height * 0.36);
    }

    // Warm/cool horizon haze bands that let the 3D sky dissolve into painted distance.
    const haze = ctx.createLinearGradient(0, height * 0.04, 0, height * 0.47);
    haze.addColorStop(0, rgba(palette.haze, 0));
    haze.addColorStop(0.38, rgba(palette.haze, palette.hazeAlpha * 0.95));
    haze.addColorStop(0.68, rgba(palette.haze, palette.hazeAlpha * 0.5));
    haze.addColorStop(1, rgba(palette.haze, 0));
    ctx.fillStyle = haze;
    ctx.fillRect(0, height * 0.04, width, height * 0.43);

    // Layered cloud bank. Each cluster is painted deterministically from its seed and repeated one
    // viewport to either side so the slow horizontal drift wraps without a seam.
    const count = palette.cloudCount;
    for (let index = 0; index < count; index++) {
      const seed = Math.floor(rng() * 0xffffffff);
      const cx = rng() * width;
      const baseY =
        (palette.rain ? 0.028 : 0.04) * height + rng() * (palette.rain ? 0.185 : 0.15) * height;
      const cloudWidth = (palette.rain ? 0.3 + rng() * 0.28 : 0.17 + rng() * 0.22) * width;
      const cloudHeight = cloudWidth * (palette.rain ? 0.19 + rng() * 0.12 : 0.2 + rng() * 0.15);
      const cloud: CloudSeed = { cx, baseY, width: cloudWidth, height: cloudHeight, seed };
      this.paintCloud(ctx, cloud, palette);
      this.paintCloud(ctx, { ...cloud, cx: cx - width }, palette);
      this.paintCloud(ctx, { ...cloud, cx: cx + width }, palette);
    }
  }

  private paintCloud(ctx: CanvasRenderingContext2D, cloud: CloudSeed, palette: PaintedPalette): void {
    const { width: viewWidth } = this;
    const { cx, baseY, width, height, seed } = cloud;
    const opacity = palette.cloudOpacity;
    const rng = mulberry32(seed);
    // Highlights lean toward whichever side of the sky the sun/moon is on.
    const shift = clampFinite((palette.sunX * viewWidth - cx) / viewWidth, -1, 1, 0) * width * 0.14;

    // Soft shadowed underside gives the cumulus a flat, painted base.
    ctx.save();
    ctx.translate(cx, baseY + height * 0.14);
    ctx.scale(1, 0.34);
    softCircle(ctx, 0, 0, width * 0.52, palette.cloudShadow, 0.72 * opacity, SOFT_ELLIPSE);
    ctx.restore();
    ctx.save();
    ctx.translate(cx, baseY + height * 0.06);
    ctx.scale(1, 0.4);
    softCircle(ctx, 0, 0, width * 0.43, palette.cloudMid, 0.58 * opacity, SOFT_ELLIPSE);
    ctx.restore();

    const puffs = Math.max(10, Math.min(26, Math.round(11 + width / 34)));
    // Body: a dome of overlapping soft puffs.
    for (let index = 0; index < puffs; index++) {
      const t = (index + 0.5) / puffs;
      const arch = Math.sin(Math.PI * t);
      const x = cx + (t - 0.5) * width * 0.9 + (rng() - 0.5) * width * 0.07;
      const y = baseY - height * (0.1 + arch * (0.4 + rng() * 0.32));
      const radius = height * (0.34 + 0.5 * arch) * (0.8 + rng() * 0.32);
      softCircle(ctx, x, y, radius * 1.5, palette.cloudMid, opacity, CLOUD_BODY);
    }
    // Light: fewer, smaller sunlit puffs riding the sunward shoulder of the dome.
    const highlightCount = Math.max(5, Math.round(puffs * 0.56));
    const hrng = mulberry32(seed ^ 0x5bd1e995);
    for (let index = 0; index < highlightCount; index++) {
      const t = (index + 0.5) / highlightCount;
      const arch = Math.sin(Math.PI * t);
      const x = cx + (t - 0.5) * width * 0.78 + shift + (hrng() - 0.5) * width * 0.05;
      const y = baseY - height * (0.2 + arch * (0.4 + hrng() * 0.3));
      const radius = height * (0.24 + 0.34 * arch) * (0.7 + hrng() * 0.34);
      softCircle(ctx, x, y, radius * 1.5, palette.cloudLight, 0.86 * opacity, CLOUD_CORE);
    }
    // A thin warm rim along the top keeps clouds from reading as flat vector circles.
    if (!palette.rain && palette.sunAlpha > 0.15) {
      const rim = hrng();
      ctx.save();
      ctx.globalCompositeOperation = "screen";
      const rimX = cx + shift * 1.4 + (rim - 0.5) * width * 0.4;
      const rimY = baseY - height * (0.62 + rim * 0.16);
      softCircle(ctx, rimX, rimY, Math.max(12, height * 0.42), palette.sun, 0.16 * (1 - palette.nightness), [
        { at: 0, alpha: 0.9 },
        { at: 0.5, alpha: 0.35 },
        { at: 1, alpha: 0 },
      ]);
      ctx.restore();
    }
  }

  private draw(timestamp: number): void {
    const ctx = this.ctx;
    if (!ctx || this.failed) return;
    this.ensureSize();
    this.ensureStatic();
    const { width: w, height: h, dpr, palette } = this;
    if (!this.staticCanvas) return;
    const dt = this.lastFrame > 0 ? Math.min(0.1, (timestamp - this.lastFrame) / 1000) : 0;
    this.lastFrame = timestamp;
    const moving = !this.reduced;
    if (moving) {
      this.time += dt;
      this.cloudOffset += palette.driftSpeed * dt;
    }

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Sky wash at the top: a warm/cool tint that unifies the engine sky with the painted clouds.
    const sky = ctx.createLinearGradient(0, 0, 0, h * 0.5);
    sky.addColorStop(0, rgba(palette.skyTop, palette.skyTopAlpha));
    sky.addColorStop(0.55, rgba(palette.skyTop, palette.skyTopAlpha * 0.45));
    sky.addColorStop(1, rgba(palette.skyTop, 0));
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h * 0.5);

    // Clouds/stars, wrapped horizontally for the slow drift.
    const offset = moving ? ((this.cloudOffset % w) + w) % w : 0;
    ctx.drawImage(this.staticCanvas, -offset, 0, w, h);
    ctx.drawImage(this.staticCanvas, w - offset, 0, w, h);

    this.drawSun(ctx);
    if (palette.rayStrength > 0.02) this.drawRays(ctx, timestamp);
    this.drawSparks(ctx);
    this.drawFronds(ctx);
  }

  private drawSun(ctx: CanvasRenderingContext2D): void {
    const { width: w, height: h, palette } = this;
    const cx = palette.sunX * w;
    const cy = palette.sunY * h;
    const breath = 0.92 + 0.08 * Math.sin(this.time * 0.35);
    const radius = Math.max(w * 0.38, h * 0.36);
    ctx.save();
    ctx.globalCompositeOperation = "screen";
    const halo = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
    halo.addColorStop(0, rgba(palette.sun, palette.sunAlpha * breath));
    halo.addColorStop(0.24, rgba(palette.sun, palette.sunAlpha * 0.54 * breath));
    halo.addColorStop(0.54, rgba(palette.sun, palette.sunAlpha * 0.2 * breath));
    halo.addColorStop(1, rgba(palette.sun, 0));
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, w, Math.min(h, cy + radius));

    // A small soft core reads as the sun/moon itself without becoming a hard disc.
    const coreRadius = Math.min(w, h) * (palette.moon ? 0.062 : 0.078);
    const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, coreRadius);
    core.addColorStop(0, rgba(palette.sun, Math.min(0.85, palette.sunAlpha * 1.15)));
    core.addColorStop(0.45, rgba(palette.sun, palette.sunAlpha * 0.55));
    core.addColorStop(1, rgba(palette.sun, 0));
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.arc(cx, cy, coreRadius, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private drawRays(ctx: CanvasRenderingContext2D, timestamp: number): void {
    const { width: w, height: h, palette } = this;
    const cx = palette.sunX * w;
    const cy = palette.sunY * h;
    const floor = h * 0.94;
    const angles = [-0.52, -0.24, 0.06, 0.36];
    ctx.save();
    ctx.globalCompositeOperation = "screen";
    for (let index = 0; index < angles.length; index++) {
      const angle = angles[index];
      const half = 0.022 + index * 0.004;
      const x1 = cx + Math.tan(angle - half) * (floor - cy);
      const x2 = cx + Math.tan(angle + half) * (floor - cy);
      const sway = 0.8 + 0.2 * Math.sin(timestamp * 0.00018 + index * 1.7);
      const alpha = palette.rayStrength * 0.11 * sway;
      const beam = ctx.createLinearGradient(cx, cy, cx, floor);
      beam.addColorStop(0, rgba([255, 242, 210], alpha * 0.4));
      beam.addColorStop(0.28, rgba([255, 242, 210], alpha));
      beam.addColorStop(0.75, rgba([255, 242, 210], alpha * 0.45));
      beam.addColorStop(1, rgba([255, 242, 210], 0));
      ctx.fillStyle = beam;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(x1, floor);
      ctx.lineTo(x2, floor);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  private drawSparks(ctx: CanvasRenderingContext2D): void {
    const { width: w, height: h, palette } = this;
    const moving = !this.reduced;
    const time = this.time;
    ctx.save();
    ctx.globalCompositeOperation = "screen";

    // Pollen motes drifting through the daylight.
    for (let index = 0; index < palette.motes && index < this.moteSeeds.length; index++) {
      const seed = this.moteSeeds[index];
      const span = w + 48;
      const x = ((seed.x * span + (moving ? time * seed.drift : 0)) % span) - 24;
      const y = seed.y * h + (moving ? Math.sin(time * seed.speed + seed.phase) * h * 0.018 : 0);
      const alpha = (0.3 + 0.26 * Math.sin(time * seed.twinkle + seed.phase)) * (1 - 0.4 * palette.nightness);
      softCircle(ctx, x, y, seed.size * 4.4, palette.mote, alpha, [
        { at: 0, alpha: 0.95 },
        { at: 0.35, alpha: 0.5 },
        { at: 1, alpha: 0 },
      ]);
    }

    // Fireflies in the meadow at dusk and night.
    for (let index = 0; index < palette.fireflies && index < this.fireflySeeds.length; index++) {
      const seed = this.fireflySeeds[index];
      const span = w + 40;
      const x = ((seed.x * span + (moving ? time * seed.drift : 0)) % span) - 20;
      const y = seed.y * h + (moving ? Math.sin(time * seed.speed + seed.phase) * h * 0.03 : 0);
      const pulse = Math.pow(0.5 + 0.5 * Math.sin(time * seed.twinkle + seed.phase), 2);
      const alpha = (0.16 + 0.8 * pulse) * 0.9;
      const radius = seed.size * 5;
      softCircle(ctx, x, y, radius, [255, 234, 150], alpha, [
        { at: 0, alpha: 1 },
        { at: 0.3, alpha: 0.55 },
        { at: 1, alpha: 0 },
      ]);
      softCircle(ctx, x, y, seed.size * 0.9, [255, 248, 205], Math.min(1, alpha * 1.3), [
        { at: 0, alpha: 1 },
        { at: 0.6, alpha: 0.7 },
        { at: 1, alpha: 0 },
      ]);
    }

    // A few stars twinkle on top of the baked star field.
    if (palette.stars > 0) {
      for (let index = 0; index < this.twinkleSeeds.length; index++) {
        const seed = this.twinkleSeeds[index];
        const alpha = 0.25 + 0.6 * Math.pow(0.5 + 0.5 * Math.sin(time * seed.twinkle + seed.phase), 2);
        softCircle(ctx, seed.x * w, seed.y * h, seed.size * 3.2, [232, 240, 255], alpha, [
          { at: 0, alpha: 1 },
          { at: 0.35, alpha: 0.5 },
          { at: 1, alpha: 0 },
        ]);
      }
    }
    ctx.restore();
  }

  private drawFronds(ctx: CanvasRenderingContext2D): void {
    const { height: h, palette } = this;
    const moving = !this.reduced;
    const time = this.time;

    for (const blade of this.blades) {
      const tipX = blade.baseX + blade.lean + (moving ? Math.sin(time * 0.8 + blade.phase) * blade.sway : 0);
      const tipY = h - blade.height;
      const ctrlX = blade.baseX + blade.lean * 0.35;
      const ctrlY = h - blade.height * 0.56;
      const gradient = ctx.createLinearGradient(0, h, 0, tipY);
      gradient.addColorStop(0, rgba(palette.frond, 0.8));
      gradient.addColorStop(0.5, rgba(palette.frond, 0.56));
      gradient.addColorStop(1, rgba(palette.frond, 0.1));
      ctx.fillStyle = gradient;
      ctx.beginPath();
      ctx.moveTo(blade.baseX - blade.width * 0.5, h + 2);
      ctx.quadraticCurveTo(ctrlX - blade.width * 0.55, ctrlY, tipX, tipY);
      ctx.quadraticCurveTo(ctrlX + blade.width * 0.55, ctrlY, blade.baseX + blade.width * 0.5, h + 2);
      ctx.closePath();
      ctx.fill();
      if (blade.rim) {
        ctx.strokeStyle = rgba(palette.frondRim, 0.26);
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(blade.baseX + blade.side * blade.width * 0.18, h - 2);
        ctx.quadraticCurveTo(ctrlX + blade.side * blade.width * 0.3, ctrlY, tipX, tipY);
        ctx.stroke();
      }
    }

    // Tiny wildflowers tucked into the grass frame.
    for (const flower of this.flowers) {
      const sway = moving ? Math.sin(time * 0.7 + flower.phase) * flower.sway : 0;
      const tipX = flower.baseX + flower.lean + sway;
      const tipY = h - flower.height;
      ctx.strokeStyle = rgba(palette.frond, 0.62);
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(flower.baseX, h + 1);
      ctx.quadraticCurveTo(flower.baseX + flower.lean * 0.4, h - flower.height * 0.55, tipX, tipY);
      ctx.stroke();
      ctx.save();
      ctx.globalCompositeOperation = "screen";
      softCircle(ctx, tipX, tipY, flower.radius * 3.4, flower.tint, 0.65, [
        { at: 0, alpha: 1 },
        { at: 0.35, alpha: 0.55 },
        { at: 1, alpha: 0 },
      ]);
      ctx.restore();
      ctx.fillStyle = rgba(flower.tint, 0.9);
      ctx.beginPath();
      ctx.arc(tipX, tipY, flower.radius, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}
