import {
  HIT_MAX_Y,
  HIT_MIN_Y,
  HIT_RADIUS,
  OBSTACLES,
  SHOT_RANGE,
} from "./constants.js";

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface HitscanHit {
  /** Distance along the ray, in metres. */
  t: number;
  /** Impact height in world space. */
  y: number;
}

/** Forward ray from yaw/pitch in the Three.js camera convention (yaw=0 -> -Z). */
export function aimDirection(yaw: number, pitch: number): Vec3 {
  const cp = Math.cos(pitch);
  return {
    x: -Math.sin(yaw) * cp,
    y: Math.sin(pitch),
    z: -Math.cos(yaw) * cp,
  };
}

/**
 * Intersect a ray with a vertical player cylinder centred at (cx, cz), spanning
 * [HIT_MIN_Y, HIT_MAX_Y]. Returns the nearest non-negative hit (or null).
 */
export function rayHitsPlayer(
  origin: Vec3,
  direction: Vec3,
  cx: number,
  cz: number,
): HitscanHit | null {
  const a = direction.x * direction.x + direction.z * direction.z;
  if (a < 1e-10) return null;
  const fx = origin.x - cx;
  const fz = origin.z - cz;
  const b = 2 * (fx * direction.x + fz * direction.z);
  const c = fx * fx + fz * fz - HIT_RADIUS * HIT_RADIUS;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return null;
  const root = Math.sqrt(disc);
  let t = (-b - root) / (2 * a);
  if (t < 0) t = (-b + root) / (2 * a);
  if (t < 0 || t > SHOT_RANGE) return null;
  const y = origin.y + direction.y * t;
  if (y < HIT_MIN_Y || y > HIT_MAX_Y) return null;
  return { t, y };
}

/** Distance to an axis-aligned obstacle box (y from 0 to its height), or Infinity. */
export function rayObstacleDistance(origin: Vec3, direction: Vec3): number {
  let nearest = Number.POSITIVE_INFINITY;
  for (const box of OBSTACLES) {
    let tMin = 0;
    let tMax = SHOT_RANGE;
    const axes: Array<[number, number, number, number]> = [
      [origin.x, direction.x, box.x - box.hx, box.x + box.hx],
      [origin.y, direction.y, 0, box.height],
      [origin.z, direction.z, box.z - box.hz, box.z + box.hz],
    ];
    let misses = false;
    for (const [o, d, min, max] of axes) {
      if (Math.abs(d) < 1e-10) {
        if (o < min || o > max) {
          misses = true;
          break;
        }
        continue;
      }
      let t1 = (min - o) / d;
      let t2 = (max - o) / d;
      if (t1 > t2) [t1, t2] = [t2, t1];
      tMin = Math.max(tMin, t1);
      tMax = Math.min(tMax, t2);
      if (tMin > tMax) {
        misses = true;
        break;
      }
    }
    if (!misses && tMin <= tMax && tMin < nearest) nearest = tMin;
  }
  return nearest;
}

export function pointAlong(origin: Vec3, direction: Vec3, t: number): Vec3 {
  return {
    x: origin.x + direction.x * t,
    y: origin.y + direction.y * t,
    z: origin.z + direction.z * t,
  };
}
