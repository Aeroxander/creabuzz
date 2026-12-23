import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useItemOwnerBridge } from "./use-item-owner";

const OWNER = "0x2222222222222222222222222222222222222222";
const GAME_ORIGIN = "https://game.example";

const mocks = vi.hoisted(() => ({
  sender: { connectedAddress: vi.fn(async () => OWNER as string | null) },
}));
vi.mock("../money/sender", () => ({ useSender: () => mocks.sender }));

function eventFrom(
  source: MessageEventSource | null,
  data: unknown,
  origin = GAME_ORIGIN,
): MessageEvent {
  return new MessageEvent("message", { data, origin, source });
}

beforeEach(() => {
  mocks.sender.connectedAddress.mockClear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("the item owner bridge", () => {
  it("answers a game's item-ready message with the owner, only for the frame's origin", async () => {
    const postMessage = vi
      .spyOn(window, "postMessage")
      .mockImplementation(() => {});
    const frameRef = {
      current: { contentWindow: window } as unknown as HTMLIFrameElement,
    };
    renderHook(() => useItemOwnerBridge(frameRef, GAME_ORIGIN));
    expect(mocks.sender.connectedAddress).not.toHaveBeenCalled();

    // Another source/origin must not trigger anything.
    act(() => {
      window.dispatchEvent(
        eventFrom(null, { source: "creaton-items", type: "ready" }),
      );
      window.dispatchEvent(
        eventFrom(
          window,
          { source: "creaton-items", type: "ready" },
          "https://evil.example",
        ),
      );
    });
    expect(mocks.sender.connectedAddress).not.toHaveBeenCalled();

    act(() => {
      window.dispatchEvent(
        eventFrom(window, { source: "creaton-items", type: "ready" }),
      );
    });
    await waitFor(() => expect(postMessage).toHaveBeenCalledTimes(1));
    expect(postMessage).toHaveBeenCalledWith(
      { source: "creaton-room", type: "item-owner", owner: OWNER },
      GAME_ORIGIN,
    );
  });

  it("sends a null owner when no wallet or passkey account is available", async () => {
    mocks.sender.connectedAddress.mockResolvedValueOnce(null);
    const postMessage = vi
      .spyOn(window, "postMessage")
      .mockImplementation(() => {});
    const frameRef = {
      current: { contentWindow: window } as unknown as HTMLIFrameElement,
    };
    renderHook(() => useItemOwnerBridge(frameRef, GAME_ORIGIN));
    act(() => {
      window.dispatchEvent(
        eventFrom(window, { source: "creaton-items", type: "ready" }),
      );
    });
    await waitFor(() => expect(postMessage).toHaveBeenCalledTimes(1));
    expect(postMessage).toHaveBeenCalledWith(
      { source: "creaton-room", type: "item-owner", owner: null },
      GAME_ORIGIN,
    );
  });
});
