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
import { GameClips } from "./GameClips";

const PROJECT = {
  id: "raft-1",
  author: "a".repeat(64),
  coordinate: `37001:${"a".repeat(64)}:raft-1`,
  name: "Raft",
  pitch: "Build a raft.",
} as Project;
const CLIPS = [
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
  clips: { data: [] as unknown[], isPending: false, isError: false },
}));
vi.mock("./use-games", () => ({
  useGameClips: () => mocks.clips,
  useShareClip: () => mocks.share,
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
      <GameClips project={PROJECT} />
    </ToastProvider>,
  );
}

beforeEach(() => {
  mocks.share.isPending = false;
  mocks.clips = { data: [], isPending: false, isError: false };
  mocks.share.mutateAsync.mockReset().mockResolvedValue({});
});

afterEach(() => {
  cleanup();
});

describe("the game clips card", () => {
  it("shows shared clips and lets a player share a new one", async () => {
    show();
    expect(screen.getByTestId("game-clips-empty")).toBeTruthy();
    fireEvent.change(screen.getByTestId("game-clip-input"), {
      target: { value: "  First win!  " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Share a clip" }));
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
      (screen.getByTestId("game-clip-input") as HTMLTextAreaElement).value,
    ).toBe("");
  });

  it("renders existing clips with their author and content", () => {
    mocks.clips = { data: CLIPS, isPending: false, isError: false };
    show();
    expect(screen.getByTestId("game-clips").textContent).toContain(
      "That last round was wild.",
    );
    expect(screen.getByTestId("game-clips").textContent).toContain("Name bbbb");
    expect(screen.queryByTestId("game-clips-empty")).toBeNull();
  });

  it("shows an honest read failure", () => {
    mocks.clips = { data: [], isPending: false, isError: true };
    show();
    expect(screen.getByText(/could not be read/)).toBeTruthy();
  });
});
