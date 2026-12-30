#!/usr/bin/env node
// alderwick-characters.mjs — Alderwick's storybook-proportion recut of the
// original five HM-inspired procedural characters (Rowan/farmer, Wren/wren,
// Pip/pip, Bram/bram, Tilly/tilly).
//
//   node scripts/world-assets/alderwick-characters/alderwick-characters.mjs
//   node scripts/world-assets/alderwick-characters/alderwick-characters.mjs --character farmer
//   node scripts/world-assets/alderwick-characters/alderwick-characters.mjs --check
//   node scripts/world-assets/alderwick-characters/alderwick-characters.mjs --out /tmp/x.glb --character wren
//
// The geometry, design modules, palette, rig, clips, self-check and GLB writer
// are the original scripts/world-assets/hm-characters pipeline. This entry
// only selects the ALDERWICK profile (different proportion fold, recut budgets,
// recut wave clearance and proportion-range checks) and writes to
// gameweb/public/world-assets/alderwick/characters/. It never touches the HM
// pack's outputs. Deterministic: Node built-ins only, no timestamps/randomness.

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHARACTERS, CHARACTER_ORDER } from '../hm-characters/characters.mjs';
import { buildCharacter, printReport } from '../hm-characters/hm-characters.mjs';
import { ALDERWICK } from './profile.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '../../..');
const OUT_DIR = resolve(REPO, 'gameweb/public/world-assets/alderwick/characters');

function main() {
  const args = process.argv.slice(2);
  const argValue = (name) => {
    const i = args.indexOf(name);
    return i >= 0 && args[i + 1] ? args[i + 1] : null;
  };
  const which = argValue('--character') ?? 'all';
  const outArg = argValue('--out');
  const checkOnly = args.includes('--check');
  const ids = which === 'all' ? CHARACTER_ORDER : [which];
  for (const id of ids) {
    if (!CHARACTERS[id]) {
      console.error(`unknown --character "${which}"; expected all or one of: ${CHARACTER_ORDER.join(', ')}`);
      process.exit(2);
    }
  }
  if (outArg && ids.length !== 1) {
    console.error('--out requires a single --character');
    process.exit(2);
  }
  console.log('');
  console.log(`${ALDERWICK.label}: bodyScale ${ALDERWICK.proportions.bodyScale}, headScale ${ALDERWICK.proportions.headScale}`);
  let failed = false;
  for (const id of ids) {
    const spec = CHARACTERS[id];
    const out = outArg ? resolve(outArg) : resolve(OUT_DIR, spec.file);
    const built = buildCharacter(id, { profile: ALDERWICK });
    const report = built.report;
    if (checkOnly) {
      let onDisk;
      try {
        onDisk = readFileSync(out);
      } catch (error) {
        console.error(`${spec.file}: cannot read ${out}: ${error.message}`);
        process.exit(1);
      }
      if (!onDisk.equals(built.glb)) report.errors.push('on-disk GLB differs from a fresh in-memory build (not repeatable)');
    } else if (report.errors.length === 0) {
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, built.glb);
    }
    const relative = out.startsWith(REPO + '/') ? out.slice(REPO.length + 1) : out;
    console.log('');
    console.log(`${spec.file} — ${relative}${checkOnly ? '  [check]' : ''} · sha256 ${createHash('sha256').update(built.glb).digest('hex')}`);
    printReport(report);
    const s = report.stats;
    if (s?.headWeightedFraction !== undefined) {
      console.log(`  proportions: Head-weighted span ${(s.headWeightedFraction * 100).toFixed(1)}% of height (range ${s.headWeightedRange.map((v) => `${Math.round(v * 100)}%`).join('–')}) · bare head diameter ${(s.bareHeadFraction * 100).toFixed(1)}% (range ${s.bareHeadRange.map((v) => `${Math.round(v * 100)}%`).join('–')})`);
    }
    if (report.errors.length) failed = true;
  }
  if (failed) process.exit(1);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
