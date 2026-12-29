import { expect, test } from 'one/test'
import {
  CROP_STAGE_OFFSETS,
  cropAssetStageForPart,
  cropStageLocalPosition,
  cropStageLocalX,
  cropVisualStage,
} from '../src/features/lab/world/crop-visuals.ts'

test('cropVisualStage uses all five asset stages across host growth and watering', () => {
  expect(cropVisualStage(0, false)).toBe(1)
  expect(cropVisualStage(0, true)).toBe(2)
  expect(cropVisualStage(1, false)).toBe(3)
  expect(cropVisualStage(1, true)).toBe(3)
  expect(cropVisualStage(2, true)).toBe(4)
  expect(cropVisualStage(3, true)).toBe(5)
  expect(cropVisualStage(9, true)).toBe(5)
  expect(cropVisualStage(-2, false)).toBe(1)
  expect(cropVisualStage(Number.NaN, true)).toBe(2)
})

test('cropAssetStageForPart reads stage node names before falling back to atlas position', () => {
  for (let stage = 1; stage <= 5; stage += 1) {
    expect(cropAssetStageForPart([`Turnip_Stage_${stage}`], 99)).toBe(stage)
    expect(cropAssetStageForPart([`Crop_Stage_${stage}`, 'Leaf_1'], 99)).toBe(stage)
  }
  expect(cropAssetStageForPart([], CROP_STAGE_OFFSETS[0])).toBe(1)
  expect(cropAssetStageForPart(null, CROP_STAGE_OFFSETS[2])).toBe(3)
  expect(cropAssetStageForPart(['Leaf_1'], CROP_STAGE_OFFSETS[4])).toBe(5)
  // Out-of-range atlas positions clamp to the nearest staged model.
  expect(cropAssetStageForPart([], -99)).toBe(1)
  expect(cropAssetStageForPart([], 99)).toBe(5)
  // Unknown node names such as a child mesh fall through to the position.
  expect(cropAssetStageForPart(['Turnip_Leaves_2'], CROP_STAGE_OFFSETS[1])).toBe(2)
})

test('crop stage parts are recentered on their plot', () => {
  expect(cropStageLocalX(1, -1.6)).toBe(0)
  expect(cropStageLocalX(3, 0)).toBe(0)
  expect(cropStageLocalX(5, 1.6 + 0.25)).toBe(0.25)
  expect(cropStageLocalPosition(4, [0.8, 0.02, 0.3])).toEqual([0, 0.02, 0.3])
  expect(cropStageLocalPosition(2, undefined)).toEqual([0, 0, 0])
})
