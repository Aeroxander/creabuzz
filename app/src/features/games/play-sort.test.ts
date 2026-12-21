import { describe, expect, it } from "vitest";
import { compactCount, playsWords } from "./game-words";
import { sortGames, type SortableGame } from "./play-sort";

const A = "a".repeat(64);
const B = "b".repeat(64);
const C = "c".repeat(64);

const game = (name: string, at: number, author = A): SortableGame => ({
  coordinate: `37001:${author}:${name}`,
  author,
  startedAt: at,
  updatedAt: at,
});

const stat = (playing: number, plays: number, lastAt: number) => ({
  playing,
  plays,
  players: 3,
  lastAt,
});

describe("compactCount", () => {
  it("keeps a small count plain and shortens large ones", () => {
    expect(compactCount(0)).toBe("0");
    expect(compactCount(812)).toBe("812");
    expect(compactCount(1_000)).toBe("1k");
    expect(compactCount(2_700_000)).toBe("2.7M");
    expect(compactCount(30_000)).toBe("30k");
    expect(compactCount(120_000)).toBe("120k");
  });
  it("says play or plays", () => {
    expect(playsWords(1)).toBe("1 play");
    expect(playsWords(1200)).toBe("1.2k plays");
  });
});

describe("sortGames", () => {
  const old = game("old", 10);
  const hot = game("hot", 5);
  const fresh = game("fresh", 50);
  const noFollow = { people: new Set<string>(), projects: new Set<string>() };

  it("Hot puts a game with people in it first, then the newest play", () => {
    const order = sortGames(
      [old, hot, fresh],
      new Map([[hot.coordinate, stat(2, 3, 20)]]),
      new Map(),
      "hot",
      noFollow,
    );
    expect(order).toEqual([hot, fresh, old]);
  });

  it("Top uses plays then hearts then recency", () => {
    const noPlays = sortGames(
      [old, hot, fresh],
      new Map(),
      new Map(),
      "top",
      noFollow,
    );
    expect(noPlays[0]).toBe(fresh); // all have no plays: the newest record first

    const tieA = game("tie-a", 1);
    const tieB = game("tie-b", 1);
    const plays = new Map([
      [tieA.coordinate, stat(0, 6, 1)],
      [tieB.coordinate, stat(0, 6, 1)],
    ]);
    expect(sortGames([tieB, tieA], plays, new Map(), "top", noFollow)[0]).toBe(
      tieA,
    ); // an exact tie: by coordinate
    const hearts = new Map([
      [tieA.coordinate, { hearts: 0, mine: null }],
      [tieB.coordinate, { hearts: 5, mine: null }],
    ]);
    const withHearts = sortGames([tieB, tieA], plays, hearts, "top", noFollow);
    expect(withHearts[0]).toBe(tieB);
  });

  it("New goes by when the game was first published", () => {
    expect(
      sortGames([old, hot, fresh], new Map(), new Map(), "new", noFollow)[0],
    ).toBe(fresh);
  });

  it("Following keeps only games by people or projects this reader follows", () => {
    const mine = game("mine", 1, B);
    const following = sortGames(
      [old, hot, fresh, mine],
      new Map(),
      new Map(),
      "following",
      { people: new Set([B]), projects: new Set([hot.coordinate]) },
    );
    expect(following).toEqual([hot, mine]);
    expect(
      sortGames([old, hot, fresh], new Map(), new Map(), "following", noFollow),
    ).toEqual([]);
  });

  it("ties break by coordinate so the order never flickers", () => {
    const one = game("one", 1, C);
    const two = game("two", 1, C);
    expect(
      sortGames([two, one], new Map(), new Map(), "new", noFollow),
    ).toEqual([one, two]);
  });
});
