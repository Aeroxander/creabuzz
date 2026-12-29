#!/usr/bin/env node
// Print the per-asset bounds preview.js needs to frame its camera. Bounds come
// from the curated source-model metadata in assets.mjs, so previews do not need
// the (not yet written) manifest.

import { MODELS } from "./assets.mjs";

const payload = MODELS.map((model) => {
  const { min, max } = model.expectedBounds;
  return {
    id: model.id,
    sourceModel: model.sourceModel,
    bounds: { min, max, size: max.map((value, axis) => Number((value - min[axis]).toFixed(4))) },
  };
});
process.stdout.write(JSON.stringify(payload));
