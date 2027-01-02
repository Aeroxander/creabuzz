import { promises as fs } from "node:fs";
import path from "node:path";
import {
  type GameManifest,
  isGamePackageId,
  parseGameManifest,
} from "@creaton/core/project/game-package.ts";
import type { BuiltPackage } from "./build.js";
import { type GameSpec, validateGameSpec } from "./spec.js";

/** One built game: its content-addressed package id, room key, spec and Play manifest. */
export interface StoredGame {
  packageId: string;
  gameKey: string;
  spec: GameSpec;
  manifest: GameManifest;
}

interface StoredGameRecord {
  packageId: string;
  gameKey: string;
  spec: unknown;
  manifest: unknown;
}

/**
 * Built games on disk: package files under `<dataDir>/packages/<packageId>/`, one metadata JSON per game under
 * `<dataDir>/meta/<packageId>.json`. The registry is loaded on start so a restart keeps listing and joining
 * previously built games.
 */
export class ForgeStore {
  private readonly games = new Map<string, StoredGame>();
  private readonly byKey = new Map<string, StoredGame>();
  private readonly dataDir: string;

  constructor(dataDir: string) {
    this.dataDir = path.resolve(dataDir);
  }

  get packagesDir(): string {
    return path.join(this.dataDir, "packages");
  }

  get metaDir(): string {
    return path.join(this.dataDir, "meta");
  }

  packageDir(packageId: string): string {
    return path.join(this.packagesDir, packageId);
  }

  size(): number {
    return this.games.size;
  }

  list(): StoredGame[] {
    return [...this.games.values()].sort(
      (a, b) =>
        a.spec.name.localeCompare(b.spec.name) ||
        a.packageId.localeCompare(b.packageId),
    );
  }

  get(packageId: string): StoredGame | undefined {
    return this.games.get(packageId);
  }

  findByGameKey(gameKey: string): StoredGame | undefined {
    return this.byKey.get(gameKey);
  }

  private register(game: StoredGame): StoredGame {
    this.games.set(game.packageId, game);
    this.byKey.set(game.gameKey, game);
    return game;
  }

  async load(): Promise<void> {
    let entries: string[];
    try {
      entries = await fs.readdir(this.metaDir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
    entries.sort();
    for (const entry of entries) {
      if (!entry.endsWith(".json")) continue;
      let raw: StoredGameRecord;
      try {
        raw = JSON.parse(
          await fs.readFile(path.join(this.metaDir, entry), "utf8"),
        ) as StoredGameRecord;
      } catch {
        continue;
      }
      if (
        typeof raw.packageId !== "string" ||
        !isGamePackageId(raw.packageId) ||
        typeof raw.gameKey !== "string" ||
        !/^[0-9a-f]{32}$/.test(raw.gameKey)
      ) {
        continue;
      }
      const validation = validateGameSpec(raw.spec);
      const manifest = parseGameManifest(raw.manifest);
      if (!validation.ok || !manifest) continue;
      try {
        await fs.access(
          path.join(this.packageDir(raw.packageId), manifest.entry),
        );
        await fs.access(
          path.join(
            this.packageDir(raw.packageId),
            manifest.server?.entry ?? "server/index.js",
          ),
        );
      } catch {
        continue;
      }
      this.register({
        packageId: raw.packageId,
        gameKey: raw.gameKey,
        spec: validation.spec,
        manifest,
      });
    }
  }

  async add(built: BuiltPackage): Promise<StoredGame> {
    const dir = this.packageDir(built.packageId);
    await fs.mkdir(path.join(dir, "client"), { recursive: true });
    await fs.mkdir(path.join(dir, "server"), { recursive: true });
    for (const [relative, bytes] of Object.entries(built.files)) {
      const target = path.join(dir, ...relative.split("/"));
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, bytes);
    }
    const record: StoredGameRecord = {
      packageId: built.packageId,
      gameKey: built.gameKey,
      spec: built.spec,
      manifest: built.manifest,
    };
    await fs.mkdir(this.metaDir, { recursive: true });
    await fs.writeFile(
      path.join(this.metaDir, `${built.packageId}.json`),
      `${JSON.stringify(record, null, 2)}\n`,
    );
    return this.register({
      packageId: built.packageId,
      gameKey: built.gameKey,
      spec: built.spec,
      manifest: built.manifest,
    });
  }
}
