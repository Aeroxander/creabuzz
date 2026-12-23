import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HostingPage } from "./HostingPage";

const mocks = vi.hoisted(() => ({
  base: "http://rooms.test" as string | null,
}));
vi.mock("../rooms/room-service", () => ({ roomServiceBase: () => mocks.base }));
vi.mock("../../app/BackHeader", () => ({
  BackHeader: ({ title }: { title: string }) => <h2>{title}</h2>,
}));
vi.mock("../games/upload-game", () => ({
  gameContentBase: () => "http://content.test",
}));

const PACKAGE =
  "e6cbc9e56411656ec6dd9db8dc63b481c11b75d8bd74bef4f4f5ab9786c261dc";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  mocks.base = "http://rooms.test";
});

describe("the hosting page", () => {
  it("shows online hosts and the games players are waiting for", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.endsWith("/hosts")) {
          return Response.json({
            hosts: [
              {
                id: "h1",
                name: "Host Alpha",
                region: "eu",
                kind: "first-party",
                packages: ["*"],
                capacity: 4,
                online: true,
                activeMatches: 2,
              },
              {
                id: "h2",
                name: "Offline Host",
                region: "us",
                kind: "community",
                packages: [PACKAGE],
                capacity: 8,
                online: false,
                activeMatches: 0,
              },
            ],
          });
        }
        if (url.endsWith("/game.json")) {
          return Response.json({
            format: 1,
            name: "Orb Collect",
            entry: "client/index.html",
          });
        }
        return Response.json({
          opportunities: [
            {
              packageId: PACKAGE,
              wanted: 7,
              onlineHosts: 0,
              activeMatches: 0,
            },
          ],
        });
      }),
    );
    render(<HostingPage />);
    expect(await screen.findByText("Host Alpha")).toBeTruthy();
    expect(screen.getByText("Official")).toBeTruthy();
    expect(screen.getByTestId("hosting-unofficial-note").textContent).toContain(
      "not vetted",
    );
    expect(screen.getByText(/2\/4\s+rooms in use/)).toBeTruthy();
    expect(screen.queryByText("Offline Host")).toBeNull();
    expect(await screen.findByText("Orb Collect")).toBeTruthy();
    expect(screen.getByText("7 waiting")).toBeTruthy();
    expect(screen.getByText(/0 hosts online/)).toBeTruthy();
  });

  it("says hosting is off when this server has no room service", async () => {
    mocks.base = null;
    render(<HostingPage />);
    expect(screen.getByTestId("hosting-off").textContent).toContain(
      "not switched on",
    );
    expect(screen.queryByTestId("hosting-hosts")).toBeNull();
  });

  it("shows a retryable problem when the hosting information cannot be read", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("no", { status: 503 })),
    );
    render(<HostingPage />);
    await waitFor(() =>
      expect(screen.getByTestId("hosting-error")).toBeTruthy(),
    );
  });
});
