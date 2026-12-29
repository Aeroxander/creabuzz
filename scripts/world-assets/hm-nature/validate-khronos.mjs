// Optional Khronos glTF-Validator pass over the HM nature GLBs.
//
// This is not needed to build or use the pack; validate.mjs is the dependency-
// free gate. To run the official validator, install it outside the repo:
//
//   npm install --prefix /tmp/creaton-hm-nature-tools gltf-validator@2.0.0-dev.3.10
//   node scripts/world-assets/hm-nature/validate-khronos.mjs
//
// The module is resolved from GLTF_VALIDATOR (a path to index.js), a normal
// `gltf-validator` import, or /tmp/creaton-hm-nature-tools. No network access
// happens here.

import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '../../..');
const DEFAULT_DIR = resolve(REPO, 'gameweb/public/world-assets/hm/nature');

function parseArgs(argv) {
  const out = { dir: DEFAULT_DIR, report: null, validator: null };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dir') out.dir = resolve(argv[++i]);
    else if (a === '--report') out.report = resolve(argv[++i]);
    else if (a === '--validator') out.validator = resolve(argv[++i]);
    else if (a === '--help' || a === '-h') {
      console.log('Usage: node scripts/world-assets/hm-nature/validate-khronos.mjs [--dir <pack dir>] [--validator <index.js>] [--report <json>]');
      process.exit(0);
    } else throw new Error(`unknown argument: ${a}`);
  }
  return out;
}

async function loadValidator(explicit) {
  const candidates = [
    explicit,
    process.env.GLTF_VALIDATOR,
    '/tmp/creaton-hm-nature-tools/node_modules/gltf-validator/index.js',
    resolve(REPO, 'node_modules/gltf-validator/index.js'),
    resolve(REPO, 'gameweb/node_modules/gltf-validator/index.js'),
  ].filter((p) => typeof p === 'string' && p.length > 0);
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      const mod = await import(pathToFileURL(candidate).href);
      return { validator: mod.default ?? mod, from: candidate };
    }
  }
  try {
    const mod = await import('gltf-validator');
    return { validator: mod.default ?? mod, from: 'gltf-validator (package resolution)' };
  } catch {
    // fall through to the helpful error below
  }
  throw new Error(
    'gltf-validator was not found. Install it outside the repo with:\n' +
      '  npm install --prefix /tmp/creaton-hm-nature-tools gltf-validator@2.0.0-dev.3.10\n' +
      'or pass --validator <path to gltf-validator/index.js> / set GLTF_VALIDATOR.',
  );
}

async function main() {
  const args = parseArgs(process.argv);
  const { validator, from } = await loadValidator(args.validator);
  const manifest = JSON.parse(readFileSync(resolve(args.dir, 'manifest.json'), 'utf8'));
  const results = [];
  let totalErrors = 0;
  let totalWarnings = 0;
  let totalInfos = 0;
  let totalHints = 0;
  for (const asset of manifest.assets) {
    const file = resolve(args.dir, asset.file);
    const bytes = new Uint8Array(readFileSync(file));
    const report = await validator.validateBytes(bytes, { uri: asset.file, maxIssues: 1000 });
    const { numErrors, numWarnings, numInfos, numHints } = report.issues;
    totalErrors += numErrors;
    totalWarnings += numWarnings;
    totalInfos += numInfos;
    totalHints += numHints;
    results.push({
      file: asset.file,
      numErrors,
      numWarnings,
      numInfos,
      numHints,
      messages: report.issues.messages.map((m) => ({
        code: m.code,
        message: m.message,
        severity: m.severity,
        pointer: m.pointer,
      })),
    });
  }
  const summary = {
    validator: 'Khronos glTF-Validator (gltf-validator 2.0.0-dev.3.10)',
    loadedFrom: from,
    dir: args.dir,
    files: results.length,
    totalErrors,
    totalWarnings,
    totalInfos,
    totalHints,
    ok: totalErrors === 0 && totalWarnings === 0,
    results,
  };
  console.log(`Khronos glTF-Validator — ${args.dir} (${summary.files} GLBs)`);
  for (const r of results) {
    console.log(`${r.file}\tE${r.numErrors} W${r.numWarnings} I${r.numInfos} H${r.numHints}`);
    for (const m of r.messages.slice(0, 8)) console.log(`    ${m.severity} ${m.code}: ${m.message}`);
  }
  console.log(`TOTAL errors=${totalErrors} warnings=${totalWarnings} infos=${totalInfos} hints=${totalHints}`);
  if (args.report) {
    writeFileSync(args.report, `${JSON.stringify(summary, null, 2)}\n`);
    console.log(`report: ${args.report}`);
  }
  process.exit(totalErrors ? 1 : 0);
}

main().catch((e) => {
  console.error(`khronos validation failed: ${e.message}`);
  process.exit(2);
});
