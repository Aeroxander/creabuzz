/**
 * What the Make a game form reads and writes: one project record (kind 37001) whose content carries the `game` block.
 * Making and editing use the same two pure builders, so the game keeps its team, posts and every other tag an earlier
 * editor wrote.
 */
import { KIND_LAUNCH_RECORD } from "@creaton/core/kinds.ts";
import {
  cleanGameMark,
  DEFAULT_GAME_MARK,
  GAME_LIMITS,
  gameBlock,
  gameUrlProblem,
  type GameColor,
  type GameInfo,
  type GameMode,
} from "@creaton/core/project/game.ts";
import type { EventTemplate } from "@creaton/core/social/feed/feed-events.ts";
import type { Project } from "../project/project-record";
import { projectRecordTemplate } from "../start/start-record";

export interface GameDraft {
  name: string;
  pitch: string;
  url: string;
  topics: string;
  controls: string;
  mode: GameMode;
  color: GameColor;
  mark: string;
  cover: string;
  /** Content digest of an uploaded package; empty for a game linked by URL. */
  package?: string;
}

export const EMPTY_GAME_DRAFT: GameDraft = {
  name: "",
  pitch: "",
  url: "",
  topics: "",
  controls: "",
  mode: "solo",
  color: "violet",
  mark: DEFAULT_GAME_MARK,
  cover: "",
};

/** The draft a founder's edit starts from. */
export function gameDraftFromProject(project: Project): GameDraft {
  const game = project.game;
  return {
    name: project.name,
    pitch: project.pitch,
    url: game?.url ?? "",
    topics: project.topics.join(", "),
    controls: game?.controls ?? "",
    mode: game?.mode ?? "solo",
    color: game?.color ?? "violet",
    mark: game?.mark ?? DEFAULT_GAME_MARK,
    cover: game?.cover ?? "",
    ...(game?.package ? { package: game.package } : {}),
  };
}

/** Up to five topics, read from a comma- or space-separated field. Bad words are dropped rather than refused. */
export function topicsFromInput(input: string): string[] {
  const found = new Set<string>();
  for (const part of input.split(/[,\n]/)) {
    for (const raw of part.split(/\s+/)) {
      const topic = raw.trim().replace(/^#+/, "").toLowerCase();
      if (!/^[\p{L}\p{N}_-]{2,32}$/u.test(topic)) continue;
      found.add(topic);
      if (found.size >= 5) return [...found];
    }
  }
  return [...found];
}

/** What is wrong with a draft, field by field; empty when it can be saved. */
export function gameDraftProblems(
  draft: GameDraft,
): Partial<Record<keyof GameDraft, string>> {
  const out: Partial<Record<keyof GameDraft, string>> = {};
  const name = [...draft.name.trim()].length;
  if (name === 0) out.name = "Give the game a name.";
  else if (name > 80) out.name = "A name can be up to 80 characters.";
  const pitch = [...draft.pitch.trim()].length;
  if (pitch === 0) out.pitch = "Say in one line what the game is.";
  else if (pitch > 140) out.pitch = "Keep the line under 140 characters.";
  const url = gameUrlProblem(draft.url);
  if (url) out.url = url;
  if ([...draft.controls.trim()].length > GAME_LIMITS.controls) {
    out.controls = `How to play can be up to ${GAME_LIMITS.controls} characters.`;
  }
  return out;
}

function gameOf(draft: GameDraft): GameInfo {
  return gameBlock({
    url: draft.url,
    mode: draft.mode,
    color: draft.color,
    mark: cleanGameMark(draft.mark),
    controls: draft.controls,
    ...(draft.package ? { package: draft.package } : {}),
    ...(draft.cover ? { cover: draft.cover } : {}),
  });
}

/** The record a new game is: Start's project record with the game block and the topics added. */
export function newGameTemplate(
  id: string,
  draft: GameDraft,
  now: number,
): EventTemplate {
  const base = projectRecordTemplate(
    id,
    { name: draft.name.trim(), goal: draft.pitch.trim(), how: "" },
    now,
  );
  const content = JSON.parse(base.content) as Record<string, unknown>;
  content.game = gameOf(draft);
  return {
    kind: KIND_LAUNCH_RECORD,
    tags: [
      ...base.tags,
      ...topicsFromInput(draft.topics).map((topic) => ["t", topic]),
    ],
    content: JSON.stringify(content),
    created_at: now,
  };
}

/**
 * The founder's record with the game block and name changed. Every other tag (team, chain, admission) and every other
 * content field (started, image) is kept exactly; `created_at` is one second past the version it replaces.
 */
export function editGameTemplate(
  project: Project,
  draft: GameDraft,
  now: number,
): EventTemplate {
  let content: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(project.event.content || "{}");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      content = parsed as Record<string, unknown>;
    }
  } catch {
    content = {};
  }
  content.pitch = draft.pitch.trim();
  content.game = gameOf(draft);
  const kept = project.event.tags.filter(
    (tag) =>
      tag[0] !== "name" && !(tag[0] === "t" && tag[1] !== "dao-launchpad"),
  );
  return {
    kind: KIND_LAUNCH_RECORD,
    tags: [
      ...kept,
      ["name", draft.name.trim()],
      ...topicsFromInput(draft.topics).map((topic) => ["t", topic]),
    ],
    content: JSON.stringify(content),
    created_at: Math.max(now, project.updatedAt + 1),
  };
}
