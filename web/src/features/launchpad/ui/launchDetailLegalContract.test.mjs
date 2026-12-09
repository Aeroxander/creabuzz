import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

/**
 * The project page's legal line is never hidden or reworded: "Buyers acquire ownership only...", said beside the bid
 * button on a raise. The page was reworked around the first-week card and a shorter header, so this pins both halves of
 * it: the exact words, and that the page hands them to the header only where Shares are sold (a sale on the record, or
 * a raise the project is in, on the old kit), never for a project that is not raising, is contributor-only or whose money
 * is its pot. The source is the seam, as in `contributorOnlyGatesContract.test.mjs`: the mocked browser
 * suite does not seed a sale.
 */

const source = (name) =>
  readFileSync(fileURLToPath(new URL(name, import.meta.url)), "utf8");
const flat = (text) => text.replace(/\s+/g, " ");

test("the ownership line says exactly what it said", () => {
  assert.match(
    flat(source("./widgets.tsx")),
    /Buyers acquire ownership only: governance and exit\. No dividends or revenue share, ever, unless they contribute and earn one\./,
  );
});

test("the page passes the ownership line to the header only where Shares are sold, and the header still shows it", () => {
  const page = flat(source("./LaunchDetailPage.tsx"));
  assert.match(
    page,
    /const sellsShares = oldKit\.actions && raisesOffered\(\) && !contributor && !idea && \(/,
  );
  assert.match(
    page,
    /note=\{ sellsShares \? \( [^)]*<OwnershipOnlyNote className="[^"]*" \/> \) : null \}/,
  );
  assert.match(flat(source("./LaunchHero.tsx")), /\{note\}/);
});
