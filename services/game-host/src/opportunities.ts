/**
 * Demand-driven hosting: an opt-in host asks game-rooms which packages players are trying to play, loads the top few
 * and advertises them on its next heartbeat.
 *
 * This is not the default. Loading a package runs that creator's server code in this host's process, so an operator
 * turns it on deliberately (`BUZZ_GAME_HOST_AUTO=1`) and should use a sandbox/isolated machine. The watcher never
 * reads or stores the package itself; `PackageStore.ensureLoaded` does the digest/zip/manifest checks.
 */
/** What the watcher needs from a host package store; `PackageStore` satisfies it. */
export interface DemandHostStore {
  allow(packageId: string): boolean;
  ensureLoaded(packageId: string): Promise<unknown>;
  availablePackages(): string[];
}

interface Opportunity {
  packageId: string;
  wanted: number;
  onlineHosts: number;
}

export interface HostDemandWatcherOptions {
  roomsUrl: string;
  store: DemandHostStore;
  /** Most packages to pick up in one poll. Default 3. */
  limit?: number;
  /** How often to poll. Default 15 seconds. */
  intervalMs?: number;
  /** A package whose load failed is not retried for this long. Default 5 minutes. */
  retryAfterMs?: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
  onLoaded?: (packageId: string) => void;
  onError?: (message: string, error?: unknown) => void;
}

export class HostDemandWatcher {
  private readonly roomsUrl: string;
  private readonly store: HostDemandWatcherOptions["store"];
  private readonly limit: number;
  private readonly intervalMs: number;
  private readonly retryAfterMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly onLoaded: (packageId: string) => void;
  private readonly onError: (message: string, error?: unknown) => void;
  private readonly failedAt = new Map<string, number>();
  private timer?: NodeJS.Timeout;
  private running = false;
  private generation = 0;

  constructor(options: HostDemandWatcherOptions) {
    this.roomsUrl = options.roomsUrl.replace(/\/+$/, "");
    this.store = options.store;
    this.limit = Math.min(20, Math.max(1, options.limit ?? 3));
    this.intervalMs = Math.max(2_000, options.intervalMs ?? 15_000);
    this.retryAfterMs = Math.max(1_000, options.retryAfterMs ?? 5 * 60_000);
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.now = options.now ?? Date.now;
    this.onLoaded = options.onLoaded ?? (() => {});
    this.onError = options.onError ?? (() => {});
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    const generation = ++this.generation;
    void this.poll();
    this.timer = setInterval(() => {
      if (this.running && this.generation === generation) void this.poll();
    }, this.intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    this.running = false;
    this.generation += 1;
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  /**
   * One poll. Returns the ids actually loaded. Network/parse failures are reported and leave the host as it was; a
   * failed package is skipped for `retryAfterMs` and the next candidate is tried.
   */
  async poll(): Promise<string[]> {
    let opportunities: Opportunity[];
    try {
      const response = await this.fetchImpl(
        `${this.roomsUrl}/hosting/opportunities`,
        { signal: AbortSignal.timeout(5_000) },
      );
      if (!response.ok) {
        this.onError(
          `game-host: hosting opportunities were refused (${response.status})`,
        );
        return [];
      }
      const body: unknown = await response.json();
      const rows =
        body && typeof body === "object"
          ? (body as { opportunities?: unknown }).opportunities
          : null;
      if (!Array.isArray(rows)) {
        this.onError("game-host: hosting opportunities were not a list");
        return [];
      }
      opportunities = rows
        .filter(
          (row): row is Opportunity =>
            !!row &&
            typeof row === "object" &&
            typeof (row as Opportunity).packageId === "string" &&
            typeof (row as Opportunity).wanted === "number" &&
            (row as Opportunity).wanted > 0,
        )
        .map((row) => ({
          packageId: row.packageId,
          wanted: row.wanted,
          onlineHosts:
            typeof row.onlineHosts === "number" ? row.onlineHosts : 0,
        }));
    } catch (error) {
      this.onError("game-host: hosting opportunities could not be read", error);
      return [];
    }

    // Demand with no online host first, then the most wanted; packages already loaded are never reloaded.
    const loaded = new Set(this.store.availablePackages());
    const now = this.now();
    const candidates = opportunities
      .filter((row) => !loaded.has(row.packageId))
      .filter((row) => {
        const failed = this.failedAt.get(row.packageId);
        return failed === undefined || now - failed >= this.retryAfterMs;
      })
      .sort(
        (a, b) =>
          Number(a.onlineHosts > 0) - Number(b.onlineHosts > 0) ||
          b.wanted - a.wanted ||
          a.packageId.localeCompare(b.packageId),
      );
    const picked: string[] = [];
    const loadedNow: string[] = [];
    for (const row of candidates) {
      if (picked.length >= this.limit) break;
      if (!this.store.allow(row.packageId)) continue;
      picked.push(row.packageId);
    }
    for (const packageId of picked) {
      try {
        await this.store.ensureLoaded(packageId);
        this.failedAt.delete(packageId);
        loadedNow.push(packageId);
        this.onLoaded(packageId);
      } catch (error) {
        this.failedAt.set(packageId, this.now());
        this.onError(
          `game-host: could not load demanded package ${packageId.slice(0, 12)}…`,
          error,
        );
      }
    }
    return loadedNow;
  }
}
