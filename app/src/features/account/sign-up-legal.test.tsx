// The legal boxes at sign-up: the age box and the terms box gate every press that makes an account, and the terms box says
// "Posts and votes are public." The sentence is legal text: it is compared with its literal, never with the app's constant.
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { wrap } from "../../../tests/helpers/money-harness";
import { SignUpPage } from "./SignUpPage";

const arrived: unknown[] = [];
const passkey = vi.hoisted(() => ({ available: false }));

vi.mock("@creaton/core/account/platform-passkey", () => ({
  platformPasskeyAvailable: async () => passkey.available,
}));
vi.mock(
  "../../lib/relay",
  async () => (await import("../../../tests/helpers/money-harness")).relayMock,
);
vi.mock("@creaton/core/client/identity", () => ({
  getOrCreateIdentity: () => ({}),
  userPubkey: () => "b".repeat(64),
  importIdentity: () => {},
}));
vi.mock("@creaton/core/account/policy-acceptance", () => ({
  recordSignUpTerms: () => {},
}));
vi.mock("../../lib/profile-save", () => ({ saveName: async () => {} }));
vi.mock("../../lib/account", () => ({ announceAccountChange: () => {} }));
// A server that asks for both: the terms and privacy note, and the age box.
vi.mock("./use-join-policy", () => ({
  useJoinPolicy: () => ({
    state: {
      status: "ready",
      policy: {
        terms_markdown: "# Terms",
        privacy_markdown: "# Privacy",
        age_attestation_required: true,
        version: "1",
      },
    },
    reload: () => {},
  }),
}));
vi.mock("@tanstack/react-router", async (actual) => ({
  ...(await actual<object>()),
  useNavigate: () => (to: unknown) => {
    arrived.push(to);
    return Promise.resolve();
  },
  Link: ({ children }: { children: ReactNode }) => (
    <a href="/week">{children}</a>
  ),
}));

afterEach(() => {
  cleanup();
  arrived.length = 0;
  passkey.available = false;
});

const pressOf = async () =>
  (await screen.findByTestId("onboarding-create")) as HTMLButtonElement;

describe("the sign-up legal boxes", () => {
  it("keep the press off until both the age box and the terms box are ticked", async () => {
    wrap(<SignUpPage />);
    const press = await pressOf();
    const age = screen.getByTestId("onboarding-policy-age");
    const agree = screen.getByTestId("onboarding-policy-agree");
    expect(press.disabled).toBe(true);
    fireEvent.click(age);
    expect(press.disabled).toBe(true);
    fireEvent.click(age);
    fireEvent.click(agree);
    expect(press.disabled).toBe(true);
    fireEvent.click(age);
    expect(press.disabled).toBe(false);
  });

  it("hold the passkey press, the one a phone sees first, until both boxes are ticked", async () => {
    passkey.available = true;
    wrap(<SignUpPage />);
    const press = (await screen.findByTestId(
      "onboarding-passkey",
    )) as HTMLButtonElement;
    expect(press.disabled).toBe(true);
    fireEvent.click(screen.getByTestId("onboarding-policy-age"));
    expect(press.disabled).toBe(true);
    fireEvent.click(screen.getByTestId("onboarding-policy-agree"));
    expect(press.disabled).toBe(false);
  });

  it("hold the sign-in press too, even with a recovery key typed", async () => {
    wrap(<SignUpPage />);
    fireEvent.click(await screen.findByTestId("onboarding-signin"));
    fireEvent.change(await screen.findByTestId("onboarding-signin-key"), {
      target: { value: "a recovery key" },
    });
    const press = screen.getByTestId(
      "onboarding-signin-submit",
    ) as HTMLButtonElement;
    expect(press.disabled).toBe(true);
    fireEvent.click(screen.getByTestId("onboarding-policy-age"));
    expect(press.disabled).toBe(true);
    fireEvent.click(screen.getByTestId("onboarding-policy-agree"));
    expect(press.disabled).toBe(false);
  });

  it("make no account from a press with the boxes empty, and make one once they are ticked", async () => {
    wrap(<SignUpPage next="/start" />);
    const press = await pressOf();
    fireEvent.click(press);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(arrived).toEqual([]);
    fireEvent.click(screen.getByTestId("onboarding-policy-age"));
    fireEvent.click(screen.getByTestId("onboarding-policy-agree"));
    fireEvent.click(press);
    await waitFor(() => expect(arrived).toEqual([{ to: "/start" }]));
  });

  it("say that posts and votes are public, in the terms box", async () => {
    wrap(<SignUpPage />);
    await pressOf();
    const label = screen
      .getByTestId("onboarding-policy-agree")
      .closest("label");
    expect(label?.textContent ?? "").toContain("Posts and votes are public.");
  });
});
