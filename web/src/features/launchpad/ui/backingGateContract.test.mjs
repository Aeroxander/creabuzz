import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

/**
 * The Backing block's switch. The mocked browser suite runs ordinary builds and cannot change the build's settings inside
 * a test, so, as in `pilotGatesContract.test.mjs`, the source is the seam for the gates that live in components. The
 * browser side is `tests/e2e/investing.spec.ts`, which runs against a build that names every address and leaves the switch
 * unset, and fails if the block renders there. These fail when a gate is removed or moved below a hook.
 */

const source = (name) =>
  readFileSync(fileURLToPath(new URL(name, import.meta.url)), "utf8");

test("the Backing block is a component whose first statement is the switch, before any hook", () => {
  const block = source("./BackingBlock.tsx");
  const gate = block.slice(block.indexOf("export function BackingBlock("));
  assert.match(
    gate,
    /export function BackingBlock\([\s\S]*?\) \{\n {2}if \(!investingOffered\(\)\) return null;\n {2}return props\.variant === "page"/,
  );
  // No hook runs in the gate itself: the hooks are in the two components below it.
  const head = gate.slice(0, gate.indexOf("function ScorecardBacking"));
  assert.doesNotMatch(head, /\buse[A-Z]\w*\(/);
});

test("both pages put the block where the record is read first, and nowhere else", () => {
  const page = source("./LaunchDetailPage.tsx");
  assert.equal([...page.matchAll(/<BackingBlock\b/g)].length, 1);
  assert.match(
    page,
    // The record card is one of the cards `SetUpCards` shows (once it has something), so it is read before the block.
    /<SetUpCards\b[\s\S]*?<BackingBlock isFounder=\{isFounder\} launch=\{launch\} variant="page" \/>/,
  );
  assert.match(source("./ProjectSetUp.tsx"), /<ProjectRecordCard\b/);
  const card = source("../../scorecard/ui/ScorecardPage.tsx");
  assert.equal([...card.matchAll(/<BackingBlock\b/g)].length, 1);
  assert.match(
    card,
    /<BackingBlock isFounder=\{false\} launch=\{launch\} variant="scorecard" \/>/,
  );
});

test("the one switch is the server's word when it has one, else the build's own: nothing reads investing from anywhere else", () => {
  const offered = source("../lib/investing-offered.ts");
  assert.match(
    offered,
    /server \?\? env\?\.VITE_INVESTING\?\.trim\(\) === "1"/,
  );
  assert.match(
    offered,
    /investingSwitchOn\(env, server\)\s*&&\s*namesAnyAddress\(\s*env\?\.VITE_BACKING_POOL_FACTORY/,
  );
  // The server's word is read from the one place that holds it, never from a fetch of a screen's own.
  assert.match(offered, /serverInvesting\(\)/);
  // The pool target is off whenever investing is off, so a pool is never read for a project the switch left out.
  const target = source("../lib/backing-target.ts");
  assert.match(
    target,
    /if \(!investingOffered\(env\)\) return \{ kind: "off" \};/,
  );
});

test("Home's next step reads nothing for investing unless the switch is on: the off hook calls no hook", () => {
  const positions = source("../use-backing-positions.ts");
  assert.match(
    positions,
    /export const useBackingPositions: \(\) => Positions = investingOffered\(\)\s*\?\s*usePositionsOn\s*:\s*usePositionsOff;/,
  );
  const off = positions.slice(positions.indexOf("function usePositionsOff"));
  const body = off.slice(off.indexOf("{\n") + 2, off.indexOf("\n}\n"));
  assert.doesNotMatch(body, /\buse[A-Z]\w*\(/);
  // The feed and the portfolio sections are components that return nothing before they read anything. The feed also
  // stays away with no old pool in view (`old-pool-shown.ts`, which is off whenever investing is).
  assert.match(
    source("../../feed/ui/BackingFeed.tsx"),
    /if \(!oldPoolShown\(props\.scope\?\.projects \?\? \[\]\)\) return null;\n {2}return <BackingFeedBody/,
  );
  assert.match(
    source("../../portfolio/ui/ProjectsYouBack.tsx"),
    /if \(!investingOffered\(\)\) return null;\n {2}return <ProjectsYouBackBody/,
  );
});
