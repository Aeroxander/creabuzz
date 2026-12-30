/**
 * Windworn Vale light presets.
 *
 * The values are original, hand-tuned renderer inputs for an open-air study:
 * warm low sun, a large cool sky, blue-green aerial perspective and a mild
 * painterly grade. They are pure data so the lab can switch them without a
 * host and so tests can pin their ranges. Nothing here reads or copies another
 * game's assets, UI or code.
 */

export type OpenAirPresetId = "dawn" | "day" | "dusk" | "rain";
export type Rgb = readonly [number, number, number];

export interface OpenAirGrade {
  temperature: number;
  tint: number;
  saturation: number;
  contrast: number;
  lift: Rgb;
  gamma: Rgb;
  gain: Rgb;
}

export interface OpenAirBloom {
  intensity: number;
  threshold: number;
  knee: number;
  radius: number;
}

export interface OpenAirLook {
  id: OpenAirPresetId;
  label: string;
  caption: string;
  /** Direction the sun light travels (towards the scene). */
  sunDirection: Rgb;
  sunColor: Rgb;
  sunIlluminance: number;
  ambientColor: Rgb;
  ambientIntensity: number;
  skyZenith: Rgb;
  skyHorizon: Rgb;
  skyGround: Rgb;
  clouds: number;
  cloudSpeed: readonly [number, number];
  fogColor: Rgb;
  fogNear: number;
  fogFar: number;
  grade: OpenAirGrade;
  bloom: OpenAirBloom;
}

export const OPEN_AIR_PRESETS: readonly OpenAirPresetId[] = ["dawn", "day", "dusk", "rain"];

export const OPEN_AIR_LOOKS: Readonly<Record<OpenAirPresetId, OpenAirLook>> = {
  dawn: {
    id: "dawn",
    label: "Dawn",
    caption: "First light reaches the ridge.",
    sunDirection: [-0.9, -0.28, 0.35],
    sunColor: [1, 0.74, 0.5],
    sunIlluminance: 26_000,
    ambientColor: [0.52, 0.58, 0.86],
    ambientIntensity: 0.3,
    skyZenith: [0.03, 0.065, 0.22],
    skyHorizon: [0.78, 0.4, 0.24],
    skyGround: [0.12, 0.1, 0.11],
    clouds: 0.3,
    cloudSpeed: [0.0035, 0.0012],
    fogColor: [0.62, 0.45, 0.38],
    fogNear: 20,
    fogFar: 300,
    grade: {
      temperature: 0.12,
      tint: 0.015,
      saturation: 1.08,
      contrast: 1.04,
      lift: [0.015, 0.008, 0.004],
      gamma: [1.02, 1.0, 0.97],
      gain: [1.05, 0.98, 0.92],
    },
    bloom: { intensity: 0.22, threshold: 1.05, knee: 0.55, radius: 0.58 },
  },
  day: {
    id: "day",
    label: "Day",
    caption: "Wind moves the grass.",
    sunDirection: [-0.5, -0.82, 0.35],
    sunColor: [1, 0.96, 0.86],
    sunIlluminance: 38_000,
    ambientColor: [0.62, 0.78, 1],
    ambientIntensity: 0.18,
    skyZenith: [0.035, 0.12, 0.4],
    skyHorizon: [0.36, 0.56, 0.72],
    skyGround: [0.17, 0.22, 0.17],
    clouds: 0.5,
    cloudSpeed: [0.005, 0.0018],
    fogColor: [0.48, 0.63, 0.75],
    fogNear: 35,
    fogFar: 430,
    grade: {
      temperature: 0.04,
      tint: 0.005,
      saturation: 1.16,
      contrast: 1.08,
      lift: [0.008, 0.006, 0.004],
      gamma: [1.02, 1.0, 0.98],
      gain: [1.03, 1.0, 0.96],
    },
    bloom: { intensity: 0.16, threshold: 1.2, knee: 0.5, radius: 0.55 },
  },
  dusk: {
    id: "dusk",
    label: "Dusk",
    caption: "Ridges turn to silhouette.",
    sunDirection: [0.8, -0.25, 0.35],
    sunColor: [1, 0.58, 0.35],
    sunIlluminance: 22_000,
    ambientColor: [0.55, 0.56, 0.86],
    ambientIntensity: 0.28,
    skyZenith: [0.03, 0.055, 0.2],
    skyHorizon: [0.8, 0.36, 0.2],
    skyGround: [0.11, 0.09, 0.11],
    clouds: 0.36,
    cloudSpeed: [0.004, 0.0015],
    fogColor: [0.6, 0.4, 0.34],
    fogNear: 22,
    fogFar: 320,
    grade: {
      temperature: 0.14,
      tint: 0.01,
      saturation: 1.06,
      contrast: 1.07,
      lift: [0.016, 0.007, 0.005],
      gamma: [1.03, 1.0, 0.98],
      gain: [1.05, 0.97, 0.95],
    },
    bloom: { intensity: 0.22, threshold: 1.05, knee: 0.55, radius: 0.58 },
  },
  rain: {
    id: "rain",
    label: "Rain",
    caption: "Cloud closes over the vale.",
    sunDirection: [-0.35, -0.55, 0.3],
    sunColor: [0.7, 0.8, 0.95],
    sunIlluminance: 15_000,
    ambientColor: [0.55, 0.67, 0.8],
    ambientIntensity: 0.4,
    skyZenith: [0.09, 0.13, 0.18],
    skyHorizon: [0.48, 0.55, 0.58],
    skyGround: [0.19, 0.22, 0.21],
    clouds: 0.95,
    cloudSpeed: [0.007, 0.0026],
    fogColor: [0.5, 0.59, 0.62],
    fogNear: 14,
    fogFar: 220,
    grade: {
      temperature: -0.05,
      tint: 0,
      saturation: 0.9,
      contrast: 1.02,
      lift: [0.004, 0.006, 0.008],
      gamma: [1.0, 1.0, 1.02],
      gain: [0.96, 0.99, 1.03],
    },
    bloom: { intensity: 0.1, threshold: 1.3, knee: 0.5, radius: 0.5 },
  },
};

/** Read a preset id from a URL or keyboard value, falling back to the day look. */
export function resolveOpenAirPreset(value: string | null | undefined): OpenAirPresetId {
  return value === "dawn" || value === "day" || value === "dusk" || value === "rain" ? value : "day";
}

/** All numeric look fields must be finite before they are written into ECS columns. */
export function isFiniteOpenAirLook(look: OpenAirLook): boolean {
  const values: number[] = [
    ...look.sunDirection,
    ...look.sunColor,
    look.sunIlluminance,
    ...look.ambientColor,
    look.ambientIntensity,
    ...look.skyZenith,
    ...look.skyHorizon,
    ...look.skyGround,
    look.clouds,
    ...look.cloudSpeed,
    ...look.fogColor,
    look.fogNear,
    look.fogFar,
    look.grade.temperature,
    look.grade.tint,
    look.grade.saturation,
    look.grade.contrast,
    ...look.grade.lift,
    ...look.grade.gamma,
    ...look.grade.gain,
    look.bloom.intensity,
    look.bloom.threshold,
    look.bloom.knee,
    look.bloom.radius,
  ];
  return values.every((value) => Number.isFinite(value));
}
