// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { request } from "./api";
import { AdminDashboard, type SignInNeed } from "./embed";
import { adaptStylesheetForShadow } from "./embed-style";
import rawStyles from "./styles.css?inline";

// What the document held before the dashboard's module was even imported: a
// stylesheet added to the page when the module loads would show up against it.
const documentBeforeImport = vi.hoisted(() => ({
  head: document.head.innerHTML,
  body: document.body.innerHTML,
}));

const ADMIN = "https://admin.example.test";

const REPORT = {
  id: "r1",
  communityId: "c1",
  communityHost: "club.example.test",
  reporterPubkey: "a".repeat(64),
  targetKind: "event",
  target: "b".repeat(64),
  reportType: "spam",
  status: "open",
  createdAt: "2026-11-01T10:00:00Z",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn(async () => json([REPORT]));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function mount(overrides: Partial<Parameters<typeof AdminDashboard>[0]> = {}) {
  const props = {
    origin: ADMIN,
    sign: vi.fn(async () => "Nostr injected"),
    pathname: "/admin",
    navigate: vi.fn(),
    ...overrides,
  };
  const view = render(<AdminDashboard {...props} />);
  const host = view.getByTestId("admin-dashboard-host");
  return { ...view, ...props, host };
}

describe("style isolation", () => {
  it("applies the stylesheet inside the shadow root and nowhere in the document", async () => {
    const { host, container } = mount();
    await waitFor(() =>
      expect(host.shadowRoot?.querySelector("style")).not.toBeNull(),
    );

    const style = host.shadowRoot?.querySelector("style");
    expect(style?.textContent).toContain(".app-header");
    // Nothing reaches the page's head, and the page's body holds only the
    // host element (inside the test container).
    expect(document.head.innerHTML).toBe(documentBeforeImport.head);
    expect(documentBeforeImport.body).toBe("");
    expect(
      document.querySelectorAll("style, link[rel=stylesheet]"),
    ).toHaveLength(0);
    expect(document.body.children).toHaveLength(1);
    expect(container.children).toHaveLength(1);
    // The dashboard's markup is in the shadow tree, not the light one.
    expect(host.querySelector(".app")).toBeNull();
    expect(host.shadowRoot?.querySelector(".app")).not.toBeNull();
  });

  it("re-aims the document-level rules at the shadow host and wrapper", () => {
    expect(rawStyles).toMatch(/^:root\b/m);
    expect(rawStyles).toMatch(/^body\b/m);
    const adapted = adaptStylesheetForShadow(rawStyles);
    // `:root` and `body` match nothing inside a shadow tree.
    expect(adapted).toMatch(/^:root,\n:host \{/m);
    expect(adapted).not.toMatch(/^body\b/m);
    expect(adapted).toMatch(/^\.admin-embed \{\n {2}margin: 0;/m);
    expect(adapted).toMatch(/^main,\n\.admin-embed-main \{/m);
    // The media-query copy of `main` is re-aimed too.
    expect(adapted).toMatch(/^ {2}main,\n\.admin-embed-main \{/m);
    // Nothing else is renamed: the other selectors that merely contain these words are left alone.
    expect(adapted).toContain(".feedback-main-link {");
  });

  it("re-aims them the same way in a build's minified stylesheet", () => {
    const adapted = adaptStylesheetForShadow(
      ":root{color:red}*{box-sizing:border-box}body{margin:0}main{width:1px}@media (max-width:720px){main{width:2px}h1{font-size:1px}}.feedback-main-link{color:blue}",
    );
    expect(adapted).toContain(":root,\n:host{color:red}");
    expect(adapted).toContain(".admin-embed{margin:0}");
    expect(adapted).toContain("main,\n.admin-embed-main{width:1px}");
    expect(adapted).toContain("{main,\n.admin-embed-main{width:2px}");
    expect(adapted).toContain(".feedback-main-link{color:blue}");
    expect(adapted).not.toMatch(/(^|\})body\{/);
  });

  it("mounts into a page that already has its own main landmark", async () => {
    const { host } = mount();
    await waitFor(() =>
      expect(host.shadowRoot?.querySelector("h1")).not.toBeNull(),
    );
    expect(host.shadowRoot?.querySelector("main")).toBeNull();
    const region = host.shadowRoot?.querySelector("section.admin-embed-main");
    expect(region?.getAttribute("aria-label")).toBe("Moderation dashboard");
  });
});

describe("embedded behaviour", () => {
  it("loads from the admin origin with the host's signature, and shows it", async () => {
    const { host, sign } = mount();
    await waitFor(() =>
      expect(host.shadowRoot?.textContent).toContain("club.example.test"),
    );
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${ADMIN}/api/admin/v1/reports?status=open&limit=100`);
    expect(init.credentials).toBe("omit");
    expect(init.headers.authorization).toBe("Nostr injected");
    expect(sign).toHaveBeenCalledWith(url, "GET", undefined);
    // No unauthenticated probe goes out first.
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("builds links under the host's base path and moves through the host's router", async () => {
    const { host, navigate } = mount({ pathname: "/admin/reports" });
    await waitFor(() =>
      expect(host.shadowRoot?.querySelector("a.card-link")).not.toBeNull(),
    );
    const link =
      host.shadowRoot?.querySelector<HTMLAnchorElement>("a.card-link");
    expect(link?.getAttribute("href")).toBe("/admin/reports/r1");
    expect(
      host.shadowRoot
        ?.querySelector("a.nav-link[aria-current=page]")
        ?.getAttribute("href"),
    ).toBe("/admin/reports");

    // A modified click keeps the browser's own behaviour (new tab): the
    // link must not cancel it. (This listener runs after the link's own and
    // only stops jsdom from trying to navigate.)
    let cancelledByLink: boolean | undefined;
    host.shadowRoot?.addEventListener("click", (event) => {
      cancelledByLink = event.defaultPrevented;
      event.preventDefault();
    });
    act(() => {
      link?.dispatchEvent(
        new MouseEvent("click", {
          bubbles: true,
          cancelable: true,
          ctrlKey: true,
        }),
      );
    });
    expect(cancelledByLink).toBe(false);
    expect(navigate).not.toHaveBeenCalled();

    act(() => link?.click());
    expect(navigate).toHaveBeenCalledWith("/admin/reports/r1");
  });

  it("shows the page the host's address names", async () => {
    const detail = { ...REPORT, message: null };
    fetchMock.mockResolvedValue(json(detail));
    const { host } = mount({ pathname: "/admin/reports/r1" });
    await waitFor(() =>
      expect(host.shadowRoot?.querySelector("h1")?.textContent).toBe(
        "Report detail",
      ),
    );
    expect(fetchMock.mock.calls[0][0]).toBe(`${ADMIN}/api/admin/v1/reports/r1`);
    expect(
      host.shadowRoot?.querySelector("a.back-link")?.getAttribute("href"),
    ).toBe("/admin/reports");
  });

  it("asks the host to unlock when nothing can be signed, and reloads on retry", async () => {
    let locked = true;
    const needs: (SignInNeed | null)[] = [];
    const { host } = mount({
      sign: vi.fn(async () => {
        if (locked) throw new Error("Unlock your passkey.");
        return "Nostr injected";
      }),
      onNeedSignIn: (need) => needs.push(need),
    });
    await waitFor(() => expect(needs.at(-1)).not.toBeNull());
    const need = needs.at(-1);
    expect(need?.message).toBe("Unlock your passkey.");
    expect(fetchMock).not.toHaveBeenCalled();
    // The dashboard itself still offers a way on (Retry), never a dead end.
    expect(host.shadowRoot?.textContent).toContain("Retry");

    locked = false;
    act(() => need?.retry());
    expect(needs.at(-1)).toBeNull();
    await waitFor(() =>
      expect(host.shadowRoot?.textContent).toContain("club.example.test"),
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("puts the API back to its standalone defaults when it unmounts", async () => {
    const { host, unmount } = mount();
    await waitFor(() => expect(host.shadowRoot?.textContent).toContain("club"));
    unmount();
    fetchMock.mockClear();
    Object.assign(window, {
      nostr: {
        signEvent: async (event: object) => ({ ...event, id: "i", sig: "s" }),
      },
    });
    await request("/reports", "nip98");
    expect(fetchMock.mock.calls[0][0]).toBe("/api/admin/v1/reports");
    Reflect.deleteProperty(window, "nostr");
  });
});
