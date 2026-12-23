/**
 * B1 isolation spike: the containment contract for community package containers.
 *
 * This is not wired into the live host yet. It fixes the Docker invocation the supervisor will use and enforces the
 * capacity/ready rules with an injectable runtime, so the security contract can be tested without a Docker daemon.
 * A package container gets: no host environment or token, no network by default, a read-only root, an unprivileged UID,
 * dropped capabilities, bounded memory/CPU/PIDs/logs and only its own package directory mounted read-only.
 *
 * Open registration may only use this mode; `off` remains for explicitly trusted/first-party hosts. A child process is
 * not a security boundary and is rejected.
 */
import { spawn } from "node:child_process";
import { isAbsolute, join } from "node:path";

export type IsolationMode = "off" | "docker";

export interface IsolationConfig {
  mode: IsolationMode;
  /** Required in docker mode. */
  image: string;
  /** Docker network; `none` is the default and gives the container no interface. */
  network: string;
  memoryMb: number;
  cpus: number;
  pidsLimit: number;
  maxContainers: number;
  startTimeoutMs: number;
  idleMs: number;
}

export interface DockerRunSpec {
  name: string;
  /** Absolute host path to the package's extracted directory; mounted read-only at /package. */
  packageDir: string;
  /** Public values allowed into the container (the match public key / room port). Never host tokens or keys. */
  publicEnv?: Record<string, string>;
  /** Container command after the image; defaults to the package's server entry. */
  command?: string[];
}

const ALLOWED_CONTAINER_ENV = new Set([
  "BUZZ_GAME_MATCH_PUBLIC_KEY",
  "BUZZ_GAME_ROOM_PORT",
]);
const NAME_SAFE = /[^A-Za-z0-9_.-]/g;

function integerIn(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number,
  name: string,
): number {
  const value = raw === undefined || raw.trim() === "" ? fallback : Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be a whole number between ${min} and ${max}`);
  }
  return value;
}

/** Read the isolation mode and limits from `BUZZ_GAME_HOST_ISOLATE*`. `process` is explicitly rejected. */
export function isolationConfigFromEnv(
  env: NodeJS.ProcessEnv,
): IsolationConfig {
  const rawMode = (env.BUZZ_GAME_HOST_ISOLATE ?? "off").trim();
  if (rawMode === "off") {
    return {
      mode: "off",
      image: "",
      network: "none",
      memoryMb: 256,
      cpus: 1,
      pidsLimit: 128,
      maxContainers: 8,
      startTimeoutMs: 15_000,
      idleMs: 300_000,
    };
  }
  if (rawMode === "process") {
    throw new Error(
      "BUZZ_GAME_HOST_ISOLATE=process is not supported for untrusted packages: a child process is not a security boundary; use docker",
    );
  }
  if (rawMode !== "docker") {
    throw new Error("BUZZ_GAME_HOST_ISOLATE must be off or docker");
  }
  const image = (env.BUZZ_GAME_HOST_ISOLATE_IMAGE ?? "").trim();
  if (!image || /\s/.test(image)) {
    throw new Error(
      "BUZZ_GAME_HOST_ISOLATE_IMAGE is required in docker isolation mode",
    );
  }
  const network =
    (env.BUZZ_GAME_HOST_ISOLATE_NETWORK ?? "none").trim() || "none";
  if (!/^[A-Za-z0-9_.-]+$/.test(network))
    throw new Error(
      "BUZZ_GAME_HOST_ISOLATE_NETWORK is not a Docker network name",
    );
  return {
    mode: "docker",
    image,
    network,
    memoryMb: integerIn(
      env.BUZZ_GAME_HOST_ISOLATE_MEMORY_MB,
      256,
      64,
      16_384,
      "BUZZ_GAME_HOST_ISOLATE_MEMORY_MB",
    ),
    cpus: integerIn(
      env.BUZZ_GAME_HOST_ISOLATE_CPUS,
      1,
      1,
      32,
      "BUZZ_GAME_HOST_ISOLATE_CPUS",
    ),
    pidsLimit: integerIn(
      env.BUZZ_GAME_HOST_ISOLATE_PIDS,
      128,
      16,
      4_096,
      "BUZZ_GAME_HOST_ISOLATE_PIDS",
    ),
    maxContainers: integerIn(
      env.BUZZ_GAME_HOST_ISOLATE_MAX,
      8,
      1,
      64,
      "BUZZ_GAME_HOST_ISOLATE_MAX",
    ),
    startTimeoutMs: integerIn(
      env.BUZZ_GAME_HOST_ISOLATE_START_MS,
      15_000,
      500,
      120_000,
      "BUZZ_GAME_HOST_ISOLATE_START_MS",
    ),
    idleMs: integerIn(
      env.BUZZ_GAME_HOST_ISOLATE_IDLE_MS,
      300_000,
      1_000,
      86_400_000,
      "BUZZ_GAME_HOST_ISOLATE_IDLE_MS",
    ),
  };
}

/**
 * The live host still imports packages in-process. Until the container worker + edge proxy are wired, starting with
 * `BUZZ_GAME_HOST_ISOLATE=docker` must fail closed instead of registering a `docker` claim while running package code in
 * the host process. `off` stays allowed for explicitly trusted hosts.
 */
export function isolationStartupError(config: IsolationConfig): string | null {
  if (config.mode === "off") return null;
  return "BUZZ_GAME_HOST_ISOLATE=docker is not wired into the live host yet; refusing to start rather than run package code in-process (use off only for explicitly trusted hosts)";
}

export function containerName(hostId: string, packageId: string): string {
  const safeHost = hostId.replace(NAME_SAFE, "_").slice(0, 32) || "host";
  return `buzz-game-${safeHost}-${packageId.slice(0, 24)}`;
}

/**
 * The exact `docker run` argument vector for one package container. The tests pin the containment flags and that no
 * host environment is inherited: only the allowlisted public values are passed with `--env`.
 */
export function dockerRunArgs(
  config: IsolationConfig,
  spec: DockerRunSpec,
): string[] {
  if (config.mode !== "docker")
    throw new Error("Docker arguments require docker isolation mode");
  if (
    !isAbsolute(spec.packageDir) ||
    spec.packageDir.includes(",") ||
    /[\r\n]/.test(spec.packageDir)
  ) {
    throw new Error(
      "The package directory must be an absolute path without commas or newlines",
    );
  }
  const publicEnv = spec.publicEnv ?? {};
  for (const key of Object.keys(publicEnv)) {
    if (!ALLOWED_CONTAINER_ENV.has(key)) {
      throw new Error(
        `Environment value ${key} is not on the container allowlist`,
      );
    }
    if (/[\r\n]/.test(publicEnv[key] ?? ""))
      throw new Error(`Environment value ${key} contains a newline`);
  }
  const envArgs = Object.entries(publicEnv).flatMap(([key, value]) => [
    "--env",
    `${key}=${value}`,
  ]);
  const command = spec.command ?? ["node", "/package/server/index.js"];
  return [
    "run",
    "--detach",
    "--rm",
    "--name",
    spec.name,
    "--network",
    config.network,
    "--read-only",
    "--tmpfs",
    "/tmp:rw,noexec,nosuid,size=64m",
    "--user",
    "65532:65532",
    "--cap-drop",
    "ALL",
    "--security-opt",
    "no-new-privileges",
    "--memory",
    `${config.memoryMb}m`,
    "--cpus",
    String(config.cpus),
    "--pids-limit",
    String(config.pidsLimit),
    "--log-driver",
    "json-file",
    "--log-opt",
    "max-size=1m",
    "--log-opt",
    "max-file=2",
    "--stop-timeout",
    "5",
    "--mount",
    `type=bind,source=${spec.packageDir},target=/package,readonly`,
    ...envArgs,
    config.image,
    ...command,
  ];
}

export type ContainerState = "running" | "stopped" | "missing";

/** Injectable runtime: the Docker CLI in production, a fake in tests. */
export interface ContainerRuntime {
  start(args: string[]): Promise<void>;
  inspect(name: string): Promise<ContainerState>;
  stop(name: string): Promise<void>;
}

export class DockerRuntime implements ContainerRuntime {
  constructor(
    private readonly docker = "docker",
    private readonly timeoutMs = 15_000,
  ) {}

  private run(
    args: string[],
  ): Promise<{ code: number | null; stdout: string; stderr: string }> {
    return new Promise((resolve, reject) => {
      const child = spawn(this.docker, args, {
        stdio: ["ignore", "pipe", "pipe"],
      });
      let stdout = "";
      let stderr = "";
      let bytes = 0;
      const collect = (chunk: Buffer, toStderr: boolean): void => {
        bytes += chunk.length;
        if (bytes > 65_536) return;
        if (toStderr) stderr += chunk.toString("utf8");
        else stdout += chunk.toString("utf8");
      };
      child.stdout.on("data", (chunk: Buffer) => collect(chunk, false));
      child.stderr.on("data", (chunk: Buffer) => collect(chunk, true));
      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        reject(new Error(`docker ${args[0] ?? ""} timed out`));
      }, this.timeoutMs);
      child.once("error", (error) => {
        clearTimeout(timer);
        reject(error);
      });
      child.once("close", (code) => {
        clearTimeout(timer);
        resolve({ code, stdout, stderr });
      });
    });
  }

  async start(args: string[]): Promise<void> {
    const result = await this.run(args);
    if (result.code !== 0)
      throw new Error(
        `docker run failed: ${result.stderr.trim().slice(0, 300)}`,
      );
  }

  async inspect(name: string): Promise<ContainerState> {
    const result = await this.run([
      "inspect",
      "--format",
      "{{.State.Running}}",
      name,
    ]);
    if (result.code !== 0) return "missing";
    return result.stdout.trim() === "true" ? "running" : "stopped";
  }

  async stop(name: string): Promise<void> {
    const result = await this.run(["stop", name]);
    if (result.code !== 0 && result.stderr.includes("No such container"))
      return;
    if (result.code !== 0)
      throw new Error(
        `docker stop failed: ${result.stderr.trim().slice(0, 300)}`,
      );
  }
}

export class IsolationError extends Error {
  constructor(
    readonly code: "invalid" | "capacity" | "start_failed",
    message: string,
  ) {
    super(message);
    this.name = "IsolationError";
  }
}

interface RunningContainer {
  name: string;
  startedAt: number;
  lastUsedAt: number;
}

/**
 * Minimal supervisor for one host's per-package containers. It enforces the container cap, deduplicates starts, and
 * treats a failed start as a refused room (no half-started entry remains). It is a spike: routing/tickets and idle
 * reaping are not wired here yet.
 */
export class IsolationSupervisor {
  private readonly containers = new Map<string, RunningContainer>();

  constructor(
    private readonly config: IsolationConfig,
    private readonly runtime: ContainerRuntime,
    private readonly packageRoot: string,
    private readonly hostId: string,
    private readonly publicEnv: Record<string, string> = {},
    private readonly now: () => number = Date.now,
  ) {
    if (config.mode !== "docker")
      throw new IsolationError(
        "invalid",
        "The supervisor needs docker isolation mode",
      );
    if (!isAbsolute(packageRoot))
      throw new IsolationError(
        "invalid",
        "The package root must be an absolute path",
      );
  }

  /** Start (or reuse) the container for a package. At most `maxContainers` run; a failed start leaves no entry. */
  async ensure(packageId: string): Promise<{ name: string }> {
    if (!/^[0-9a-f]{64}$/.test(packageId))
      throw new IsolationError("invalid", "packageId is not a 64-hex digest");
    const existing = this.containers.get(packageId);
    if (existing) {
      if ((await this.runtime.inspect(existing.name)) === "running") {
        existing.lastUsedAt = this.now();
        return { name: existing.name };
      }
      this.containers.delete(packageId);
    }
    if (this.containers.size >= this.config.maxContainers) {
      throw new IsolationError(
        "capacity",
        "The isolation container cap has been reached",
      );
    }
    const name = containerName(this.hostId, packageId);
    const args = dockerRunArgs(this.config, {
      name,
      packageDir: join(this.packageRoot, packageId),
      publicEnv: this.publicEnv,
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        this.runtime.start(args),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () =>
              reject(
                new IsolationError(
                  "start_failed",
                  "The package container did not start in time",
                ),
              ),
            this.config.startTimeoutMs,
          );
        }),
      ]);
    } catch (error) {
      await this.runtime.stop(name).catch(() => {});
      throw error instanceof IsolationError
        ? error
        : new IsolationError(
            "start_failed",
            error instanceof Error
              ? error.message
              : "The package container failed to start",
          );
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
    this.containers.set(packageId, {
      name,
      startedAt: this.now(),
      lastUsedAt: this.now(),
    });
    return { name };
  }

  /** Record that a routed connection or room still uses this container; prevents idle reaping. */
  touch(packageId: string): boolean {
    const entry = this.containers.get(packageId);
    if (!entry) return false;
    entry.lastUsedAt = this.now();
    return true;
  }

  /** Stop containers that have had no use for `idleMs`; returns their package ids. */
  async sweepIdle(now = this.now()): Promise<string[]> {
    const idle: string[] = [];
    for (const [packageId, entry] of this.containers) {
      if (now - entry.lastUsedAt >= this.config.idleMs) idle.push(packageId);
    }
    for (const packageId of idle) {
      const entry = this.containers.get(packageId);
      if (!entry) continue;
      this.containers.delete(packageId);
      await this.runtime.stop(entry.name).catch(() => {});
    }
    return idle;
  }

  async stop(packageId: string): Promise<void> {
    const entry = this.containers.get(packageId);
    if (!entry) return;
    this.containers.delete(packageId);
    await this.runtime.stop(entry.name);
  }

  async stopAll(): Promise<void> {
    const entries = [...this.containers.entries()];
    this.containers.clear();
    await Promise.all(
      entries.map(([, entry]) => this.runtime.stop(entry.name).catch(() => {})),
    );
  }

  names(): string[] {
    return [...this.containers.values()].map((entry) => entry.name);
  }
}
