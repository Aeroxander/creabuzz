import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HomeMoments } from "./HomeMoments";

const mocks = vi.hoisted(() => ({ moments: { data: [] as unknown[] } }));
vi.mock("../games/use-games", () => ({
  useRecentGameMoments: () => mocks.moments,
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

describe("the Home moments section", () => {
  it("shows recent moments and links back to their game", () => {
    const author = "b".repeat(64);
    mocks.moments = {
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
    render(<HomeMoments />);
    expect(screen.getByTestId("home-moments").textContent).toContain(
      "That last round was wild.",
    );
    const link = screen.getByRole("link", { name: "Open game" });
    expect(link.getAttribute("href")).toBe(`/g/raft-1-${author.slice(0, 16)}`);
  });

  it("hides itself when there are no moments", () => {
    mocks.moments = { data: [] };
    render(<HomeMoments />);
    expect(screen.queryByTestId("home-moments")).toBeNull();
  });
});
