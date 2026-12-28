/**
 * Pure gameplay core for the cozy game.
 *
 * Everything in this folder is framework-free TypeScript: no React, DOM or
 * One imports, no side effects at module load, and no dependency on rendering.
 * The One Game client (and an authoritative host, later) can share the same
 * rules by importing from here.
 */

export * from "./collision.ts";
export * from "./character.ts";
export * from "./animation-state.ts";
export * from "./interaction.ts";
export * from "./navigation.ts";
export * from "./farm.ts";
