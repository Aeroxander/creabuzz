import { cleanup, render, screen } from "@testing-library/react";
import { gameItemTokenId } from "@creaton/core/play/game-items.ts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CreatorEarnings } from "./CreatorEarnings";

const PACKAGE =
  "e6cbc9e56411656ec6dd9db8dc63b481c11b75d8bd74bef4f4f5ab9786c261dc";
const STORE = "0x1111111111111111111111111111111111111111";
const CREATOR = "0x2222222222222222222222222222222222222222";
const OTHER = "0x9999999999999999999999999999999999999999";
const ITEMS = [
  {
    sku: "star-hat",
    name: "Star Hat",
    priceWei: "1000000000000000",
    maxSupply: 100,
  },
];

const mocks = vi.hoisted(() => ({
  sender: {
    kind: "passkey" as "passkey" | "wallet",
    isAvailable: (): boolean => true,
    connectedAddress: vi.fn(async (): Promise<string | null> => CREATOR),
    readCall: vi.fn(
      async (): Promise<string> =>
        `0x000000000000000000000000${CREATOR.slice(2)}`,
    ),
  },
  readItemSales: vi.fn(),
}));
vi.mock("../money/sender", () => ({ useSender: () => mocks.sender }));
vi.mock("./use-game-items", () => ({ useGameItems: () => ITEMS }));
vi.mock("@creaton/core/play/item-earnings.ts", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@creaton/core/play/item-earnings.ts")
  >()),
  readItemSales: mocks.readItemSales,
}));

function show() {
  return render(<CreatorEarnings packageId={PACKAGE} />);
}

beforeEach(() => {
  vi.stubEnv("VITE_CREATON_CHAIN_ID", "4663");
  vi.stubEnv("VITE_CREATON_ITEM_STORE", STORE);
  vi.stubEnv("VITE_CREATON_ITEM_RPC_URL", "https://rpc.example");
  mocks.sender.connectedAddress.mockReset().mockResolvedValue(CREATOR);
  mocks.sender.readCall
    .mockReset()
    .mockResolvedValue(`0x000000000000000000000000${CREATOR.slice(2)}`);
  mocks.readItemSales.mockReset().mockResolvedValue({
    fromBlock: 1,
    toBlock: 100,
    sales: [
      {
        tokenId: BigInt(gameItemTokenId(PACKAGE, "star-hat")),
        buyer: "0x3333333333333333333333333333333333333333",
        quantity: 1n,
        paid: 150n * 10n ** 16n,
        platformFee: 75n * 10n ** 16n,
        paymentToken: "0x0000000000000000000000000000000000000000",
        matchKey: "0x" + "0".repeat(64),
        host: "0x0000000000000000000000000000000000000000",
        hostShareBps: 0,
        hostShare: 0n,
        blockNumber: 50,
        transactionHash: "0x1",
        logIndex: 0,
      },
    ],
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

describe("the creator earnings panel", () => {
  it("shows recent sales for the attested creator", async () => {
    show();
    expect(await screen.findByTestId("creator-earning-star-hat")).toBeTruthy();
    expect(screen.getByTestId("creator-earnings").textContent).toContain(
      "1.5 ETH gross",
    );
    expect(screen.getByTestId("creator-earnings").textContent).toContain(
      "0.75 ETH fee",
    );
    expect(screen.getByTestId("creator-earnings").textContent).toContain(
      "0.75 ETH net",
    );
    expect(mocks.readItemSales).toHaveBeenCalledWith(
      expect.objectContaining({
        store: STORE,
        creator: CREATOR,
        windowBlocks: 100_000,
      }),
    );
  });

  it("stays hidden for a connected account that is not the attested creator", async () => {
    mocks.sender.readCall.mockResolvedValue(
      `0x000000000000000000000000${OTHER.slice(2)}`,
    );
    show();
    await vi.waitFor(() => expect(mocks.sender.readCall).toHaveBeenCalled());
    expect(screen.queryByTestId("creator-earnings")).toBeNull();
    expect(mocks.readItemSales).not.toHaveBeenCalled();
  });

  it("shows an honest empty state when there are no recent sales", async () => {
    mocks.readItemSales.mockResolvedValue({
      fromBlock: 1,
      toBlock: 100,
      sales: [],
    });
    show();
    expect(await screen.findByTestId("creator-earnings-empty")).toBeTruthy();
  });
});
