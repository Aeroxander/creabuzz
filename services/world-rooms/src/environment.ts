import type { ResolvedWorldWeather } from "./config.js";

/** Phase of the host wall-clock day/night cycle. */
export type TimeOfDayPhase = "night" | "dawn" | "day" | "dusk";

/** Derived day/night view as exposed through interest and `/worlds`. */
export interface TimeOfDayView {
  /** Hour of the world day, 0..24, rounded to two decimals. */
  hour: number;
  phase: TimeOfDayPhase;
  /** Darkness factor for clients: 0 in daylight, up to 0.45 at night. */
  darkness: number;
}

/** The weather entry that follows the active one in the cycle. */
export interface WeatherNextView {
  /** Zero-based index into the resolved weather cycle. */
  index: number;
  id: string;
  name: string;
}

/** Derived weather view for the active cycle segment. */
export interface WeatherView {
  /** Zero-based index into the resolved weather cycle. */
  index: number;
  id: string;
  name: string;
  /** Multiplier applied to Garden energy regeneration while this weather is active. */
  energyRegenMultiplier: number;
  /** Divisor applied to crop growth durations frozen by planting during this weather. */
  cropGrowthMultiplier: number;
  /** Whether the host automatically waters every dry Garden crop while this weather is active. */
  watersCrops: boolean;
  /** Position through the current weather window, 0..1, rounded to four decimals. */
  progress: number;
  /** Seconds left in the current weather window, rounded to three decimals. */
  remainingSeconds: number;
  /** The next entry after the active one, wrapping from the last entry to index 0. */
  next: WeatherNextView;
}

/**
 * Derived host environment view. `timeOfDay` is always present when the world
 * configures an environment; `weather` is omitted when no weather cycle is
 * configured, so worlds without weather keep their exact prior shape.
 */
export interface EnvironmentView {
  timeOfDay: TimeOfDayView;
  weather?: WeatherView;
}

/** Darkness factor by phase: night 0.45, dawn/dusk 0.2, day 0. */
const DARKNESS_BY_PHASE: Readonly<Record<TimeOfDayPhase, number>> = {
  night: 0.45,
  dawn: 0.2,
  day: 0,
  dusk: 0.2,
};

/** Round to a fixed number of decimals and normalize negative zero. */
function roundTo(value: number, factor: number): number {
  const rounded = Math.round(value * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * Classify a world-clock hour into a day/night phase. Boundaries are host
 * clock hours: night below 5.5 or from 20, dawn 5.5..7.5, day 7.5..18 and dusk
 * 18..20.
 */
function phaseAt(hour: number): TimeOfDayPhase {
  if (hour < 5.5 || hour >= 20) return "night";
  if (hour < 7.5) return "dawn";
  if (hour < 18) return "day";
  return "dusk";
}

/**
 * Derive the time of day for a host wall-clock time in seconds. The day wraps
 * forever and negative times normalize into the day. `hour` is the position
 * through the day mapped onto 0..24 and rounded to two decimals; phase and
 * darkness are then derived from that hour. Purely a function of its
 * arguments, so tests inject the clock through `nowSeconds`.
 */
export function timeOfDayAt(dayLengthSeconds: number, nowSeconds: number): TimeOfDayView {
  const position = ((nowSeconds % dayLengthSeconds) + dayLengthSeconds) % dayLengthSeconds;
  const hour = roundTo((position / dayLengthSeconds) * 24, 100);
  const phase = phaseAt(hour);
  return { hour, phase, darkness: DARKNESS_BY_PHASE[phase] };
}

/**
 * Select the active weather for a host wall-clock time in seconds. Weather
 * repeats forever: `index = floor(now / length) mod cycle.length`, with
 * negative times normalized into the cycle. `progress` and `remainingSeconds`
 * describe the position inside the current `lengthSeconds` window; `next`
 * names the entry that follows the active one (wrapping to index 0). Purely a
 * function of its arguments, so tests inject the clock through `nowSeconds`.
 */
export function weatherAt(weather: ResolvedWorldWeather, nowSeconds: number): WeatherView {
  const length = weather.lengthSeconds;
  const cycleLength = weather.cycle.length;
  const slot = Math.floor(nowSeconds / length);
  const position = nowSeconds - slot * length;
  const index = ((slot % cycleLength) + cycleLength) % cycleLength;
  const entry = weather.cycle[index]!;
  const nextIndex = (index + 1) % cycleLength;
  const nextEntry = weather.cycle[nextIndex]!;
  return {
    index,
    id: entry.id,
    name: entry.name,
    energyRegenMultiplier: entry.energyRegenMultiplier,
    cropGrowthMultiplier: entry.cropGrowthMultiplier,
    watersCrops: entry.watersCrops,
    progress: roundTo(position / length, 10000),
    remainingSeconds: roundTo(length - position, 1000),
    next: { index: nextIndex, id: nextEntry.id, name: nextEntry.name },
  };
}
