/**
 * Pure colour and composition derivations for the illustrated atmosphere overlay.
 *
 * The overlay is hand-painted in 2D canvas on top of the 3D scene. Everything that decides *what*
 * it paints lives here, free of DOM/engine imports, so the time-of-day, weather and accessibility
 * choices can be unit-tested without a browser. Host values are only ever read, never replaced:
 * the host remains authoritative for phase, darkness and weather.
 */

export type Rgb = readonly [number, number, number];

export type AtmospherePhase = "night" | "dawn" | "day" | "dusk";

/** Minimal scene state the painted atmosphere reacts to. */
export interface AtmosphereScene {
  phase: AtmospherePhase;
  /** Host darkness: 0 at full day, 0.2 at dawn/dusk, 0.45+ at full night. */
  darkness: number;
  /** Host clock hour, 0..24; drives sun position and golden-hour warmth. */
  hour: number;
  weatherId: string | null;
  lowPower: boolean;
}

/** Host darkness at which night is fully reached (matches `world-lighting.ts`). */
export const FULL_NIGHT_DARKNESS = 0.45;

interface PaintedLook {
  cloudLight: Rgb;
  cloudMid: Rgb;
  cloudShadow: Rgb;
  cloudOpacity: number;
  skyTop: Rgb;
  skyTopAlpha: number;
  haze: Rgb;
  hazeAlpha: number;
  sun: Rgb;
  sunAlpha: number;
  rays: number;
  mote: Rgb;
  frond: Rgb;
  frondRim: Rgb;
}

const DAY: PaintedLook = {
  // Tuned after the tournament: the first pass landed at luma ~205 with two
  // thirds of the frame above 0.8 on a clear noon. Keep the storybook warmth
  // but lower the cloud ceiling, sun wash and haze so the 3D meadow and HUD
  // stay readable instead of clipping to cream.
  cloudLight: [234, 228, 216],
  cloudMid: [220, 211, 199],
  cloudShadow: [164, 174, 202],
  cloudOpacity: 0.78,
  skyTop: [255, 232, 188],
  skyTopAlpha: 0.08,
  haze: [255, 238, 212],
  hazeAlpha: 0.11,
  sun: [255, 240, 200],
  sunAlpha: 0.22,
  rays: 0.6,
  mote: [255, 246, 214],
  frond: [56, 76, 44],
  frondRim: [255, 224, 160],
};

const GOLDEN: PaintedLook = {
  cloudLight: [255, 236, 204],
  cloudMid: [249, 206, 176],
  cloudShadow: [162, 140, 176],
  cloudOpacity: 0.86,
  skyTop: [255, 202, 142],
  skyTopAlpha: 0.25,
  haze: [255, 212, 168],
  hazeAlpha: 0.27,
  sun: [255, 212, 148],
  sunAlpha: 0.6,
  rays: 0.85,
  mote: [255, 238, 196],
  frond: [50, 64, 38],
  frondRim: [255, 204, 128],
};

const NIGHT: PaintedLook = {
  cloudLight: [152, 164, 202],
  cloudMid: [88, 100, 145],
  cloudShadow: [36, 44, 82],
  cloudOpacity: 0.62,
  skyTop: [34, 44, 92],
  skyTopAlpha: 0.24,
  haze: [60, 72, 114],
  hazeAlpha: 0.2,
  sun: [196, 214, 255],
  sunAlpha: 0.3,
  rays: 0,
  mote: [255, 246, 214],
  frond: [22, 32, 36],
  frondRim: [150, 170, 200],
};

const RAIN_DAY: PaintedLook = {
  cloudLight: [230, 234, 242],
  cloudMid: [176, 188, 206],
  cloudShadow: [100, 116, 146],
  cloudOpacity: 0.94,
  skyTop: [150, 164, 184],
  skyTopAlpha: 0.2,
  haze: [196, 208, 224],
  hazeAlpha: 0.28,
  sun: [230, 236, 246],
  sunAlpha: 0.14,
  rays: 0,
  mote: [255, 246, 214],
  frond: [44, 62, 48],
  frondRim: [210, 224, 230],
};

const RAIN_GOLDEN: PaintedLook = {
  cloudLight: [242, 216, 208],
  cloudMid: [168, 156, 182],
  cloudShadow: [82, 82, 118],
  cloudOpacity: 0.94,
  skyTop: [196, 150, 150],
  skyTopAlpha: 0.22,
  haze: [224, 190, 180],
  hazeAlpha: 0.28,
  sun: [255, 196, 150],
  sunAlpha: 0.2,
  rays: 0,
  mote: [255, 246, 214],
  frond: [46, 56, 42],
  frondRim: [255, 206, 150],
};

const RAIN_NIGHT: PaintedLook = {
  cloudLight: [126, 140, 176],
  cloudMid: [68, 80, 120],
  cloudShadow: [22, 28, 56],
  cloudOpacity: 0.9,
  skyTop: [22, 30, 66],
  skyTopAlpha: 0.3,
  haze: [70, 84, 120],
  hazeAlpha: 0.2,
  sun: [170, 190, 230],
  sunAlpha: 0.1,
  rays: 0,
  mote: [255, 246, 214],
  frond: [20, 28, 34],
  frondRim: [150, 170, 200],
};

/** Everything the painted-atmosphere renderer needs, already resolved for one scene state. */
export interface PaintedPalette extends PaintedLook {
  nightness: number;
  warm: number;
  rain: boolean;
  moon: boolean;
  /** Number of cloud clusters baked into the static layer. */
  cloudCount: number;
  /** Number of stars to bake (0 when overcast or in daylight). */
  stars: number;
  /** Drifting pollen motes in daylight. */
  motes: number;
  /** Warm blinking fireflies at dusk/night (0 while raining). */
  fireflies: number;
  /** 0..1 strength of the soft sun shafts. */
  rayStrength: number;
  sunX: number;
  sunY: number;
  /** Horizontal cloud drift in CSS px per second. */
  driftSpeed: number;
}

export function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

export function lerp(from: number, to: number, t: number): number {
  return from + (to - from) * t;
}

export function mixRgb(from: Rgb, to: Rgb, t: number): Rgb {
  return [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t, from[2] + (to[2] - from[2]) * t];
}

/** Safe finite clamp for host-supplied numbers; NaN or garbage falls back to `fallback`. */
export function clampFinite(value: number, min: number, max: number, fallback: number): number {
  if (typeof value !== "number" || Number.isNaN(value)) return fallback;
  return value < min ? min : value > max ? max : value;
}

function mixLook(from: PaintedLook, to: PaintedLook, t: number): PaintedLook {
  const k = clamp01(t);
  return {
    cloudLight: mixRgb(from.cloudLight, to.cloudLight, k),
    cloudMid: mixRgb(from.cloudMid, to.cloudMid, k),
    cloudShadow: mixRgb(from.cloudShadow, to.cloudShadow, k),
    cloudOpacity: lerp(from.cloudOpacity, to.cloudOpacity, k),
    skyTop: mixRgb(from.skyTop, to.skyTop, k),
    skyTopAlpha: lerp(from.skyTopAlpha, to.skyTopAlpha, k),
    haze: mixRgb(from.haze, to.haze, k),
    hazeAlpha: lerp(from.hazeAlpha, to.hazeAlpha, k),
    sun: mixRgb(from.sun, to.sun, k),
    sunAlpha: lerp(from.sunAlpha, to.sunAlpha, k),
    rays: lerp(from.rays, to.rays, k),
    mote: mixRgb(from.mote, to.mote, k),
    frond: mixRgb(from.frond, to.frond, k),
    frondRim: mixRgb(from.frondRim, to.frondRim, k),
  };
}

/**
 * Warmth of the light: 0 at high noon, 1 around 06:00/18:00, and back to 0 at midnight, so the
 * painted palette stays golden through the low-sun hours and cools down after nightfall.
 */
export function goldenWarmth(hour: number, phase: AtmospherePhase): number {
  const safeHour = clampFinite(hour, 0, 24, 12);
  const fromNoon = Math.abs(safeHour - 12);
  let warm = clamp01(1 - Math.abs(fromNoon - 6) / 6);
  if (phase === "dawn" || phase === "dusk") warm = Math.max(warm, 0.82);
  return clamp01(warm);
}

/** Sun/moon glow horizontal position across the viewport for a host hour. */
export function sunXForHour(hour: number): number {
  const theta = ((clampFinite(hour, 0, 24, 12) - 12) / 12) * (Math.PI / 2);
  return clampFinite(0.5 + Math.sin(theta) * 0.38, 0.07, 0.93, 0.5);
}

export function buildPaintedPalette(scene: AtmosphereScene): PaintedPalette {
  const darkness = clampFinite(scene.darkness, 0, 1, 0);
  const hour = clampFinite(scene.hour, 0, 24, 12);
  const nightness = clamp01(darkness / FULL_NIGHT_DARKNESS);
  const warm = goldenWarmth(hour, scene.phase);
  const rain = scene.weatherId === "rain";

  let look = mixLook(DAY, GOLDEN, warm);
  if (rain) {
    let rainy = mixLook(RAIN_DAY, RAIN_GOLDEN, warm);
    rainy = mixLook(rainy, RAIN_NIGHT, nightness);
    look = mixLook(look, rainy, 0.94);
  } else {
    look = mixLook(look, NIGHT, nightness);
  }

  const moon = !rain && nightness > 0.62;
  // Stars fade in as the sky darkens; rain clouds keep them hidden.
  const starFade = rain ? 0 : clamp01((nightness - 0.28) / 0.55);
  const stars = Math.round(starFade * (scene.lowPower ? 26 : 46));
  // Fireflies appear in the meadow at dusk and peak after dark, unless it is raining.
  const fireflies = rain ? 0 : Math.round(clamp01((nightness - 0.3) / 0.45) * (scene.lowPower ? 6 : 11));
  // Pollen only in dry daylight.
  const motes = rain || nightness > 0.6 ? 0 : Math.round((scene.lowPower ? 14 : 24) * (1 - 0.55 * nightness));
  const rayStrength = rain || moon ? 0 : clamp01(look.rays * (1 - 0.75 * nightness));
  const sunAlpha = moon ? 0.34 : look.sunAlpha;

  return {
    ...look,
    sun: moon ? [196, 214, 255] : look.sun,
    sunAlpha,
    rays: rayStrength,
    nightness,
    warm,
    rain,
    moon,
    cloudCount: rain ? (scene.lowPower ? 8 : 12) : scene.lowPower ? 5 : 8,
    stars,
    motes,
    fireflies,
    rayStrength,
    sunX: sunXForHour(hour),
    sunY: 0.03 + warm * 0.11 + (moon ? 0.03 : 0),
    driftSpeed: rain ? 14 : 3.2,
  };
}

/**
 * Cache key for the static cloud/star layer. Quantising darkness and hour means the (comparatively
 * expensive) repaint only happens when the host's sky has visibly moved, not on every interest tick.
 */
export function staticAtmosphereKey(scene: AtmosphereScene, width: number, height: number): string {
  const darkness = clampFinite(scene.darkness, 0, 1, 0);
  const hour = clampFinite(scene.hour, 0, 24, 12);
  return [
    scene.phase,
    scene.weatherId ?? "clear",
    scene.lowPower ? "low" : "std",
    Math.round(darkness * 20),
    Math.round(hour * 2),
    Math.round(width),
    Math.round(height),
  ].join("|");
}

export interface RainLook {
  streak: Rgb;
  highlight: Rgb;
  splash: Rgb;
  mist: Rgb;
  streakAlpha: number;
  highlightAlpha: number;
  splashAlpha: number;
  mistAlpha: number;
  /** Cool desaturating veil over the scene while it rains. */
  veilAlpha: number;
}

/** Colours for the animated rain layer, tuned to stay readable from bright noon to deep night. */
export function buildRainLook(scene: AtmosphereScene): RainLook {
  const darkness = clampFinite(scene.darkness, 0, 1, 0);
  const hour = clampFinite(scene.hour, 0, 24, 12);
  const nightness = clamp01(darkness / FULL_NIGHT_DARKNESS);
  const warm = goldenWarmth(hour, scene.phase);

  let streak: Rgb = mixRgb([104, 132, 170], [126, 128, 158], warm * 0.8);
  let highlight: Rgb = mixRgb([236, 244, 255], [255, 228, 200], warm * 0.8);
  let splash: Rgb = mixRgb([140, 168, 200], [255, 226, 198], warm * 0.7);
  let mist: Rgb = mixRgb([206, 220, 232], [224, 206, 198], warm * 0.8);

  streak = mixRgb(streak, [176, 196, 230], nightness);
  highlight = mixRgb(highlight, [232, 240, 255], nightness);
  splash = mixRgb(splash, [220, 232, 255], nightness);
  mist = mixRgb(mist, [110, 130, 168], nightness);

  return {
    streak,
    highlight,
    splash,
    mist,
    streakAlpha: lerp(0.32, 0.46, nightness),
    highlightAlpha: lerp(0.26, 0.36, nightness),
    splashAlpha: lerp(0.34, 0.44, nightness),
    mistAlpha: lerp(0.42, 0.3, nightness),
    veilAlpha: lerp(0.07, 0.035, nightness),
  };
}

/** CSS rgba string from an RGB triple and alpha, clamped to a valid range. */
export function rgba(color: Rgb, alpha: number): string {
  const a = clamp01(alpha);
  const r = Math.round(clampFinite(color[0], 0, 255, 0));
  const g = Math.round(clampFinite(color[1], 0, 255, 0));
  const b = Math.round(clampFinite(color[2], 0, 255, 0));
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}
