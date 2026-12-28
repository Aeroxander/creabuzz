import { randomUUID } from "node:crypto";
import path from "node:path";
import { JsonFileStore } from "@creaton/game-world-sdk";

/**
 * Host-local social layer persisted in `${dataDir}/social.json`.
 *
 * This is a reference-host MVP, not a portable social protocol. Friend
 * requests, friendships, blocks, group memberships/invites and player reports
 * live only on the host that wrote them; nothing here is published to a relay
 * or shared with other hosts. Group member pubkeys (and open-group membership)
 * are exposed to other players on the same host by design; see
 * `stateForPlayer` and `GroupView`.
 */

export type GroupVisibility = "invite-only" | "open";
export type GroupRole = "owner" | "moderator" | "member";
export type ReportStatus = "open" | "resolved" | "dismissed";

export interface FriendRequest {
  from: string;
  to: string;
  createdAt: number;
}

/** Undirected friendship; `a` is lexicographically smaller than `b`. */
export interface Friendship {
  a: string;
  b: string;
  since: number;
}

/** Directed block: `blocker` blocks `blocked`. */
export interface Block {
  blocker: string;
  blocked: string;
  createdAt: number;
}

export interface GroupInvite {
  groupId: string;
  from: string;
  to: string;
  createdAt: number;
}

export interface SocialGroup {
  groupId: string;
  worldId: string;
  name: string;
  owner: string;
  visibility: GroupVisibility;
  members: Record<string, GroupRole>;
  createdAt: number;
}

export interface Report {
  reportId: string;
  reporter: string;
  target: string;
  worldId: string;
  reason: string;
  detail?: string;
  createdAt: number;
  status: ReportStatus;
  resolvedAt?: number;
  resolutionNote?: string;
  resolvedBy?: string;
}

/** Complete persisted state. One file for the whole host (all worlds/shards). */
export interface SocialState {
  version: 1;
  friendRequests: FriendRequest[];
  friendships: Friendship[];
  blocks: Block[];
  groupInvites: GroupInvite[];
  groups: SocialGroup[];
  reports: Report[];
}

/** Public group shape returned by the player endpoints. */
export interface GroupView {
  groupId: string;
  worldId: string;
  name: string;
  owner: string;
  visibility: GroupVisibility;
  members: Record<string, GroupRole>;
  memberCount: number;
  joined: boolean;
  invited: boolean;
  inviteFrom?: string;
  createdAt: number;
}

/** Per-player social state for one world. */
export interface PlayerSocialState {
  playerPubkey: string;
  friends: Array<{ pubkey: string; since: number }>;
  incomingFriendRequests: Array<{ from: string; createdAt: number }>;
  outgoingFriendRequests: Array<{ to: string; createdAt: number }>;
  blocked: string[];
  groups: GroupView[];
  incomingGroupInvites: Array<{ groupId: string; groupName: string; from: string; createdAt: number }>;
}

export interface SocialLimits {
  maxNameLength: number;
  maxReasonLength: number;
  maxDetailLength: number;
  maxNoteLength: number;
  maxOwnedGroups: number;
  maxGroupMembers: number;
  maxOutgoingFriendRequests: number;
  maxOpenReports: number;
}

/** Default bounds; `SocialService` accepts overrides for tests or stricter hosts. */
export const SOCIAL_LIMITS: SocialLimits = {
  maxNameLength: 40,
  maxReasonLength: 80,
  maxDetailLength: 500,
  maxNoteLength: 500,
  maxOwnedGroups: 20,
  maxGroupMembers: 100,
  maxOutgoingFriendRequests: 100,
  maxOpenReports: 20,
};

/** Stable domain error: `code` is returned verbatim by the HTTP layer. */
export class SocialError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, status: number) {
    super(code);
    this.name = "SocialError";
    this.code = code;
    this.status = status;
  }
}

/** Raised when the social snapshot could not be persisted; state was not committed. */
export class SocialPersistenceError extends Error {
  readonly code = "social_not_durable";

  constructor(cause: unknown) {
    super("social_not_durable", { cause });
    this.name = "SocialPersistenceError";
  }
}

const SOCIAL_FILE = "social.json";
const HEX_64 = /^[0-9a-f]{64}$/;
const ROLES: readonly GroupRole[] = ["owner", "moderator", "member"];
const VISIBILITIES: readonly GroupVisibility[] = ["invite-only", "open"];
const REPORT_STATUSES: readonly ReportStatus[] = ["open", "resolved", "dismissed"];
const MAX_GROUP_ID_LENGTH = 128;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isPubkey(value: unknown): value is string {
  return typeof value === "string" && HEX_64.test(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isTimestamp(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function optionalString(value: unknown): boolean {
  return value === undefined || typeof value === "string";
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function emptyState(): SocialState {
  return {
    version: 1,
    friendRequests: [],
    friendships: [],
    blocks: [],
    groupInvites: [],
    groups: [],
    reports: [],
  };
}

/**
 * Normalize a pubkey at an untrusted boundary: surrounding whitespace is
 * trimmed and hex is lowercased, so uppercase input is accepted and stored in
 * canonical lowercase. Throws `SocialError("invalid_pubkey", 400)` otherwise.
 */
export function normalizeSocialPubkey(value: unknown): string {
  if (typeof value !== "string") throw new SocialError("invalid_pubkey", 400);
  const normalized = value.trim().toLowerCase();
  if (!HEX_64.test(normalized)) throw new SocialError("invalid_pubkey", 400);
  return normalized;
}

function normalizePubkeyField(value: unknown, code: string): string {
  if (typeof value !== "string") throw new SocialError(code, 400);
  const normalized = value.trim().toLowerCase();
  if (!HEX_64.test(normalized)) throw new SocialError(code, 400);
  return normalized;
}

function normalizeWorldId(value: unknown): string {
  if (typeof value !== "string") throw new SocialError("invalid_world", 400);
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > 256) throw new SocialError("invalid_world", 400);
  return trimmed;
}

function normalizeGroupId(value: unknown): string {
  if (typeof value !== "string") throw new SocialError("invalid_group_id", 400);
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_GROUP_ID_LENGTH) throw new SocialError("invalid_group_id", 400);
  return trimmed;
}

/** Validate a persisted snapshot. Duplicates are not expected and are rejected where ambiguous. */
export function isValidSocialState(value: unknown): value is SocialState {
  if (!isRecord(value) || value.version !== 1) return false;
  const {
    friendRequests,
    friendships,
    blocks,
    groupInvites,
    groups,
    reports,
  } = value;
  if (
    !Array.isArray(friendRequests) ||
    !Array.isArray(friendships) ||
    !Array.isArray(blocks) ||
    !Array.isArray(groupInvites) ||
    !Array.isArray(groups) ||
    !Array.isArray(reports)
  ) {
    return false;
  }
  for (const request of friendRequests) {
    if (
      !isRecord(request) ||
      !isPubkey(request.from) ||
      !isPubkey(request.to) ||
      request.from === request.to ||
      !isTimestamp(request.createdAt)
    ) {
      return false;
    }
  }
  for (const friendship of friendships) {
    if (
      !isRecord(friendship) ||
      !isPubkey(friendship.a) ||
      !isPubkey(friendship.b) ||
      !(friendship.a < friendship.b) ||
      !isTimestamp(friendship.since)
    ) {
      return false;
    }
  }
  for (const block of blocks) {
    if (
      !isRecord(block) ||
      !isPubkey(block.blocker) ||
      !isPubkey(block.blocked) ||
      block.blocker === block.blocked ||
      !isTimestamp(block.createdAt)
    ) {
      return false;
    }
  }
  for (const invite of groupInvites) {
    if (
      !isRecord(invite) ||
      !isNonEmptyString(invite.groupId) ||
      !isPubkey(invite.from) ||
      !isPubkey(invite.to) ||
      invite.from === invite.to ||
      !isTimestamp(invite.createdAt)
    ) {
      return false;
    }
  }
  const groupIds = new Set<string>();
  for (const group of groups) {
    if (
      !isRecord(group) ||
      !isNonEmptyString(group.groupId) ||
      groupIds.has(group.groupId) ||
      !isNonEmptyString(group.worldId) ||
      !isNonEmptyString(group.name) ||
      !isPubkey(group.owner) ||
      !(typeof group.visibility === "string" && (VISIBILITIES as readonly string[]).includes(group.visibility)) ||
      !isRecord(group.members) ||
      !isTimestamp(group.createdAt)
    ) {
      return false;
    }
    let owners = 0;
    for (const [pubkey, role] of Object.entries(group.members)) {
      if (!isPubkey(pubkey) || !(typeof role === "string" && (ROLES as readonly string[]).includes(role))) return false;
      if (role === "owner") owners += 1;
    }
    if (owners !== 1 || group.members[group.owner] !== "owner") return false;
    groupIds.add(group.groupId);
  }
  const reportIds = new Set<string>();
  for (const report of reports) {
    if (
      !isRecord(report) ||
      !isNonEmptyString(report.reportId) ||
      reportIds.has(report.reportId) ||
      !isPubkey(report.reporter) ||
      !isPubkey(report.target) ||
      report.reporter === report.target ||
      !isNonEmptyString(report.worldId) ||
      !isNonEmptyString(report.reason) ||
      !optionalString(report.detail) ||
      !isTimestamp(report.createdAt) ||
      !(typeof report.status === "string" && (REPORT_STATUSES as readonly string[]).includes(report.status)) ||
      !(report.resolvedAt === undefined || isTimestamp(report.resolvedAt)) ||
      !optionalString(report.resolutionNote) ||
      !optionalString(report.resolvedBy)
    ) {
      return false;
    }
    reportIds.add(report.reportId);
  }
  return true;
}

export interface SocialServiceOptions {
  /** Unix seconds clock; defaults to the wall clock. Inject for deterministic tests. */
  now?: () => number;
  /** Override the default `SOCIAL_LIMITS` (for example stricter host policy). */
  limits?: Partial<SocialLimits>;
}

/**
 * Host-wide social service. Every mutation is serialized, persisted with the
 * SDK's atomic `JsonFileStore` before resolving, and never committed in memory
 * when the write fails. A failed write throws `SocialPersistenceError` so the
 * HTTP layer can return 503 instead of claiming durable success.
 */
export class SocialService {
  private readonly store: JsonFileStore<SocialState>;
  private readonly now: () => number;
  private readonly limits: SocialLimits;
  private state: SocialState = emptyState();
  private queue: Promise<void> = Promise.resolve();

  constructor(dataDir: string, options: SocialServiceOptions = {}) {
    this.store = new JsonFileStore<SocialState>(path.join(dataDir, SOCIAL_FILE), {
      validate: isValidSocialState,
    });
    this.now = options.now ?? (() => Math.floor(Date.now() / 1000));
    this.limits = { ...SOCIAL_LIMITS, ...options.limits };
  }

  /** Load persisted state, or start empty when no social file exists. */
  async load(): Promise<void> {
    const snapshot = await this.enqueue(() => this.store.load());
    this.state = snapshot ?? emptyState();
  }

  /** Wait for every queued mutation/load to settle; used by host shutdown. */
  async whenIdle(): Promise<void> {
    await this.queue;
  }

  /** Deep copy of the complete persisted state for inspection/tests. */
  snapshot(): SocialState {
    return structuredClone(this.state);
  }

  /**
   * State for one player in one world. The friend graph, blocks and reports are
   * host-wide; groups and group invites are filtered to `worldId`. Only the
   * actor's own block list is returned, so the target of a block cannot learn
   * who blocked them from this view. Open groups and their member lists are
   * visible to every player in the world (host-local MVP privacy limitation).
   */
  stateForPlayer(actorInput: unknown, worldIdInput: unknown): PlayerSocialState {
    const actor = normalizeSocialPubkey(actorInput);
    const worldId = normalizeWorldId(worldIdInput);
    const state = this.state;
    const friends = state.friendships
      .filter((friendship) => friendship.a === actor || friendship.b === actor)
      .map((friendship) => ({
        pubkey: friendship.a === actor ? friendship.b : friendship.a,
        since: friendship.since,
      }))
      .sort((x, y) => compareStrings(x.pubkey, y.pubkey) || x.since - y.since);
    const incomingFriendRequests = state.friendRequests
      .filter((request) => request.to === actor)
      .map((request) => ({ from: request.from, createdAt: request.createdAt }))
      .sort((x, y) => x.createdAt - y.createdAt || compareStrings(x.from, y.from));
    const outgoingFriendRequests = state.friendRequests
      .filter((request) => request.from === actor)
      .map((request) => ({ to: request.to, createdAt: request.createdAt }))
      .sort((x, y) => x.createdAt - y.createdAt || compareStrings(x.to, y.to));
    const blocked = state.blocks
      .filter((block) => block.blocker === actor)
      .map((block) => block.blocked)
      .sort(compareStrings);
    const groups = state.groups
      .filter((group) => group.worldId === worldId)
      .filter(
        (group) =>
          group.visibility === "open" ||
          Object.hasOwn(group.members, actor) ||
          state.groupInvites.some((invite) => invite.groupId === group.groupId && invite.to === actor),
      )
      .sort((x, y) => x.createdAt - y.createdAt || compareStrings(x.groupId, y.groupId))
      .map((group) => this.groupView(state, group, actor));
    const incomingGroupInvites = state.groupInvites
      .filter((invite) => invite.to === actor)
      .flatMap((invite) => {
        const group = state.groups.find((candidate) => candidate.groupId === invite.groupId);
        if (!group || group.worldId !== worldId) return [];
        return [{ groupId: group.groupId, groupName: group.name, from: invite.from, createdAt: invite.createdAt }];
      })
      .sort((x, y) => x.createdAt - y.createdAt || compareStrings(x.groupId, y.groupId));
    return {
      playerPubkey: actor,
      friends,
      incomingFriendRequests,
      outgoingFriendRequests,
      blocked,
      groups,
      incomingGroupInvites,
    };
  }

  /**
   * Send a friend request. A reverse pending request auto-accepts into a
   * friendship; repeating an identical pending request is idempotent. A block
   * in either direction refuses with `blocked`.
   */
  async requestFriend(
    actorInput: unknown,
    targetInput: unknown,
  ): Promise<{ autoAccepted: boolean }> {
    const actor = normalizeSocialPubkey(actorInput);
    const target = normalizePubkeyField(targetInput, "invalid_target");
    if (actor === target) throw new SocialError("cannot_friend_self", 400);
    return this.mutate<{ autoAccepted: boolean }>((draft) => {
      if (hasBlock(draft, actor, target) || hasBlock(draft, target, actor)) {
        throw new SocialError("blocked", 403);
      }
      if (isFriend(draft, actor, target)) throw new SocialError("already_friends", 409);
      const reversePending = draft.friendRequests.some((request) => request.from === target && request.to === actor);
      if (reversePending) {
        draft.friendRequests = draft.friendRequests.filter(
          (request) => !isPair(request.from, request.to, actor, target),
        );
        if (!isFriend(draft, actor, target)) draft.friendships.push(friendshipFor(actor, target, this.now()));
        return { result: { autoAccepted: true } };
      }
      const existing = draft.friendRequests.some((request) => request.from === actor && request.to === target);
      if (existing) return { result: { autoAccepted: false } };
      const outgoing = draft.friendRequests.filter((request) => request.from === actor).length;
      if (outgoing >= this.limits.maxOutgoingFriendRequests) {
        throw new SocialError("friend_request_limit", 409);
      }
      draft.friendRequests.push({ from: actor, to: target, createdAt: this.now() });
      return { result: { autoAccepted: false } };
    });
  }

  /** Accept or decline a pending friend request addressed to the actor. */
  async respondFriendRequest(
    actorInput: unknown,
    fromInput: unknown,
    accept: unknown,
  ): Promise<{ accepted: boolean; since?: number }> {
    const actor = normalizeSocialPubkey(actorInput);
    const from = normalizePubkeyField(fromInput, "invalid_from");
    if (typeof accept !== "boolean") throw new SocialError("invalid_accept", 400);
    return this.mutate<{ accepted: boolean; since?: number }>((draft) => {
      const index = draft.friendRequests.findIndex((request) => request.from === from && request.to === actor);
      if (index < 0) throw new SocialError("friend_request_not_found", 404);
      // Declining or accepting consumes every pending request between the pair.
      draft.friendRequests = draft.friendRequests.filter((request) => !isPair(request.from, request.to, actor, from));
      if (!accept) return { result: { accepted: false } };
      if (isFriend(draft, actor, from)) {
        const existing = draft.friendships.find((friendship) => isPair(friendship.a, friendship.b, actor, from));
        return { result: { accepted: true, ...(existing ? { since: existing.since } : {}) } };
      }
      const friendship = friendshipFor(actor, from, this.now());
      draft.friendships.push(friendship);
      return { result: { accepted: true, since: friendship.since } };
    });
  }

  /** Remove a friendship. Idempotent: `removed` reports whether one existed. */
  async removeFriend(actorInput: unknown, targetInput: unknown): Promise<{ removed: boolean }> {
    const actor = normalizeSocialPubkey(actorInput);
    const target = normalizePubkeyField(targetInput, "invalid_target");
    if (actor === target) throw new SocialError("cannot_friend_self", 400);
    return this.mutate((draft) => {
      const before = draft.friendships.length;
      draft.friendships = draft.friendships.filter((friendship) => !isPair(friendship.a, friendship.b, actor, target));
      return { result: { removed: draft.friendships.length !== before } };
    });
  }

  /**
   * Block or unblock a player. Blocking is directed and also removes the
   * friendship and every pending friend request between the pair. Unblocking is
   * idempotent and does not restore anything that was removed.
   */
  async setBlocked(actorInput: unknown, targetInput: unknown, blocked: unknown): Promise<{ blocked: boolean }> {
    const actor = normalizeSocialPubkey(actorInput);
    const target = normalizePubkeyField(targetInput, "invalid_target");
    if (typeof blocked !== "boolean") throw new SocialError("invalid_blocked", 400);
    if (actor === target) throw new SocialError("cannot_block_self", 400);
    return this.mutate((draft) => {
      if (blocked) {
        if (!hasBlock(draft, actor, target)) {
          draft.blocks.push({ blocker: actor, blocked: target, createdAt: this.now() });
        }
        draft.friendships = draft.friendships.filter((friendship) => !isPair(friendship.a, friendship.b, actor, target));
        draft.friendRequests = draft.friendRequests.filter((request) => !isPair(request.from, request.to, actor, target));
      } else {
        draft.blocks = draft.blocks.filter((block) => !(block.blocker === actor && block.blocked === target));
      }
      return { result: { blocked } };
    });
  }

  /** Create a group in one world. The actor becomes its owner. */
  async createGroup(
    actorInput: unknown,
    worldIdInput: unknown,
    input: { name: unknown; visibility?: unknown },
  ): Promise<GroupView> {
    const actor = normalizeSocialPubkey(actorInput);
    const worldId = normalizeWorldId(worldIdInput);
    const name = this.requiredText(input.name, "invalid_name", this.limits.maxNameLength);
    const visibility = this.visibility(input.visibility);
    return this.mutate((draft) => {
      const owned = draft.groups.filter((group) => group.owner === actor).length;
      if (owned >= this.limits.maxOwnedGroups) throw new SocialError("group_limit_reached", 409);
      const group: SocialGroup = {
        groupId: randomUUID(),
        worldId,
        name,
        owner: actor,
        visibility,
        members: { [actor]: "owner" },
        createdAt: this.now(),
      };
      draft.groups.push(group);
      return { result: this.groupView(draft, group, actor) };
    });
  }

  /** Owner/moderator invites a non-member to a group. */
  async inviteToGroup(
    actorInput: unknown,
    worldIdInput: unknown,
    groupIdInput: unknown,
    targetInput: unknown,
  ): Promise<GroupView> {
    const actor = normalizeSocialPubkey(actorInput);
    const worldId = normalizeWorldId(worldIdInput);
    const groupId = normalizeGroupId(groupIdInput);
    const target = normalizePubkeyField(targetInput, "invalid_target");
    return this.mutate((draft) => {
      const group = requireGroup(draft, worldId, groupId);
      requireManager(group, actor);
      if (target === actor) throw new SocialError("cannot_invite_self", 400);
      if (Object.hasOwn(group.members, target)) throw new SocialError("target_already_member", 409);
      if (draft.groupInvites.some((invite) => invite.groupId === groupId && invite.to === target)) {
        throw new SocialError("already_invited", 409);
      }
      const pending = draft.groupInvites.filter((invite) => invite.groupId === groupId).length;
      if (Object.keys(group.members).length + pending >= this.limits.maxGroupMembers) {
        throw new SocialError("group_full", 409);
      }
      draft.groupInvites.push({ groupId, from: actor, to: target, createdAt: this.now() });
      return { result: this.groupView(draft, group, actor) };
    });
  }

  /** Accept or decline the actor's pending invite to a group. */
  async respondToGroupInvite(
    actorInput: unknown,
    worldIdInput: unknown,
    groupIdInput: unknown,
    accept: unknown,
  ): Promise<{ accepted: boolean; group: GroupView }> {
    const actor = normalizeSocialPubkey(actorInput);
    const worldId = normalizeWorldId(worldIdInput);
    const groupId = normalizeGroupId(groupIdInput);
    if (typeof accept !== "boolean") throw new SocialError("invalid_accept", 400);
    return this.mutate((draft) => {
      const group = requireGroup(draft, worldId, groupId);
      const invite = draft.groupInvites.find((candidate) => candidate.groupId === groupId && candidate.to === actor);
      if (!invite) throw new SocialError("group_invite_not_found", 404);
      // Throwing below discards the draft, so a full group keeps the invite for a later retry.
      if (accept && !Object.hasOwn(group.members, actor) && Object.keys(group.members).length >= this.limits.maxGroupMembers) {
        throw new SocialError("group_full", 409);
      }
      draft.groupInvites = draft.groupInvites.filter((candidate) => !(candidate.groupId === groupId && candidate.to === actor));
      if (accept && !Object.hasOwn(group.members, actor)) group.members[actor] = "member";
      return { result: { accepted: accept, group: this.groupView(draft, group, actor) } };
    });
  }

  /**
   * Join a group. Open groups need no invite; invite-only groups require a
   * pending invite (which is consumed, equivalent to accepting it). Joining
   * while already a member is idempotent.
   */
  async joinGroup(actorInput: unknown, worldIdInput: unknown, groupIdInput: unknown): Promise<{ group: GroupView }> {
    const actor = normalizeSocialPubkey(actorInput);
    const worldId = normalizeWorldId(worldIdInput);
    const groupId = normalizeGroupId(groupIdInput);
    return this.mutate((draft) => {
      const group = requireGroup(draft, worldId, groupId);
      if (Object.hasOwn(group.members, actor)) {
        return { result: { group: this.groupView(draft, group, actor) } };
      }
      if (group.visibility !== "open") {
        const invited = draft.groupInvites.some((invite) => invite.groupId === groupId && invite.to === actor);
        if (!invited) throw new SocialError("invite_required", 403);
      }
      if (Object.keys(group.members).length >= this.limits.maxGroupMembers) {
        throw new SocialError("group_full", 409);
      }
      draft.groupInvites = draft.groupInvites.filter((invite) => !(invite.groupId === groupId && invite.to === actor));
      group.members[actor] = "member";
      return { result: { group: this.groupView(draft, group, actor) } };
    });
  }

  /**
   * Leave a group. An owner leaving promotes the alphabetically first moderator
   * (else the alphabetically first member). Leaving as the last member deletes
   * the group and every pending invite for it.
   */
  async leaveGroup(
    actorInput: unknown,
    worldIdInput: unknown,
    groupIdInput: unknown,
  ): Promise<{ group: GroupView | null }> {
    const actor = normalizeSocialPubkey(actorInput);
    const worldId = normalizeWorldId(worldIdInput);
    const groupId = normalizeGroupId(groupIdInput);
    return this.mutate<{ group: GroupView | null }>((draft) => {
      const group = requireGroup(draft, worldId, groupId);
      const role = group.members[actor];
      if (!role) throw new SocialError("not_group_member", 403);
      if (role !== "owner") {
        delete group.members[actor];
        return { result: { group: this.groupView(draft, group, actor) } };
      }
      const remaining = Object.keys(group.members)
        .filter((pubkey) => pubkey !== actor)
        .sort(compareStrings);
      if (remaining.length === 0) {
        draft.groups = draft.groups.filter((candidate) => candidate.groupId !== groupId);
        draft.groupInvites = draft.groupInvites.filter((invite) => invite.groupId !== groupId);
        return { result: { group: null } };
      }
      const moderators = remaining.filter((pubkey) => group.members[pubkey] === "moderator");
      const successor = moderators[0] ?? remaining[0]!;
      delete group.members[actor];
      group.members[successor] = "owner";
      group.owner = successor;
      return { result: { group: this.groupView(draft, group, actor) } };
    });
  }

  /** Owner-only promotion/demotion between `moderator` and `member`. */
  async setGroupRole(
    actorInput: unknown,
    worldIdInput: unknown,
    groupIdInput: unknown,
    targetInput: unknown,
    roleInput: unknown,
  ): Promise<GroupView> {
    const actor = normalizeSocialPubkey(actorInput);
    const worldId = normalizeWorldId(worldIdInput);
    const groupId = normalizeGroupId(groupIdInput);
    const target = normalizePubkeyField(targetInput, "invalid_target");
    const role = this.role(roleInput);
    return this.mutate((draft) => {
      const group = requireGroup(draft, worldId, groupId);
      if (group.members[actor] !== "owner") throw new SocialError("not_group_owner", 403);
      if (target === actor || group.members[target] === "owner") {
        throw new SocialError("cannot_change_owner_role", 400);
      }
      if (!Object.hasOwn(group.members, target)) throw new SocialError("target_not_member", 404);
      group.members[target] = role;
      return { result: this.groupView(draft, group, actor) };
    });
  }

  /**
   * Remove a member. The owner may remove anyone except themselves; a moderator
   * may remove only plain members. The owner cannot be removed.
   */
  async removeGroupMember(
    actorInput: unknown,
    worldIdInput: unknown,
    groupIdInput: unknown,
    targetInput: unknown,
  ): Promise<GroupView> {
    const actor = normalizeSocialPubkey(actorInput);
    const worldId = normalizeWorldId(worldIdInput);
    const groupId = normalizeGroupId(groupIdInput);
    const target = normalizePubkeyField(targetInput, "invalid_target");
    return this.mutate((draft) => {
      const group = requireGroup(draft, worldId, groupId);
      requireManager(group, actor);
      if (target === actor) throw new SocialError("cannot_remove_self", 400);
      if (!Object.hasOwn(group.members, target)) throw new SocialError("target_not_member", 404);
      const targetRole = group.members[target];
      if (targetRole === "owner") throw new SocialError("cannot_remove_owner", 403);
      if (group.members[actor] === "moderator" && targetRole !== "member") {
        throw new SocialError("insufficient_role", 403);
      }
      delete group.members[target];
      return { result: this.groupView(draft, group, actor) };
    });
  }

  /** File a host-local player report. `worldId` is stored as metadata only. */
  async createReport(
    actorInput: unknown,
    worldIdInput: unknown,
    input: { target: unknown; reason: unknown; detail?: unknown },
  ): Promise<{ reportId: string }> {
    const actor = normalizeSocialPubkey(actorInput);
    const worldId = normalizeWorldId(worldIdInput);
    const target = normalizePubkeyField(input.target, "invalid_target");
    if (actor === target) throw new SocialError("cannot_report_self", 400);
    const reason = this.requiredText(input.reason, "invalid_reason", this.limits.maxReasonLength);
    const detail = this.optionalText(input.detail, "invalid_detail", this.limits.maxDetailLength);
    return this.mutate((draft) => {
      const open = draft.reports.filter((report) => report.reporter === actor && report.status === "open").length;
      if (open >= this.limits.maxOpenReports) throw new SocialError("report_limit_reached", 409);
      const report: Report = {
        reportId: randomUUID(),
        reporter: actor,
        target,
        worldId,
        reason,
        ...(detail === undefined ? {} : { detail }),
        createdAt: this.now(),
        status: "open",
      };
      draft.reports.push(report);
      return { result: { reportId: report.reportId } };
    });
  }

  /** Admin view: all reports (or one status), newest first. */
  listReports(statusInput?: unknown): Report[] {
    if (statusInput !== undefined) {
      if (typeof statusInput !== "string" || !(REPORT_STATUSES as readonly string[]).includes(statusInput)) {
        throw new SocialError("invalid_status", 400);
      }
    }
    return structuredClone(
      this.state.reports
        .filter((report) => statusInput === undefined || report.status === statusInput)
        .sort((x, y) => y.createdAt - x.createdAt || compareStrings(y.reportId, x.reportId)),
    );
  }

  /**
   * Resolve an open report. `apply` (used by the host to apply moderation) runs
   * inside the serialized queue after the report is known to exist and be open,
   * and before the report snapshot is saved. If `apply` throws, nothing about
   * the report is committed; if the report save then fails, the in-memory
   * report stays open and `apply` may already have taken effect, so the caller
   * can retry the resolve.
   */
  async resolveReport(
    reportIdInput: unknown,
    input: {
      status: unknown;
      resolvedBy?: unknown;
      note?: unknown;
      apply?: (report: Report) => Promise<void>;
    },
  ): Promise<Report> {
    const reportId = typeof reportIdInput === "string" ? reportIdInput.trim() : "";
    if (reportId.length === 0) throw new SocialError("report_not_found", 404);
    if (input.status !== "resolved" && input.status !== "dismissed") {
      throw new SocialError("invalid_status", 400);
    }
    const status = input.status;
    const note = this.optionalText(input.note, "invalid_note", this.limits.maxNoteLength);
    const resolvedBy = input.resolvedBy === undefined ? "admin" : String(input.resolvedBy);
    if (resolvedBy.length === 0 || resolvedBy.length > 80) throw new SocialError("invalid_resolved_by", 400);
    return this.mutate(async (draft) => {
      const report = draft.reports.find((candidate) => candidate.reportId === reportId);
      if (!report) throw new SocialError("report_not_found", 404);
      if (report.status !== "open") throw new SocialError("report_not_open", 409);
      if (input.apply) await input.apply(structuredClone(report));
      report.status = status;
      report.resolvedAt = this.now();
      report.resolvedBy = resolvedBy;
      if (note !== undefined) report.resolutionNote = note;
      return { result: structuredClone(report) };
    });
  }

  private groupView(state: SocialState, group: SocialGroup, actor: string): GroupView {
    const joined = Object.hasOwn(group.members, actor);
    const invite = state.groupInvites.find((candidate) => candidate.groupId === group.groupId && candidate.to === actor);
    const members: Record<string, GroupRole> = {};
    for (const pubkey of Object.keys(group.members).sort(compareStrings)) {
      members[pubkey] = group.members[pubkey]!;
    }
    return {
      groupId: group.groupId,
      worldId: group.worldId,
      name: group.name,
      owner: group.owner,
      visibility: group.visibility,
      members,
      memberCount: Object.keys(members).length,
      joined,
      invited: invite !== undefined && !joined,
      ...(invite !== undefined && !joined ? { inviteFrom: invite.from } : {}),
      createdAt: group.createdAt,
    };
  }

  private requiredText(value: unknown, code: string, maxLength: number): string {
    const text = this.optionalText(value, code, maxLength);
    if (text === undefined) throw new SocialError(code, 400);
    return text;
  }

  private optionalText(value: unknown, code: string, maxLength: number): string | undefined {
    if (value === undefined || value === null) return undefined;
    if (typeof value !== "string") throw new SocialError(code, 400);
    const trimmed = value.trim();
    if (trimmed.length === 0) return undefined;
    if (trimmed.length > maxLength) throw new SocialError(code, 400);
    return trimmed;
  }

  private visibility(value: unknown): GroupVisibility {
    if (value === undefined) return "invite-only";
    if (value === "invite-only" || value === "open") return value;
    throw new SocialError("invalid_visibility", 400);
  }

  private role(value: unknown): "moderator" | "member" {
    if (value === "moderator" || value === "member") return value;
    throw new SocialError("invalid_role", 400);
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task);
    // Keep the queue alive after a failed task; the caller still receives the rejection.
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private mutate<T>(update: (draft: SocialState) => Promise<{ result: T }> | { result: T }): Promise<T> {
    return this.enqueue(async () => {
      const draft = structuredClone(this.state);
      // Domain errors and moderation failures thrown by `update` leave `this.state` untouched.
      const outcome = await update(draft);
      try {
        await this.store.save(draft);
      } catch (error) {
        // The write is the source of truth: never keep a change that was not persisted.
        throw new SocialPersistenceError(error);
      }
      this.state = draft;
      return outcome.result;
    });
  }
}

function hasBlock(state: SocialState, blocker: string, blocked: string): boolean {
  return state.blocks.some((block) => block.blocker === blocker && block.blocked === blocked);
}

function isFriend(state: SocialState, x: string, y: string): boolean {
  return state.friendships.some((friendship) => isPair(friendship.a, friendship.b, x, y));
}

function isPair(x: string, y: string, a: string, b: string): boolean {
  return (x === a && y === b) || (x === b && y === a);
}

function friendshipFor(x: string, y: string, since: number): Friendship {
  return x < y ? { a: x, b: y, since } : { a: y, b: x, since };
}

function requireGroup(state: SocialState, worldId: string, groupId: string): SocialGroup {
  const group = state.groups.find((candidate) => candidate.groupId === groupId && candidate.worldId === worldId);
  if (!group) throw new SocialError("group_not_found", 404);
  return group;
}

function requireManager(group: SocialGroup, actor: string): void {
  const role = group.members[actor];
  if (role !== "owner" && role !== "moderator") throw new SocialError("not_group_manager", 403);
}
