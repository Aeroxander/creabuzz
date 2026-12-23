/** The platform's Ed25519 match-ticket public key (raw 32 bytes, base64url). */

const BASE64URL = /^[A-Za-z0-9_-]+$/;

export function isMatchPublicKey(value: unknown): value is string {
  if (typeof value !== "string" || !BASE64URL.test(value)) return false;
  try {
    return Buffer.from(value, "base64url").length === 32;
  } catch {
    return false;
  }
}

export interface ResolveKeyOptions {
  envKey?: string;
  roomsUrl?: string;
  fetchImpl?: typeof fetch;
  attempts?: number;
  /** Injectable delay for tests; milliseconds. */
  sleep?: (ms: number) => Promise<void>;
}

/** Env key first; otherwise `GET ${roomsUrl}/game-keys` at startup, with a small bounded retry. */
export async function resolveMatchPublicKey(
  options: ResolveKeyOptions,
): Promise<string> {
  if (options.envKey !== undefined && options.envKey !== "") {
    if (!isMatchPublicKey(options.envKey)) {
      throw new Error(
        "BUZZ_GAME_MATCH_PUBLIC_KEY must be a base64url 32-byte Ed25519 key",
      );
    }
    return options.envKey;
  }
  if (!options.roomsUrl) {
    throw new Error(
      "BUZZ_GAME_MATCH_PUBLIC_KEY or BUZZ_GAME_ROOMS_URL is required to verify match tickets",
    );
  }
  const fetchImpl = options.fetchImpl ?? fetch;
  const attempts = Math.max(1, options.attempts ?? 5);
  const sleep =
    options.sleep ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const response = await fetchImpl(`${options.roomsUrl}/game-keys`, {
        signal: AbortSignal.timeout(5_000),
      });
      if (!response.ok)
        throw new Error(`game-keys returned ${response.status}`);
      const body: unknown = await response.json();
      const publicKey =
        body && typeof body === "object" && !Array.isArray(body)
          ? (body as { publicKey?: unknown }).publicKey
          : undefined;
      if (!isMatchPublicKey(publicKey))
        throw new Error("game-keys returned no usable publicKey");
      return publicKey;
    } catch (error) {
      lastError = error;
      if (attempt + 1 < attempts)
        await sleep(Math.min(2_000, 200 * 2 ** attempt));
    }
  }
  throw new Error(
    `could not get the match public key from ${options.roomsUrl}/game-keys: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
  );
}
