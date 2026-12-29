/**
 * Pure derivation of renderer lighting from the host's `world:interest.environment` payload.
 *
 * This module deliberately has no engine imports: the mapping from host time-of-day/weather state to
 * concrete sun, sky, ambient and lantern values is unit-testable on its own, and the world lab is the
 * only place that writes those values into the ECS.
 */

type Rgb = [number, number, number];

/** Renderer defaults read from the lab's ECS cursors at mount; used verbatim when no environment exists. */
export interface LightingBaseline {
  sunColor: Rgb;
  sunIlluminance: number;
  ambientColor: Rgb;
  ambientIntensity: number;
  skyZenith: Rgb;
  skyHorizon: Rgb;
  skyGround: Rgb;
  clouds: number;
}

/** Host environment inputs relevant to lighting (phase is informational; darkness drives the blend). */
export interface LightingEnvironmentInput {
  hour: number;
  phase: string;
  darkness: number;
  weatherId?: string;
}

/** Fully derived lighting values. `mode: "static"` carries the baseline and null environment fields. */
export interface WorldLighting {
  mode: "environment" | "static";
  phase: string | null;
  weatherId: string | null;
  darkness: number | null;
  hour: number | null;
  sunIlluminance: number;
  sunColor: Rgb;
  sunDirection: Rgb;
  ambientIntensity: number;
  ambientColor: Rgb;
  skyZenith: Rgb;
  skyHorizon: Rgb;
  skyGround: Rgb;
  clouds: number;
  lanternIntensity: number;
}

/** The lab's static sun aim; hour 12 reproduces it exactly. */
const BASE_SUN_DIRECTION: Rgb = [-0.6, -1, 0.4];
const DAY_ILLUMINANCE = 70_000;
const TWILIGHT_ILLUMINANCE = 30_000;
const NIGHT_ILLUMINANCE = 6_000;
/** Host darkness at which twilight is reached (dawn/dusk). */
const TWILIGHT_DARKNESS = 0.2;
/** Host darkness at which night is fully reached. */
const NIGHT_DARKNESS = 0.45;
const CLEAR_CLOUDS = 0.12;
const RAIN_CLOUDS = 0.92;
const HEAT_CLOUDS = 0.28;
const TWILIGHT_LANTERN_INTENSITY = 450;
const NIGHT_LANTERN_INTENSITY = 1_500;

interface PhaseStop {
  sunIlluminance: number;
  sunColor: Rgb;
  /** Multiplier applied to the baseline ambient intensity, so a configured ambient scales through phases. */
  ambientScale: number;
  ambientColor: Rgb;
  skyZenith: Rgb;
  skyHorizon: Rgb;
  skyGround: Rgb;
  clouds: number;
  lanternIntensity: number;
}

function mix(from: number, to: number, t: number): number {
  return from + (to - from) * t;
}

function mixRgb(from: Rgb, to: Rgb, t: number): Rgb {
  return [mix(from[0], to[0], t), mix(from[1], to[1], t), mix(from[2], to[2], t)];
}

function multiplyRgb(color: Rgb, factor: Rgb): Rgb {
  return [color[0] * factor[0], color[1] * factor[1], color[2] * factor[2]];
}

/**
 * Clamp a host value to a finite range. NaN (or a missing/non-numeric value) falls back to `fallback`;
 * +/-Infinity clamps to the nearer bound. Everything returned stays finite.
 */
function clampFinite(value: number, min: number, max: number, fallback: number): number {
  if (typeof value !== "number" || Number.isNaN(value)) return fallback;
  return value < min ? min : value > max ? max : value;
}

/** Build the three anchored phase stops, substituting the lab's baseline sky for the day sky. */
function phaseStops(baseline: LightingBaseline): { day: PhaseStop; twilight: PhaseStop; night: PhaseStop } {
  return {
    day: {
      sunIlluminance: DAY_ILLUMINANCE,
      sunColor: [1, 0.97, 0.9],
      ambientScale: 1,
      ambientColor: [1, 0.97, 0.92],
      skyZenith: baseline.skyZenith,
      skyHorizon: baseline.skyHorizon,
      skyGround: baseline.skyGround,
      clouds: CLEAR_CLOUDS,
      lanternIntensity: 0,
    },
    twilight: {
      sunIlluminance: TWILIGHT_ILLUMINANCE,
      sunColor: [1, 0.72, 0.45],
      ambientScale: 0.65,
      ambientColor: [1, 0.82, 0.68],
      skyZenith: [0.18, 0.2, 0.45],
      skyHorizon: [0.95, 0.52, 0.28],
      skyGround: [0.2, 0.15, 0.14],
      clouds: 0.3,
      lanternIntensity: TWILIGHT_LANTERN_INTENSITY,
    },
    night: {
      sunIlluminance: NIGHT_ILLUMINANCE,
      sunColor: [0.58, 0.68, 1],
      ambientScale: 0.38,
      ambientColor: [0.55, 0.65, 1],
      skyZenith: [0.015, 0.03, 0.1],
      skyHorizon: [0.06, 0.09, 0.2],
      skyGround: [0.02, 0.02, 0.04],
      clouds: 0.15,
      lanternIntensity: NIGHT_LANTERN_INTENSITY,
    },
  };
}

/** The fixed lighting used when the host sends no environment: exactly the lab's engine defaults. */
export function staticLighting(baseline: LightingBaseline): WorldLighting {
  return {
    mode: "static",
    phase: null,
    weatherId: null,
    darkness: null,
    hour: null,
    sunIlluminance: baseline.sunIlluminance,
    sunColor: [...baseline.sunColor] as Rgb,
    sunDirection: [...BASE_SUN_DIRECTION] as Rgb,
    ambientIntensity: baseline.ambientIntensity,
    ambientColor: [...baseline.ambientColor] as Rgb,
    skyZenith: [...baseline.skyZenith] as Rgb,
    skyHorizon: [...baseline.skyHorizon] as Rgb,
    skyGround: [...baseline.skyGround] as Rgb,
    clouds: baseline.clouds,
    lanternIntensity: 0,
  };
}

/**
 * Convert host environment state into renderer lighting.
 *
 * Darkness maps to three anchors: day at 0 (70,000 lux), twilight at 0.2 (dawn/dusk), and night at 0.45.
 * Between anchors every numeric and vector value is interpolated component-wise. Weather is a visual
 * modifier keyed by the exact host weather id; the host remains authoritative for gameplay multipliers.
 */
export function deriveEnvironmentLighting(
  env: LightingEnvironmentInput,
  baseline: LightingBaseline,
): WorldLighting {
  // Non-finite inputs fall back to safe anchors and out-of-range values clamp, so no derived value is NaN.
  const darkness = clampFinite(env.darkness, 0, 1, 0);
  const hour = clampFinite(env.hour, 0, 24, 12);
  const t = clampFinite(darkness / NIGHT_DARKNESS, 0, 1, 0);
  const twilightAt = TWILIGHT_DARKNESS / NIGHT_DARKNESS; // 0.2 / 0.45 = 4/9
  const stops = phaseStops(baseline);

  let from: PhaseStop;
  let to: PhaseStop;
  let blend: number;
  if (t <= twilightAt) {
    from = stops.day;
    to = stops.twilight;
    blend = t / twilightAt;
  } else {
    from = stops.twilight;
    to = stops.night;
    blend = (t - twilightAt) / (1 - twilightAt);
  }

  let sunIlluminance = mix(from.sunIlluminance, to.sunIlluminance, blend);
  let sunColor = mixRgb(from.sunColor, to.sunColor, blend);
  let ambientIntensity = baseline.ambientIntensity * mix(from.ambientScale, to.ambientScale, blend);
  let ambientColor = mixRgb(from.ambientColor, to.ambientColor, blend);
  const skyZenith = mixRgb(from.skyZenith, to.skyZenith, blend);
  const skyHorizon = mixRgb(from.skyHorizon, to.skyHorizon, blend);
  const skyGround = mixRgb(from.skyGround, to.skyGround, blend);
  let clouds = mix(from.clouds, to.clouds, blend);
  const lanternIntensity = mix(from.lanternIntensity, to.lanternIntensity, blend);

  // `clear`, unknown ids and absent weather are visually neutral: sun/ambient keep the phase blend and
  // the phase cloud amount stands (0.12 by day, 0.3 at twilight, 0.15 at night). Only the two styled
  // weather ids change the sky, so the dawn/dusk and night cloud progression is never erased.
  if (env.weatherId === "rain") {
    sunIlluminance *= 0.62;
    sunColor = multiplyRgb(sunColor, [0.72, 0.82, 0.98]);
    ambientIntensity *= 0.85;
    clouds = RAIN_CLOUDS;
  } else if (env.weatherId === "heat") {
    sunIlluminance *= 1.08;
    sunColor = multiplyRgb(sunColor, [1, 0.9, 0.76]);
    ambientIntensity *= 1.05;
    clouds = HEAT_CLOUDS;
  }

  // Sun path: one full revolution per day, anchored at the static aim at noon. Y stays -1 (downward).
  const theta = ((hour - 12) / 24) * 2 * Math.PI;
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  const [baseX, baseY, baseZ] = BASE_SUN_DIRECTION;
  const sunDirection: Rgb = [baseX * cos + baseZ * sin, baseY, -baseX * sin + baseZ * cos];

  return {
    mode: "environment",
    phase: env.phase,
    weatherId: env.weatherId ?? null,
    darkness,
    hour,
    sunIlluminance,
    sunColor,
    sunDirection,
    ambientIntensity,
    ambientColor,
    skyZenith,
    skyHorizon,
    skyGround,
    clouds,
    lanternIntensity,
  };
}
