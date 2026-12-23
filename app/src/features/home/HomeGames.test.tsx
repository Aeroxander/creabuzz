import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HomeGames } from "./HomeGames";

const project = {
  id: "orb-collect",
  author: "a".repeat(64),
  coordinate: `37001:${"a".repeat(64)}:orb-collect`,
  name: "Orb Collect",
  pitch: "Collect orbs. Steal the lead.",
  startedAt: 1,
  updatedAt: 2,
  topics: [],
  image: null,
  team: [],
  formerTeam: [],
  unlisted: false,
  perks: null,
  game: {
    url: "https://game.test/",
    mode: "multi",
    color: "violet",
    mark: "★",
    controls: "",
    cover: "https://media.example/cover.webp",
  },
} as unknown as Record<string, unknown>;
const second = {
  ...project,
  id: "raft",
  coordinate: `37001:${"b".repeat(64)}:raft`,
  name: "Raft",
  author: "b".repeat(64),
  game: {
    url: "https://game.test/raft",
    mode: "solo",
    color: "cyan",
    mark: "◆",
    controls: "",
  },
} as unknown as Record<string, unknown>;
const mocks = vi.hoisted(() => ({
  board: {
    games: [] as unknown[],
    list: { isPending: false, isError: false },
    stats: { data: new Map() },
    hearts: { data: new Map() },
  },
}));
vi.mock("../games/use-games", () => ({ useGameBoard: () => mocks.board }));
vi.mock("../../lib/profiles", () => ({
  useProfiles: () => ({ data: {} }),
  nameOf: (_profiles: unknown, pubkey: string) => `Name ${pubkey.slice(0, 4)}`,
  pictureOf: () => null,
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    params,
    ...rest
  }: {
    children: unknown;
    params?: { ref?: string };
  }) => (
    <a href={`/g/${params?.ref ?? "#"}`} {...rest}>
      {children as never}
    </a>
  ),
}));
vi.mock("../../ui/button", () => ({
  ButtonLink: ({
    children,
    to,
    ...rest
  }: {
    children: unknown;
    to?: string;
  }) => (
    <a href={to ?? "#"} {...rest}>
      {children as never}
    </a>
  ),
}));
vi.mock("../games/GameCard", () => ({
  GameCard: () => <div data-testid="game-card" />,
}));

afterEach(() => cleanup());

describe("the Home game-first section", () => {
  it("shows a featured cover hero, a grid and Make a game", () => {
    mocks.board = { ...mocks.board, games: [project, second] };
    render(<HomeGames />);
    expect(screen.getByTestId("home-games")).toBeTruthy();
    const hero = screen.getByTestId("home-game-hero");
    expect(hero.textContent).toContain("Orb Collect");
    expect(hero.querySelector("img")?.getAttribute("src")).toBe(
      "https://media.example/cover.webp",
    );
    expect(screen.getAllByTestId("game-card").length).toBe(1);
    expect(screen.getByTestId("home-make-games").textContent).toContain(
      "Make a game",
    );
  });

  it("hides itself when there are no games", () => {
    mocks.board = { ...mocks.board, games: [] };
    render(<HomeGames />);
    expect(screen.queryByTestId("home-games")).toBeNull();
  });
});
