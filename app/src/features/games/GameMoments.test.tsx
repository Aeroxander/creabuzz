import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project } from "../project/project-record";
import { ToastProvider } from "../../ui/toast";
import { GameMoments } from "./GameMoments";

const PROJECT = {
  id: "raft-1",
  author: "a".repeat(64),
  coordinate: `37001:${"a".repeat(64)}:raft-1`,
  name: "Raft",
  pitch: "Build a raft.",
} as Project;
const MOMENTS = [
  {
    id: "m".repeat(64),
    pubkey: "b".repeat(64),
    kind: 47012,
    created_at: 10,
    tags: [],
    content: "That last round was wild.",
    sig: "s".repeat(128),
  },
];
const mocks = vi.hoisted(() => ({
  share: { isPending: false, mutateAsync: vi.fn() },
  moments: { data: [] as unknown[], isPending: false, isError: false },
}));
vi.mock("./use-games", () => ({
  useGameMoments: () => mocks.moments,
  useShareMoment: () => mocks.share,
}));
vi.mock("../../lib/use-require-account", () => ({
  useRequireAccount: () => (action: () => void) => {
    action();
    return true;
  },
}));
vi.mock("../../lib/profiles", () => ({
  useProfiles: () => ({ data: {} }),
  nameOf: (_profiles: unknown, pubkey: string) => `Name ${pubkey.slice(0, 4)}`,
  pictureOf: () => null,
}));

function show() {
  return render(
    <ToastProvider>
      <GameMoments project={PROJECT} />
    </ToastProvider>,
  );
}

beforeEach(() => {
  mocks.share.isPending = false;
  mocks.moments = { data: [], isPending: false, isError: false };
  mocks.share.mutateAsync.mockReset().mockResolvedValue({});
});

afterEach(() => {
  cleanup();
});

describe("the game moments card", () => {
  it("shows shared moments and lets a player share a new one", async () => {
    show();
    expect(screen.getByTestId("game-moments-empty")).toBeTruthy();
    fireEvent.change(screen.getByTestId("game-moment-input"), {
      target: { value: "  First win!  " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Share a moment" }));
    await waitFor(() =>
      expect(mocks.share.mutateAsync).toHaveBeenCalledTimes(1),
    );
    expect(mocks.share.mutateAsync).toHaveBeenCalledWith({
      coordinate: PROJECT.coordinate,
      founder: PROJECT.author,
      content: "First win!",
      recordId: PROJECT.id,
    });
    expect(
      (screen.getByTestId("game-moment-input") as HTMLTextAreaElement).value,
    ).toBe("");
  });

  it("renders existing moments with their author and content", () => {
    mocks.moments = { data: MOMENTS, isPending: false, isError: false };
    show();
    expect(screen.getByTestId("game-moments").textContent).toContain(
      "That last round was wild.",
    );
    expect(screen.getByTestId("game-moments").textContent).toContain(
      "Name bbbb",
    );
    expect(screen.queryByTestId("game-moments-empty")).toBeNull();
  });

  it("shows an honest read failure", () => {
    mocks.moments = { data: [], isPending: false, isError: true };
    show();
    expect(screen.getByText(/could not be read/)).toBeTruthy();
  });
});
