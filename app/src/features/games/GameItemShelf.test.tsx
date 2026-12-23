import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GameItemManifest } from "@creaton/core/project/game-package.ts";
import { ToastProvider } from "../../ui/toast";
import { GameItemShelf } from "./GameItemShelf";

const PACKAGE =
  "e6cbc9e56411656ec6dd9db8dc63b481c11b75d8bd74bef4f4f5ab9786c261dc";
const STORE = "0x1111111111111111111111111111111111111111";
const OWNER = "0x2222222222222222222222222222222222222222";

const mocks = vi.hoisted(() => ({
  sender: {
    kind: "passkey" as "passkey" | "wallet",
    isAvailable: (): boolean => true,
    sendCalls: vi.fn(),
    connectedAddress: vi.fn(async (): Promise<string | null> => OWNER),
    readCall: vi.fn(async (): Promise<string> => "0x0"),
  },
}));

vi.mock("../money/sender", () => ({ useSender: () => mocks.sender }));
vi.mock("../../lib/use-require-account", () => ({
  useRequireAccount: () => (action: () => void) => {
    action();
    return true;
  },
}));
const NATIVE_ITEMS = [
  {
    sku: "star-hat",
    name: "Star Hat",
    description: "A small glowing hat.",
    priceWei: "1000000000000000",
    maxSupply: 100,
  },
];
let ITEMS: GameItemManifest[] = NATIVE_ITEMS;
vi.mock("./use-game-items", () => ({ useGameItems: () => ITEMS }));

function show() {
  return render(
    <ToastProvider>
      <GameItemShelf packageId={PACKAGE} />
    </ToastProvider>,
  );
}

beforeEach(() => {
  vi.stubEnv("VITE_CREATON_CHAIN_ID", "4663");
  vi.stubEnv("VITE_CREATON_ITEM_STORE", STORE);
  ITEMS = NATIVE_ITEMS;
  mocks.sender.kind = "passkey";
  mocks.sender.isAvailable = () => true;
  mocks.sender.sendCalls.mockReset().mockResolvedValue({
    txHash: "0xabc",
    status: "confirmed",
  });
  mocks.sender.connectedAddress.mockReset().mockResolvedValue(OWNER);
  mocks.sender.readCall.mockReset().mockResolvedValue("0x0");
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

describe("the game item shelf", () => {
  it("buys an item with the passkey account's send call at the item's price", async () => {
    show();
    const button = await screen.findByRole("button", {
      name: "Buy Star Hat for 0.001 ETH",
    });
    expect(screen.getByTestId("game-items").textContent).toContain(
      "At most 100 made",
    );
    fireEvent.click(button);

    await waitFor(() =>
      expect(mocks.sender.sendCalls).toHaveBeenCalledTimes(1),
    );
    const [calls, chainId] = mocks.sender.sendCalls.mock.calls[0] as [
      Array<{ to: string; data: string; value: string }>,
      number,
    ];
    expect(chainId).toBe(4663);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.to).toBe(STORE);
    expect(calls[0]?.value).toBe("0x38d7ea4c68000"); // 0.001 ETH
    expect(calls[0]?.data.slice(0, 10)).toBe("0xd6febde8"); // buy(uint256,uint256)
    await waitFor(() =>
      expect(
        (
          screen.getByRole("button", {
            name: "Star Hat — owned",
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(true),
    );
    expect(screen.getByTestId("game-items").textContent).toContain("Owned");
  });

  it("buys a $GAME-priced item with an exact approval then buyWithToken", async () => {
    const TOKEN = "0x3333333333333333333333333333333333333333";
    ITEMS = [
      {
        sku: "orb-pass",
        name: "Orb Pass",
        priceWei: "0",
        maxSupply: 0,
        paymentToken: TOKEN,
        priceToken: "2500000000000000000",
        paymentSymbol: "GAME",
        paymentDecimals: 18,
      },
    ];
    show();
    const button = await screen.findByRole("button", {
      name: "Buy Orb Pass for 2.5 GAME",
    });
    fireEvent.click(button);
    await waitFor(() =>
      expect(mocks.sender.sendCalls).toHaveBeenCalledTimes(1),
    );
    const [calls] = mocks.sender.sendCalls.mock.calls[0] as [
      Array<{ to: string; data: string; value: string }>,
      number,
    ];
    expect(calls).toHaveLength(2);
    expect(calls[0]?.to).toBe(TOKEN);
    expect(calls[0]?.data.slice(0, 10)).toBe("0x095ea7b3"); // approve
    expect(calls[0]?.value).toBe("0x0");
    expect(calls[1]?.to).toBe(STORE);
    expect(calls[1]?.data.slice(0, 10)).toBe("0x3089448a"); // buyWithToken
    expect(calls[1]?.value).toBe("0x0");
    expect(calls[0]?.data.toLowerCase()).toContain(
      STORE.slice(2).toLowerCase(),
    );
  });

  it("shows an item the account already owns from the store", async () => {
    mocks.sender.readCall.mockResolvedValueOnce("0x2");
    show();
    const owned = await screen.findByRole("button", {
      name: "Star Hat — owned",
    });
    expect((owned as HTMLButtonElement).disabled).toBe(true);
    expect(owned.textContent).toBe("Owned ×2");
  });

  it("shows the sender's refusal without marking the item bought", async () => {
    mocks.sender.sendCalls.mockRejectedValueOnce(
      new Error("The passkey is on another network."),
    );
    show();
    fireEvent.click(
      screen.getByRole("button", { name: "Buy Star Hat for 0.001 ETH" }),
    );
    await waitFor(() =>
      expect(screen.getByTestId("toast").textContent).toContain(
        "another network",
      ),
    );
    expect(
      (
        screen.getByRole("button", {
          name: "Buy Star Hat for 0.001 ETH",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
    expect(
      screen.getByRole("button", { name: "Buy Star Hat for 0.001 ETH" })
        .textContent,
    ).not.toBe("Owned");
  });

  it("cannot buy without an available wallet or passkey", async () => {
    mocks.sender.isAvailable = () => false;
    show();
    const button = screen.getByRole("button", {
      name: "Buy Star Hat for 0.001 ETH",
    }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(screen.getByTestId("game-items").textContent).toContain(
      "Add a wallet or unlock your passkey",
    );
  });

  it("stays hidden when the build has no item store", async () => {
    vi.stubEnv("VITE_CREATON_ITEM_STORE", "");
    show();
    expect(screen.queryByTestId("game-items")).toBeNull();
  });
});
