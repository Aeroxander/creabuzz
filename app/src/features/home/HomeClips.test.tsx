import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HomeClips } from "./HomeClips";

const mocks = vi.hoisted(() => ({ clips: { data: [] as unknown[] } }));
vi.mock("../games/use-games", () => ({
  useRecentGameClips: () => mocks.clips,
}));
vi.mock("../../lib/profiles", () => ({
  useProfiles: () => ({ data: {} }),
  nameOf: (_profiles: unknown, pubkey: string) => `Name ${pubkey.slice(0, 4)}`,
  pictureOf: () => null,
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    params,
  }: {
    children: unknown;
    params?: { ref?: string };
  }) => <a href={`/g/${params?.ref ?? ""}`}>{children as never}</a>,
}));

afterEach(() => cleanup());

describe("the Home clips section", () => {
  it("shows recent clips and links back to their game", () => {
    const author = "b".repeat(64);
    mocks.clips = {
      data: [
        {
          id: "m".repeat(64),
          pubkey: author,
          kind: 47012,
          created_at: 10,
          tags: [["a", `37001:${author}:raft-1`]],
          content: "That last round was wild.",
          sig: "s".repeat(128),
        },
      ],
    };
    render(<HomeClips />);
    expect(screen.getByTestId("home-clips").textContent).toContain(
      "That last round was wild.",
    );
    const link = screen.getByRole("link", { name: "Open game" });
    expect(link.getAttribute("href")).toBe(`/g/raft-1-${author.slice(0, 16)}`);
  });

  it("hides itself when there are no clips", () => {
    mocks.clips = { data: [] };
    render(<HomeClips />);
    expect(screen.queryByTestId("home-clips")).toBeNull();
  });
});
