// Under a failed read, a locked passkey account is offered Unlock (Try again would fail the same way) and the read is
// repeated once it opens; every other failure keeps Try again.
import { SIGNING_BLOCKED_MESSAGE } from "@creaton/core/client/nostr-signer.ts";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ locked: true, unlocks: 0 }));
vi.mock("../../lib/account", () => ({
  useAccount: () => ({ pubkey: "a".repeat(64), locked: state.locked }),
}));
vi.mock("@creaton/core/account/passkey-identity.ts", async (importActual) => ({
  ...(await importActual<object>()),
  signInPasskeyIdentity: async () => {
    state.unlocks += 1;
  },
}));

import { RetryAction } from "./RetryAction";

afterEach(() => {
  cleanup();
  state.locked = true;
  state.unlocks = 0;
});

describe("RetryAction", () => {
  it("offers Unlock for a locked passkey and repeats the read once it is unlocked", async () => {
    const retry = vi.fn();
    render(
      <RetryAction
        error={new Error(SIGNING_BLOCKED_MESSAGE)}
        onRetry={retry}
      />,
    );
    expect(screen.queryByText("Try again")).toBeNull();
    fireEvent.click(screen.getByTestId("read-unlock"));
    await vi.waitFor(() => expect(retry).toHaveBeenCalledTimes(1));
    expect(state.unlocks).toBe(1);
  });

  it("keeps Try again when the account is not locked", () => {
    state.locked = false;
    const retry = vi.fn();
    render(
      <RetryAction
        error={new Error(SIGNING_BLOCKED_MESSAGE)}
        onRetry={retry}
      />,
    );
    expect(screen.queryByTestId("read-unlock")).toBeNull();
    fireEvent.click(screen.getByText("Try again"));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("keeps Try again for a failure that is not about signing, even when locked", () => {
    const retry = vi.fn();
    render(<RetryAction error={new Error("HTTP 500")} onRetry={retry} />);
    expect(screen.queryByTestId("read-unlock")).toBeNull();
    fireEvent.click(screen.getByText("Try again"));
    expect(retry).toHaveBeenCalledTimes(1);
  });
});
