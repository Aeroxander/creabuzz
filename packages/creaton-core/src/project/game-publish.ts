/**
 * The record an agent publishes for a game: the same kind-37001 project record the Make a game form writes, built
 * from the package manifest's game block and a few creator answers. Pure and alias-free, so the publish CLI and tests
 * build exactly the record the app's `/g/<id>-<pubkey-prefix>` store page reads.
 */
import { KIND_LAUNCH_RECORD } from "../kinds.ts";
import type { EventTemplate } from "../social/feed/feed-events.ts";
import type { GameInfo } from "./game.ts";

/** The small set of creator answers an agent supplies around the package. */
export interface AgentGameRecordInput {
  id: string;
  name: string;
  pitch: string;
  game: GameInfo;
  topics?: readonly string[];
  at: number;
}

/** A stable, URL-safe record id from the game name and package digest. */
export function agentGameId(name: string, packageId: string): string {
  const slug = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return `${slug || "game"}-${packageId.slice(0, 8)}`;
}

/** The store-page/project ref the app uses: `<id>-<first 16 of the founder pubkey>`. */
export function agentGameRef(id: string, pubkey: string): string {
  return `${id}-${pubkey.slice(0, 16)}`;
}

/** Up to five clean topics from a comma/space-separated field; bad words are dropped, never refused. */
export function agentGameTopics(raw: string | undefined): string[] {
  const out: string[] = [];
  for (const part of (raw ?? "").split(/[,\n]/)) {
    for (const word of part.split(/\s+/)) {
      const topic = word.trim().replace(/^#+/, "").toLowerCase();
      if (!/^[\p{L}\p{N}_-]{2,32}$/u.test(topic)) continue;
      if (!out.includes(topic)) out.push(topic);
      if (out.length >= 5) return out;
    }
  }
  return out;
}

/** Build the kind-37001 record: project name/pitch/topics plus the game block. */
export function agentGameRecordTemplate(
  input: AgentGameRecordInput,
): EventTemplate {
  const id = input.id.trim();
  const name = input.name.trim();
  const pitch = input.pitch.trim();
  if (!/^[A-Za-z0-9._-]{1,80}$/.test(id)) {
    throw new Error(
      "A game record id must be 1–80 letters, digits, dot, underscore or dash.",
    );
  }
  if (name === "" || [...name].length > 80)
    throw new Error("A game name must be 1–80 characters.");
  if (pitch === "" || [...pitch].length > 140)
    throw new Error("A game pitch must be 1–140 characters.");
  const topics = [...new Set(input.topics ?? [])].slice(0, 5);
  return {
    kind: KIND_LAUNCH_RECORD,
    created_at: input.at,
    tags: [
      ["d", id],
      ["name", name],
      ["t", "dao-launchpad"],
      ["admission", "curated"],
      ...topics.map((topic) => ["t", topic]),
    ],
    content: JSON.stringify({
      pitch,
      stage: "draft",
      started: input.at,
      game: input.game,
    }),
  };
}
