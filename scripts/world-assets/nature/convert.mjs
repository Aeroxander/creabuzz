#!/usr/bin/env node
// Convert the curated Quaternius Stylized Nature models into small textured GLBs.
//
//   node scripts/world-assets/nature/convert.mjs [--source DIR] [--build-dir DIR]
//
// Reads the raw glTF pack (not committed), strips unused texture maps, embeds
// and resizes base-colour textures with @gltf-transform/cli, and writes the
// eight curated GLBs into gameweb/public/world-assets/nature/. Node 24 built-ins
// plus npx-fetched @gltf-transform/cli 4.5.1; no project dependencies.

import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { MODELS, OPAQUE_MATERIALS } from "./assets.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "../../..");
const PUBLIC_DIR = resolve(REPO, "gameweb/public/world-assets/nature");
const GLTF_TRANSFORM = "@gltf-transform/cli@4.5.1";
const COMPONENT_FLOAT = 5126;
const COLOR_LANES = { VEC3: 3, VEC4: 4 };

const argValue = (name) => {
  const index = process.argv.indexOf(name);
  return index > 0 && process.argv[index + 1] ? process.argv[index + 1] : null;
};

const candidates = [
  argValue("--source"),
  process.env.QUATERNIUS_NATURE_SRC,
  resolve(REPO, "../solarpunk-planet/assets/third_party/quaternius_stylized_nature"),
  resolve(REPO, "../godfingergodot/Stylized_Nature_MegaKitStandard/glTF"),
].filter(Boolean);

const sourceDir = candidates.map((entry) => resolve(entry)).find((entry) => existsSync(join(entry, `${MODELS[0].sourceModel}.gltf`)));
if (!sourceDir) {
  console.error("world-assets nature: could not find the Quaternius glTF source folder.");
  console.error("Download the free Stylized Nature MegaKit from https://quaternius.com/packs/stylizednaturemegakit.html");
  console.error("and pass its glTF folder with --source <dir> or QUATERNIUS_NATURE_SRC=<dir>.");
  console.error("Tried:\n  " + candidates.join("\n  "));
  process.exit(1);
}

const buildDir = resolve(argValue("--build-dir") ?? process.env.NATURE_BUILD_DIR ?? "/tmp/creaton-nature-build");
mkdirSync(PUBLIC_DIR, { recursive: true });
mkdirSync(buildDir, { recursive: true });

function run(command, args, label) {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    shell: process.platform === "win32",
  });
  if (result.status !== 0) {
    console.error(`\n!! ${label} failed (exit ${result.status}).`);
    if (result.stdout) console.error(result.stdout.trim().slice(-2500));
    if (result.stderr) console.error(result.stderr.trim().slice(-2500));
    process.exit(1);
  }
  return result;
}

function gltfTransform(subcommand, args, label) {
  return run("npx", ["--yes", GLTF_TRANSFORM, subcommand, ...args], label);
}

/**
 * Write a stripped copy of the raw model next to only the base-colour textures
 * it still needs, so gltf-transform never has to parse the 4-5 MB normal maps.
 */
function prepareSource(model) {
  const modelDir = join(buildDir, model.id);
  rmSync(modelDir, { recursive: true, force: true });
  mkdirSync(modelDir, { recursive: true });
  const name = model.sourceModel;
  const gltf = JSON.parse(readFileSync(join(sourceDir, `${name}.gltf`), "utf8"));

  for (const material of gltf.materials ?? []) {
    delete material.normalTexture;
    delete material.occlusionTexture;
    delete material.emissiveTexture;
    if (material.pbrMetallicRoughness) delete material.pbrMetallicRoughness.metallicRoughnessTexture;
    // The raw export tags fully opaque bark/rock/mushroom/grass materials MASK. Marking
    // them OPAQUE lets gltf-transform store their base colour as JPEG and skips a
    // pointless alpha test; foliage materials keep MASK + PNG.
    if (OPAQUE_MATERIALS.includes(material.name)) {
      material.alphaMode = "OPAQUE";
      delete material.alphaCutoff;
    }
  }

  const oldImages = gltf.images ?? [];
  const oldTextures = gltf.textures ?? [];
  const images = [];
  const textures = [];
  const imageIndex = new Map();
  const textureIndex = new Map();
  for (const material of gltf.materials ?? []) {
    const info = material.pbrMetallicRoughness?.baseColorTexture;
    if (!info) continue;
    if (!textureIndex.has(info.index)) {
      const texture = oldTextures[info.index];
      const image = oldImages[texture?.source];
      if (!texture || !image?.uri) throw new Error(`${name}: baseColorTexture ${info.index} has no external image uri`);
      if (!imageIndex.has(texture.source)) {
        copyFileSync(join(sourceDir, image.uri), join(modelDir, image.uri));
        imageIndex.set(texture.source, images.length);
        images.push({ mimeType: image.mimeType, name: image.name, uri: image.uri });
      }
      textureIndex.set(info.index, textures.length);
      textures.push({ ...texture, source: imageIndex.get(texture.source) });
    }
    info.index = textureIndex.get(info.index);
  }
  gltf.images = images;
  gltf.textures = textures;

  if (!Array.isArray(gltf.buffers) || gltf.buffers.length !== 1 || !gltf.buffers[0].uri) {
    throw new Error(`${name}: expected exactly one external buffer`);
  }
  const binPath = join(modelDir, gltf.buffers[0].uri);
  copyFileSync(join(sourceDir, gltf.buffers[0].uri), binPath);

  // The source exports contain COLOR_0 floats marginally outside 0..1 (e.g. 1.00016),
  // which the Khronos validator rejects as ACCESSOR_NON_CLAMPED. Clamp only those
  // values (a <0.02% change) and keep the vertex colours, since bark relies on them.
  let clamped = 0;
  const buffer = readFileSync(binPath);
  const dataView = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const visited = new Set();
  for (const mesh of gltf.meshes ?? []) {
    for (const primitive of mesh.primitives ?? []) {
      const accessorIndex = primitive.attributes?.COLOR_0;
      if (accessorIndex === undefined || visited.has(accessorIndex)) continue;
      visited.add(accessorIndex);
      const accessor = gltf.accessors?.[accessorIndex];
      const lanes = accessor ? COLOR_LANES[accessor.type] : undefined;
      const view = accessor?.bufferView === undefined ? undefined : gltf.bufferViews?.[accessor.bufferView];
      if (!accessor || accessor.componentType !== COMPONENT_FLOAT || !lanes || !view || !Number.isInteger(accessor.count)) continue;
      const base = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
      const stride = view.byteStride ?? lanes * 4;
      for (let vertex = 0; vertex < accessor.count; vertex++) {
        for (let lane = 0; lane < lanes; lane++) {
          const at = base + vertex * stride + lane * 4;
          const value = dataView.getFloat32(at, true);
          if (value < 0 || value > 1) {
            dataView.setFloat32(at, Math.min(1, Math.max(0, value)), true);
            clamped += 1;
          }
        }
      }
      if (Array.isArray(accessor.min)) accessor.min = accessor.min.map((value) => Math.min(1, Math.max(0, value)));
      if (Array.isArray(accessor.max)) accessor.max = accessor.max.map((value) => Math.min(1, Math.max(0, value)));
    }
  }
  writeFileSync(binPath, buffer);

  const prepared = join(modelDir, `${model.id}.gltf`);
  writeFileSync(prepared, JSON.stringify(gltf, null, 2));
  return { prepared, clamped };
}

console.log(`nature source: ${relative(REPO, sourceDir) || sourceDir}`);
console.log(`build dir:     ${buildDir}`);
console.log(`output dir:    ${relative(REPO, PUBLIC_DIR)}`);
console.log("");
console.log("asset                 bytes     source model");

for (const model of MODELS) {
  const { prepared, clamped } = prepareSource(model);
  const dir = join(buildDir, model.id);
  const embedded = join(dir, "1-embedded.glb");
  const pruned = join(dir, "2-pruned.glb");
  const resized = join(dir, "3-resized.glb");
  const optimizedPng = join(dir, "4-png.glb");
  const finalizing = join(dir, "5-jpeg.glb");
  const target = join(PUBLIC_DIR, `${model.id}.glb`);

  gltfTransform("copy", [prepared, embedded], `${model.id}: copy/embed`);
  gltfTransform("prune", [embedded, pruned], `${model.id}: prune`);
  gltfTransform("resize", [pruned, resized, "--width", "512", "--height", "512"], `${model.id}: resize textures`);
  gltfTransform("png", [resized, optimizedPng, "--effort", "100", "--formats", "png"], `${model.id}: optimize PNG`);
  gltfTransform("jpeg", [optimizedPng, finalizing, "--quality", "82", "--formats", "png"], `${model.id}: convert opaque textures to JPEG`);

  copyFileSync(finalizing, target);
  chmodSync(target, 0o644);
  console.log(`${`${model.id}.glb`.padEnd(22)}${String(Math.round(readFileSync(target).length / 1024)).padStart(5)} KB   ${model.sourceModel}${clamped > 0 ? `  (${clamped} COLOR_0 values clamped to 0..1)` : ""}`);
}

console.log("\nConverted 8 GLBs. Run validate.mjs (or run.sh) to check them and write the manifest.");
