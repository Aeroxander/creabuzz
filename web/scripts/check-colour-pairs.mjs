import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Colours come from the theme, not from black and white literals paired by hand. A class string that sets
 * `text-black` (or a border or wash in black) and then repeats it in white under `dark:` bypasses the theme: the
 * violet look and the light theme each have their own ink, and a literal pair gets neither. Use the token instead
 * (`text-foreground`, `text-muted-foreground`, `border-foreground/10`, `bg-foreground/5`, or `border-border`).
 * Black on a fixed fill (an amber badge, a white invite card) has no `dark:` partner and is not caught here.
 */
const projectRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const STRING = /"[^"\n]*"|`[^`]*`/g;
const PAIRS = [
  [
    /(?<![\w:/-])((?:hover:|group-hover:|focus-visible:|placeholder:)?)text-black(\/\d+)?(?![\w/-])/g,
    (pre, n) => [
      `dark:${pre}text-white${n}`,
      `dark:${pre}text-muted-foreground`,
    ],
  ],
  [
    /(?<![\w:/-])((?:hover:|group-hover:|focus-visible:)?)border-black(\/\d+)?(?![\w/-])/g,
    (pre, n) => [`dark:${pre}border-white${n}`],
  ],
  [
    /(?<![\w:/-])((?:hover:|group-hover:|focus-visible:)?)bg-black(\/\d+)(?![\w/-])/g,
    (pre, n) => [`dark:${pre}bg-white${n}`],
  ],
];

function* files(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* files(full);
    else if (/\.tsx?$/.test(entry.name) && !entry.name.endsWith(".test.ts"))
      yield full;
  }
}

const problems = [];
for (const file of files(path.join(projectRoot, "src"))) {
  const source = readFileSync(file, "utf8");
  for (const literal of source.matchAll(STRING)) {
    const text = literal[0];
    for (const [light, partners] of PAIRS) {
      for (const match of text.matchAll(light)) {
        const pre = match[1] ?? "";
        const n = match[2] ?? "";
        const partner = partners(pre, n).find((p) =>
          new RegExp(
            `(?<![\\w:/-])${p.replace(/[/.]/g, "\\$&")}(?![\\w/-])`,
          ).test(text),
        );
        if (partner === undefined) continue;
        const line = source.slice(0, literal.index).split("\n").length;
        problems.push(
          `${path.relative(projectRoot, file)}:${line}: ${match[0]} with ${partner}`,
        );
      }
    }
  }
}

if (problems.length > 0) {
  console.error(
    `Web colour check failed: ${problems.length} black/white literal pair(s). Use a theme token instead.`,
  );
  for (const problem of problems.slice(0, 50)) console.error(`  ${problem}`);
  process.exit(1);
}
console.log("Web colour check passed: no black/white literal pairs.");
