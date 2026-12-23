import assert from "node:assert/strict";
import test from "node:test";
import {
  containerName,
  dockerRunArgs,
  IsolationError,
  IsolationSupervisor,
  isolationConfigFromEnv,
  isolationStartupError,
  type ContainerRuntime,
  type ContainerState,
  type IsolationConfig,
} from "../src/isolation.ts";

const PACKAGE_ID = "a".repeat(64);
const PACKAGE_ROOT = "/var/lib/buzz/packages";

function dockerConfig(
  overrides: Partial<IsolationConfig> = {},
): IsolationConfig {
  return {
    mode: "docker",
    image: "ghcr.io/creaton/play-package-runner:1",
    network: "none",
    memoryMb: 256,
    cpus: 1,
    pidsLimit: 128,
    maxContainers: 2,
    startTimeoutMs: 100,
    idleMs: 300_000,
    ...overrides,
  };
}

class FakeRuntime implements ContainerRuntime {
  starts: string[][] = [];
  stops: string[] = [];
  state = new Map<string, ContainerState>();
  failStart = false;
  hanging = false;

  async start(args: string[]): Promise<void> {
    this.starts.push(args);
    if (this.hanging) return new Promise<void>(() => {});
    if (this.failStart) throw new Error("daemon unavailable");
    const name = args[args.indexOf("--name") + 1] ?? "";
    this.state.set(name, "running");
  }
  async inspect(name: string): Promise<ContainerState> {
    return this.state.get(name) ?? "missing";
  }
  async stop(name: string): Promise<void> {
    this.stops.push(name);
    this.state.set(name, "stopped");
  }
}

test("docker isolation is explicit; process is refused; limits are bounded", () => {
  assert.equal(isolationConfigFromEnv({}).mode, "off");
  assert.throws(
    () => isolationConfigFromEnv({ BUZZ_GAME_HOST_ISOLATE: "process" }),
    /security boundary/,
  );
  assert.throws(
    () => isolationConfigFromEnv({ BUZZ_GAME_HOST_ISOLATE: "docker" }),
    /IMAGE/,
  );
  assert.throws(
    () =>
      isolationConfigFromEnv({
        BUZZ_GAME_HOST_ISOLATE: "docker",
        BUZZ_GAME_HOST_ISOLATE_IMAGE: "img",
        BUZZ_GAME_HOST_ISOLATE_CPUS: "0",
      }),
    /CPUS/,
  );
  const config = isolationConfigFromEnv({
    BUZZ_GAME_HOST_ISOLATE: "docker",
    BUZZ_GAME_HOST_ISOLATE_IMAGE: "img:1",
    BUZZ_GAME_HOST_ISOLATE_MEMORY_MB: "512",
    BUZZ_GAME_HOST_ISOLATE_MAX: "4",
  });
  assert.equal(config.mode, "docker");
  assert.equal(config.memoryMb, 512);
  assert.equal(config.maxContainers, 4);
  assert.equal(config.network, "none");
});

test("docker mode refuses to start until container execution is wired; off stays allowed", () => {
  assert.equal(isolationStartupError(isolationConfigFromEnv({})), null);
  assert.match(
    isolationStartupError(
      isolationConfigFromEnv({
        BUZZ_GAME_HOST_ISOLATE: "docker",
        BUZZ_GAME_HOST_ISOLATE_IMAGE: "img:1",
      }),
    ) ?? "",
    /not wired into the live host/,
  );
});

test("the Docker invocation contains the containment baseline and no host environment", () => {
  const args = dockerRunArgs(dockerConfig(), {
    name: containerName("host-a", PACKAGE_ID),
    packageDir: `${PACKAGE_ROOT}/${PACKAGE_ID}`,
    publicEnv: {
      BUZZ_GAME_MATCH_PUBLIC_KEY: "public-key",
      BUZZ_GAME_ROOM_PORT: "3111",
    },
  });
  const joined = args.join(" ");
  for (const flag of [
    "--read-only",
    "--cap-drop ALL",
    "--security-opt no-new-privileges",
    "--pids-limit 128",
    "--memory 256m",
    "--cpus 1",
    "--network none",
    "--tmpfs /tmp:rw,noexec,nosuid,size=64m",
    "--user 65532:65532",
    "--stop-timeout 5",
    "--log-driver json-file",
    "--mount type=bind,source=/var/lib/buzz/packages/" +
      PACKAGE_ID +
      ",target=/package,readonly",
  ]) {
    assert.ok(joined.includes(flag), `missing ${flag}`);
  }
  assert.ok(!joined.includes("docker.sock"));
  assert.ok(!args.includes("--privileged"));
  assert.ok(!joined.includes("BUZZ_GAME_HOST_TOKEN"));
  assert.ok(!joined.includes("BUZZ_GAME_HOST_NOSTR_KEY"));
  assert.deepEqual(
    args.slice(args.indexOf("--env"), args.indexOf("--env") + 4),
    [
      "--env",
      "BUZZ_GAME_MATCH_PUBLIC_KEY=public-key",
      "--env",
      "BUZZ_GAME_ROOM_PORT=3111",
    ],
  );
  assert.equal(args.at(-3), "ghcr.io/creaton/play-package-runner:1");
  assert.deepEqual(args.slice(-2), ["node", "/package/server/index.js"]);
  assert.throws(
    () =>
      dockerRunArgs(dockerConfig(), {
        name: "x",
        packageDir: "/p",
        publicEnv: { BUZZ_GAME_HOST_TOKEN: "secret" },
      }),
    /allowlist/,
  );
  assert.throws(
    () => dockerRunArgs(dockerConfig(), { name: "x", packageDir: "relative" }),
    /absolute/,
  );
});

test("the supervisor dedupes a package and enforces the container cap", async () => {
  const runtime = new FakeRuntime();
  const supervisor = new IsolationSupervisor(
    dockerConfig(),
    runtime,
    PACKAGE_ROOT,
    "host-a",
  );
  const first = await supervisor.ensure(PACKAGE_ID);
  assert.equal((await supervisor.ensure(PACKAGE_ID)).name, first.name);
  assert.equal(runtime.starts.length, 1);
  assert.equal(runtime.starts[0].includes("--network"), true);
  const second = await supervisor.ensure("b".repeat(64));
  assert.notEqual(second.name, first.name);
  await assert.rejects(
    supervisor.ensure("c".repeat(64)),
    (error) => error instanceof IsolationError && error.code === "capacity",
  );
  await supervisor.stop(PACKAGE_ID);
  assert.deepEqual(runtime.stops, [first.name]);
  const third = await supervisor.ensure("d".repeat(64));
  assert.ok(third.name);
});

test("a failed or timed-out start leaves no half-started container", async () => {
  const failedRuntime = new FakeRuntime();
  failedRuntime.failStart = true;
  const failed = new IsolationSupervisor(
    dockerConfig(),
    failedRuntime,
    PACKAGE_ROOT,
    "host-a",
  );
  await assert.rejects(
    failed.ensure(PACKAGE_ID),
    (error) => error instanceof IsolationError && error.code === "start_failed",
  );
  assert.deepEqual(failed.names(), []);
  assert.equal(
    failedRuntime.stops.length,
    1,
    "cleans up the name after a failed start",
  );

  const hanging = new FakeRuntime();
  hanging.hanging = true;
  const timedOut = new IsolationSupervisor(
    dockerConfig({ startTimeoutMs: 20 }),
    hanging,
    PACKAGE_ROOT,
    "host-a",
  );
  await assert.rejects(timedOut.ensure(PACKAGE_ID), /did not start in time/);
  assert.deepEqual(timedOut.names(), []);
});

test("a stopped container is restarted, and stopAll clears everything", async () => {
  const runtime = new FakeRuntime();
  const supervisor = new IsolationSupervisor(
    dockerConfig(),
    runtime,
    PACKAGE_ROOT,
    "host-a",
  );
  const first = await supervisor.ensure(PACKAGE_ID);
  runtime.state.set(first.name, "stopped");
  await supervisor.ensure(PACKAGE_ID);
  assert.equal(runtime.starts.length, 2);
  await supervisor.stopAll();
  assert.deepEqual(supervisor.names(), []);
});

test("idle containers are stopped after idleMs unless touched", async () => {
  const runtime = new FakeRuntime();
  let now = 10_000;
  const supervisor = new IsolationSupervisor(
    dockerConfig({ idleMs: 1_000 }),
    runtime,
    PACKAGE_ROOT,
    "host-a",
    {},
    () => now,
  );
  const first = await supervisor.ensure(PACKAGE_ID);
  now = 10_500;
  assert.equal(supervisor.touch(PACKAGE_ID), true);
  assert.deepEqual(await supervisor.sweepIdle(11_200), []);
  assert.deepEqual(supervisor.names(), [first.name]);
  now = 11_501;
  assert.deepEqual(await supervisor.sweepIdle(), [PACKAGE_ID]);
  assert.deepEqual(supervisor.names(), []);
  assert.deepEqual(runtime.stops, [first.name]);
  assert.equal(supervisor.touch(PACKAGE_ID), false);
});
