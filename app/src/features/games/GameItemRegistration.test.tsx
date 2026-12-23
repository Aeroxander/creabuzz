import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "../../ui/toast";
import { GameItemRegistration } from "./GameItemRegistration";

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
    sendCalls: vi.fn(),
    connectedAddress: vi.fn(async (): Promise<string | null> => CREATOR),
    readCall: vi.fn(
      async (): Promise<string> =>
        `0x000000000000000000000000${CREATOR.slice(2)}`,
    ),
  },
}));

vi.mock("../money/sender", () => ({ useSender: () => mocks.sender }));
vi.mock("../../lib/use-require-account", () => ({
  useRequireAccount: () => (action: () => void) => {
    action();
    return true;
  },
}));
vi.mock("./use-game-items", () => ({ useGameItems: () => ITEMS }));

function show() {
  return render(
    <ToastProvider>
      <GameItemRegistration packageId={PACKAGE} />
    </ToastProvider>,
  );
}

beforeEach(() => {
  vi.stubEnv("VITE_CREATON_CHAIN_ID", "4663");
  vi.stubEnv("VITE_CREATON_ITEM_STORE", STORE);
  mocks.sender.isAvailable = () => true;
  mocks.sender.connectedAddress.mockReset().mockResolvedValue(CREATOR);
  mocks.sender.readCall
    .mockReset()
    .mockResolvedValue(`0x000000000000000000000000${CREATOR.slice(2)}`);
  mocks.sender.sendCalls
    .mockReset()
    .mockResolvedValue({ txHash: "0xabc", status: "confirmed" });
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

describe("the creator item registration card", () => {
  it("lets an attested creator register the manifest's items in one call", async () => {
    show();
    const button = await screen.findByRole("button", {
      name: "Register items",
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
    expect(calls).toHaveLength(1);
    expect(calls[0]?.to).toBe(STORE);
    expect(calls[0]?.data.slice(0, 10)).toBe("0xbd1d5a97"); // registerItems
    expect(calls[0]?.value).toBe("0x0");
  });

  it("stays hidden when the connected account is not the attested creator", async () => {
    mocks.sender.readCall.mockResolvedValue(
      `0x000000000000000000000000${OTHER.slice(2)}`,
    );
    show();
    await waitFor(() => expect(mocks.sender.readCall).toHaveBeenCalled());
    expect(screen.queryByTestId("game-item-registration")).toBeNull();
  });

  it("stays hidden without a connected account or a store", async () => {
    mocks.sender.connectedAddress.mockResolvedValue(null);
    const { unmount } = show();
    await waitFor(() => expect(mocks.sender.readCall).not.toHaveBeenCalled());
    unmount();
    vi.stubEnv("VITE_CREATON_ITEM_STORE", "");
    show();
    expect(screen.queryByTestId("game-item-registration")).toBeNull();
  });
});
