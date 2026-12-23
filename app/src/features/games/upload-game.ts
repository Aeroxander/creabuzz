/**
 * Sending a game package to this server's content host: a zip with `game.json`, `client/` and (for a multiplayer
 * room) `server/`. Like a picture upload, it uses a signed kind-24242 permit naming the upload host and the zip hash.
 */
import { assertMayAct } from "@creaton/core/client/action-guard.ts";
import { signAsUser } from "@creaton/core/client/identity.ts";
import { serverGameContent } from "@creaton/core/client/server-settings.ts";
import { timedFetchBody } from "@creaton/core/client/timed-fetch.ts";
import {
  GAME_PACKAGE_LIMITS,
  isGamePackageId,
  parseGameManifest,
  type GameManifest,
} from "@creaton/core/project/game-package.ts";

export interface UploadedGame {
  id: string;
  url: string;
  packageUrl: string;
  manifestUrl: string;
  manifest: GameManifest;
}

const UPLOAD_DEADLINE_MS = 120_000;

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

/** The content host's base, or null when this server has not switched uploads on. */
export function gameContentBase(): string | null {
  const base = serverGameContent();
  return base === null ? null : base.replace(/\/+$/, "");
}

/** Upload one game package zip. Throws a sentence for the maker when the host or file refuses it. */
export async function uploadGamePackage(file: File): Promise<UploadedGame> {
  const base = gameContentBase();
  if (!base) {
    throw new Error("Game uploads are not switched on for this server yet.");
  }
  if (file.size > GAME_PACKAGE_LIMITS.bytes) {
    throw new Error("That package is too large. Keep it under 64 MB.");
  }
  assertMayAct();
  const bytes = new Uint8Array(await file.arrayBuffer());
  const sha256 = await sha256Hex(bytes);
  const uploadUrl = `${base}/packages`;
  const now = Math.floor(Date.now() / 1000);
  const permit = await signAsUser({
    kind: 24242,
    tags: [
      ["t", "upload"],
      ["expiration", String(now + 3600)],
      ["server", new URL(uploadUrl).host],
      ["x", sha256],
    ],
    content: "Upload a game package",
  });
  const reply = await timedFetchBody(uploadUrl, {
    method: "POST",
    headers: {
      Authorization: `Nostr ${btoa(JSON.stringify(permit))}`,
      "X-SHA-256": sha256,
      "Content-Type": "application/zip",
    },
    body: bytes as BodyInit,
    timeoutMs: UPLOAD_DEADLINE_MS,
  }).catch(() => null);
  if (!reply) throw new Error("The game package did not upload. Try again.");
  const body = (reply.json ?? {}) as {
    error?: unknown;
    id?: unknown;
    url?: unknown;
    packageUrl?: unknown;
    manifestUrl?: unknown;
    manifest?: unknown;
  };
  if (!reply.response.ok) {
    const serverMessage = typeof body.error === "string" ? body.error : "";
    if (serverMessage.toLowerCase().includes("too large")) {
      throw new Error("That package is too large. Keep it under 64 MB.");
    }
    throw new Error("The game package was not accepted. Try again.");
  }
  if (
    typeof body.id !== "string" ||
    !isGamePackageId(body.id) ||
    typeof body.url !== "string" ||
    typeof body.packageUrl !== "string" ||
    typeof body.manifestUrl !== "string"
  ) {
    throw new Error("The game package upload returned no game address.");
  }
  const manifest = parseGameManifest(body.manifest);
  if (!manifest) throw new Error("The game package manifest is not valid.");
  return {
    id: body.id,
    url: body.url,
    packageUrl: body.packageUrl,
    manifestUrl: body.manifestUrl,
    manifest,
  };
}
