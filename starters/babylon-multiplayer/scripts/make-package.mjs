import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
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
  console.error(`babylon-starter package: ${message}`);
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
  manifest.entry !== "client/index.html" ||
  manifest.server?.room !== "orbs" ||
  manifest.server.tickRate !== 20 ||
  manifest.server.maxPlayers !== 8
) {
  fail("game.json does not match the starter manifest");
}
if (!existsSync(join(pkg, manifest.entry)))
  fail(`manifest entry ${manifest.entry} is missing`);
if (!existsSync(join(pkg, manifest.server.entry)))
  fail(`server entry ${manifest.server.entry} is missing`);

const files = {};
let fileCount = 0;
function addDirectory(dir, prefix = "") {
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    const absolute = join(dir, entry.name);
    const relative = prefix ? posix.join(prefix, entry.name) : entry.name;
    if (entry.isDirectory()) addDirectory(absolute, relative);
    else if (entry.isFile()) {
      files[relative] = new Uint8Array(readFileSync(absolute));
      fileCount += 1;
    }
  }
}
addDirectory(pkg);
if (fileCount < 3) fail("the package is unexpectedly empty");
const zipPath = join(dist, "babylon-starter.zip");
writeFileSync(zipPath, zipSync(files, { level: 6 }));
console.log(
  `babylon-starter package: ${fileCount} files → ${zipPath} (${(statSync(zipPath).size / 1024).toFixed(1)} KiB)`,
);
