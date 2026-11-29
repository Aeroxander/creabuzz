import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

/**
 * The full dashboard (`/admin`) is a lazy, operator-only page. JSX cannot be rendered under `node --test`
 * (`tests/e2e/admin-dashboard.spec.ts` drives the page in a browser), so these are the seams that decide who is
 * offered it and what it is signed with:
 * - the route is declared, and loads its page lazily (the dashboard is not in the app's first download);
 * - only that lazy page imports the dashboard package;
 * - only the operator-gated panel links to it, and no navigation entry does;
 * - the dashboard is signed by the page's signer, which holds a change back while changed terms are not agreed to.
 */

const SRC = fileURLToPath(new URL("../../", import.meta.url));
const read = (path) => readFileSync(join(SRC, path), "utf8");

function sourceFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...sourceFiles(path));
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\./.test(name)) out.push(path);
  }
  return out;
}

test("the routes for /admin and its inner pages are declared", () => {
  const routes = read("app/routes.ts");
  assert.match(routes, /route\("\/admin", "admin\.tsx"\)/);
  assert.match(routes, /route\("\/admin\/\$", "admin\.\$\.tsx"\)/);
});

for (const file of ["app/routes/admin.tsx", "app/routes/admin.$.tsx"]) {
  test(`${file} loads the dashboard page lazily`, () => {
    const source = read(file);
    assert.match(source, /lazyRouteComponent\(\s*\(\) => import\(/);
    assert.doesNotMatch(
      source,
      /^import .*(AdminDashboardPage|buzz-admin-web)/m,
    );
  });
}

test("only the lazy page imports the dashboard package", () => {
  const importers = sourceFiles(SRC)
    .filter((path) => /from "buzz-admin-web/.test(readFileSync(path, "utf8")))
    .map((path) => relative(SRC, path).split("\\").join("/"));
  assert.deepEqual(importers, [
    "features/moderation/ui/AdminDashboardPage.tsx",
  ]);
});

test("only the operator-gated panel links to the dashboard; no menu does", () => {
  const linkers = sourceFiles(SRC)
    .filter((path) =>
      /\bADMIN_PAGE_PATH\b|\bto=["{]\s*["']?\/admin/.test(
        readFileSync(path, "utf8"),
      ),
    )
    .map((path) => relative(SRC, path).split("\\").join("/"))
    .filter((file) => !file.startsWith("app/routes"))
    .sort();
  assert.deepEqual(linkers, [
    "features/moderation/lib/operatorStatus.ts",
    "features/moderation/ui/AdminDashboardPage.tsx",
    "features/moderation/ui/EscalatedReportsPanel.tsx",
  ]);
  // The panel is mounted only once the server has accepted this person as an operator.
  const queue = read("features/moderation/ui/ModerationQueuePanel.tsx");
  assert.match(
    queue,
    /operatorOrigin \? \(\s*<EscalatedReportsPanel origin=\{operatorOrigin\} \/>/,
  );
  const nav = read("app/AppNav.tsx");
  assert.doesNotMatch(nav, /admin/i);
});

test("the dashboard is signed by this page's signer, and a change waits for agreed terms", () => {
  const page = read("features/moderation/ui/AdminDashboardPage.tsx");
  assert.match(page, /sign=\{signAdminRequest\}/);
  assert.match(page, /origin=\{status\.origin\}/);
  const signer = read("features/moderation/admin-dashboard-signer.ts");
  assert.match(signer, /makeNip98AuthHeader\(url, method,/);
  assert.match(signer, /if \(method !== "GET"\) assertMayAct\(\);/);
  // The signed address is the one the dashboard gives it, never this page's own.
  assert.doesNotMatch(signer, /location/);
});

test("a locked passkey always has the unlock beside it, on the page and mid-session", () => {
  const page = read("features/moderation/ui/AdminDashboardPage.tsx");
  // Before the dashboard opens (the check could not be signed), and after (a later request could not be).
  assert.equal((page.match(/<SignRecovery/g) ?? []).length, 2);
  assert.match(page, /onNeedSignIn=\{setNeed\}/);
});

test("the operator probe maps a refusal through answerForRefusal, so a 5xx is never kept as 'not an operator'", () => {
  const source = read("features/moderation/use-escalated-reports.ts");
  assert.match(source, /answerForRefusal\(error\.status\)/);
  // The old rule (any refusal is an answer) must not come back.
  assert.doesNotMatch(
    source,
    /error instanceof Refused\) return \{ kind: "not-operator" \}/,
  );
});
