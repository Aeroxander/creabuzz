import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "../../ui/toast";
import { GameTokenSale } from "./GameTokenSale";

const PRESALE = "0x4444444444444444444444444444444444444444";
const CURRENCY = "0x5555555555555555555555555555555555555555";
const TOKEN = {
  address: "0x3333333333333333333333333333333333333333",
  presale: PRESALE,
  pack: "100000000000000000000", // 100 ORB per click
  symbol: "ORB",
  paymentSymbol: "CREATE",
  paymentDecimals: 18,
};
const SALE = {
  sold: 100n * 10n ** 18n,
  cap: 1_000n * 10n ** 18n,
  price: 10n ** 16n, // 0.01 CREATE per ORB
  tokenDecimals: 18,
  currency: CURRENCY,
  closed: false,
  soldOut: false,
};

const mocks = vi.hoisted(() => ({
  sender: {
    kind: "passkey" as "passkey" | "wallet",
    isAvailable: (): boolean => true,
    sendCalls: vi.fn(),
  },
  readPresaleState: vi.fn(),
}));

vi.mock("../money/sender", () => ({ useSender: () => mocks.sender }));
vi.mock("../../lib/use-require-account", () => ({
  useRequireAccount: () => (action: () => void) => {
    action();
    return true;
  },
}));
vi.mock("./use-game-token", () => ({ useGameToken: () => TOKEN }));
vi.mock("@creaton/core/play/game-presale.ts", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@creaton/core/play/game-presale.ts")
  >()),
  readPresaleState: mocks.readPresaleState,
}));

function show() {
  return render(
    <ToastProvider>
      <GameTokenSale
        packageId={
          "e6cbc9e56411656ec6dd9db8dc63b481c11b75d8bd74bef4f4f5ab9786c261dc"
        }
      />
    </ToastProvider>,
  );
}

beforeEach(() => {
  vi.stubEnv("VITE_CREATON_CHAIN_ID", "4663");
  vi.stubEnv("VITE_CREATON_ITEM_RPC_URL", "https://rpc.example");
  mocks.sender.isAvailable = () => true;
  mocks.sender.sendCalls
    .mockReset()
    .mockResolvedValue({ txHash: "0xabc", status: "confirmed" });
  mocks.readPresaleState.mockReset().mockResolvedValue(SALE);
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

describe("the early token sale card", () => {
  it("reads the contract price and buys a pack with exact approval then buy(amount)", async () => {
    show();
    expect(await screen.findByTestId("game-token-sale-price")).toBeTruthy();
    expect(screen.getByTestId("game-token-sale-price").textContent).toContain(
      "100 ORB",
    );
    expect(screen.getByTestId("game-token-sale-price").textContent).toContain(
      "1 CREATE",
    );
    expect(
      screen.getByTestId("game-token-sale-progress").textContent,
    ).toContain("100 ORB");
    const button = screen.getByRole("button", {
      name: "Buy 100 ORB for 1 CREATE",
    });
    fireEvent.click(button);

    await waitFor(() =>
      expect(mocks.sender.sendCalls).toHaveBeenCalledTimes(1),
    );
    const [calls, chainId] = mocks.sender.sendCalls.mock.calls[0] as [
      Array<{ to: string; data: string; value: string }>,
      number,
    ];
    expect(chainId).toBe(4663);
    expect(calls).toHaveLength(2);
    expect(calls[0]?.to).toBe(CURRENCY);
    expect(calls[0]?.data.slice(0, 10)).toBe("0x095ea7b3"); // approve
    expect(calls[0]?.value).toBe("0x0");
    expect(calls[1]?.to).toBe(PRESALE);
    expect(calls[1]?.data.slice(0, 10)).toBe("0xd96a094a"); // buy(uint256)
    expect(BigInt(`0x${calls[1]?.data.slice(10)}`)).toBe(100n * 10n ** 18n);
    expect(await screen.findByTestId("game-token-sale-bought")).toBeTruthy();
    expect(screen.getByTestId("game-token-sale-bought").textContent).toContain(
      "100 ORB",
    );
  });

  it("shows sold out and offers no buy button", async () => {
    mocks.readPresaleState.mockResolvedValue({
      ...SALE,
      sold: SALE.cap,
      closed: true,
      soldOut: true,
    });
    show();
    expect(
      (await screen.findByTestId("game-token-sale-ended")).textContent,
    ).toContain("Sold out");
    expect(screen.queryByRole("button", { name: /Buy 100 ORB/ })).toBeNull();
  });

  it("hides a read failure behind a calm message, not a made-up price", async () => {
    mocks.readPresaleState.mockRejectedValue(new Error("network down"));
    show();
    expect(await screen.findByText(/could not be read/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Buy 100 ORB/ })).toBeNull();
  });
});
