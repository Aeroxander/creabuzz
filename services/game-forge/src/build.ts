import { createHash } from "node:crypto";
import {
  type GameManifest,
  parseGameManifest,
} from "@creaton/core/project/game-package.ts";
import { type GameSpec, gameKeyOf } from "./spec.js";
import type { TemplateBundle } from "./template.js";

/**
 * Turn a validated GameSpec into a Play package directory tree:
 *
 *   game.json          manifest v1 (name, entry, server block)
 *   client/index.html  static shell (template)
 *   client/style.css   static styles (template)
 *   client/main.js     prebuilt template bundle (template)
 *   client/config.js   per-game spec + gameKey (data only)
 *   server/index.js    trusted room bundle + embedded spec (data only)
 *
 * The package is content-addressed: packageId is the SHA-256 of the sorted file tree, so the same spec and
 * template always produce the same packageId.
 */

export interface BuiltPackage {
  packageId: string;
  gameKey: string;
  manifest: GameManifest;
  spec: GameSpec;
  /** Package-relative path → file bytes. */
  files: Record<string, Uint8Array>;
}

const encoder = new TextEncoder();

function encode(text: string): Uint8Array {
  return encoder.encode(text);
}

export function manifestForSpec(spec: GameSpec): GameManifest {
  const manifest: GameManifest = {
    format: 1,
    name: spec.name,
    entry: "client/index.html",
    server: {
      entry: "server/index.js",
      room: "forge",
      tickRate: spec.tickRate,
      maxPlayers: spec.maxPlayers,
    },
  };
  if (parseGameManifest(manifest) === null) {
    throw new Error("game-forge: generated game.json is not a valid manifest");
  }
  return manifest;
}

function digestFiles(files: Record<string, Uint8Array>): string {
  const hash = createHash("sha256");
  for (const relativePath of Object.keys(files).sort()) {
    const bytes = files[relativePath];
    if (!bytes) continue;
    hash.update(relativePath);
    hash.update("\0");
    hash.update(String(bytes.byteLength));
    hash.update("\0");
    hash.update(bytes);
  }
  return hash.digest("hex");
}

function serverEntry(serverBundle: string, spec: GameSpec): string {
  return [
    serverBundle.trimEnd(),
    "",
    `const __forgeSpec = ${JSON.stringify(spec)};`,
    "export const room = createForgeRoom({ spec: __forgeSpec });",
    "export default room;",
    "",
  ].join("\n");
}

/** Build the deterministic Play package for a validated spec. */
export function createGamePackage(
  spec: GameSpec,
  template: TemplateBundle,
): BuiltPackage {
  const gameKey = gameKeyOf(spec);
  const manifest = manifestForSpec(spec);
  const files: Record<string, Uint8Array> = {
    "game.json": encode(`${JSON.stringify(manifest, null, 2)}\n`),
    "client/index.html": encode(template.clientHtml),
    "client/style.css": encode(template.clientCss),
    "client/main.js": encode(template.clientJs),
    "client/config.js": encode(
      `window.__FORGE_GAME__ = ${JSON.stringify({ spec, gameKey }, null, 2)};\n`,
    ),
    "server/index.js": encode(serverEntry(template.serverBundle, spec)),
  };
  return {
    packageId: digestFiles(files),
    gameKey,
    manifest,
    spec,
    files,
  };
}
