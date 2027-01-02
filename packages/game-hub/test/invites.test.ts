import assert from "node:assert/strict";
import { test } from "node:test";
import { generateServerKeypair, serverKeypairFromHex } from "@creaton/game-framework";
import {
  DEFAULT_EMOTE_MIN_INTERVAL_MS,
  DEFAULT_EMOTE_TTL_SECONDS,
  DEFAULT_INVITE_CREATE_INTERVAL_MS,
  DEFAULT_INVITE_TTL_SECONDS,
  DEFAULT_REACT_MIN_INTERVAL_MS,
  DEFAULT_REACT_TTL_SECONDS,
  HUB_INVITE_DOMAIN,
  INVITE_MAX_DISTANCE,
  PROP_BOUNDS_INSET,
  buildInviteLink,
  createHubInviteToken,
  facingYawDegrees,
  findInvitePlacement,
  invitePropClearance,
  resolveHostConfig,
  verifyHubInviteToken,
  type HubHostConfig,
} from "../src/index.js";
import { HUB_SEED_PROPS } from "./support.js";

const SERVER_KEYS = serverKeypairFromHex("44".repeat(32));
const OTHER_KEYS = serverKeypairFromHex("55".repeat(32));
const INVITER = serverKeypairFromHex("66".repeat(32)).pubkey;

const BOUNDS = { minX: -24, maxX: 24, minZ: -24, maxZ: 24 };

function rawConfig(dataDir: string, overrides: Partial<HubHostConfig> = {}): HubHostConfig {
  return {
    serverId: "hub-host",
    url: "http://127.0.0.1:4300",
    dataDir,
    keypair: generateServerKeypair(),
    ...overrides,
  };
}

function tokenInput(overrides: Partial<Parameters<typeof createHubInviteToken>[0]> = {}) {
  return {
    serverId: "hub-host",
    worldId: "commons",
    shardId: "main",
    inviter: INVITER,
    nonce: "nonce-1",
    issuedAt: 1_800_000_000,
    expiresAt: 1_800_000_600,
    ...overrides,
  };
}

function verifyOptions(overrides: Partial<Parameters<typeof verifyHubInviteToken>[1]> = {}) {
  return {
    serverId: "hub-host",
    worldId: "commons",
    shardId: "main",
    serverPubkey: SERVER_KEYS.pubkey,
    now: 1_800_000_100,
    ...overrides,
  };
}

function forward(yawDegrees: number): { x: number; z: number } {
  const rad = (yawDegrees * Math.PI) / 180;
  return { x: -Math.sin(rad), z: -Math.cos(rad) };
}

function assertFaces(joiner: { x: number; z: number; yaw: number }, target: { x: number; z: number }): void {
  const dx = target.x - joiner.x;
  const dz = target.z - joiner.z;
  const length = Math.hypot(dx, dz);
  assert.ok(length > 0, "joiner must not stand exactly on the target");
  const dir = forward(joiner.yaw);
  const dot = (dir.x * dx + dir.z * dz) / length;
  assert.ok(dot > 0.999, `joiner yaw ${joiner.yaw} should face the target (dot ${dot})`);
}

test("invite tokens verify for the issuing host/world and reject tampering, wrong scope and expiry", () => {
  const minted = createHubInviteToken(tokenInput(), SERVER_KEYS.secretKey);
  assert.equal(minted.token.includes("."), true);
  assert.equal(verifyHubInviteToken(minted.token, verifyOptions()).ok, true);

  const [encoded, signature] = minted.token.split(".") as [string, string];
  const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as Record<string, unknown>;

  // Flip one character of the signature.
  const flipped = `${signature.slice(0, -1)}${signature.endsWith("0") ? "1" : "0"}`;
  assert.deepEqual(verifyHubInviteToken(`${encoded}.${flipped}`, verifyOptions()), {
    ok: false,
    code: "invite_invalid",
  });

  // Tamper with a signed field but keep the original signature.
  const tampered = Buffer.from(
    JSON.stringify({
      ...payload,
      inviter: serverKeypairFromHex("77".repeat(32)).pubkey,
    }),
    "utf8",
  ).toString("base64url");
  assert.deepEqual(verifyHubInviteToken(`${tampered}.${signature}`, verifyOptions()), {
    ok: false,
    code: "invite_invalid",
  });
  const extended = Buffer.from(JSON.stringify({ ...payload, expiresAt: 1_800_009_999 }), "utf8").toString("base64url");
  assert.deepEqual(verifyHubInviteToken(`${extended}.${signature}`, verifyOptions()), {
    ok: false,
    code: "invite_invalid",
  });
  const extraField = Buffer.from(JSON.stringify({ ...payload, extra: true }), "utf8").toString("base64url");
  assert.deepEqual(verifyHubInviteToken(`${extraField}.${signature}`, verifyOptions()), {
    ok: false,
    code: "invite_invalid",
  });

  // A token signed by another key is not accepted even with a valid shape.
  const foreign = createHubInviteToken(tokenInput(), OTHER_KEYS.secretKey);
  assert.deepEqual(verifyHubInviteToken(foreign.token, verifyOptions()), {
    ok: false,
    code: "invite_invalid",
  });

  // Scope binding and expiry use readable codes.
  assert.deepEqual(verifyHubInviteToken(minted.token, verifyOptions({ serverId: "other-host" })), {
    ok: false,
    code: "invite_wrong_server",
  });
  assert.deepEqual(verifyHubInviteToken(minted.token, verifyOptions({ worldId: "gallery" })), {
    ok: false,
    code: "invite_wrong_world",
  });
  assert.deepEqual(verifyHubInviteToken(minted.token, verifyOptions({ shardId: "eu" })), {
    ok: false,
    code: "invite_wrong_shard",
  });
  assert.equal(verifyHubInviteToken(minted.token, verifyOptions({ now: 1_800_000_599 })).ok, true);
  assert.deepEqual(verifyHubInviteToken(minted.token, verifyOptions({ now: 1_800_000_600 })), {
    ok: false,
    code: "invite_expired",
  });

  for (const malformed of ["", "no-dot", "a.b.c", "!!!.zzz", 42, null, undefined]) {
    assert.deepEqual(verifyHubInviteToken(malformed, verifyOptions()), {
      ok: false,
      code: "invite_invalid",
    });
  }
  assert.equal(HUB_INVITE_DOMAIN, "creaton.hub.invite.v1");
});

test("invite placement lands within 2 m, inside the bounds inset, facing the inviter and clear of props", () => {
  const inviter = { x: 5, z: -3 };
  const placement = findInvitePlacement(inviter, BOUNDS, HUB_SEED_PROPS);
  assert.ok(placement);
  const distance = Math.hypot(placement.x - inviter.x, placement.z - inviter.z);
  assert.ok(distance > 0 && distance <= INVITE_MAX_DISTANCE, `distance ${distance}`);
  assert.ok(placement.x >= BOUNDS.minX + PROP_BOUNDS_INSET && placement.x <= BOUNDS.maxX - PROP_BOUNDS_INSET);
  assert.ok(placement.z >= BOUNDS.minZ + PROP_BOUNDS_INSET && placement.z <= BOUNDS.maxZ - PROP_BOUNDS_INSET);
  assertFaces(placement, inviter);
  for (const prop of HUB_SEED_PROPS) {
    assert.ok(
      Math.hypot(prop.x - placement.x, prop.z - placement.z) >= invitePropClearance(prop),
      `placement overlaps prop ${prop.id}`,
    );
  }

  // The first candidate (inviter + 1.5 on +x) is blocked by a prop: another free spot is chosen.
  const blocker = {
    id: "blocker",
    kind: "cube" as const,
    x: 1.5,
    z: 0,
    yaw: 0,
    scale: 1,
    color: "#ffffff",
  };
  const shifted = findInvitePlacement({ x: 0, z: 0 }, BOUNDS, [blocker]);
  assert.ok(shifted);
  assert.notDeepEqual({ x: shifted.x, z: shifted.z }, { x: 1.5, z: 0 });
  assert.ok(Math.hypot(shifted.x, shifted.z) <= INVITE_MAX_DISTANCE);
  assert.ok(Math.hypot(shifted.x - 1.5, shifted.z) >= invitePropClearance(blocker));
  assertFaces(shifted, { x: 0, z: 0 });

  // A second joiner avoids the first joiner's spot and still lands within 2 m.
  const occupied = findInvitePlacement({ x: 0, z: 0 }, BOUNDS, [], [shifted]);
  assert.ok(occupied);
  assert.ok(Math.hypot(occupied.x - shifted.x, occupied.z - shifted.z) >= 0.75);
  assert.ok(Math.hypot(occupied.x, occupied.z) <= INVITE_MAX_DISTANCE);

  // At the bounds corner every candidate is clamped inside the inset.
  const corner = findInvitePlacement({ x: 24, z: 24 }, BOUNDS, []);
  assert.ok(corner);
  assert.ok(corner.x <= BOUNDS.maxX - PROP_BOUNDS_INSET && corner.z <= BOUNDS.maxZ - PROP_BOUNDS_INSET);
  assert.ok(Math.hypot(corner.x - 24, corner.z - 24) <= INVITE_MAX_DISTANCE);
  assertFaces(corner, { x: 24, z: 24 });

  // Every candidate blocked by a large prop -> null so the caller falls back to spawn.
  const huge = {
    id: "huge",
    kind: "arch" as const,
    x: 0,
    z: 0,
    yaw: 0,
    scale: 3,
    color: "#c2b280",
  };
  assert.equal(findInvitePlacement({ x: 0, z: 0 }, BOUNDS, [huge]), null);
  assert.equal(findInvitePlacement({ x: Number.NaN, z: 0 }, BOUNDS, []), null);
});

test("facingYawDegrees matches the hub forward convention (-sin yaw, -cos yaw)", () => {
  assert.equal(facingYawDegrees(1, 0, 0, 0), 90);
  assert.equal(facingYawDegrees(0, -1, 0, 0), 180);
  assert.equal(facingYawDegrees(-1, 0, 0, 0), 270);
  assert.equal(facingYawDegrees(0, 1, 0, 0), 0);
  assertFaces({ x: 2, z: 5, yaw: facingYawDegrees(2, 5, 7, -4) }, { x: 7, z: -4 });
});

test("buildInviteLink encodes host, world and the URL-safe token", () => {
  const minted = createHubInviteToken(tokenInput(), SERVER_KEYS.secretKey);
  const link = buildInviteLink("http://localhost:3200/", {
    hostUrl: "http://127.0.0.1:4200",
    worldId: "commons",
    token: minted.token,
  });
  const parsed = new URL(link);
  assert.equal(parsed.origin, "http://localhost:3200");
  assert.equal(parsed.searchParams.get("host"), "http://127.0.0.1:4200");
  assert.equal(parsed.searchParams.get("world"), "commons");
  assert.equal(parsed.searchParams.get("invite"), minted.token);
  assert.equal(link.includes(encodeURIComponent(minted.token)), true);
});

test("invite and presence config resolve defaults, env overrides and validate ranges", () => {
  const config = resolveHostConfig(rawConfig("/tmp/hub"));
  assert.deepEqual(config.invites, {
    ttlSeconds: DEFAULT_INVITE_TTL_SECONDS,
    createIntervalMs: DEFAULT_INVITE_CREATE_INTERVAL_MS,
  });
  assert.deepEqual(config.invites, { ttlSeconds: 600, createIntervalMs: 5000 });
  assert.deepEqual(config.presence, {
    emoteMinIntervalMs: DEFAULT_EMOTE_MIN_INTERVAL_MS,
    reactMinIntervalMs: DEFAULT_REACT_MIN_INTERVAL_MS,
    emoteTtlSeconds: DEFAULT_EMOTE_TTL_SECONDS,
    reactTtlSeconds: DEFAULT_REACT_TTL_SECONDS,
  });
  assert.deepEqual(config.presence, {
    emoteMinIntervalMs: 500,
    reactMinIntervalMs: 500,
    emoteTtlSeconds: 2,
    reactTtlSeconds: 2,
  });

  const fromEnv = resolveHostConfig(rawConfig("/tmp/hub"), {
    HUB_INVITE_TTL_SECONDS: "120",
    HUB_INVITE_CREATE_INTERVAL_MS: "1000",
    HUB_EMOTE_MIN_INTERVAL_MS: "250",
    HUB_REACT_MIN_INTERVAL_MS: "300",
  } as NodeJS.ProcessEnv);
  assert.deepEqual(fromEnv.invites, {
    ttlSeconds: 120,
    createIntervalMs: 1000,
  });
  assert.deepEqual(fromEnv.presence, {
    emoteMinIntervalMs: 250,
    reactMinIntervalMs: 300,
    emoteTtlSeconds: 2,
    reactTtlSeconds: 2,
  });

  const explicit = resolveHostConfig(
    rawConfig("/tmp/hub", {
      invites: { ttlSeconds: 90, createIntervalMs: 0 },
      presence: {
        emoteMinIntervalMs: 0,
        reactMinIntervalMs: 100,
        emoteTtlSeconds: 3,
        reactTtlSeconds: 4,
      },
    }),
    {
      HUB_INVITE_TTL_SECONDS: "120",
      HUB_EMOTE_MIN_INTERVAL_MS: "250",
    } as NodeJS.ProcessEnv,
  );
  assert.deepEqual(explicit.invites, { ttlSeconds: 90, createIntervalMs: 0 });
  assert.deepEqual(explicit.presence, {
    emoteMinIntervalMs: 0,
    reactMinIntervalMs: 100,
    emoteTtlSeconds: 3,
    reactTtlSeconds: 4,
  });

  const invalid: Array<[Partial<HubHostConfig>, RegExp]> = [
    [{ invites: { ttlSeconds: 10 } }, /invites\.ttlSeconds/],
    [{ invites: { ttlSeconds: 4000 } }, /invites\.ttlSeconds/],
    [{ invites: { createIntervalMs: -1 } }, /invites\.createIntervalMs/],
    [{ invites: "nope" as never }, /invites must be an object/],
    [{ presence: { emoteMinIntervalMs: 10_001 } }, /presence\.emoteMinIntervalMs/],
    [{ presence: { reactMinIntervalMs: -1 } }, /presence\.reactMinIntervalMs/],
    [{ presence: { emoteTtlSeconds: 0 } }, /presence\.emoteTtlSeconds/],
    [{ presence: { reactTtlSeconds: 31 } }, /presence\.reactTtlSeconds/],
    [{ presence: "nope" as never }, /presence must be an object/],
  ];
  for (const [overrides, pattern] of invalid) {
    assert.throws(() => resolveHostConfig(rawConfig("/tmp/hub", overrides)), pattern);
  }
  assert.throws(
    () =>
      resolveHostConfig(rawConfig("/tmp/hub"), {
        HUB_INVITE_TTL_SECONDS: "abc",
      } as NodeJS.ProcessEnv),
    /HUB_INVITE_TTL_SECONDS/,
  );
  assert.throws(
    () =>
      resolveHostConfig(rawConfig("/tmp/hub"), {
        HUB_EMOTE_MIN_INTERVAL_MS: "99999",
      } as NodeJS.ProcessEnv),
    /HUB_EMOTE_MIN_INTERVAL_MS/,
  );
});
