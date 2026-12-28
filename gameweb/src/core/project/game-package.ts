/**
 * The manifest at the root of an uploaded game package.
 *
 * A package is a directory (or the same tree in a zip): `game.json`, the built client under `client/`, and, for a game
 * with an authoritative match, its Colyseus room under `server/`. The content host stores the package by its SHA-256;
 * a project's `game.package` names that digest and the project's `game.url` opens the client entry.
 *
 * Pure and alias-free: content hosts, the app and host runtimes all read this shape.
 */

export const GAME_PACKAGE_FORMAT = 1;
export const GAME_PACKAGE_LIMITS = {
  /** The largest uploaded archive. A browser game should stay far below this. */
  bytes: 64 * 1024 * 1024,
  /** The most files one package may hold. */
  files: 2_000,
  /** The longest one extracted client file may be. A Godot Web export's GDExtension side.wasm is ~41 MB. */
  fileBytes: 64 * 1024 * 1024,
  /** The longest one relative path in a manifest. */
  path: 200,
  /** The longest game name in a manifest. */
  name: 80,
} as const;

export interface GameServerManifest {
  /** Relative path to the ESM module the host imports, e.g. `server/index.js`. */
  entry: string;
  /** The Colyseus room name, e.g. `arena`. */
  room: string;
  /** The authoritative simulation rate. */
  tickRate: number;
  /** The most players one match accepts. */
  maxPlayers: number;
}

/** Who may host this game's matches, and the host's share of the creator's hosting-side revenue. */
export interface GameHostingManifest {
  /** True/omitted: any verified host may serve it. False: only a first-party host may. */
  community: boolean;
  /** The host's share of the creator's hosting-side revenue, in basis points (0–10000). Default 2500 (25%). */
  hostShareBps: number;
}

/** The terms a package gets when it does not state its own: community hosting on, host share 25%. */
export const DEFAULT_GAME_HOSTING: GameHostingManifest = {
  community: true,
  hostShareBps: 2500,
};

/** How an item looks in a 3D engine: a glTF/VRM file plus the attachment and presentation hints the game reads. */
export interface GameItemAsset {
  /** `gltf` for props/accessories/scenes; `vrm` for humanoid avatars (VRM 1.0 or 0.x glTF extensions). */
  format: "gltf" | "vrm";
  /** HTTPS URL, or a path relative to the package root (for example `client/assets/star-hat.glb`). */
  url: string;
  /** Optional SHA-256 of the file (lower-case 64 hex); loaders should verify it before rendering. */
  sha256?: string;
  /** Suggested MIME type, e.g. `model/gltf-binary`. */
  mime?: string;
  /** Where it attaches: `avatar`, `head`, `hand`, `back`, `weapon`, `pet`, or a game-defined slot. */
  slot?: string;
  /** Optional bone/anchor name the game should attach it to. */
  attachBone?: string;
  /** Uniform scale hint (0.05–10). */
  scale?: number;
  /** Optional preview image: HTTPS URL or package-relative path. */
  preview?: string;
  /** Optional animation clip names the game knows how to play. */
  animations?: string[];
}

/** One item a game sells. The contract's token id is derived from the package digest and `sku`. */
export interface GameItemManifest {
  /** Stable lower-case key unique within the package, e.g. `star-hat`. */
  sku: string;
  /** What players see. */
  name: string;
  /** Optional one-line description. */
  description?: string;
  /** Price in wei of the chain's native ETH, as a decimal string. Ignored when `paymentToken` is set (use "0"). */
  priceWei: string;
  /** Most copies that may ever be sold. 0 means unlimited. */
  maxSupply: number;
  /** Optional ERC-20 payment token (for example a game's presale $GAME); absent means native ETH. */
  paymentToken?: string;
  /** Price in `paymentToken` base units as a decimal string; required with `paymentToken`. */
  priceToken?: string;
  /** Display symbol for the payment token (e.g. GAME); required with `paymentToken`. */
  paymentSymbol?: string;
  /** Decimals of the payment token (0–36); required with `paymentToken`. */
  paymentDecimals?: number;
  /** Optional 3D asset (VRM/glTF) and attachment hints. The manifest is the runtime catalog; the token URI can mirror it. */
  asset?: GameItemAsset;
}

/** Optional fixed-price token presale shown on the game page; the presale contract is the source of truth. */
export interface GameTokenManifest {
  /** The game's fixed-supply `$GAME` ERC-20. */
  address: string;
  /** The deployed `GameTokenPresale` that sells it. */
  presale: string;
  /** How many `$GAME` base units one click buys (a decimal string). */
  pack: string;
  /** Display symbol for `$GAME`, e.g. `ORB`. */
  symbol: string;
  /** Display symbol for the payment token (CREATE), e.g. `CREATE`. */
  paymentSymbol: string;
  /** Decimals of the payment token (0–36). */
  paymentDecimals: number;
}

export interface GameManifest {
  format: 1;
  name: string;
  /** Relative path to the client HTML entry, e.g. `client/index.html`. */
  entry: string;
  /** Present when this game has an authoritative multiplayer match. */
  server?: GameServerManifest;
  /** Optional item shelf. Each SKU is registered in the platform's GameItems contract by the platform. */
  items?: GameItemManifest[];
  /** Optional community-hosting policy and host revenue-share term (terms only; no fee is paid yet). */
  hosting?: GameHostingManifest;
  /** Optional early token sale card; address/symbol/pack only — price and sold count come from the contracts. */
  token?: GameTokenManifest;
}

const ROOM_NAME = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const ITEM_SKU = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const PRICE_WEI = /^[0-9]{1,30}$/;
const MAX_ITEMS = 50;

/** Whether `value` is a content digest: lower-case SHA-256, 64 hex characters. */
export function isGamePackageId(value: string): boolean {
  return HEX64.test(value);
}

/**
 * A relative path inside a package, or null when it is absolute, climbs out, uses a backslash, or is otherwise not a
 * plain path. Callers still check the real path with their filesystem; this is the manifest-level rule.
 */
export function packagePath(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const path = value.trim();
  if (path === "" || path.length > GAME_PACKAGE_LIMITS.path) return null;
  if (path.startsWith("/") || path.includes("\\") || path.includes("\0"))
    return null;
  if (
    path.split("/").some((part) => part === "" || part === "." || part === "..")
  ) {
    return null;
  }
  return path;
}

function integerIn(
  value: unknown,
  min: number,
  max: number,
  fallback: number,
): number {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isInteger(value)) return Number.NaN;
  return value >= min && value <= max ? value : Number.NaN;
}

/** The manifest from its parsed JSON value, or null when it is not a valid version-1 manifest. */
function assetUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const url = value.trim();
  if (/^https:\/\/[^\s]+$/i.test(url) && url.length <= 500) return url;
  if (
    /^[A-Za-z0-9][A-Za-z0-9._/-]{0,255}$/.test(url) &&
    !url.split("/").includes("..") &&
    !url.includes("//")
  )
    return url;
  return null;
}

function itemAssetOf(value: unknown): GameItemAsset | null | "bad" {
  if (value === undefined) return null;
  if (!value || typeof value !== "object" || Array.isArray(value)) return "bad";
  const raw = value as Record<string, unknown>;
  if (raw.format !== "gltf" && raw.format !== "vrm") return "bad";
  const url = assetUrl(raw.url);
  if (url === null) return "bad";
  const out: GameItemAsset = { format: raw.format, url };
  if (raw.sha256 !== undefined) {
    if (typeof raw.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(raw.sha256))
      return "bad";
    out.sha256 = raw.sha256;
  }
  if (raw.mime !== undefined) {
    if (
      typeof raw.mime !== "string" ||
      !/^(model\/(gltf-binary|gltf\+json|vrm)|application\/octet-stream)$/i.test(
        raw.mime,
      )
    )
      return "bad";
    out.mime = raw.mime;
  }
  if (raw.slot !== undefined) {
    if (
      typeof raw.slot !== "string" ||
      !/^[a-z0-9][a-z0-9_-]{0,31}$/.test(raw.slot)
    )
      return "bad";
    out.slot = raw.slot;
  }
  if (raw.attachBone !== undefined) {
    if (
      typeof raw.attachBone !== "string" ||
      !/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$/.test(raw.attachBone)
    )
      return "bad";
    out.attachBone = raw.attachBone;
  }
  if (raw.scale !== undefined) {
    if (
      typeof raw.scale !== "number" ||
      !Number.isFinite(raw.scale) ||
      raw.scale < 0.05 ||
      raw.scale > 10
    )
      return "bad";
    out.scale = raw.scale;
  }
  if (raw.preview !== undefined) {
    const preview = assetUrl(raw.preview);
    if (preview === null) return "bad";
    out.preview = preview;
  }
  if (raw.animations !== undefined) {
    if (!Array.isArray(raw.animations) || raw.animations.length > 16)
      return "bad";
    if (
      raw.animations.some(
        (name) =>
          typeof name !== "string" ||
          !/^[A-Za-z0-9_][A-Za-z0-9_ -]{0,63}$/.test(name),
      )
    )
      return "bad";
    out.animations = raw.animations as string[];
  }
  return out;
}

export function parseGameManifest(value: unknown): GameManifest | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (raw.format !== GAME_PACKAGE_FORMAT) return null;
  if (typeof raw.name !== "string") return null;
  const name = raw.name.replace(/\s+/g, " ").trim();
  if (name === "" || [...name].length > GAME_PACKAGE_LIMITS.name) return null;
  const entry = packagePath(raw.entry);
  if (entry === null) return null;

  let server: GameServerManifest | undefined;
  if (raw.server !== undefined) {
    if (
      !raw.server ||
      typeof raw.server !== "object" ||
      Array.isArray(raw.server)
    ) {
      return null;
    }
    const rawServer = raw.server as Record<string, unknown>;
    const serverEntry = packagePath(rawServer.entry);
    if (serverEntry === null) return null;
    if (typeof rawServer.room !== "string" || !ROOM_NAME.test(rawServer.room)) {
      return null;
    }
    const tickRate = integerIn(rawServer.tickRate, 1, 120, 30);
    const maxPlayers = integerIn(rawServer.maxPlayers, 2, 32, 8);
    if (Number.isNaN(tickRate) || Number.isNaN(maxPlayers)) return null;
    server = {
      entry: serverEntry,
      room: rawServer.room,
      tickRate,
      maxPlayers,
    };
  }

  let hosting: GameHostingManifest | undefined;
  if (raw.hosting !== undefined) {
    if (
      !raw.hosting ||
      typeof raw.hosting !== "object" ||
      Array.isArray(raw.hosting)
    )
      return null;
    const rawHosting = raw.hosting as Record<string, unknown>;
    const community =
      rawHosting.community === undefined ? true : rawHosting.community;
    if (typeof community !== "boolean") return null;
    const hostShareBps = integerIn(rawHosting.hostShareBps, 0, 10_000, 2500);
    if (Number.isNaN(hostShareBps)) return null;
    hosting = { community, hostShareBps };
  }

  let token: GameTokenManifest | undefined;
  if (raw.token !== undefined) {
    if (!raw.token || typeof raw.token !== "object" || Array.isArray(raw.token))
      return null;
    const value = raw.token as Record<string, unknown>;
    const address = (v: unknown): string | null =>
      typeof v === "string" &&
      /^0x[0-9a-fA-F]{40}$/.test(v) &&
      !/^0x0{40}$/.test(v)
        ? v
        : null;
    const tokenAddress = address(value.address);
    const presaleAddress = address(value.presale);
    if (!tokenAddress || !presaleAddress) return null;
    if (
      typeof value.pack !== "string" ||
      !/^[0-9]{1,30}$/.test(value.pack) ||
      value.pack === "0"
    )
      return null;
    const symbolOk = (v: unknown): v is string =>
      typeof v === "string" &&
      /^[A-Za-z0-9._$ -]{1,12}$/.test(v) &&
      v.trim() !== "";
    if (!symbolOk(value.symbol) || !symbolOk(value.paymentSymbol)) return null;
    if (
      !Number.isInteger(value.paymentDecimals) ||
      (value.paymentDecimals as number) < 0 ||
      (value.paymentDecimals as number) > 36
    )
      return null;
    token = {
      address: tokenAddress,
      presale: presaleAddress,
      pack: value.pack,
      symbol: value.symbol.trim(),
      paymentSymbol: value.paymentSymbol.trim(),
      paymentDecimals: value.paymentDecimals as number,
    };
  }

  let items: GameItemManifest[] | undefined;
  if (raw.items !== undefined) {
    if (!Array.isArray(raw.items) || raw.items.length > MAX_ITEMS) return null;
    if (raw.items.length > 0) {
      const seen = new Set<string>();
      const parsed: GameItemManifest[] = [];
      for (const value of raw.items) {
        if (!value || typeof value !== "object" || Array.isArray(value))
          return null;
        const item = value as Record<string, unknown>;
        if (typeof item.sku !== "string" || !ITEM_SKU.test(item.sku))
          return null;
        if (seen.has(item.sku)) return null;
        seen.add(item.sku);
        if (typeof item.name !== "string") return null;
        const itemName = item.name.replace(/\s+/g, " ").trim();
        if (itemName === "" || [...itemName].length > GAME_PACKAGE_LIMITS.name)
          return null;
        if (
          item.description !== undefined &&
          (typeof item.description !== "string" ||
            [...item.description.trim()].length > 280)
        )
          return null;
        const description =
          typeof item.description === "string"
            ? item.description.replace(/\s+/g, " ").trim()
            : "";
        if (typeof item.priceWei !== "string" || !PRICE_WEI.test(item.priceWei))
          return null;
        const maxSupply = integerIn(item.maxSupply, 0, 1_000_000_000, 0);
        if (Number.isNaN(maxSupply)) return null;
        let paymentToken: string | undefined;
        let priceToken: string | undefined;
        let paymentSymbol: string | undefined;
        let paymentDecimals: number | undefined;
        const asset = itemAssetOf(item.asset);
        if (asset === "bad") return null;
        if (item.paymentToken !== undefined) {
          if (
            typeof item.paymentToken !== "string" ||
            !/^0x[0-9a-fA-F]{40}$/.test(item.paymentToken) ||
            /^0x0{40}$/.test(item.paymentToken)
          )
            return null;
          if (
            typeof item.priceToken !== "string" ||
            !PRICE_WEI.test(item.priceToken)
          )
            return null;
          if (
            typeof item.paymentSymbol !== "string" ||
            !/^[A-Za-z0-9._$ -]{1,12}$/.test(item.paymentSymbol) ||
            item.paymentSymbol.trim() === ""
          )
            return null;
          if (
            !Number.isInteger(item.paymentDecimals) ||
            (item.paymentDecimals as number) < 0 ||
            (item.paymentDecimals as number) > 36
          )
            return null;
          paymentToken = item.paymentToken;
          priceToken = item.priceToken;
          paymentSymbol = item.paymentSymbol.trim();
          paymentDecimals = item.paymentDecimals as number;
        } else if (
          item.priceToken !== undefined ||
          item.paymentSymbol !== undefined ||
          item.paymentDecimals !== undefined
        ) {
          return null;
        }
        parsed.push({
          sku: item.sku,
          name: itemName,
          ...(description ? { description } : {}),
          priceWei: item.priceWei,
          maxSupply,
          ...(paymentToken
            ? { paymentToken, priceToken, paymentSymbol, paymentDecimals }
            : {}),
          ...(asset ? { asset } : {}),
        });
      }
      items = parsed;
    }
  }

  return {
    format: GAME_PACKAGE_FORMAT,
    name,
    entry,
    ...(server ? { server } : {}),
    ...(items ? { items } : {}),
    ...(hosting ? { hosting } : {}),
    ...(token ? { token } : {}),
  };
}

/** The effective hosting terms: a manifest that doesn't say gets the community-friendly defaults. */
export function gameHostingTerms(
  manifest: Pick<GameManifest, "hosting"> | null | undefined,
): GameHostingManifest {
  return manifest?.hosting ?? { ...DEFAULT_GAME_HOSTING };
}
