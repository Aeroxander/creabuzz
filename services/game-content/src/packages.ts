import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { unzipSync } from "fflate";
import {
  GAME_PACKAGE_LIMITS,
  type GameManifest,
  parseGameManifest,
} from "@creaton/core/project/game-package.ts";

/**
 * A game package is a zip with `game.json`, a client under `client/`, and optionally an authoritative server under
 * `server/`. The content host keeps it under the SHA-256 of the zip it received.
 *
 * Untrusted zips are checked before anything is written: names must be plain relative paths, only the package's three
 * top-level surfaces may appear, file/directory/case collisions are refused, and the archive, each file and the total
 * uncompressed size are bounded. The zip is extracted into a temporary directory and renamed into place only after the
 * manifest and entries validate, so a failed upload cannot leave a half-served package.
 */

export interface GameContentLimits {
  /** Largest uploaded zip, in bytes. */
  bytes: number;
  /** Most regular files one package may hold. */
  files: number;
  /** Largest one uncompressed file. */
  fileBytes: number;
  /** Largest total uncompressed size of all files. */
  uncompressedBytes: number;
}

export const DEFAULT_GAME_CONTENT_LIMITS: GameContentLimits = {
  bytes: GAME_PACKAGE_LIMITS.bytes,
  files: GAME_PACKAGE_LIMITS.files,
  fileBytes: GAME_PACKAGE_LIMITS.fileBytes,
  uncompressedBytes: 128 * 1024 * 1024,
};

export class PackageError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    super(code);
    this.name = "PackageError";
    this.status = status;
    this.code = code;
  }
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

const MAX_ARCHIVE_PATH = 512;

/** C0 controls and DEL are never valid in a package path. */
export function hasControlCharacter(value: string): boolean {
  return [...value].some((char) => {
    const code = char.codePointAt(0) ?? 0;
    return code < 0x20 || code === 0x7f;
  });
}

function normalizedKey(name: string): string {
  return name.normalize("NFC").toLowerCase();
}

function isAllowedFile(name: string): boolean {
  return (
    name === "game.json" ||
    name.startsWith("client/") ||
    name.startsWith("server/")
  );
}

function isAllowedDirectory(name: string): boolean {
  return (
    name === "client" ||
    name === "server" ||
    name.startsWith("client/") ||
    name.startsWith("server/")
  );
}

/** A safe plain relative path: no absolute path, backslash, control character, dot segment or dotfile. */
function assertSafePath(name: string): void {
  if (
    name === "" ||
    name.length > MAX_ARCHIVE_PATH ||
    name.startsWith("/") ||
    name.includes("\\") ||
    name.includes("\0") ||
    hasControlCharacter(name)
  ) {
    throw new PackageError(400, "invalid_package");
  }
  for (const part of name.split("/")) {
    if (
      part === "" ||
      part === "." ||
      part === ".." ||
      part.startsWith(".") ||
      Buffer.byteLength(part, "utf8") > 255
    ) {
      throw new PackageError(400, "invalid_package");
    }
  }
}

interface ExtractResult {
  manifest: GameManifest;
  files: Record<string, Uint8Array>;
}

/**
 * Unzip and validate one archive in memory, with all limits enforced through fflate's per-entry filter before an entry
 * is inflated. The returned files are the exact entries to write; the archive's own sizes are never trusted beyond
 * the filter's pre-inflate check.
 */
export function validatePackageArchive(
  zip: Uint8Array,
  limits: GameContentLimits,
): ExtractResult {
  const pathKinds = new Map<string, "file" | "dir">();
  let fileCount = 0;
  let directoryCount = 0;
  let totalUncompressed = 0;

  const addPath = (name: string, kind: "file" | "dir"): void => {
    const key = normalizedKey(name);
    if (pathKinds.has(key)) throw new PackageError(400, "invalid_package");
    pathKinds.set(key, kind);
  };

  const filter = (info: {
    name: string;
    attrs: number;
    size: number;
    originalSize: number;
  }): boolean => {
    const name = info.name;
    if (name.endsWith("/")) {
      const relative = name.slice(0, -1);
      assertSafePath(relative);
      if (!isAllowedDirectory(relative)) {
        throw new PackageError(400, "invalid_package");
      }
      directoryCount += 1;
      if (directoryCount > limits.files) {
        throw new PackageError(400, "too_many_files");
      }
      addPath(relative, "dir");
      return false;
    }

    assertSafePath(name);
    if (!isAllowedFile(name)) throw new PackageError(400, "invalid_package");
    fileCount += 1;
    if (fileCount > limits.files) {
      throw new PackageError(400, "too_many_files");
    }
    if (!Number.isFinite(info.originalSize) || info.originalSize < 0) {
      throw new PackageError(400, "invalid_package");
    }
    if (info.originalSize > limits.fileBytes) {
      throw new PackageError(413, "package_too_large");
    }
    totalUncompressed += info.originalSize;
    if (totalUncompressed > limits.uncompressedBytes) {
      throw new PackageError(413, "package_too_large");
    }

    const uintType = ((info.attrs >>> 16) & 0o170000) >>> 0;
    // Symlinks and other special Unix file types are never unpacked. A regular file and an untyped DOS entry are fine.
    if (uintType !== 0 && uintType !== 0o100000) {
      throw new PackageError(400, "invalid_package");
    }
    addPath(name, "file");
    return true;
  };

  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(zip, { filter });
  } catch (error) {
    if (error instanceof PackageError) throw error;
    throw new PackageError(400, "invalid_package");
  }

  // A file cannot also be a directory, and one file cannot be an ancestor of another.
  for (const [name, kind] of pathKinds) {
    if (kind !== "file") continue;
    for (const other of pathKinds.keys()) {
      if (other !== name && other.startsWith(`${name}/`)) {
        throw new PackageError(400, "invalid_package");
      }
    }
  }

  const rawManifest = files["game.json"];
  if (!rawManifest) throw new PackageError(400, "invalid_manifest");
  let manifest: GameManifest | null;
  try {
    const parsed: unknown = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(rawManifest),
    );
    manifest = parseGameManifest(parsed);
  } catch {
    throw new PackageError(400, "invalid_manifest");
  }
  if (!manifest) throw new PackageError(400, "invalid_manifest");
  if (!manifest.entry.startsWith("client/")) {
    throw new PackageError(400, "invalid_manifest");
  }
  if (!Object.hasOwn(files, manifest.entry)) {
    throw new PackageError(400, "missing_entry");
  }
  if (manifest.server) {
    if (!manifest.server.entry.startsWith("server/")) {
      throw new PackageError(400, "invalid_manifest");
    }
    if (!Object.hasOwn(files, manifest.server.entry)) {
      throw new PackageError(400, "missing_entry");
    }
  } else if (Object.keys(files).some((name) => name.startsWith("server/"))) {
    throw new PackageError(400, "invalid_manifest");
  }

  return { manifest, files };
}

function isAlreadyThere(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code;
  return code === "EEXIST" || code === "ENOTEMPTY" || code === "EPERM";
}

/** The on-disk, content-addressed store under `${dataDir}/g/<sha256>/`. */
export class GameContentStore {
  readonly dataDir: string;
  readonly packagesDir: string;
  readonly limits: GameContentLimits;

  constructor(dataDir: string, limits: GameContentLimits) {
    this.dataDir = path.resolve(dataDir);
    this.packagesDir = path.join(this.dataDir, "g");
    this.limits = limits;
  }

  private finalDirectory(id: string): string {
    return path.join(this.packagesDir, id);
  }

  private async existingManifest(id: string): Promise<GameManifest | null> {
    try {
      const directory = this.finalDirectory(id);
      await fs.access(path.join(directory, "package.zip"));
      const raw = await fs.readFile(path.join(directory, "game.json"), "utf8");
      return parseGameManifest(JSON.parse(raw));
    } catch {
      return null;
    }
  }

  /**
   * Store a zip by its id. An already stored id is returned unchanged (the caller gets `created: false`). Validation
   * and extraction happen before the id directory exists, then the temporary directory is renamed into place.
   */
  async storePackage(
    id: string,
    zip: Uint8Array,
  ): Promise<{ manifest: GameManifest; created: boolean }> {
    const existing = await this.existingManifest(id);
    if (existing) return { manifest: existing, created: false };

    const { manifest, files } = validatePackageArchive(zip, this.limits);

    await fs.mkdir(this.packagesDir, { recursive: true, mode: 0o755 });
    const temporary = await fs.mkdtemp(path.join(this.dataDir, ".upload-"));
    let moved = false;
    try {
      for (const [name, bytes] of Object.entries(files)) {
        const target = path.join(temporary, ...name.split("/"));
        await fs.mkdir(path.dirname(target), {
          recursive: true,
          mode: 0o755,
        });
        await fs.writeFile(target, bytes, { mode: 0o644 });
      }
      await fs.writeFile(path.join(temporary, "package.zip"), zip, {
        mode: 0o644,
      });

      const finalDirectory = this.finalDirectory(id);
      try {
        await fs.rename(temporary, finalDirectory);
        moved = true;
        return { manifest, created: true };
      } catch (error) {
        if (!isAlreadyThere(error)) throw error;
        const raced = await this.existingManifest(id);
        if (raced) return { manifest: raced, created: false };
        throw new PackageError(409, "package_conflict");
      }
    } finally {
      if (!moved) {
        await fs
          .rm(temporary, { recursive: true, force: true })
          .catch(() => {});
      }
    }
  }
}
