/**
 * Pure transform composition for host-advertised decorative scene props.
 *
 * The host sends each prop as a position, an optional Y-axis yaw (radians) and a
 * uniform scale. Baku GLBs contain pre-positioned parts with their own local
 * transforms, so the client composes each part under the prop transform here.
 * Keeping this math pure lets tests cover yaw/scale without a WebGPU context.
 */

export type Quat = readonly [number, number, number, number];

export interface ScenePropPlacement {
  x: number;
  z: number;
  yaw?: number;
  scale?: number;
}

export interface ScenePartTransform {
  position?: readonly number[] | null;
  rotation?: readonly number[] | null;
  scale?: readonly number[] | null;
}

export interface ComposedScenePart {
  position: [number, number, number];
  rotation: [number, number, number, number];
  scale: [number, number, number];
}

/** Rotate a local point around +Y. */
export function rotateScenePoint(point: readonly number[], yaw: number): [number, number, number] {
  const x = point[0] ?? 0;
  const y = point[1] ?? 0;
  const z = point[2] ?? 0;
  if (yaw === 0) return [x, y, z];
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  return [x * cos + z * sin, y, -x * sin + z * cos];
}

/** Compose quaternions in XYZW order: apply `b` first, then `a`. */
export function multiplySceneQuat(a: Quat, b: Quat): [number, number, number, number] {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

/**
 * Place one GLB part under a prop placement.
 *
 * `yawQuat` is the prop's Y rotation quaternion (for example `Scene.turn(yaw)` in
 * XYZW order). Missing/NaN prop yaw and scale fall back to 0 and 1; the host has
 * already validated the values, so this is only defensive for older/edited hosts.
 */
export function composeScenePart(prop: ScenePropPlacement, part: ScenePartTransform, yawQuat: Quat): ComposedScenePart {
  const yaw = typeof prop.yaw === "number" && Number.isFinite(prop.yaw) ? prop.yaw : 0;
  const scale = typeof prop.scale === "number" && Number.isFinite(prop.scale) && prop.scale > 0 ? prop.scale : 1;
  const offset = rotateScenePoint(part.position ?? [0, 0, 0], yaw);
  const localRotation = (part.rotation ?? [0, 0, 0, 1]) as Quat;
  const localScale = part.scale ?? [1, 1, 1];
  const rotation = multiplySceneQuat(yawQuat, localRotation);
  return {
    position: [prop.x + offset[0] * scale, offset[1] * scale, prop.z + offset[2] * scale],
    rotation,
    scale: [(localScale[0] ?? 1) * scale, (localScale[1] ?? 1) * scale, (localScale[2] ?? 1) * scale],
  };
}
