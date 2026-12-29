/**
 * The painted rain layer: fine slanted streaks in three depth layers, drifting rain curtains,
 * soft mist, and expanding ripples + crown splashes where drops meet the meadow. Replaces the old
 * repeating-linear-gradient "scanline" rain with a hand-tuned 2D canvas system that stays pretty
 * from bright noon to deep night.
 */
import {
  type AtmosphereScene,
  type RainLook,
  buildRainLook,
  clampFinite,
  rgba,
} from "./atmosphere-palette";

type LayerIndex = 0 | 1 | 2;

interface Drop {
  x: number;
  y: number;
  len: number;
  speed: number;
  width: number;
  layer: LayerIndex;
  impactY: number;
}

interface Ripple {
  x: number;
  y: number;
  age: number;
  life: number;
  depth: number;
}

/** Horizontal travel per unit of fall: a gentle wind-blown slant, not a harsh diagonal. */
const SLANT = 0.24;

const LAYER_CONFIG: ReadonlyArray<{
  len: readonly [number, number];
  width: readonly [number, number];
  speed: readonly [number, number];
  alpha: number;
  depth: number;
}> = [
  { len: [6, 14], width: [0.5, 0.8], speed: [320, 470], alpha: 0.5, depth: 0.3 },
  { len: [13, 28], width: [0.8, 1.25], speed: [500, 720], alpha: 0.86, depth: 0.62 },
  { len: [26, 56], width: [1.2, 2.0], speed: [800, 1100], alpha: 1.18, depth: 1 },
];

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function between(range: readonly [number, number], rng: () => number): number {
  return range[0] + (range[1] - range[0]) * rng();
}

/** RainField owns the viewport-sized rain canvas and its animation loop. */
export class RainField {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private scene: AtmosphereScene;
  private look: RainLook;
  private width = 0;
  private height = 0;
  private dpr = 1;
  private time = 0;
  private drops: Drop[] = [];
  private ripples: Ripple[] = [];
  private raf = 0;
  private running = false;
  private failed = false;
  private dirty = true;
  private reduced = false;
  private lastDraw = 0;
  private lastFrame = 0;
  private readonly motionQuery: MediaQueryList | null = null;

  constructor(canvas: HTMLCanvasElement, scene: AtmosphereScene) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.scene = scene;
    this.look = buildRainLook(scene);
    if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
      this.motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
      this.reduced = this.motionQuery.matches;
    }
  }

  setScene(scene: AtmosphereScene): void {
    const lowPowerChanged = scene.lowPower !== this.scene.lowPower;
    this.scene = scene;
    this.look = buildRainLook(scene);
    if (lowPowerChanged) {
      this.width = 0;
      this.height = 0;
      this.dirty = true;
    }
    this.dirty = true;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    if (this.motionQuery && typeof this.motionQuery.addEventListener === "function") {
      this.motionQuery.addEventListener("change", this.onMotionChange);
    }
    this.raf = requestAnimationFrame(this.frame);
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
    this.width = 0;
    this.height = 0;
    this.dirty = true;
  };

  private stopOnFailure(): void {
    this.failed = true;
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  private readonly frame = (timestamp: number): void => {
    if (!this.running) return;
    this.raf = requestAnimationFrame(this.frame);
    // Low-power devices and narrow layouts cap the rain at ~30 fps; reduced motion paints one still.
    const cap = this.reduced ? 250 : this.scene.lowPower ? 32 : 0;
    if (cap > 0 && timestamp - this.lastDraw < cap - 2) return;
    const elapsed = this.lastDraw > 0 ? (timestamp - this.lastDraw) / 1000 : 1 / 60;
    this.lastDraw = timestamp;
    if (this.reduced) {
      // Reduced motion: a still rain frame, redrawn only when the scene or viewport changes.
      try {
        this.ensureSize();
      } catch {
        this.stopOnFailure();
        return;
      }
      if (!this.dirty) return;
      this.dirty = false;
      try {
        this.drawStill();
      } catch {
        this.stopOnFailure();
      }
      return;
    }
    this.dirty = false;
    const dt = Math.min(0.05, Math.max(0.001, elapsed));
    try {
      this.ensureSize();
      this.time += dt;
      this.update(dt);
      this.render();
    } catch {
      this.stopOnFailure();
    }
  };

  private ensureSize(): void {
    const rect = this.canvas.getBoundingClientRect();
    const width = Math.max(1, Math.round(rect.width || window.innerWidth || 1));
    const height = Math.max(1, Math.round(rect.height || window.innerHeight || 1));
    const dpr = Math.min(Math.max(window.devicePixelRatio || 1, 1), this.scene.lowPower ? 1 : 1.5);
    if (width === this.width && height === this.height && dpr === this.dpr) return;
    this.width = width;
    this.height = height;
    this.dpr = dpr;
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    this.rebuild();
  }

  private rebuild(): void {
    const { width, height, reduced } = this;
    if (width < 2 || height < 2) return;
    const rng = mulberry32(reduced ? 0x7a11f00d : 0x7a11f00d ^ (this.scene.lowPower ? 0x9e37 : 0));
    const area = width * height;
    const baseFar = Math.max(70, Math.min(240, Math.round(area / 5200)));
    const density = (this.scene.lowPower ? 0.58 : 1) * (reduced ? 0.7 : 1);
    const counts: readonly number[] = [
      Math.round(baseFar * density),
      Math.round(baseFar * 0.46 * density),
      Math.round(baseFar * 0.16 * density),
    ];
    this.drops = [];
    for (let layer = 0 as LayerIndex; layer < 3; layer = (layer + 1) as LayerIndex) {
      const config = LAYER_CONFIG[layer];
      for (let index = 0; index < counts[layer]; index++) {
        const len = between(config.len, rng);
        const impactY = height * Math.min(0.99, 0.34 + Math.pow(rng(), 0.7) * 0.67);
        this.drops.push({
          x: rng() * (width * 1.35) - width * 0.25,
          y: reduced ? rng() * height * 0.9 : -len - rng() * height * 0.5,
          len,
          speed: between(config.speed, rng),
          width: between(config.width, rng),
          layer,
          impactY,
        });
      }
    }
    this.ripples = [];
    if (reduced) {
      const stillRng = mulberry32(0x51a5b00d);
      const count = Math.max(10, Math.round(18 * (this.scene.lowPower ? 0.6 : 1)));
      for (let index = 0; index < count; index++) {
        this.ripples.push({
          x: stillRng() * width,
          y: height * (0.38 + stillRng() * 0.58),
          age: stillRng() * 0.5,
          life: 0.5 + stillRng() * 0.3,
          depth: 0.3 + stillRng() * 0.7,
        });
      }
    }
  }

  private respawn(drop: Drop, rng: () => number): void {
    drop.y = -drop.len - rng() * this.height * 0.35;
    drop.x = rng() * (this.width * 1.35) - this.width * 0.25;
  }

  private update(dt: number): void {
    const rng = mulberry32(0x1badb002 ^ Math.floor(this.time * 60));
    const { width, height } = this;
    for (const drop of this.drops) {
      drop.y += drop.speed * dt;
      drop.x += SLANT * drop.speed * dt;
      const pastImpact = drop.y >= drop.impactY;
      const leftScreen = drop.x - SLANT * drop.len > width + 24;
      const belowScreen = drop.y - drop.len > height + 8;
      if (pastImpact || leftScreen || belowScreen) {
        if (pastImpact && drop.x > -12 && drop.x < width + 12 && this.ripples.length < 130) {
          const config = LAYER_CONFIG[drop.layer];
          this.ripples.push({
            x: clampFinite(drop.x, -4, width + 4, width * 0.5),
            y: clampFinite(drop.impactY, 0, height, height * 0.7),
            age: 0,
            life: 0.34 + rng() * 0.34 + config.depth * 0.12,
            depth: config.depth,
          });
        }
        this.respawn(drop, rng);
      }
    }
    for (const ripple of this.ripples) ripple.age += dt;
    this.ripples = this.ripples.filter((ripple) => ripple.age < ripple.life);
  }

  private paintBackdrop(ctx: CanvasRenderingContext2D): void {
    const { width: w, height: h, look, time } = this;
    ctx.save();
    ctx.globalCompositeOperation = "screen";
    // Wide, slow sheets of rain drifting across the frame like moving haze.
    for (let index = 0; index < 4; index++) {
      const bandWidth = w * (0.16 + index * 0.055);
      const speed = 80 + index * 34;
      const span = w + bandWidth + w * 0.45;
      const raw = (index / 4) * span + time * speed;
      const topX = (raw % span) - bandWidth;
      const topEnd = topX + bandWidth;
      const shift = SLANT * h;
      const gradient = ctx.createLinearGradient(topX, 0, topEnd, 0);
      gradient.addColorStop(0, rgba(look.mist, 0));
      gradient.addColorStop(0.5, rgba(look.mist, look.mistAlpha * 0.17));
      gradient.addColorStop(1, rgba(look.mist, 0));
      ctx.fillStyle = gradient;
      ctx.beginPath();
      ctx.moveTo(topX, 0);
      ctx.lineTo(topEnd, 0);
      ctx.lineTo(topEnd + shift, h);
      ctx.lineTo(topX + shift, h);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  private paintDrops(ctx: CanvasRenderingContext2D): void {
    const { height: h, look } = this;
    ctx.save();
    ctx.lineCap = "round";
    for (let layer = 0 as LayerIndex; layer < 3; layer = (layer + 1) as LayerIndex) {
      const config = LAYER_CONFIG[layer];
      // Body, one batched stroke per depth layer.
      ctx.strokeStyle = rgba(look.streak, look.streakAlpha * config.alpha);
      ctx.lineWidth = config.width[0] + (config.width[1] - config.width[0]) * 0.45;
      ctx.beginPath();
      for (const drop of this.drops) {
        if (drop.layer !== layer) continue;
        if (drop.y - drop.len > h) continue;
        ctx.moveTo(drop.x - SLANT * drop.len, drop.y - drop.len);
        ctx.lineTo(drop.x, drop.y);
      }
      ctx.stroke();

      // A short bright head highlight on the closer layers gives each drop a wet glint.
      if (layer !== 0) {
        ctx.strokeStyle = rgba(look.highlight, look.highlightAlpha * (layer === 2 ? 1 : 0.62));
        ctx.lineWidth = Math.max(0.6, config.width[0] * 0.62);
        ctx.beginPath();
        for (const drop of this.drops) {
          if (drop.layer !== layer) continue;
          if (drop.y - drop.len > h) continue;
          const headX = drop.x;
          const headY = drop.y;
          ctx.moveTo(headX - SLANT * drop.len * 0.36, headY - drop.len * 0.36);
          ctx.lineTo(headX, headY);
        }
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  private paintRipples(ctx: CanvasRenderingContext2D): void {
    const { width: w, height: h, look } = this;
    ctx.save();
    ctx.lineCap = "round";
    for (const ripple of this.ripples) {
      const progress = clampFinite(ripple.age / ripple.life, 0, 1, 0);
      const fade = Math.pow(1 - progress, 1.25);
      const depthAlpha = 0.4 + 0.6 * ripple.depth;
      const radius = 1.2 + (3 + 12 * ripple.depth) * Math.pow(progress, 0.7);
      ctx.strokeStyle = rgba(look.splash, look.splashAlpha * fade * depthAlpha);
      ctx.lineWidth = 0.7 + ripple.depth * 0.9;
      ctx.beginPath();
      ctx.ellipse(ripple.x, ripple.y, radius, radius * 0.34, 0, 0, Math.PI * 2);
      ctx.stroke();
      if (progress < 0.42) {
        // Two tiny crown ticks flicking up from the impact point.
        const kick = (1 - progress / 0.42) * (2 + 5 * ripple.depth);
        const lift = kick * 0.9;
        ctx.strokeStyle = rgba(look.highlight, look.highlightAlpha * (1 - progress / 0.42) * depthAlpha);
        ctx.lineWidth = 0.8 + ripple.depth * 0.5;
        ctx.beginPath();
        ctx.moveTo(ripple.x - 1.4, ripple.y - 1);
        ctx.lineTo(ripple.x - 2.2 - kick * 0.7, ripple.y - 1 - lift);
        ctx.moveTo(ripple.x + 1.4, ripple.y - 1);
        ctx.lineTo(ripple.x + 2.2 + kick * 0.7, ripple.y - 1 - lift);
        ctx.stroke();
      }
      // A second, wider ring for close drops reads as a real puddle ripple.
      if (ripple.depth > 0.7 && progress > 0.18) {
        const inner = radius * 0.55;
        ctx.strokeStyle = rgba(look.splash, look.splashAlpha * fade * depthAlpha * 0.45);
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.ellipse(ripple.x, ripple.y, inner, inner * 0.34, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    // Bottom mist settles over the impacts so splashes sit in rain haze.
    const mist = ctx.createRadialGradient(w * 0.5, h * 1.03, 0, w * 0.5, h * 1.03, h * 0.82);
    mist.addColorStop(0, rgba(look.mist, look.mistAlpha * 0.42));
    mist.addColorStop(0.55, rgba(look.mist, look.mistAlpha * 0.18));
    mist.addColorStop(1, rgba(look.mist, 0));
    ctx.globalCompositeOperation = "screen";
    ctx.fillStyle = mist;
    ctx.fillRect(0, h * 0.34, w, h * 0.66);
    ctx.restore();
  }

  private render(): void {
    const ctx = this.ctx;
    if (!ctx || this.failed || this.width < 2 || this.height < 2) return;
    const { look } = this;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    // Cool veil: rain mutes the warm scene by a few percent without touching host lighting values.
    ctx.fillStyle = rgba([74, 96, 120], look.veilAlpha);
    ctx.fillRect(0, 0, this.width, this.height);
    this.paintBackdrop(ctx);
    this.paintDrops(ctx);
    this.paintRipples(ctx);
  }

  private drawStill(): void {
    if (this.failed) return;
    this.ensureSize();
    this.render();
  }
}
