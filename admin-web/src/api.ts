const PREFIX = "/api/admin/v1";

export class ApiFailure extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

/// A request could not be signed (no extension, a passkey that is locked, a
/// refused prompt). Kept apart from `ApiFailure` so a host page can offer the
/// way out (an unlock press) instead of a bare error.
export class SigningFailure extends Error {
  constructor(
    message: string,
    public cause?: unknown,
  ) {
    super(message);
    this.name = "SigningFailure";
  }
}

/// How the dashboard reaches the admin API and signs for it.
///
/// The defaults are the standalone page's: the API on the page's own origin,
/// every request signed by a NIP-07 extension (`window.nostr`). A host page
/// that mounts the dashboard (`embed.tsx`) swaps both through
/// `configureAdminApi`.
export interface AdminApiConfig {
  /// Origin of the admin API (`scheme://host[:port]`). Empty means the page's
  /// own origin, reached by relative URLs.
  origin: string;
  /// Returns the full `Authorization` header value for one request. `body` is
  /// the exact bytes the request sends, when it has any; the signed event must
  /// carry their SHA-256 in a `payload` tag. The `u` tag must be `url`.
  sign: (url: string, method: string, body?: Uint8Array) => Promise<string>;
  /// Called when a request could not be signed, before the call fails with
  /// `SigningFailure`. Lets the host show its own sign-in recovery.
  onSignInNeeded?: (failure: SigningFailure) => void;
}

const STANDALONE: AdminApiConfig = { origin: "", sign: signNip98 };

let config: AdminApiConfig = STANDALONE;

/// Point the API layer at another origin and signer, or pass `null` to go back
/// to the standalone defaults. The embedded dashboard calls this on mount and
/// resets it on unmount.
export function configureAdminApi(next: AdminApiConfig | null): void {
  if (!next) {
    config = STANDALONE;
    return;
  }
  const origin = next.origin ? new URL(next.origin).origin : "";
  // `data:` and the like parse to the origin "null", which would turn every URL into a relative one.
  if (next.origin && !/^https?:\/\//.test(origin)) {
    throw new Error(`The admin API origin must be http or https: ${origin}`);
  }
  config = { ...next, origin };
}

/// The URL the admin API is called at, and the one that is signed. Empty
/// origin: this page's own origin. The signed `u` tag must be the exact URL
/// the server verifies against, so an embedded page signs the ADMIN origin,
/// never `location`.
function adminUrl(cfg: AdminApiConfig, path: string): string {
  const origin = cfg.origin || `${location.protocol}//${location.host}`;
  return `${origin}${PREFIX}${path}`;
}

/// What `fetch` is given: relative on the page's own origin (as always), the
/// full URL on another.
function fetchUrl(cfg: AdminApiConfig, path: string): string {
  return cfg.origin ? adminUrl(cfg, path) : `${PREFIX}${path}`;
}

/// Cookies are never sent to another origin: the admin API is authenticated by
/// the signed request alone.
function credentialsFor(cfg: AdminApiConfig): RequestCredentials {
  return cfg.origin && cfg.origin !== location.origin ? "omit" : "same-origin";
}

/// The authentication mode the relay requires, discovered via the probe.
/// - `nip98`    — NIP-98 HTTP Auth; each request signed with a NIP-07 extension
/// - `disabled` — relay returned 200 with no auth; no credential needed
export type AuthMode = "nip98" | "disabled";

/// Sign a NIP-98 kind-27235 event for the given URL + method via window.nostr.
/// Throws if window.nostr is not available or signing fails.
///
/// A fresh random `nonce` tag is generated on every call. Without it, two
/// same-URL requests in the same second produce byte-identical events (the
/// signed fields are only `u`, `method`, and `created_at` at 1-second
/// resolution), so their event IDs collide — the relay's NIP-98 replay guard
/// rejects the second, and the 401 retry re-signs the same fields and can
/// never recover. The verifier ignores unknown tags, so the nonce is inert to
/// verification and serves only to make each signed event unique.
///
/// For body-bearing methods the caller passes `body`; a `payload` tag carrying
/// the hex SHA-256 of the exact bytes is added and signed. The relay's verifier
/// rejects a body-bearing request whose `payload` tag is absent or mismatched
/// (auth.rs), so the hash must be over the identical bytes the request sends.
async function signNip98(
  url: string,
  method: string,
  body?: Uint8Array,
): Promise<string> {
  const nostr = (window as Window & typeof globalThis & { nostr?: Nostr98 })
    .nostr;
  if (!nostr) throw new Error("No NIP-07 extension available");
  const nonce = crypto.getRandomValues(new Uint8Array(16));
  const nonceHex = toHex(nonce);
  const tags: string[][] = [
    ["u", url],
    ["method", method],
    ["nonce", nonceHex],
  ];
  if (body !== undefined) {
    tags.push(["payload", await sha256Hex(body)]);
  }
  const event = await nostr.signEvent({
    kind: 27235,
    created_at: Math.floor(Date.now() / 1000),
    tags,
    content: "",
  });
  return `Nostr ${btoa(JSON.stringify(event))}`;
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return toHex(new Uint8Array(digest));
}

// Minimal type for the NIP-07 window.nostr interface.
interface Nostr98 {
  signEvent(event: {
    kind: number;
    created_at: number;
    tags: string[][];
    content: string;
  }): Promise<Record<string, unknown>>;
}

/// Every admin API call goes through here. Attaches the correct credential
/// for the current auth mode:
/// - `nip98` mode: sign a kind-27235 event via NIP-07 for each request
/// - `disabled` mode: no credential
///
/// A 401 in nip98 mode re-signs once (handles key rotation / clock skew)
/// and retries the request exactly once; a second 401 surfaces the error —
/// no infinite loop.
async function send(
  path: string,
  accept: string,
  authMode: AuthMode,
  init?: { method?: string; body?: Uint8Array; contentType?: string },
): Promise<Response> {
  const cfg = config;
  const method = init?.method ?? "GET";
  const body = init?.body;
  const doRequest = async () => {
    const headers: Record<string, string> = { accept };
    if (init?.contentType) headers["content-type"] = init.contentType;
    const url = adminUrl(cfg, path);
    if (authMode === "nip98") {
      try {
        headers.authorization = await cfg.sign(url, method, body);
      } catch (reason) {
        const failure = new SigningFailure(
          reason instanceof Error && reason.message
            ? reason.message
            : "The request could not be signed.",
          reason,
        );
        cfg.onSignInNeeded?.(failure);
        throw failure;
      }
    }
    return fetch(fetchUrl(cfg, path), {
      method,
      credentials: credentialsFor(cfg),
      headers,
      body: body as BodyInit | undefined,
    });
  };

  let response = await doRequest();

  if (response.status === 401 && authMode === "nip98") {
    // Re-sign with a fresh event and retry exactly once (handles clock
    // skew or key rotation). A second 401 surfaces the error below.
    response = await doRequest();
  }

  if (response.status === 401) {
    throw new ApiFailure(401, "The admin credential was rejected.");
  }
  if (!response.ok) {
    const envelope = await response.json().catch(() => null);
    throw new ApiFailure(
      response.status,
      envelope?.error?.message ?? `Request failed (${response.status})`,
    );
  }
  return response;
}

export async function request<T>(path: string, authMode: AuthMode): Promise<T> {
  const response = await send(path, "application/json", authMode);
  return response.json() as Promise<T>;
}

/// Send a body-bearing mutation (PATCH/PUT/POST) and parse the JSON response.
/// The body is serialized once and signed over those exact bytes so the NIP-98
/// `payload` tag matches what the relay verifies.
export async function mutate<T>(
  path: string,
  method: string,
  body: unknown,
  authMode: AuthMode,
): Promise<T> {
  const bytes = new TextEncoder().encode(JSON.stringify(body));
  const response = await send(path, "application/json", authMode, {
    method,
    body: bytes,
    contentType: "application/json",
  });
  return response.json() as Promise<T>;
}

/// Probe whether the relay requires authentication.
/// Issues one unauthenticated request:
/// - 200 → `disabled` (no auth needed)
/// - anything else → `nip98` (the only authenticated mode; fail-secure)
export async function probeAuthMode(): Promise<AuthMode> {
  try {
    const cfg = config;
    const response = await fetch(fetchUrl(cfg, "/reports"), {
      credentials: credentialsFor(cfg),
      headers: { accept: "application/json" },
    });
    return response.status === 200 ? "disabled" : "nip98";
  } catch {
    // Network error — default to nip98 so a credential is required.
    return "nip98";
  }
}

/// Attachments cannot be fetched by `<img src>` or `<a href>` because those
/// carry no Authorization header. Callers render the object URL and must
/// revoke it when it is replaced or unmounted.
///
/// Returns the server-verified `type` alongside the URL. The relay sniffs the
/// stored bytes and only labels verified passive raster images as `image/*`;
/// everything else is `application/octet-stream`. Callers must decide inline
/// rendering from this type, never from the untrusted reporter-supplied MIME.
export async function requestObjectUrl(
  path: string,
  authMode: AuthMode,
): Promise<{ url: string; type: string }> {
  const response = await send(path, "*/*", authMode);
  const blob = await response.blob();
  return { url: URL.createObjectURL(blob), type: blob.type };
}
