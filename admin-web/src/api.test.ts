// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ApiFailure,
  configureAdminApi,
  mutate,
  probeAuthMode,
  request,
  SigningFailure,
} from "./api";

type SignArgs = [url: string, method: string, body?: Uint8Array];

const ADMIN = "https://admin.example.test";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn(async () => json([]));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  configureAdminApi(null);
  vi.unstubAllGlobals();
  Reflect.deleteProperty(window, "nostr");
});

/// A NIP-07 stand-in that signs nothing real and records what it was asked to.
function stubExtension() {
  const signed: { tags: string[][] }[] = [];
  Object.assign(window, {
    nostr: {
      signEvent: async (event: { tags: string[][] }) => {
        signed.push(event);
        return { ...event, id: "i".repeat(64), sig: "s".repeat(128) };
      },
    },
  });
  return signed;
}

function decode(header: string): { kind: number; tags: string[][] } {
  return JSON.parse(atob(header.replace(/^Nostr /, "")));
}

function tag(event: { tags: string[][] }, name: string): string | undefined {
  return event.tags.find((entry) => entry[0] === name)?.[1];
}

describe("standalone defaults", () => {
  it("calls its own origin by a relative URL and signs with the extension", async () => {
    const signed = stubExtension();
    await request("/reports?status=open", "nip98");

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/admin/v1/reports?status=open");
    expect(init.credentials).toBe("same-origin");
    // The header carries the event the extension signed.
    expect(decode(init.headers.authorization)).toMatchObject({ kind: 27235 });
    expect(signed).toHaveLength(1);
    expect(tag(signed[0], "u")).toBe(
      `${location.protocol}//${location.host}/api/admin/v1/reports?status=open`,
    );
    expect(tag(signed[0], "method")).toBe("GET");
    expect(tag(signed[0], "nonce")).toMatch(/^[0-9a-f]{32}$/);
    expect(tag(signed[0], "payload")).toBeUndefined();
  });

  it("signs a payload hash over the exact bytes a mutation sends", async () => {
    const signed = stubExtension();
    await mutate("/feedback/f1", "PATCH", { status: "reviewed" }, "nip98");

    const init = fetchMock.mock.calls[0][1];
    const digest = await crypto.subtle.digest("SHA-256", init.body);
    const expected = Array.from(new Uint8Array(digest), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");
    expect(tag(signed[0], "payload")).toBe(expected);
    expect(tag(signed[0], "method")).toBe("PATCH");
  });

  it("gives every signature its own nonce", async () => {
    const signed = stubExtension();
    await request("/reports", "nip98");
    await request("/reports", "nip98");
    expect(tag(signed[0], "nonce")).not.toBe(tag(signed[1], "nonce"));
  });

  it("probes on its own origin", async () => {
    fetchMock.mockResolvedValueOnce(new Response("{}", { status: 401 }));
    await expect(probeAuthMode()).resolves.toBe("nip98");
    expect(fetchMock.mock.calls[0][0]).toBe("/api/admin/v1/reports");
  });
});

describe("configured for another origin", () => {
  it("calls the admin origin, signs that URL, and sends no cookies", async () => {
    const sign = vi.fn(async (..._args: SignArgs) => "Nostr injected");
    configureAdminApi({ origin: ADMIN, sign });
    await request("/reports?status=open", "nip98");

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${ADMIN}/api/admin/v1/reports?status=open`);
    expect(init.credentials).toBe("omit");
    expect(init.headers.authorization).toBe("Nostr injected");
    // The URL the server verifies is the admin origin, never this page's.
    expect(sign).toHaveBeenCalledWith(
      `${ADMIN}/api/admin/v1/reports?status=open`,
      "GET",
      undefined,
    );
  });

  it("does not touch window.nostr", async () => {
    const signed = stubExtension();
    configureAdminApi({ origin: ADMIN, sign: async () => "Nostr injected" });
    await request("/reports", "nip98");
    expect(signed).toHaveLength(0);
  });

  it("hands the signer the exact body bytes of a mutation", async () => {
    const sign = vi.fn(async (..._args: SignArgs) => "Nostr injected");
    configureAdminApi({ origin: ADMIN, sign });
    await mutate("/feedback/f1", "PATCH", { status: "archived" }, "nip98");

    const body = sign.mock.calls[0][2];
    expect(new TextDecoder().decode(body)).toBe('{"status":"archived"}');
    expect(fetchMock.mock.calls[0][1].body).toBe(body);
  });

  it("signs again and retries exactly once on a 401", async () => {
    const sign = vi.fn(async (..._args: SignArgs) => "Nostr injected");
    configureAdminApi({ origin: ADMIN, sign });
    fetchMock
      .mockResolvedValueOnce(json({}, 401))
      .mockResolvedValueOnce(json([{ id: "r1" }]));
    await expect(request("/reports", "nip98")).resolves.toEqual([{ id: "r1" }]);
    expect(sign).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("surfaces a second 401 instead of looping", async () => {
    const sign = vi.fn(async (..._args: SignArgs) => "Nostr injected");
    configureAdminApi({ origin: ADMIN, sign });
    fetchMock.mockResolvedValue(json({}, 401));
    await expect(request("/reports", "nip98")).rejects.toMatchObject({
      status: 401,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("reports a request it could not sign, and sends nothing", async () => {
    const onSignInNeeded = vi.fn();
    configureAdminApi({
      origin: ADMIN,
      sign: async () => {
        throw new Error("Unlock your passkey.");
      },
      onSignInNeeded,
    });
    const failure = (await request("/reports", "nip98").catch(
      (reason) => reason,
    )) as Error;
    expect(failure).toBeInstanceOf(SigningFailure);
    expect(failure.message).toBe("Unlock your passkey.");
    expect(onSignInNeeded).toHaveBeenCalledWith(failure);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("a 401 followed by a signer that can no longer sign is a signing problem, with one request sent", async () => {
    const onSignInNeeded = vi.fn();
    let signed = 0;
    configureAdminApi({
      origin: ADMIN,
      sign: async () => {
        if (signed++ > 0) throw new Error("Unlock your passkey.");
        return "Nostr injected";
      },
      onSignInNeeded,
    });
    fetchMock.mockResolvedValue(json({}, 401));
    const failure = (await request("/reports", "nip98").catch(
      (reason) => reason,
    )) as Error;
    expect(failure).toBeInstanceOf(SigningFailure);
    expect(onSignInNeeded).toHaveBeenCalledWith(failure);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("refuses an origin that is not http or https, so no URL turns relative", () => {
    const sign = async () => "Nostr injected";
    expect(() =>
      configureAdminApi({ origin: "data:text/plain,x", sign }),
    ).toThrow();
    expect(() =>
      configureAdminApi({ origin: "javascript:alert(1)", sign }),
    ).toThrow();
    expect(() => configureAdminApi({ origin: ADMIN, sign })).not.toThrow();
  });

  it("keeps a refusal as an ApiFailure, not a signing problem", async () => {
    configureAdminApi({ origin: ADMIN, sign: async () => "Nostr injected" });
    fetchMock.mockResolvedValueOnce(
      json({ error: { message: "Not allowed" } }, 403),
    );
    const failure = (await request("/reports", "nip98").catch(
      (reason) => reason,
    )) as Error;
    expect(failure).toBeInstanceOf(ApiFailure);
    expect(failure.message).toBe("Not allowed");
  });

  it("goes back to the standalone defaults when reset", async () => {
    configureAdminApi({ origin: ADMIN, sign: async () => "Nostr injected" });
    configureAdminApi(null);
    stubExtension();
    await request("/reports", "nip98");
    expect(fetchMock.mock.calls[0][0]).toBe("/api/admin/v1/reports");
  });

  it("keeps cookies for an origin that is this page's own", async () => {
    configureAdminApi({
      origin: location.origin,
      sign: async () => "Nostr injected",
    });
    await request("/reports", "nip98");
    expect(fetchMock.mock.calls[0][1].credentials).toBe("same-origin");
  });
});
