/**
 * Pure gameplay core for Creaton worlds and One Game.
 *
 * Everything in this package is framework-free TypeScript: no React, DOM, One
 * or Node runtime imports, no side effects at module load, and no dependency
 * on rendering. The One Game client and the authoritative world host share the
 * same rules by importing from `@creaton/game-play`.
 */

export * from "./collision.ts";
export * from "./character.ts";
export * from "./animation-state.ts";
export * from "./interaction.ts";
export * from "./navigation.ts";
export * from "./farm.ts";
export * from "./npc.ts";
export * from "./scene-assets.ts";
