/**
 * Register this host with the Play matchmaker and keep its heartbeat fresh.
 *
 * The matchmaker lives in `game-rooms`: `POST /hosts/register` announces host id, name, region, public URL, packages
 * and capacity; `POST /hosts/heartbeat` every 10 seconds keeps the host eligible. Registration retries with bounded
 * backoff while the service is unreachable. On shutdown we simply stop heartbeating and the matchmaker expires us
 * (there is no unregister endpoint in the contract).
 */

export interface HostDirectoryPayload {
  id: string;
  name: string;
  region: string;
  url: string;
  packages: string[];
  capacity: number;
  /** Omitted means community; first-party hosts may serve official-only packages. */
  kind?: "first-party" | "community";
  /** EVM payout address for the host's share of attributed item sales. */
  payout?: string;
  /** Which execution boundary this host is running: `off` (trusted) or `docker` (open registration). */
  isolation?: "off" | "docker";
}

export interface HostDirectoryOptions {
  roomsUrl: string;
  host: HostDirectoryPayload | (() => HostDirectoryPayload);
  /** Sent as `Authorization: Bearer <token>` when set; omitted entirely otherwise. */
  hostToken?: string;
  heartbeatIntervalMs?: number;
  retryBaseMs?: number;
  retryMaxMs?: number;
  fetchImpl?: typeof fetch;
  onError?: (message: string, error?: unknown) => void;
}

export class HostDirectory {
  private readonly roomsUrl: string;
  private readonly host: () => HostDirectoryPayload;
  private readonly hostToken?: string;
  private readonly heartbeatIntervalMs: number;
  private readonly retryBaseMs: number;
  private readonly retryMaxMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly onError: (message: string, error?: unknown) => void;
  private running = false;
  private registered = false;
  private timer?: NodeJS.Timeout;
  private attempts = 0;
  private generation = 0;

  constructor(options: HostDirectoryOptions) {
    this.roomsUrl = options.roomsUrl.replace(/\/+$/, "");
    this.host =
      typeof options.host === "function"
        ? options.host
        : () => options.host as HostDirectoryPayload;
    this.hostToken = options.hostToken;
    this.heartbeatIntervalMs = Math.max(
      5,
      options.heartbeatIntervalMs ?? 10_000,
    );
    this.retryBaseMs = Math.max(1, options.retryBaseMs ?? 500);
    this.retryMaxMs = Math.max(this.retryBaseMs, options.retryMaxMs ?? 10_000);
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.onError = options.onError ?? (() => {});
  }

  get isRegistered(): boolean {
    return this.registered;
  }

  /** Begin registering and heartbeating. Safe to call once; a stopped directory cannot be restarted. */
  start(): void {
    if (this.running) return;
    this.running = true;
    this.registered = false;
    this.attempts = 0;
    const generation = ++this.generation;
    void this.tick(generation);
  }

  stop(): void {
    this.running = false;
    this.registered = false;
    this.generation += 1;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
  }

  /** One registration attempt. Exposed for tests and for a startup caller that wants to wait for the first try. */
  async registerOnce(): Promise<boolean> {
    return this.post("/hosts/register", this.host(), "register");
  }

  async heartbeatOnce(): Promise<boolean> {
    const host = this.host();
    return this.post(
      "/hosts/heartbeat",
      {
        id: host.id,
        packages: host.packages,
        capacity: host.capacity,
        ...(host.payout ? { payout: host.payout } : {}),
        ...(host.isolation ? { isolation: host.isolation } : {}),
      },
      "heartbeat",
    );
  }

  private async post(
    path: string,
    body: unknown,
    what: string,
  ): Promise<boolean> {
    try {
      const response = await this.fetchImpl(`${this.roomsUrl}${path}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(this.hostToken
            ? { Authorization: `Bearer ${this.hostToken}` }
            : {}),
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(5_000),
      });
      if (!response.ok) {
        this.onError(`game-host: ${what} was refused (${response.status})`);
        return false;
      }
      return true;
    } catch (error) {
      this.onError(`game-host: ${what} failed`, error);
      return false;
    }
  }

  private async tick(generation: number): Promise<void> {
    if (!this.running || generation !== this.generation) return;
    let ok = false;
    if (!this.registered) {
      ok = await this.registerOnce();
      if (ok) {
        this.registered = true;
        this.attempts = 0;
      }
    } else {
      ok = await this.heartbeatOnce();
      if (!ok) {
        this.registered = false;
        this.attempts = 0;
      }
    }
    if (!this.running || generation !== this.generation) return;
    let delay: number;
    if (ok) {
      delay = this.heartbeatIntervalMs;
    } else {
      delay = Math.min(
        this.retryMaxMs,
        this.retryBaseMs * 2 ** Math.min(this.attempts, 8),
      );
      this.attempts += 1;
    }
    this.timer = setTimeout(() => void this.tick(generation), delay);
    this.timer.unref?.();
  }
}
