import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { zipSync } from "fflate";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");
const pkg = join(dist, "package");

function fail(message) {
  console.error(`arena-fps package: ${message}`);
  process.exit(1);
}

rmSync(pkg, { recursive: true, force: true });
mkdirSync(pkg, { recursive: true });
cpSync(join(root, "game.json"), join(pkg, "game.json"));
if (!existsSync(join(dist, "client", "index.html")))
  fail("run vite build first (dist/client/index.html missing)");
if (!existsSync(join(dist, "server", "index.js")))
  fail("server build missing (dist/server/index.js missing)");
cpSync(join(dist, "client"), join(pkg, "client"), { recursive: true });
cpSync(join(dist, "server"), join(pkg, "server"), { recursive: true });

const manifest = JSON.parse(readFileSync(join(pkg, "game.json"), "utf8"));
if (
  manifest?.format !== 1 ||
  typeof manifest.name !== "string" ||
  manifest.entry !== "client/index.html" ||
  typeof manifest.server?.entry !== "string" ||
  manifest.server.room !== "arena" ||
  manifest.server.tickRate !== 30 ||
  manifest.server.maxPlayers !== 8
) {
  fail("game.json does not match the arena manifest");
}
if (!existsSync(join(pkg, manifest.entry)))
  fail(`manifest entry ${manifest.entry} is missing`);
if (!existsSync(join(pkg, manifest.server.entry)))
  fail(`server entry ${manifest.server.entry} is missing`);

const files = {};
let fileCount = 0;
function addDirectory(dir, prefix = "") {
  for (const entry of readFileSyncDirectory(dir)) {
    const absolute = join(dir, entry.name);
    const relative = prefix ? posix.join(prefix, entry.name) : entry.name;
    if (entry.isDirectory()) {
      addDirectory(absolute, relative);
    } else if (entry.isFile()) {
      files[relative] = new Uint8Array(readFileSync(absolute));
      fileCount += 1;
    }
  }
}

// Small local wrapper so the walk stays readable and avoids pulling in a glob library.
import { readdirSync } from "node:fs";
function readFileSyncDirectory(dir) {
  return readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  );
}

addDirectory(pkg);
if (fileCount < 3) fail("the package is unexpectedly empty");

const zip = zipSync(files, { level: 6 });
const zipPath = join(dist, "arena-fps.zip");
writeFileSync(zipPath, zip);
console.log(
  `arena-fps package: ${fileCount} files → ${zipPath} (${(statSync(zipPath).size / 1024).toFixed(1)} KiB)`,
);
