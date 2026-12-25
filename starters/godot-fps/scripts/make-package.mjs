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
const games = [
  {
    key: "arena",
    manifest: "game.arena.json",
    room: "godot_arena",
    server: "server/arena.js",
    zip: "godot-arena.zip",
  },
  {
    key: "sky",
    manifest: "game.sky.json",
    room: "godot_sky",
    server: "server/sky.js",
    zip: "godot-sky.zip",
  },
];

function fail(message) {
  console.error(`godot-fps-starter package: ${message}`);
  process.exit(1);
}

if (!existsSync(join(dist, "client", "index.html")))
  fail(
    "run `pnpm -C starters/godot-fps export` first (dist/client/index.html missing)",
  );

function addDirectory(files, dir, prefix = "") {
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    const absolute = join(dir, entry.name);
    const relative = prefix ? posix.join(prefix, entry.name) : entry.name;
    if (entry.isDirectory()) addDirectory(files, absolute, relative);
    else if (entry.isFile())
      files[relative] = new Uint8Array(readFileSync(absolute));
  }
}

for (const game of games) {
  const pkg = join(dist, `package-${game.key}`);
  rmSync(pkg, { recursive: true, force: true });
  mkdirSync(pkg, { recursive: true });
  cpSync(join(root, game.manifest), join(pkg, "game.json"));
  cpSync(join(dist, "client"), join(pkg, "client"), { recursive: true });
  cpSync(join(root, "server"), join(pkg, "server"), { recursive: true });
  const manifest = JSON.parse(readFileSync(join(pkg, "game.json"), "utf8"));
  if (
    manifest?.format !== 1 ||
    manifest.entry !== "client/index.html" ||
    manifest.server?.room !== game.room ||
    manifest.server.entry !== game.server ||
    manifest.server.tickRate !== 60 ||
    manifest.server.maxPlayers !== 8
  )
    fail(`${game.manifest} does not match its starter manifest`);
  if (!existsSync(join(pkg, manifest.entry)))
    fail(`manifest entry ${manifest.entry} is missing`);
  if (!existsSync(join(pkg, manifest.server.entry)))
    fail(`server entry ${manifest.server.entry} is missing`);
  const files = {};
  addDirectory(files, pkg);
  if (Object.keys(files).length < 3) fail("the package is unexpectedly empty");
  const zipPath = join(dist, game.zip);
  writeFileSync(zipPath, zipSync(files, { level: 6 }));
  console.log(
    `${game.key}: ${Object.keys(files).length} files → ${zipPath} (${(statSync(zipPath).size / 1024 / 1024).toFixed(1)} MiB)`,
  );
}
