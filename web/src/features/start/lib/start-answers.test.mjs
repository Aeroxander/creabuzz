import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { EMPTY_QUICK_START, quickStartProblem } from "./quick-start.ts";

/**
 * One number of answers everywhere. Start asks where the project is (being built or live), its name and one line on what
 * it is; the kind, a longer description, a milestone and numbers are optional. The number is counted from the form's
 * own rule (`quickStartProblem`), and every screen, test title and comment in the web app that says how many answers
 * Start takes has to say that number.
 */

const WORDS = ["zero", "one", "two", "three", "four", "five", "six"];
const web = fileURLToPath(new URL("../../../../", import.meta.url));

const FILLED = {
  ...EMPTY_QUICK_START,
  phase: "building",
  name: "Nebula",
  pitch: "A first version ten people use",
  about: "Who it is for",
  category: "software",
  kind: "ai-app",
};

/** The answers Start cannot do without: a draft with everything else filled in is refused when one of them is empty. */
function requiredAnswers() {
  assert.equal(quickStartProblem(FILLED), null);
  return Object.keys(EMPTY_QUICK_START).filter(
    (field) => quickStartProblem({ ...FILLED, [field]: "" }) !== null,
  );
}

function filesUnder(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return filesUnder(path);
    return /\.(tsx?|mjs)$/.test(name) ? [path] : [];
  });
}

test("Start asks for three answers: where it is, the name and one line on what it is", () => {
  assert.deepEqual(requiredAnswers(), ["phase", "name", "pitch"]);
});

test("no screen counts Start's answers: three fields speak for themselves", () => {
  for (const file of [
    "src/features/start/ui/StartPage.tsx",
    "src/features/feed/ui/NewcomerWelcome.tsx",
    "src/features/feed/ui/HomeNextStep.tsx",
    "src/features/portfolio/ui/YourProjects.tsx",
  ]) {
    assert.doesNotMatch(
      readFileSync(join(web, file), "utf8"),
      /\b(?:one|two|three|four|five|\d+) answers\b/i,
      file,
    );
  }
});

test("no line about starting a project names another number of answers", () => {
  const right = WORDS[requiredAnswers().length];
  const others = WORDS.filter((w) => w !== right).join("|");
  const wrong = new RegExp(`\\b(${others}|\\d+) answers\\b`, "i");
  const offenders = [];
  for (const dir of [
    "src/features/start",
    "src/features/feed",
    "src/features/portfolio",
    "tests/e2e",
    "tests/e2e-real",
  ]) {
    for (const path of filesUnder(join(web, dir))) {
      // This file lists every number word, and the real-server loop spec belongs to another change.
      if (path.endsWith("start-answers.test.mjs")) continue;
      if (path.endsWith("e2e-real/project-loop.spec.ts")) continue;
      const text = readFileSync(path, "utf8");
      text.split("\n").forEach((line, index) => {
        if (wrong.test(line) && /start|project|live/i.test(line))
          offenders.push(`${path.slice(web.length)}:${index + 1}`);
      });
      // The same sentence wrapped over two lines of a comment ("(four" at one line's end, "answers" on the next).
      const wrapped = new RegExp(
        `\\b(${others}|\\d+)[ \\t]*\\n[ \\t]*(?:\\*|//)?[ \\t]*answers\\b`,
        "i",
      );
      if (wrapped.test(text))
        offenders.push(`${path.slice(web.length)}: wrapped over two lines`);
    }
  }
  assert.deepEqual(offenders, []);
});
