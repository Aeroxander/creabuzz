/**
 * Pure helpers for mapping host crop state onto the five-stage original crop
 * models. The host exposes four growth stages (0..3); the five asset stages
 * add a visibly watered sprout so every asset is used:
 *
 *   host 0, dry      -> asset stage 1 (sprout)
 *   host 0, watered  -> asset stage 2 (seedling, watered that day)
 *   host 1           -> asset stage 3 (young)
 *   host 2           -> asset stage 4 (maturing)
 *   host 3           -> asset stage 5 (harvest-ready)
 */

/** X translations of the five stage nodes in every `crop-<id>.glb` atlas. */
export const CROP_STAGE_OFFSETS = [-1.6, -0.8, 0, 0.8, 1.6] as const;

/** Visual enlargement on the 5 m demo plots so the 0.4-1.6 m plants read from a 12 m camera orbit. */
export const CROP_STAGE_SCALE = 1.35;

export type CropAssetStage = 1 | 2 | 3 | 4 | 5;

/** Pick the asset stage for a host plot crop. Unknown/negative stages fall back to the sprout. */
export function cropVisualStage(stage: number, watered: boolean): CropAssetStage {
  const numeric = Number.isFinite(stage) ? Math.floor(stage) : 0;
  if (numeric <= 0) return watered ? 2 : 1;
  return Math.min(5, numeric + 2) as 3 | 4 | 5;
}

function parseStageNumber(value: string | null | undefined): CropAssetStage | null {
  if (typeof value !== "string") return null;
  const match = /(?:^|_)Stage_(\d+)$/.exec(value);
  if (!match) return null;
  const stage = Number(match[1]);
  return stage >= 1 && stage <= 5 ? (stage as CropAssetStage) : null;
}

/**
 * Find the stage node for a GLB part. Combined crop atlases carry nodes such as
 * `Turnip_Stage_3`; if the node metadata is absent, fall back to the part's
 * world X translation (the stages are laid out in a fixed row).
 */
export function cropAssetStageForPart(
  nodeNames: readonly (string | null | undefined)[] | null | undefined,
  x: number,
): CropAssetStage {
  if (Array.isArray(nodeNames)) {
    for (const name of nodeNames) {
      const stage = parseStageNumber(name);
      if (stage !== null) return stage;
    }
  }
  const index = Math.round((x + 1.6) / 0.8);
  return Math.min(5, Math.max(1, index + 1)) as CropAssetStage;
}

/**
 * Translate a stage atlas position into a stage-local position (the stage
 * node's layout X is removed so each stage can be centered on a plot).
 */
export function cropStageLocalX(stage: CropAssetStage, x: number): number {
  return x - CROP_STAGE_OFFSETS[stage - 1]!;
}

/** Translate a stage atlas position into a stage-local `[x, y, z]` tuple. */
export function cropStageLocalPosition(
  stage: CropAssetStage,
  position: readonly number[] | null | undefined,
): [number, number, number] {
  if (!position) return [0, 0, 0];
  const [x = 0, y = 0, z = 0] = position;
  return [cropStageLocalX(stage, x), y, z];
}
