/**
 * Decorative scene-asset catalogue shared by the world host and the One Game client.
 *
 * Keys are the asset ids a host puts in `scene.props[].asset` (validated by the
 * reference host/genre config, `@creaton/game-mmorpg`); values are the GLB paths
 * the client fetches under `/world-assets/` (served from
 * `gameweb/public/world-assets/`). Keeping both sides on one table stops the
 * host allowlist and the browser loader drifting apart when a pack is added.
 */
export const SCENE_ASSET_FILES = {
  // Baku-generated procedural packs (flat-shaded, untextured).
  tree: "spike/tree.glb",
  "cafe-set": "spike/cafe-set.glb",
  well: "homestead/well.glb",
  bench: "homestead/bench.glb",
  lantern: "homestead/lantern.glb",
  fence: "homestead/fence.glb",
  // Quaternius Stylized Nature MegaKit (CC0), curated and converted to textured GLB.
  "oak-tree": "nature/oak-tree.glb",
  "pine-tree": "nature/pine-tree.glb",
  bush: "nature/bush.glb",
  "flower-bush": "nature/flower-bush.glb",
  flowers: "nature/flowers.glb",
  grass: "nature/grass.glb",
  rock: "nature/rock.glb",
  mushroom: "nature/mushroom.glb",
  // Original Harvest Moon-inspired procedural pack (untextured, flat-shaded).
  "hm-oak": "hm/nature/oak.glb",
  "hm-pine": "hm/nature/pine.glb",
  "hm-bush": "hm/nature/bush.glb",
  "hm-flower-bush": "hm/nature/flower-bush.glb",
  "hm-flowers": "hm/nature/flowers.glb",
  "hm-grass": "hm/nature/grass-tall.glb",
  "hm-rock": "hm/nature/rock.glb",
  "hm-mushroom": "hm/nature/mushroom.glb",
  "hm-reeds": "hm/nature/reeds.glb",
  "hm-lilypad": "hm/nature/lilypad.glb",
  "hm-farmhouse": "hm/buildings/farmhouse.glb",
  "hm-barn": "hm/buildings/barn.glb",
  "hm-chicken-coop": "hm/buildings/chicken-coop.glb",
  "hm-shipping-bin": "hm/buildings/shipping-bin.glb",
  "hm-windmill": "hm/buildings/windmill.glb",
  "hm-village-store": "hm/buildings/village-store.glb",
} as const satisfies Record<string, string>;

/** Valid `scene.props[].asset` ids, in the order the host reports them. */
export type SceneAsset = keyof typeof SCENE_ASSET_FILES;

export const SUPPORTED_SCENE_ASSETS = Object.keys(SCENE_ASSET_FILES) as SceneAsset[];
