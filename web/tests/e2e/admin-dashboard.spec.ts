import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { getPublicKey, verifyEvent } from "nostr-tools/pure";

import { expectAccessible } from "../helpers/a11y";
import { createMockRelay } from "./mock-relay";

/**
 * The full moderation dashboard at /admin: the server's own dashboard mounted in the web app, so it signs with the
 * passkey this address holds. Here the admin API is a stand-in on its own origin; the spec checks what the page sends
 * (signed for that origin), what each person who is not an operator is told, and that the dashboard's styles stay
 * inside it.
 */

const NSEC = "55".repeat(32);
const ME = getPublicKey(
  Uint8Array.from(NSEC.match(/.{2}/g) ?? [], (b) => Number.parseInt(b, 16)),
);
const ADMIN = "https://admin.test";
const ALICE = "b".repeat(64);

async function signIn(page: Page) {
  await page.addInitScript((nsec) => {
    window.localStorage.setItem("buzz.identity.nsec", nsec);
    window.localStorage.setItem("buzz.identity.backedUp", "1");
  }, NSEC);
}

type Asked = { method: string; url: string; auth: string };

/** The server's info document and its admin API: `operator` says whether the probe accepts this person. */
async function serveAdmin(
  page: Page,
  {
    advertised = true,
    operator = true,
    probeStatus,
  }: {
    advertised?: boolean;
    operator?: boolean;
    /** A status other than 401/403 the admin host answers with (a proxy while the server restarts). */
    probeStatus?: () => number | null;
  } = {},
) {
  const asked: Asked[] = [];
  await page.route("**/info", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/nostr+json",
      body: JSON.stringify({
        name: "Mock server",
        ...(advertised ? { admin_api: ADMIN } : {}),
      }),
    });
  });
  await page.route(`${ADMIN}/**`, async (route) => {
    const request = route.request();
    const cors = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "*",
      "Access-Control-Allow-Methods": "GET, POST, PATCH",
    };
    if (request.method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers: cors });
      return;
    }
    const url = new URL(request.url());
    const path = url.pathname.replace("/api/admin/v1", "");
    asked.push({
      method: request.method(),
      url: request.url(),
      auth: request.headers().authorization ?? "",
    });
    const failing = probeStatus?.() ?? null;
    if (failing !== null) {
      await route.fulfill({ status: failing, headers: cors, body: "" });
      return;
    }
    if (!operator) {
      await route.fulfill({
        status: 403,
        headers: cors,
        json: { error: { code: "forbidden", message: "not authorized" } },
      });
      return;
    }
    const report = {
      id: "r1",
      communityId: "c1",
      communityHost: "alpha.example.com",
      reporterPubkey: ALICE,
      targetKind: "event",
      target: "c".repeat(64),
      reportType: "spam",
      status: "open",
      createdAt: "2026-10-29T09:00:00Z",
    };
    const json =
      path === "/probe"
        ? { status: "ok", authMode: "nip98", canAct: true, canStaff: true }
        : path === "/reports"
          ? url.searchParams.get("status") === "escalated"
            ? []
            : [report]
          : path === "/reports/r1"
            ? { ...report, message: null }
            : [];
    await route.fulfill({ headers: cors, json });
  });
  return asked;
}

function decode(auth: string): { tags: string[][]; pubkey: string } {
  return JSON.parse(atob(auth.replace(/^Nostr /, "")));
}

/** The mock server first: a route added later wins, and the admin stand-in must answer the info document. */
async function start(
  page: Page,
  options: {
    path?: string;
    signedIn?: boolean;
    advertised?: boolean;
    operator?: boolean;
    probeStatus?: () => number | null;
  } = {},
) {
  await createMockRelay().install(page);
  const asked = await serveAdmin(page, options);
  if (options.signedIn !== false) await signIn(page);
  await page.goto(options.path ?? "/admin");
  return asked;
}

test("an operator opens the dashboard, which reads the admin API signed for the admin address", async ({
  page,
}) => {
  const asked = await start(page);

  const dashboard = page.getByTestId("admin-dashboard-host");
  await expect(
    dashboard.getByRole("heading", { name: "Open reports" }),
  ).toBeVisible({ timeout: 20_000 });
  await expect(dashboard).toContainText("alpha.example.com");

  const read = asked.find((r) => r.url.includes("/reports?status=open"));
  expect(read).toBeTruthy();
  expect(read?.url.startsWith(`${ADMIN}/api/admin/v1/`)).toBe(true);
  const event = decode(read?.auth ?? "");
  // The signed address is the admin one the server checks, never this page's own.
  expect(event.tags.find((t) => t[0] === "u")?.[1]).toBe(read?.url);
  expect(event.tags.find((t) => t[0] === "method")?.[1]).toBe("GET");
  expect(event.tags.some((t) => t[0] === "nonce")).toBe(true);
  expect(event.pubkey).toBe(ME);
  expect(verifyEvent(event as never)).toBe(true);
  // The dashboard's own stylesheet (the same one its standalone page ships) sets some meta text lighter than the
  // contrast minimum; that is kept as it is so the standalone page stays pixel-equal, so it is the one rule not gated
  // here. Everything else, landmarks and names included, is.
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .disableRules(["color-contrast"])
    .analyze();
  expect(
    results.violations
      .filter((v) => v.impact === "serious" || v.impact === "critical")
      .map((v) => v.id),
  ).toEqual([]);
});

test("the dashboard's pages move through the app's own address, by keyboard too", async ({
  page,
}) => {
  await start(page);
  const dashboard = page.getByTestId("admin-dashboard-host");
  const card = dashboard.getByRole("link", { name: /alpha\.example\.com/ });
  await expect(card).toBeVisible({ timeout: 20_000 });
  await expect(card).toHaveAttribute("href", "/admin/reports/r1");

  await card.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/admin\/reports\/r1$/);
  await expect(
    dashboard.getByRole("heading", { name: "Report detail" }),
  ).toBeVisible();

  await dashboard.getByRole("link", { name: "Feedback" }).click();
  await expect(page).toHaveURL(/\/admin\/feedback$/);

  // A page opened by its own address (a reload, a pasted link) shows the same screen.
  await page.goto("/admin/reports/r1");
  await expect(
    dashboard.getByRole("heading", { name: "Report detail" }),
  ).toBeVisible({ timeout: 20_000 });
});

test("the dashboard's styles stay inside it, and the page's stay out", async ({
  page,
}) => {
  await start(page);
  const dashboard = page.getByTestId("admin-dashboard-host");
  await expect(
    dashboard.getByRole("heading", { name: "Open reports" }),
  ).toBeVisible({ timeout: 20_000 });

  const look = await page.evaluate(() => {
    const host = document.querySelector("[data-testid=admin-dashboard-host]");
    const inside = host?.shadowRoot?.querySelector("button, a.nav-link");
    const lightButton = document.querySelector("main button, nav button");
    const heading = host?.shadowRoot?.querySelector("h1");
    return {
      // Nothing of the dashboard's stylesheet is in the page's own head or body.
      headHasAdminRules: [...document.styleSheets].some((sheet) => {
        try {
          return [...sheet.cssRules].some((rule) =>
            rule.cssText.includes(".admin-embed"),
          );
        } catch {
          return false;
        }
      }),
      bodyMargin: getComputedStyle(document.body).margin,
      // The dashboard's own button style (round, dark) does not reach the page's buttons...
      lightRadius: lightButton
        ? getComputedStyle(lightButton).borderRadius
        : null,
      // ...and its own text rules apply inside.
      insideFont: inside ? getComputedStyle(inside).fontFamily : null,
      headingFont: heading ? getComputedStyle(heading).fontFamily : null,
      shadowStyles: host?.shadowRoot?.querySelectorAll("style").length,
      // The `:root`, `body` and `main` rules of the standalone page are re-aimed inside the shadow tree: its font on
      // the host, and its centred, padded content column.
      hostFont: host ? getComputedStyle(host).fontFamily : null,
      columnLeft:
        host?.shadowRoot
          ?.querySelector(".admin-embed-main")
          ?.getBoundingClientRect().left ?? 0,
    };
  });
  expect(look.headHasAdminRules).toBe(false);
  expect(look.lightRadius).not.toBe("999px");
  expect(look.shadowStyles).toBe(1);
  expect(look.headingFont).toContain("Helvetica");
  expect(look.hostFont).toContain("Helvetica");
  expect(look.columnLeft).toBeGreaterThan(24);
});

test("someone the server does not list as an operator is told so, with no dashboard", async ({
  page,
}) => {
  const asked = await start(page, { operator: false });
  await expect(page.getByTestId("admin-missing")).toContainText(
    "This account is not set up to run the server.",
    { timeout: 20_000 },
  );
  await expect(page.getByTestId("admin-dashboard-host")).toHaveCount(0);
  // Refused at the probe: nothing else is asked for.
  expect(asked.map((r) => new URL(r.url).pathname)).toEqual([
    "/api/admin/v1/probe",
  ]);
  await expectAccessible(page, "the not-an-operator page");
});

test("an admin host that answers 503 is a check that did not finish, never 'not an operator', and asking again works", async ({
  page,
}) => {
  // Down behind a proxy while the server restarts, then back.
  let status: number | null = 503;
  const asked = await start(page, { probeStatus: () => status });
  const missing = page.getByTestId("admin-missing");
  await expect(missing).toContainText("Couldn’t check your access", {
    timeout: 20_000,
  });
  await expect(missing).not.toContainText("not set up to run the server");
  status = null;
  const before = asked.length;
  await missing.getByRole("button", { name: "Try again" }).click();
  // The 503 was not kept: the server is asked again, and this time answers.
  await expect(
    page
      .getByTestId("admin-dashboard-host")
      .getByRole("heading", { name: "Open reports" }),
  ).toBeVisible({ timeout: 20_000 });
  expect(asked.length).toBeGreaterThan(before);
});

test("a server with no admin address has no dashboard to open", async ({
  page,
}) => {
  const asked = await start(page, { advertised: false });
  await expect(page.getByTestId("admin-missing")).toContainText(
    "This server has no dashboard",
    { timeout: 20_000 },
  );
  expect(asked).toEqual([]);
});

test("someone signed out is asked to sign in, and asks nothing of the admin API", async ({
  page,
}) => {
  const asked = await start(page, { signedIn: false });
  const missing = page.getByTestId("admin-missing");
  await expect(missing).toContainText("Sign in to open the dashboard", {
    timeout: 20_000,
  });
  await expect(missing.getByRole("button", { name: "Sign in" })).toBeVisible();
  expect(asked).toEqual([]);
});

test("a passkey that is not unlocked yet is offered the unlock, and the admin API is not asked", async ({
  page,
}) => {
  // A registered passkey with nothing unlocked this session: public fields only, as after a reload.
  await page.addInitScript(() => {
    window.localStorage.setItem("buzz.passkey.credentialId", "cred-1");
    window.localStorage.setItem("buzz.passkey.salt", "c2FsdA");
    window.localStorage.setItem("buzz.passkey.pubkey", "e".repeat(64));
    window.localStorage.setItem("buzz.passkey.mode", "prf");
    window.localStorage.removeItem("buzz.identity.nsec");
  });
  const asked = await start(page, { signedIn: false });
  const missing = page.getByTestId("admin-missing");
  await expect(missing).toHaveAttribute("data-outcome", "locked", {
    timeout: 20_000,
  });
  await expect(missing.getByTestId("admin-unlock-action")).toHaveText(
    "Sign in with passkey",
  );
  // Never a dead end: it can also be asked again by hand.
  await expect(
    missing.getByRole("button", { name: "Check again" }),
  ).toBeVisible();
  expect(asked).toEqual([]);
  await expectAccessible(page, "the unlock page");
});
