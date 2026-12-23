import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useItemOwnerBridge } from "./use-item-owner";

const OWNER = "0x2222222222222222222222222222222222222222";
const GAME_ORIGIN = "https://game.example";

const SIGNATURE = `0x${"ab".repeat(65)}`;
const mocks = vi.hoisted(() => ({
  sender: {
    connectedAddress: vi.fn(async () => OWNER as string | null),
    signTypedData: vi.fn(async () => `0x${"ab".repeat(65)}`),
  },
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
  mocks.sender.signTypedData.mockClear();
  vi.stubEnv(
    "VITE_CREATON_ITEM_STORE",
    "0x1111111111111111111111111111111111111111",
  );
  vi.stubEnv("VITE_CREATON_CHAIN_ID", "31337");
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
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

  it("signs an item entitlement proof for the requested SKUs and deadline", async () => {
    const postMessage = vi
      .spyOn(window, "postMessage")
      .mockImplementation(() => {});
    const frameRef = {
      current: { contentWindow: window } as unknown as HTMLIFrameElement,
    };
    renderHook(() =>
      useItemOwnerBridge(frameRef, GAME_ORIGIN, {
        matchKey: "lobby-1",
        packageId: "a".repeat(64),
      }),
    );
    act(() => {
      window.dispatchEvent(
        eventFrom(window, {
          source: "creaton-items",
          type: "item-entitlement",
          skus: ["star-hat"],
          deadline: 1_900_000_000,
        }),
      );
    });
    await waitFor(() =>
      expect(mocks.sender.signTypedData).toHaveBeenCalledTimes(1),
    );
    expect(mocks.sender.signTypedData).toHaveBeenCalledWith(
      OWNER,
      expect.objectContaining({
        primaryType: "ItemEntitlement",
        message: expect.objectContaining({
          owner: OWNER,
          deadline: "1900000000",
          skusHash: expect.any(String),
        }),
      }),
    );
    await waitFor(() => expect(postMessage).toHaveBeenCalledTimes(1));
    expect(postMessage).toHaveBeenCalledWith(
      {
        source: "creaton-room",
        type: "item-entitlement",
        owner: OWNER,
        signature: SIGNATURE,
        deadline: 1_900_000_000,
      },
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
