# ADR: B1 — isolated execution for community game hosts

Status: proposed (spike/design). This is the B1 design required before B2 opens community host registration.
Date: 2026-12-23. Related: `PLANS/PLAY_PERMISSIONLESS_UGC_PLAN.md` §B1.

## Context

A Play package's `server` entry is arbitrary creator code. Today `services/game-host` imports it into the host
process (`PackageStore.ensureLoaded` → `wrapRoomClass` → Colyseus), so a package can read the host's environment
(including `BUZZ_GAME_HOST_TOKEN`), its filesystem, its network and other packages. Host registration is therefore
allowlist-gated. B2 can only open registration after untrusted code runs behind a real isolation boundary.

The existing `wrapRoomClass` ticket gate, capacity cap and first-join hold are trusted platform code, but they are only
effective if the game's code does not share a process with them. Moving just the wrapper does not make untrusted code
safe.

## Decision

**Open registration requires `docker` isolation; only explicitly trusted hosts may run `off`.**

- `BUZZ_GAME_HOST_ISOLATE=off` — today's in-process behavior, allowed only for trusted/first-party hosts.
- `BUZZ_GAME_HOST_ISOLATE=docker` — the supported mode for community/open registration.
- `process` is **not** an open-registration mode. A child process shares the host's filesystem, network and usually
  its environment; it is not a security boundary. We will not ship a `process` mode as if it were one.

**Isolation unit for v1: one container per package instance**, not per match.

- A package container runs the package's server entry and a **Colyseus server** for that package only. Rooms for the
  same creator/package share that trust boundary; a crash takes that package's rooms (and only those) with it.
- The host supervisor starts a container on the first match for a package it is allowed to run, keeps it warm while
  rooms exist, and stops idle/timed-out containers.
- Per-match containers would give a smaller blast radius but multiply start latency, memory and supervisor complexity.
  Revisit only if a package needs per-room isolation or a creator asks for it.

## Trust boundary and wire protocol

The host remains the trusted **edge and supervisor**. The container is untrusted.

1. **Admission stays at the edge.** Matchmaking returns the host endpoint as today. The host's edge proxy accepts a
   WebSocket only for a package route that (a) maps to a running container, (b) presents a valid ticket signed by the
   platform match key, and (c) names a `matchKey`/room the proxy is allowed to route. Invalid or expired tickets are
   rejected at the edge; the container never sees unauthenticated traffic.
2. **Transport:** the host edge proxies WebSocket frames to the container's Colyseus listener over a loopback-only /
   Unix-socket link (no public container port). The package route is derived from the ticket's `packageId`; the client
   endpoint in `connectMatch` gains no new trust.
3. **Ticket handling:** the ticket is still passed to the room so the existing `wrapRoomClass` can validate it inside
   the container (defense in depth). The edge must not forward a connection without a valid ticket. A malicious room
   can inspect its own ticket (as it can today); it cannot use it for another room/package.
4. **Supervisor API:** start/stop/health for a package container; bounded startup timeout; container exited or
   unhealthy ⇒ route returns 503/room-not-available and the supervisor refuses new rooms. There is no automatic
   infinite restart loop; a bounded retry/backoff and an unavailable state are recorded.
5. **Heartbeat/registration:** while isolation is on, the host registers capacity only for packages whose container is
   actually ready. Failed containment is an error that refuses the room (never a warning).

## Container containment baseline

Every community package container runs with at least:

- dedicated non-root UID, read-only root filesystem and package mount, no host bind mounts except the package;
- `--memory`, `--cpus`, `--pids-limit` and a wall-clock/startup timeout; kill on breach; bounded logs;
- no host token or host-private env; only the platform public key, package id and explicit runtime config;
- no default egress: a private network with no external route (plus no published ports). If a game needs an external
  API, that is a future explicit allowlist decision, not the default;
- no Docker socket, no host PID namespace, no privileged capabilities, `no-new-privileges`, `--cap-drop=ALL`;
- orphan cleanup on supervisor start/stop and a bounded total container count/capacity.

Containment failure (Docker unavailable, image not runnable, limits not applied) refuses the room and leaves the host
running for other packages.

## Capacity and lifecycle

- Host config carries a per-host container cap and per-package memory/CPU limits; capacity is the number of player
  slots the supervisor can actually serve (not a claimed number).
- First match: start container within a bounded budget, then create host ticket; if the container is not ready in
  time, return a room-unavailable error (no ticket is issued for a room that cannot exist).
- Warm container: keep it while it has rooms; idle stop after a bounded idle period. Rooms do not outlive their
  container; clients get the normal disconnect/reconnect path and can be asked to retry.
- A package that crashes its container is marked unavailable until a bounded backoff; the host keeps serving other
  packages. No unbounded restart loop.

## Test plan (falsifiable, supervisor-bound)

CI without Docker runs the supervisor logic against a fake runtime; a Docker-enabled lane (or local run) exercises
the real boundary.

- no host token/private env is visible in the container; package can read only its own mount;
- package process cannot write the root filesystem; exceeding memory/PID/CPU limits kills it and the host survives;
- a container crash refuses new rooms for that package and other packages remain servable;
- a WebSocket without a valid ticket, or with a ticket for another package/match, is rejected at the edge;
- capacity counts actual ready slots; start timeout leaves no ticket/room; no orphan containers remain after stop;
- logs are bounded; a package that tries to reach the public internet fails in the default network;
- DDoS/startup-flood limits: a burst of rooms for many packages is bounded by the supervisor cap.

Do **not** claim a test proves sandbox escape impossible; the test is the supervisor and containment contract.

## Open decisions for the user

1. Approve **docker-only** for open registration (with `off` trusted only), and accept that community hosts need a
   Docker-capable machine. (Recommended.)
2. Approve **per-package container** for v1 rather than per-match. (Recommended.)
3. Approve the default **no external network** policy for community rooms; name any required allowlist if a game
   needs third-party APIs.

## Spike implementation

`services/game-host/src/isolation.ts` now fixes the containment contract as testable code: `isolationConfigFromEnv`
(refuses `process`), `dockerRunArgs` (read-only root, non-root UID, cap-drop, no-new-privileges, bounded
memory/CPU/PIDs/logs, `--network none` default, read-only package mount, allowlisted public env only),
`DockerRuntime` and `IsolationSupervisor` (cap, dedupe, start timeout, cleanup after failure). Seven tests cover the Docker argument baseline, supervisor mechanics, idle reaping and the edge ticket-admission
contract with a fake runtime. `edge-admission.ts` now fixes the edge rule: only a host-created room route, bound to its
package, may be forwarded, and only with a valid platform ticket for that same room/match (read from a Bearer header or
`token` query). The host now registers its claimed `isolation` mode (`off`/`docker`) and game-rooms can require `docker` for
registration (`BUZZ_GAME_REQUIRE_DOCKER_ISOLATION=1` -> `403 isolation_required`). Because real Docker execution/proxying
is not wired yet, starting the live host with `BUZZ_GAME_HOST_ISOLATE=docker` **fails closed** (`isolationStartupError`):
it will not claim `docker` while importing package code in-process. `off` stays for explicitly trusted hosts. No daemon
was available in this environment. 36 game-host tests and 25 game-rooms tests pass.

## Not in this ADR

- B2 signed-key registration (follows once the isolation mode exists).
- Per-match isolation and Kubernetes/microVM hosts.
- On-chain host settlement.
