import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Room, matchMaker } from "@colyseus/core";
import {
  GAME_PACKAGE_LIMITS,
  type GameManifest,
  isGamePackageId,
  parseGameManifest,
} from "@creaton/core/project/game-package.ts";
import { unzipSync } from "fflate";
import { wrapRoomClass } from "./room-wrapper.js";

/**
 * The game packages this host can run.
 *
 * A package is a content-addressed zip: `game.json`, `client/` and, for an authoritative game, `server/`. It is
 * downloaded from the content host, checked (zip limits, safe paths, manifest, digest), extracted under the host's
 * data dir, imported, and its room class is registered with Colyseus. Each package gets a generated `package.json`
 * (`type: module`) and a `node_modules` symlink to the host's own dependencies, so its bare imports of `@colyseus/core`,
 * `@colyseus/schema` and `@colyseus/ws-transport` resolve to the host's copies wherever the data dir lives; the host
 * does not install or resolve extra npm packages for a game. That is the package runtime contract.
 */

const MAX_ARCHIVE_PATH = 512;
const MAX_UNCOMPRESSED_BYTES = 128 * 1024 * 1024;
const CONTROL = /[\u0000-\u001f\u007f]/;
/** The host's own installed dependencies, exposed to a package wherever its data dir lives. */
const HOST_NODE_MODULES = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "node_modules",
);

export class HostPackageError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message = code) {
    super(message);
    this.name = "HostPackageError";
    this.status = status;
    this.code = code;
  }
}

export interface LoadedPackage {
  id: string;
  manifest: GameManifest & { server: NonNullable<GameManifest["server"]> };
  roomName: string;
  directory: string;
}

export interface PackageStoreOptions {
  /** Report a verified join to game-rooms so the player can later vouch for this host. */
  onJoinParticipant?: (input: { matchKey: string; roomId: string; ticket: string }) => void;
  contentUrl?: string;
  /** Comma-separated ids, or `["*"]` for local/dev lazy loading. */
  allowlist: readonly string[];
  dataDir: string;
  publicKey: string;
  fetchImpl?: typeof fetch;
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function isAllowedFile(name: string): boolean {
  return (
    name === "game.json" ||
    name.startsWith("client/") ||
    name.startsWith("server/")
  );
}

function assertSafePath(name: string): void {
  if (
    name === "" ||
    name.length > MAX_ARCHIVE_PATH ||
    name.startsWith("/") ||
    name.includes("\\") ||
    name.includes("\0") ||
    CONTROL.test(name)
  ) {
    throw new HostPackageError(422, "bad_package");
  }
  for (const part of name.split("/")) {
    if (part === "" || part === "." || part === ".." || part.startsWith(".")) {
      throw new HostPackageError(422, "bad_package");
    }
  }
}

/** Expand a zip in memory with all size/path limits enforced before an entry is inflated. */
function extractArchive(zip: Uint8Array): {
  manifest: GameManifest & { server: NonNullable<GameManifest["server"]> };
  files: Record<string, Uint8Array>;
} {
  const seen = new Map<string, "file" | "dir">();
  let files = 0;
  let dirs = 0;
  let total = 0;

  const add = (name: string, kind: "file" | "dir"): void => {
    const key = name.normalize("NFC").toLowerCase();
    if (seen.has(key)) throw new HostPackageError(422, "bad_package");
    seen.set(key, kind);
  };

  let unzipped: Record<string, Uint8Array>;
  try {
    unzipped = unzipSync(zip, {
      filter: (info) => {
        const name = info.name;
        if (name.endsWith("/")) {
          const relative = name.slice(0, -1);
          assertSafePath(relative);
          if (
            relative !== "client" &&
            relative !== "server" &&
            !relative.startsWith("client/") &&
            !relative.startsWith("server/")
          ) {
            throw new HostPackageError(422, "bad_package");
          }
          dirs += 1;
          if (dirs > GAME_PACKAGE_LIMITS.files)
            throw new HostPackageError(422, "too_many_files");
          add(relative, "dir");
          return false;
        }
        assertSafePath(name);
        if (!isAllowedFile(name))
          throw new HostPackageError(422, "bad_package");
        files += 1;
        if (files > GAME_PACKAGE_LIMITS.files)
          throw new HostPackageError(422, "too_many_files");
        const size = info.originalSize;
        if (!Number.isFinite(size) || size < 0)
          throw new HostPackageError(422, "bad_package");
        if (size > GAME_PACKAGE_LIMITS.fileBytes)
          throw new HostPackageError(413, "package_too_large");
        total += size;
        if (total > MAX_UNCOMPRESSED_BYTES)
          throw new HostPackageError(413, "package_too_large");
        const type = ((info.attrs >>> 16) & 0o170000) >>> 0;
        if (type !== 0 && type !== 0o100000)
          throw new HostPackageError(422, "bad_package");
        add(name, "file");
        return true;
      },
    });
  } catch (error) {
    if (error instanceof HostPackageError) throw error;
    throw new HostPackageError(422, "bad_package");
  }

  const raw = unzipped["game.json"];
  if (!raw) throw new HostPackageError(422, "invalid_manifest");
  let manifest: GameManifest | null;
  try {
    manifest = parseGameManifest(
      JSON.parse(
        new TextDecoder("utf-8", { fatal: true }).decode(raw),
      ) as unknown,
    );
  } catch {
    throw new HostPackageError(422, "invalid_manifest");
  }
  if (!manifest) throw new HostPackageError(422, "invalid_manifest");
  if (!manifest.server)
    throw new HostPackageError(422, "package_has_no_server");
  if (!manifest.entry.startsWith("client/"))
    throw new HostPackageError(422, "invalid_manifest");
  if (!manifest.server.entry.startsWith("server/"))
    throw new HostPackageError(422, "invalid_manifest");
  if (
    !Object.hasOwn(unzipped, manifest.entry) ||
    !Object.hasOwn(unzipped, manifest.server.entry)
  ) {
    throw new HostPackageError(422, "missing_entry");
  }
  return {
    manifest: manifest as GameManifest & {
      server: NonNullable<GameManifest["server"]>;
    },
    files: unzipped,
  };
}

async function existsFile(file: string): Promise<boolean> {
  try {
    return (await fs.stat(file)).isFile();
  } catch {
    return false;
  }
}

export class PackageStore {
  private readonly contentUrl?: string;
  private readonly allowlist: string[];
  private readonly wildcard: boolean;
  private readonly dataDir: string;
  private readonly packagesDir: string;
  private readonly publicKey: string;
  private readonly fetchImpl: typeof fetch;
  private readonly loaded = new Map<string, LoadedPackage>();
  private readonly loading = new Map<string, Promise<LoadedPackage>>();
  private readonly roomOwners = new Map<string, string>();
  private readonly onJoinParticipant?: (input: {
    matchKey: string;
    roomId: string;
    ticket: string;
  }) => void;

  constructor(options: PackageStoreOptions) {
    this.onJoinParticipant = options.onJoinParticipant;
    this.contentUrl = options.contentUrl?.replace(/\/+$/, "");
    this.allowlist = [...options.allowlist].filter((id) => id !== "*");
    this.wildcard = options.allowlist.includes("*");
    this.dataDir = path.resolve(options.dataDir);
    this.packagesDir = path.join(this.dataDir, "packages");
    this.publicKey = options.publicKey;
    this.fetchImpl = options.fetchImpl ?? fetch;
    // The package's server entry may read this at import time; set it before any package is imported.
    process.env.BUZZ_GAME_MATCH_PUBLIC_KEY = this.publicKey;
  }

  isWildcard(): boolean {
    return this.wildcard;
  }

  allows(packageId: string): boolean {
    return (
      isGamePackageId(packageId) &&
      (this.wildcard || this.allowlist.includes(packageId))
    );
  }

  /** Let this host run one more package by digest (used by demand-driven, explicitly opted-in auto hosting). */
  allow(packageId: string): boolean {
    if (!isGamePackageId(packageId)) return false;
    if (!this.wildcard && !this.allowlist.includes(packageId)) {
      this.allowlist.push(packageId);
    }
    return true;
  }

  /** What this host can run right now (or `["*", ...loaded]` for a lazy host). Used by /health and registration. */
  availablePackages(): string[] {
    if (this.wildcard) return ["*", ...this.loaded.keys()];
    return this.allowlist.filter((id) => this.loaded.has(id));
  }

  loadedIds(): string[] {
    return [...this.loaded.keys()];
  }

  /** Load every explicitly allowed package before the host starts listening/registering. */
  async loadInitial(): Promise<void> {
    for (const id of this.allowlist) await this.ensureLoaded(id);
  }

  async ensureLoaded(packageId: string): Promise<LoadedPackage> {
    const existing = this.loaded.get(packageId);
    if (existing) return existing;
    if (!this.allows(packageId))
      throw new HostPackageError(404, "package_not_found");
    const pending = this.loading.get(packageId);
    if (pending) return pending;
    const work = this.load(packageId);
    this.loading.set(packageId, work);
    try {
      return await work;
    } finally {
      this.loading.delete(packageId);
    }
  }

  private async load(packageId: string): Promise<LoadedPackage> {
    const finalDir = path.join(this.packagesDir, packageId);
    try {
      const cached = await this.loadFromDirectory(packageId, finalDir);
      this.loaded.set(packageId, cached);
      return cached;
    } catch (error) {
      if (
        error instanceof HostPackageError &&
        error.code === "room_name_conflict"
      )
        throw error;
      // A missing, corrupt or incomplete cached copy is simply downloaded again below.
      await fs.rm(finalDir, { recursive: true, force: true }).catch(() => {});
    }

    if (!this.contentUrl)
      throw new HostPackageError(502, "content_host_not_configured");
    const zip = await this.download(packageId);
    const { manifest, files } = extractArchive(zip);

    await fs.mkdir(this.packagesDir, { recursive: true });
    const tempDir = await fs.mkdtemp(path.join(this.dataDir, ".package-"));
    let moved = false;
    try {
      for (const [name, bytes] of Object.entries(files)) {
        const target = path.join(tempDir, ...name.split("/"));
        await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o755 });
        await fs.writeFile(target, bytes, { mode: 0o644 });
      }
      await fs.rename(tempDir, finalDir);
      moved = true;
    } catch {
      throw new HostPackageError(500, "package_write_failed");
    } finally {
      if (!moved)
        await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
    }

    const loaded = await this.loadFromDirectory(packageId, finalDir);
    this.loaded.set(packageId, loaded);
    return loaded;
  }

  private async download(packageId: string): Promise<Uint8Array> {
    if (!this.contentUrl)
      throw new HostPackageError(502, "content_host_not_configured");
    const url = `${this.contentUrl}/g/${packageId}/package.zip`;
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        signal: AbortSignal.timeout(60_000),
      });
    } catch {
      throw new HostPackageError(502, "content_unavailable");
    }
    if (response.status === 404)
      throw new HostPackageError(404, "package_not_found");
    if (!response.ok) throw new HostPackageError(502, "content_unavailable");
    const declared = Number(response.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > GAME_PACKAGE_LIMITS.bytes) {
      throw new HostPackageError(413, "package_too_large");
    }
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(await response.arrayBuffer());
    } catch {
      throw new HostPackageError(502, "content_unavailable");
    }
    if (bytes.byteLength > GAME_PACKAGE_LIMITS.bytes)
      throw new HostPackageError(413, "package_too_large");
    if (sha256Hex(bytes) !== packageId)
      throw new HostPackageError(422, "package_digest_mismatch");
    return bytes;
  }

  private async loadFromDirectory(
    packageId: string,
    directory: string,
  ): Promise<LoadedPackage> {
    let manifest: GameManifest & {
      server: NonNullable<GameManifest["server"]>;
    };
    try {
      const raw = await fs.readFile(path.join(directory, "game.json"), "utf8");
      const parsed = parseGameManifest(JSON.parse(raw) as unknown);
      if (!parsed) throw new Error("manifest");
      if (!parsed.server)
        throw new HostPackageError(422, "package_has_no_server");
      if (
        !parsed.entry.startsWith("client/") ||
        !parsed.server.entry.startsWith("server/")
      ) {
        throw new Error("surface");
      }
      if (
        !(await existsFile(path.join(directory, ...parsed.entry.split("/"))))
      ) {
        throw new Error("client entry");
      }
      if (
        !(await existsFile(
          path.join(directory, ...parsed.server.entry.split("/")),
        ))
      ) {
        throw new Error("server entry");
      }
      manifest = parsed as GameManifest & {
        server: NonNullable<GameManifest["server"]>;
      };
    } catch (error) {
      if (error instanceof HostPackageError) throw error;
      throw new HostPackageError(422, "bad_package");
    }

    // A data dir outside the service tree (a normal deployment volume) has none of the service's package.json or
    // node_modules. Mark the package as ESM and give it a link to the host's dependencies; archive checking above
    // refuses any package-supplied node_modules or package.json, so both are ours.
    try {
      await fs.writeFile(
        path.join(directory, "package.json"),
        JSON.stringify({ private: true, type: "module" }),
        { mode: 0o644 },
      );
    } catch {
      throw new HostPackageError(500, "package_write_failed");
    }
    try {
      await fs.symlink(
        HOST_NODE_MODULES,
        path.join(directory, "node_modules"),
        process.platform === "win32" ? "junction" : "dir",
      );
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
        throw new HostPackageError(500, "package_link_failed");
      }
    }

    const loaded = await this.importAndRegister(packageId, directory, manifest);
    return loaded;
  }

  private async importAndRegister(
    packageId: string,
    directory: string,
    manifest: GameManifest & { server: NonNullable<GameManifest["server"]> },
  ): Promise<LoadedPackage> {
    const roomName = manifest.server.room;
    const owner = this.roomOwners.get(roomName);
    if (owner !== undefined && owner !== packageId) {
      throw new HostPackageError(409, "room_name_conflict");
    }
    if (owner === packageId) {
      // Another load of the same package is racing; let it win.
      const already = this.loaded.get(packageId);
      if (already) return already;
    }

    const entryPath = path.join(directory, ...manifest.server.entry.split("/"));
    let module: Record<string, unknown>;
    try {
      module = (await import(
        `${pathToFileURL(entryPath).href}?package=${packageId}`
      )) as Record<string, unknown>;
    } catch (error) {
      throw new HostPackageError(
        422,
        "server_import_failed",
        `could not import server entry: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    let candidate = module.room ?? module.default;
    if (
      candidate &&
      typeof candidate === "object" &&
      typeof (candidate as { room?: unknown }).room === "function"
    ) {
      candidate = (candidate as { room: unknown }).room;
    }
    if (typeof candidate !== "function") {
      throw new HostPackageError(
        422,
        "server_export_missing",
        "server entry must export a room class",
      );
    }
    if (!(candidate.prototype instanceof Room)) {
      throw new HostPackageError(
        422,
        "server_not_room",
        "the room class must extend the host-provided @colyseus/core Room",
      );
    }

    if (Object.hasOwn(matchMaker.getAllHandlers(), roomName)) {
      throw new HostPackageError(
        409,
        "room_name_conflict",
        `room type "${roomName}" is already registered`,
      );
    }

    const Wrapped = wrapRoomClass(candidate as typeof Room, {
      publicKey: this.publicKey,
      packageId,
      manifest,
      ...(this.onJoinParticipant ? { onJoinParticipant: this.onJoinParticipant } : {}),
    });
    try {
      matchMaker.defineRoomType(roomName, Wrapped);
    } catch (error) {
      throw new HostPackageError(
        422,
        "room_register_failed",
        `could not register room type: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    this.roomOwners.set(roomName, packageId);
    return { id: packageId, manifest, roomName, directory };
  }
}
