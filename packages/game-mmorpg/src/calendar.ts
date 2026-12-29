import { seededRandom } from "@creaton/game-world-sdk";
import {
  timeOfDayAt,
  type EnvironmentView,
  type TimeOfDayView,
} from "./environment.js";
import type {
  ResolvedGardenCalendar,
  ResolvedGardenCrop,
  ResolvedGardenCropTable,
  ResolvedGardenSeasons,
  ResolvedWorldEnvironment,
} from "./config.js";
import type { CropRecord, WorldSave } from "./state.js";

/** Full weekday names, indexed Monday = 0 through Sunday = 6. */
export const CALENDAR_WEEKDAYS = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
] as const;

/** One date on the shared world calendar. */
export interface CalendarDateView {
  /** Zero-based days since the world calendar started. */
  dayIndex: number;
  year: number;
  season: { index: number; id: string; name: string };
  /** Day within the current season, 1..seasonDays. */
  day: number;
  daysInSeason: number;
  weekday: { index: number; name: string };
}

/** One day's deterministic weather. */
export interface CalendarWeatherView {
  id: "clear" | "rain";
  name: string;
  /** Rain waters every dry crop for the day and satisfies its overnight growth. */
  watersCrops: boolean;
}

/** Interest-facing shared calendar, date, clock and forecast. */
export interface CalendarView extends CalendarDateView {
  hour: number;
  phase: TimeOfDayView["phase"];
  /** Position through the current day, 0..1, rounded to four decimals. */
  dayProgress: number;
  /** Seconds until the next day rollover, rounded to three decimals. */
  remainingSeconds: number;
  weather: CalendarWeatherView;
  /** Tomorrow's rolled weather, shown as the HUD forecast. */
  forecast: CalendarWeatherView;
}

/** Progress of a daily crop derived only from its crop table and watered nights. */
export interface CalendarCropProgress {
  stage: 0 | 1 | 2 | 3;
  daysGrown: number;
  daysToReady: number;
  totalDays: number;
  harvests: number;
}

/** Round to a fixed number of decimals and normalize negative zero. */
function roundTo(value: number, factor: number): number {
  const rounded = Math.round(value * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/** Positive modulo that also handles negative values. */
function mod(value: number, divisor: number): number {
  return ((value % divisor) + divisor) % divisor;
}

/** Align a host timestamp down to the start of its current calendar day. */
function alignedAnchor(calendar: ResolvedGardenCalendar, now: number): number {
  const length = calendar.dayLengthSeconds;
  return Math.floor(now / length) * length;
}

/**
 * Initialize shared calendar state for a calendar Garden. Returns true when a
 * new anchor was written. An existing anchor is kept so restarts and offline
 * days continue the same calendar; dayIndex may lag until the next tick.
 */
export function ensureCalendarState(
  state: WorldSave,
  calendar: ResolvedGardenCalendar,
  now: number,
): boolean {
  if (state.calendar !== undefined) return false;
  state.calendar = { anchor: alignedAnchor(calendar, now), dayIndex: 0 };
  return true;
}

/** Absolute day index since the stored anchor at host time `now`. */
export function calendarDayIndexAt(
  calendar: ResolvedGardenCalendar,
  state: WorldSave["calendar"],
  now: number,
): number {
  const anchor = state?.anchor ?? alignedAnchor(calendar, now);
  const elapsed = (now - anchor) / calendar.dayLengthSeconds;
  if (!Number.isFinite(elapsed) || elapsed <= 0) return 0;
  return Math.floor(elapsed + 1e-9);
}

/** The freshest known day index: pending rollover days count immediately for views and commands. */
export function currentCalendarDayIndex(
  calendar: ResolvedGardenCalendar,
  state: WorldSave["calendar"],
  now: number,
): number {
  return Math.max(state?.dayIndex ?? 0, calendarDayIndexAt(calendar, state, now));
}

/** Resolve the calendar date for an absolute day index. */
export function calendarDateAt(
  calendar: ResolvedGardenCalendar,
  seasons: ResolvedGardenSeasons,
  dayIndex: number,
): CalendarDateView {
  const cycle = seasons.cycle;
  const seasonDays = calendar.seasonDays;
  const daysPerYear = cycle.length * seasonDays;
  const startSeasonIndex = Math.max(
    0,
    cycle.findIndex((season) => season.id === calendar.start.season),
  );
  const startOffset = startSeasonIndex * seasonDays + (calendar.start.day - 1);
  const totalDays = Math.max(0, Math.floor(dayIndex));
  const intoCycle = startOffset + totalDays;
  const yearOffset = Math.floor(intoCycle / daysPerYear);
  const dayOfYear = intoCycle % daysPerYear;
  const seasonIndex = Math.floor(dayOfYear / seasonDays);
  const season = cycle[seasonIndex]!;
  const weekdayIndex = mod(calendar.start.weekday + totalDays, 7);
  return {
    dayIndex: totalDays,
    year: calendar.start.year + yearOffset,
    season: { index: seasonIndex, id: season.id, name: season.name },
    day: (dayOfYear % seasonDays) + 1,
    daysInSeason: seasonDays,
    weekday: { index: weekdayIndex, name: CALENDAR_WEEKDAYS[weekdayIndex]! },
  };
}

/**
 * Deterministic weather for one absolute day. The roll uses the configured
 * weather seed (falling back to the world clock seed) and the day index, so
 * every player and restart sees the same day. Rain always waters crops.
 */
export function calendarWeatherAt(
  calendar: ResolvedGardenCalendar,
  dayIndex: number,
  clockSeed: string,
  environment?: ResolvedWorldEnvironment,
): CalendarWeatherView {
  const seed = calendar.weather.seed || clockSeed;
  const roll = seededRandom(`${seed}:calendar-weather:${dayIndex}`)();
  const rainy = roll < calendar.weather.rainChance;
  const id = rainy ? "rain" : "clear";
  const configured = environment?.weather?.cycle.find((entry) => entry.id === id);
  return {
    id,
    name: configured?.name ?? (rainy ? "Rain" : "Clear"),
    watersCrops: rainy,
  };
}

/** Clock position through the current day, relative to the stored anchor. */
export function calendarClockAt(
  calendar: ResolvedGardenCalendar,
  state: WorldSave["calendar"],
  now: number,
): { timeOfDay: TimeOfDayView; dayProgress: number; remainingSeconds: number } {
  const anchor = state?.anchor ?? alignedAnchor(calendar, now);
  const length = calendar.dayLengthSeconds;
  const position = mod(now - anchor, length);
  return {
    timeOfDay: timeOfDayAt(length, position),
    dayProgress: roundTo(position / length, 10000),
    remainingSeconds: roundTo(length - position, 1000),
  };
}

/**
 * Build the interest-facing calendar view. The date and forecast use the
 * freshest day boundary even before the rollover tick has applied growth.
 */
export function calendarViewAt(
  calendar: ResolvedGardenCalendar,
  seasons: ResolvedGardenSeasons,
  state: WorldSave["calendar"],
  clockSeed: string,
  now: number,
  environment?: ResolvedWorldEnvironment,
): CalendarView {
  const dayIndex = currentCalendarDayIndex(calendar, state, now);
  const date = calendarDateAt(calendar, seasons, dayIndex);
  const clock = calendarClockAt(calendar, state, now);
  return {
    ...date,
    hour: clock.timeOfDay.hour,
    phase: clock.timeOfDay.phase,
    dayProgress: clock.dayProgress,
    remainingSeconds: clock.remainingSeconds,
    weather: calendarWeatherAt(calendar, dayIndex, clockSeed, environment),
    forecast: calendarWeatherAt(calendar, dayIndex + 1, clockSeed, environment),
  };
}

/**
 * Build the environment view for calendar worlds: the calendar drives the
 * time of day and daily weather, while configured weather entries only supply
 * display names. Legacy energy/growth multipliers are shown as neutral because
 * the daily rules replace the sub-day weather cycle.
 */
export function calendarEnvironmentView(
  calendar: ResolvedGardenCalendar,
  seasons: ResolvedGardenSeasons,
  state: WorldSave["calendar"],
  clockSeed: string,
  now: number,
  environment?: ResolvedWorldEnvironment,
): EnvironmentView | undefined {
  if (environment === undefined) return undefined;
  const dayIndex = currentCalendarDayIndex(calendar, state, now);
  const clock = calendarClockAt(calendar, state, now);
  const weather = calendarWeatherAt(calendar, dayIndex, clockSeed, environment);
  const forecast = calendarWeatherAt(calendar, dayIndex + 1, clockSeed, environment);
  return {
    timeOfDay: clock.timeOfDay,
    weather: {
      index: weather.id === "rain" ? 1 : 0,
      id: weather.id,
      name: weather.name,
      energyRegenMultiplier: 1,
      cropGrowthMultiplier: 1,
      watersCrops: weather.watersCrops,
      progress: clock.dayProgress,
      remainingSeconds: clock.remainingSeconds,
      next: {
        index: forecast.id === "rain" ? 1 : 0,
        id: forecast.id,
        name: forecast.name,
      },
    },
  };
}

/** Total watered nights a crop needs to become ready. */
export function cropTotalDays(crop: ResolvedGardenCrop): number {
  return crop.days[0] + crop.days[1] + crop.days[2];
}

/**
 * Daily crop progress. Stage 0 is planted (no watered nights yet); each
 * watered night advances one day; stages 1, 2 and 3 begin at the cumulative
 * boundaries in the crop table. A regrowing crop subtracts `regrow` from its
 * recorded days on harvest, so it reuses the same stage boundaries.
 */
export function calendarCropProgress(
  crop: CropRecord,
  definition: ResolvedGardenCrop,
): CalendarCropProgress {
  const totalDays = cropTotalDays(definition);
  const rawDays = typeof crop.daysGrown === "number" && Number.isFinite(crop.daysGrown) ? crop.daysGrown : 0;
  const daysGrown = Math.max(0, Math.trunc(rawDays));
  let stage: 0 | 1 | 2 | 3 = 0;
  if (daysGrown >= totalDays) stage = 3;
  else if (daysGrown >= definition.days[0] + definition.days[1]) stage = 2;
  else if (daysGrown >= definition.days[0]) stage = 1;
  return {
    stage,
    daysGrown,
    daysToReady: Math.max(0, totalDays - daysGrown),
    totalDays,
    harvests: typeof crop.harvests === "number" && Number.isFinite(crop.harvests) ? Math.max(0, Math.trunc(crop.harvests)) : 0,
  };
}

/** Find the crop definition that produces one harvested item. */
export function cropForHarvestItem(
  table: ResolvedGardenCropTable,
  item: string,
): ResolvedGardenCrop | undefined {
  return Object.values(table).find((crop) => crop.harvestItem === item);
}

/** Whether a crop may be planted or grown in the given season id. */
export function cropAllowedInSeason(crop: ResolvedGardenCrop, seasonId: string): boolean {
  return crop.seasons.includes(seasonId);
}

/** Whether the shipping bin is open at a calendar hour; the cutoff itself is closed. */
export function shippingOpenAtHour(cutoffHour: number, hour: number): boolean {
  return hour < cutoffHour;
}
