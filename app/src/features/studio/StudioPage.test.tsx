import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StudioPage } from "./StudioPage";

const project = {
  id: "orb-collect",
  author: "a".repeat(64),
  coordinate: `37001:${"a".repeat(64)}:orb-collect`,
  name: "Orb Collect",
  pitch: "Collect orbs.",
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
    package: "b".repeat(64),
  },
} as unknown as Record<string, unknown>;
const mocks = vi.hoisted(() => ({
  pubkey: "a".repeat(64) as string | null,
  projects: { data: [] as unknown[], isPending: false, isError: false },
  board: {
    games: [],
    list: { isPending: false },
    stats: { data: new Map() },
    hearts: { data: new Map() },
  },
}));
vi.mock("../../lib/account", () => ({
  useAccount: () => ({ pubkey: mocks.pubkey }),
}));
vi.mock("../profile/use-own-projects", () => ({
  useProjectsBy: () => mocks.projects,
}));
vi.mock("../games/use-games", () => ({ useGameBoard: () => mocks.board }));
vi.mock("../../lib/profiles", () => ({
  useProfiles: () => ({ data: {} }),
  nameOf: () => "Name",
  pictureOf: () => null,
}));
vi.mock("../rooms/room-service", () => ({
  roomServiceBase: () => "http://rooms.test",
}));
vi.mock("../../app/BackHeader", () => ({
  BackHeader: ({ title }: { title: string }) => <h2>{title}</h2>,
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, ...rest }: { children: unknown }) => (
    <a href="/test" {...rest}>
      {children as never}
    </a>
  ),
}));
vi.mock("../../ui/button", () => ({
  ButtonLink: ({ children, ...rest }: { children: unknown }) => (
    <a href="/test" {...rest}>
      {children as never}
    </a>
  ),
}));

afterEach(() => cleanup());

describe("the developer console", () => {
  it("asks a signed-out person to sign in", () => {
    mocks.pubkey = null;
    render(<StudioPage />);
    expect(screen.getByTestId("studio-signed-out")).toBeTruthy();
  });

  it("lists a developer's game and whether a host is online", async () => {
    mocks.pubkey = "a".repeat(64);
    mocks.projects = { data: [project], isPending: false, isError: false };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          hosts: [
            {
              id: "h",
              name: "Host",
              kind: "first-party",
              packages: ["*"],
              online: true,
            },
          ],
        }),
      ),
    );
    render(<StudioPage />);
    expect(await screen.findByTestId("studio-game")).toBeTruthy();
    expect(screen.getByText("Official host online")).toBeTruthy();
    expect(screen.getByTestId("studio-hosting").textContent).toContain(
      "1 host",
    );
  });

  it("points an empty developer to Make a game", () => {
    mocks.pubkey = "a".repeat(64);
    mocks.projects = { data: [], isPending: false, isError: false };
    render(<StudioPage />);
    expect(screen.getByTestId("studio-empty")).toBeTruthy();
    expect(screen.getByTestId("studio-empty-make").textContent).toContain(
      "Make a game",
    );
  });
});
