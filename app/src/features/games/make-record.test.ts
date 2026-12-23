import { describe, expect, it } from "vitest";
import { parseProject } from "../project/project-record";
import {
  EMPTY_GAME_DRAFT,
  editGameTemplate,
  gameDraftFromProject,
  gameDraftProblems,
  newGameTemplate,
  topicsFromInput,
  type GameDraft,
} from "./make-record";

const FOUNDER = "a".repeat(64);

const draft = (over: Partial<GameDraft> = {}): GameDraft => ({
  ...EMPTY_GAME_DRAFT,
  name: "Raft",
  pitch: "Two players keep one raft afloat.",
  url: "https://games.example/raft",
  ...over,
});

const record = {
  id: "id1",
  pubkey: FOUNDER,
  kind: 37001,
  created_at: 100,
  tags: [
    ["d", "raft"],
    ["name", "Old name"],
    ["t", "dao-launchpad"],
    ["t", "old-topic"],
    ["team", "member", "b".repeat(64)],
    ["chain", "11155111"],
  ],
  content: JSON.stringify({
    pitch: "Old pitch",
    started: 50,
    stage: "launch",
    game: { url: "https://old.example/game", mode: "solo" },
  }),
};

describe("the game draft", () => {
  it("asks for a name, a line and a playable link", () => {
    const problems = gameDraftProblems(EMPTY_GAME_DRAFT);
    expect(problems.name).toMatch(/name/i);
    expect(problems.pitch).toMatch(/line/i);
    expect(problems.url).toMatch(/link/i);
    expect(gameDraftProblems(draft())).toEqual({});
    expect(gameDraftProblems(draft({ url: "http://x.example" })).url).toMatch(
      /https/,
    );
  });

  it("reads up to five topics and drops what is not a topic", () => {
    expect(topicsFromInput("Puzzle, #co-op, puzzle, x")).toEqual([
      "puzzle",
      "co-op",
    ]);
    expect(topicsFromInput("one two three four five six")).toEqual([
      "one",
      "two",
      "three",
      "four",
      "five",
    ]);
    expect(topicsFromInput("")).toEqual([]);
  });

  it("makes a project with the game block, the pitch and the topics", () => {
    const record = newGameTemplate(
      "raft",
      draft({ topics: "puzzle, co-op" }),
      1000,
    );
    expect(record.kind).toBe(37001);
    expect(record.tags).toContainEqual(["d", "raft"]);
    expect(record.tags).toContainEqual(["name", "Raft"]);
    expect(record.tags).toContainEqual(["t", "puzzle"]);
    expect(record.tags).toContainEqual(["t", "co-op"]);
    const content = JSON.parse(record.content ?? "");
    expect(content.pitch).toBe("Two players keep one raft afloat.");
    expect(content.started).toBe(1000);
    expect(content.game.url).toBe("https://games.example/raft");
    expect(content.game.mode).toBe("solo");
  });

  it("keeps an uploaded package id through the draft and both record builders", () => {
    const packageId = "a".repeat(64);
    const made = newGameTemplate(
      "raft",
      draft({
        url: "https://games.example/package/client/index.html",
        package: packageId,
      }),
      1000,
    );
    expect(JSON.parse(made.content ?? "").game.package).toBe(packageId);
    const project = parseProject({
      ...record,
      content: made.content,
    });
    if (!project) throw new Error("the fixture is not a project");
    expect(gameDraftFromProject(project).package).toBe(packageId);
    const edited = editGameTemplate(
      project,
      { ...gameDraftFromProject(project), name: "Renamed" },
      101,
    );
    expect(JSON.parse(edited.content ?? "").game.package).toBe(packageId);
  });

  it("edits the record the founder already signed, keeping the team and the rest", () => {
    const project = parseProject(record);
    if (!project) throw new Error("the fixture is not a project");
    const next = editGameTemplate(
      project,
      draft({
        name: "New name",
        url: "https://new.example/game",
        topics: "new-topic",
        mode: "multi",
      }),
      100,
    );
    expect(next.created_at).toBe(101);
    expect(next.tags).toContainEqual(["name", "New name"]);
    expect(next.tags).toContainEqual(["t", "new-topic"]);
    expect(next.tags).not.toContainEqual(["t", "old-topic"]);
    expect(next.tags).toContainEqual(["t", "dao-launchpad"]);
    expect(next.tags).toContainEqual(["team", "member", "b".repeat(64)]);
    expect(next.tags).toContainEqual(["chain", "11155111"]);
    const content = JSON.parse(next.content ?? "");
    expect(content.started).toBe(50);
    expect(content.stage).toBe("launch");
    expect(content.game.url).toBe("https://new.example/game");
    expect(content.game.mode).toBe("multi");
  });
});
