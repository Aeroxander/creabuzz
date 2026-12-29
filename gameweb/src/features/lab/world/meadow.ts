/**
 * Pure placement rules for the client-side meadow ground cover.
 *
 * Grass is presentation only. The host never sees it, and it cannot affect
 * movement or gameplay. Tufts are sampled on a jittered deterministic grid and
 * kept clear of plots, collision footprints, building boxes and the spawn point.
 * The same seed and layout always produce the same meadow, so tilling a plot or
 * reconnecting does not reshuffle the whole field.
 */

export interface MeadowPlot {
  x: number;
  z: number;
  width: number;
  depth: number;
}

export interface MeadowBox {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface MeadowCircle {
  x: number;
  z: number;
  radius: number;
}

export interface MeadowInput {
  /** Half extent of the playable square, in metres. */
  halfExtent: number;
  /** Garden plots (all configured plots, claimed or not). */
  plots?: readonly MeadowPlot[];
  /** Solid collision boxes (buildings, benches, fences). */
  boxes?: readonly MeadowBox[];
  /** Solid collision circles (trees, rocks, wells, lanterns). */
  circles?: readonly MeadowCircle[];
  /** Spawn point; grass is kept clear of a small circle around it. */
  spawn?: { x: number; z: number } | null;
  /** Grid cell size before jitter; smaller is denser. Default 1.3 m. */
  spacing?: number;
  /** Extra clearance around plots, boxes and circles. Default 0.28 m. */
  margin?: number;
  /** Inset from the playable bounds. Default 0.7 m. */
  edgeMargin?: number;
  /** Clear radius around the spawn point. Default 1.1 m. */
  spawnRadius?: number;
  /** Fraction of eligible cells skipped to break up the grid. Default 0.08. */
  gapChance?: number;
  /** Deterministic RNG seed. */
  seed?: number;
}

export interface MeadowTuft {
  x: number;
  z: number;
  yaw: number;
  scale: number;
  /** Index into MEADOW_SHADES. */
  shade: number;
  /** 0 or 1, selecting one of two tuft shapes when both are available. */
  variant: number;
}

/** Grass material tints, from warm sunlit green to cool shade. */
export const MEADOW_SHADES = ["#86b54d", "#79a946", "#8fbd57", "#6f9e40"] as const;

/** Deterministic 32-bit PRNG (mulberry32). */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function inExpandedBox(x: number, z: number, box: MeadowBox, margin: number): boolean {
  return x > box.minX - margin && x < box.maxX + margin && z > box.minZ - margin && z < box.maxZ + margin;
}

function inExpandedPlot(x: number, z: number, plot: MeadowPlot, margin: number): boolean {
  return Math.abs(x - plot.x) <= plot.width / 2 + margin && Math.abs(z - plot.z) <= plot.depth / 2 + margin;
}

/**
 * Sample the visible meadow. Returns tufts in deterministic row-major order.
 * The grid covers the playable square (inset by `edgeMargin`), and every tuft
 * is rejected when it falls inside a plot or collision footprint (with margin)
 * or the spawn clearing.
 */
export function meadowTufts(input: MeadowInput): MeadowTuft[] {
  const spacing = input.spacing ?? 1.3;
  if (!(spacing > 0)) throw new Error("meadow spacing must be positive");
  const margin = input.margin ?? 0.28;
  const edgeMargin = input.edgeMargin ?? 0.7;
  const spawnRadius = input.spawnRadius ?? 1.1;
  const gapChance = Math.min(Math.max(input.gapChance ?? 0.08, 0), 1);
  const usable = Math.max(0, input.halfExtent - edgeMargin);
  if (usable <= 0) return [];
  const cells = Math.max(1, Math.ceil((usable * 2) / spacing));
  const cell = (usable * 2) / cells;
  const random = mulberry32(input.seed ?? 0x51ed270b);
  const plots = input.plots ?? [];
  const boxes = input.boxes ?? [];
  const circles = input.circles ?? [];
  const spawn = input.spawn ?? null;
  const tufts: MeadowTuft[] = [];

  for (let iz = 0; iz < cells; iz += 1) {
    for (let ix = 0; ix < cells; ix += 1) {
      const x = -usable + (ix + 0.5) * cell + (random() * 2 - 1) * cell * 0.42;
      const z = -usable + (iz + 0.5) * cell + (random() * 2 - 1) * cell * 0.42;
      // These draws happen for every cell so a changed exclusion list does not
      // reset the random stream for later cells.
      const skip = random() < gapChance;
      const yaw = random() * Math.PI * 2;
      const scale = 0.72 + random() * 0.45;
      const shade = Math.floor(random() * MEADOW_SHADES.length);
      const variant = random() < 0.5 ? 0 : 1;

      if (skip) continue;
      if (Math.abs(x) > usable || Math.abs(z) > usable) continue;
      if (spawn && Math.hypot(x - spawn.x, z - spawn.z) < spawnRadius) continue;
      let blocked = false;
      for (const plot of plots) {
        if (inExpandedPlot(x, z, plot, margin)) {
          blocked = true;
          break;
        }
      }
      if (!blocked) {
        for (const box of boxes) {
          if (inExpandedBox(x, z, box, margin)) {
            blocked = true;
            break;
          }
        }
      }
      if (!blocked) {
        for (const circle of circles) {
          if (Math.hypot(x - circle.x, z - circle.z) < circle.radius + margin) {
            blocked = true;
            break;
          }
        }
      }
      if (blocked) continue;
      tufts.push({ x, z, yaw, scale, shade, variant });
    }
  }
  return tufts;
}

/**
 * Stable signature describing where tilled plots are, so the renderer rebuilds
 * the meadow only when a claim/till/move changes the excluded rectangles.
 */
export function meadowPlotSignature(plots: readonly MeadowPlot[] | undefined): string {
  return (plots ?? [])
    .map((plot) => `${plot.x.toFixed(2)},${plot.z.toFixed(2)},${plot.width.toFixed(2)},${plot.depth.toFixed(2)}`)
    .sort()
    .join("|");
}
