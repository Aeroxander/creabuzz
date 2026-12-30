// preview.js — Baku/Psychoscript preview renderer for the HM chibi characters
// (not an exporter; only PNGs are written).
//
// Run via run.sh:
//   ba --session hm-characters-<id> session.reset --width 1024 --height 768 --samples 32
//   ba --session hm-characters-<id> script scripts/world-assets/hm-characters/preview.js \
//      --root . --module_paths scripts/world-assets --timeout_ms 900000 \
//      --params '{"glb":"<abs>/farmer.glb","previewDir":"<abs>/previews","character":"farmer","heroFile":"farmer.png","withClips":true}'
//
// Imports the GLB with Blender's glTF importer, verifies the armature, mesh,
// bones and action names, then renders a 1024x768 hero (Idle at ~0.42 s) and
// optionally the four clip stills at their most readable moments. Everything
// except the imported GLB is preview-only set dressing and is never exported.
import bpy from 'bpy';
import { MeshBuilder, material, rng } from '../spike/lib/geo.js';
import { sky, sun, ground, colorManagement, renderSettings } from '../spike/lib/stage.js';

const PREV = params.previewDir;
const GLB = params.glb;
const CHAR = params.character;
const RIG = params.rig;
const BODY = params.body;
const HERO_FILE = params.heroFile;
const WITH_CLIPS = params.withClips === true;
const FPS = bpy.context.scene.render.fps;

// ------------------------------------------------------------- import --------
const imported = bpy.ops.import_scene.gltf({ filepath: GLB });
const armature = bpy.data.objects.get(RIG);
const body = bpy.data.objects.get(BODY);
if (!armature || !body) throw new Error(`expected the GLB to import as ${RIG} (armature) + ${BODY} (skinned mesh)`);

const clipNames = ['Idle', 'Walk', 'Run', 'Jump', 'Use'];
const clipDurations = { Idle: 2.0, Walk: 1.0, Run: 0.7, Jump: 0.5, Use: 0.6 };
const actions = Array.from(bpy.data.actions).map((a) => a.name);
const bones = armature.data?.bones ? Array.from(armature.data.bones).map((b) => b.name) : [];
const materialNames = body.data?.materials ? Array.from(body.data.materials).map((m) => m.name) : [];
const actionRanges = {};
for (const name of clipNames) {
  const action = bpy.data.actions.get(name);
  if (action) actionRanges[name] = Array.from(action.frame_range).map((v) => Number(v));
}

// The glTF importer parks all but the first clip in NLA tracks; mute those so
// only the action selected below drives the pose. Hide the helper bone shape.
const animation = armature.animation_data;
if (animation) {
  for (const track of Array.from(animation.nla_tracks)) track.mute = true;
}
const helper = bpy.data.objects.get('Icosphere');
if (helper) helper.hide_render = true;

// -------------------------------------------------------------- preview ------
sky({ horizon: '#FAEBCB', zenith: '#9DC3E2', strength: 0.8 });
sun({ energy: 2.5, hex: '#FFF2DC', rotation: [0.95, 0, -0.55], angle: 0.12 });
sun({ energy: 0.6, hex: '#CFE0FF', rotation: [1.0, 0, 1.1], angle: 0.3, shadow: false, name: 'Prev_Fill' });
ground({ hex: '#8EA55C', size: 80, roughness: 0.95 });

// Preview-only palette (Prev* names never reach a GLB).
material('PrevGrassLight', '#9DB066', { roughness: 0.97 });
material('PrevGrassDark', '#7E9350', { roughness: 0.97 });
material('PrevStone', '#B7A98F', { roughness: 0.9 });
material('PrevStoneLight', '#CDBEA2', { roughness: 0.9 });
material('PrevFenceWood', '#B67D49', { roughness: 0.86 });
material('PrevFenceWoodDark', '#8B603A', { roughness: 0.88 });
material('PrevFencePale', '#C58E58', { roughness: 0.86 });
material('PrevLeaf', '#6C9747', { roughness: 0.82 });
material('PrevLeafDark', '#4F7C40', { roughness: 0.84 });
material('PrevPetalCream', '#F7ECD4', { roughness: 0.7 });
material('PrevPetalYellow', '#F0BB45', { roughness: 0.7 });
material('PrevPetalCoral', '#E57954', { roughness: 0.72 });
material('PrevPetalPink', '#F2A6A1', { roughness: 0.72 });
material('PrevPetalCentre', '#D2A24C', { roughness: 0.55 });
material('PrevPumpkin', '#E8862F', { roughness: 0.72 });
material('PrevPumpkinDark', '#C96B23', { roughness: 0.75 });
material('PrevCrate', '#B98550', { roughness: 0.86 });
material('PrevCrateDark', '#94693C', { roughness: 0.88 });
material('PrevStem', '#6B8A3A', { roughness: 0.8 });

const rnd = rng(41);
const prev = new MeshBuilder();

// Flagstone path winding in from the lower left toward the character.
for (const [i, [sx, sy, sr]] of [[-0.55, -0.62, 0.26], [-0.86, -1.14, 0.25], [-1.2, -1.7, 0.27], [-1.58, -2.28, 0.26], [-2.0, -2.9, 0.28], [-2.44, -3.5, 0.26]].entries()) {
  prev.ico({ center: [sx, sy, 0.018], radius: sr, scale: [1.18, 0.82, 0.1], mat: i % 2 ? 'PrevStoneLight' : 'PrevStone', subdiv: 0, jitter: 0.16, seed: 610 + i });
}

// Low picket fence behind the character, angled along the back of the garden.
for (const [px, py] of [[-1.75, 1.45], [-0.88, 1.52], [0.0, 1.56], [0.88, 1.52], [1.75, 1.45]]) {
  prev.box({ center: [px, py, 0.4], size: [0.09, 0.09, 0.8], mat: 'PrevFenceWoodDark' });
  prev.ico({ center: [px, py, 0.82], radius: 0.06, scale: [1, 1, 0.8], mat: 'PrevFenceWoodDark', subdiv: 0 });
}
for (const z of [0.3, 0.62]) {
  prev.box({ center: [-0.9, 1.5, z], size: [1.86, 0.045, 0.09], mat: 'PrevFenceWood', yaw: 0.03 });
  prev.box({ center: [0.9, 1.5, z], size: [1.86, 0.045, 0.09], mat: 'PrevFenceWood', yaw: -0.03 });
}
for (let i = 0; i < 15; i++) {
  const px = -1.68 + i * 0.24;
  prev.box({ center: [px, 1.5, 0.52], size: [0.075, 0.035, 0.5], mat: i % 2 ? 'PrevFenceWood' : 'PrevFencePale' });
}

// Seeded grass tufts on a ring around the character (kept off the path).
for (let i = 0; i < 30; i++) {
  const a = (i / 30) * Math.PI * 2 + 0.2;
  const dist = 0.82 + rnd() * 1.85;
  const x = Math.cos(a) * dist;
  const y = Math.sin(a) * dist - 0.25;
  const r = 0.08 + rnd() * 0.1;
  prev.ico({ center: [x, y, r * 0.3], radius: r, scale: [1.25, 0.85, 0.6], mat: i % 2 ? 'PrevGrassLight' : 'PrevGrassDark', subdiv: 0, jitter: 0.22, seed: 400 + i });
}

// Leafy shrubs at the back corners.
const shrub = (cx, cy, size, seed) => {
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + seed;
    prev.ico({ center: [cx + Math.cos(a) * size * 0.45, cy + Math.sin(a) * size * 0.35, 0.2 + (i % 3) * size * 0.2], radius: size * (0.52 + rnd() * 0.16), scale: [1.05, 0.95, 0.85], mat: i % 2 ? 'PrevLeaf' : 'PrevLeafDark', subdiv: 1, jitter: 0.2, seed: seed * 10 + i });
  }
};
shrub(-2.15, 0.95, 0.42, 3);
shrub(2.05, 1.05, 0.38, 7);

// Little flowers: stem + five petals + centre.
const flower = (fx, fy, height, petalMat, size = 0.05, seed = 1) => {
  prev.tube({ a: [fx, fy, 0], b: [fx, fy, height], rA: 0.011, rB: 0.008, sides: 4, mat: 'PrevLeafDark' });
  for (let p = 0; p < 5; p++) {
    const a = (p / 5) * Math.PI * 2 + rng(seed)();
    prev.ico({ center: [fx + Math.cos(a) * size * 0.85, fy + Math.sin(a) * size * 0.85, height + 0.01], radius: size, scale: [1.0, 1.0, 0.38], mat: petalMat, subdiv: 0, jitter: 0.1, seed: seed * 7 + p });
  }
  prev.ico({ center: [fx, fy, height + 0.028], radius: size * 0.42, scale: [1, 1, 0.7], mat: 'PrevPetalCentre', subdiv: 0 });
};
flower(0.86, 0.32, 0.25, 'PrevPetalCream', 0.05, 21);
flower(1.12, 0.55, 0.29, 'PrevPetalYellow', 0.052, 22);
flower(0.52, 0.72, 0.22, 'PrevPetalCoral', 0.048, 23);
flower(-1.15, 0.32, 0.28, 'PrevPetalPink', 0.05, 24);
flower(-1.48, 0.62, 0.3, 'PrevPetalCream', 0.052, 25);
flower(-0.72, 0.86, 0.24, 'PrevPetalYellow', 0.046, 26);
flower(1.45, -0.28, 0.26, 'PrevPetalCream', 0.05, 27);

// A wooden produce crate with three little pumpkins on the right of the frame.
{
  const cx = 1.12;
  const cy = 0.22;
  const w = 0.58;
  const d = 0.44;
  prev.box({ center: [cx, cy, 0.16], size: [w, d, 0.32], mat: 'PrevCrate' });
  for (const z of [0.06, 0.16, 0.26]) {
    prev.box({ center: [cx, cy - d / 2 - 0.012, z], size: [w + 0.02, 0.03, 0.055], mat: 'PrevCrateDark' });
    prev.box({ center: [cx, cy + d / 2 + 0.012, z], size: [w + 0.02, 0.03, 0.055], mat: 'PrevCrateDark' });
    prev.box({ center: [cx - w / 2 - 0.012, cy, z], size: [0.03, d + 0.02, 0.055], mat: 'PrevCrateDark' });
    prev.box({ center: [cx + w / 2 + 0.012, cy, z], size: [0.03, d + 0.02, 0.055], mat: 'PrevCrateDark' });
  }
  const pumpkins = [[-0.15, 0.02, 0.42, 0.14], [0.14, 0.05, 0.39, 0.115], [0.0, -0.14, 0.36, 0.1]];
  for (const [dx, dy, pz, pr] of pumpkins) {
    prev.ico({ center: [cx + dx, cy + dy, pz], radius: pr, scale: [1.12, 1.12, 0.86], mat: pr > 0.12 ? 'PrevPumpkin' : 'PrevPumpkinDark', subdiv: 1, jitter: 0.08, seed: 51 });
    prev.tube({ a: [cx + dx, cy + dy, pz + pr * 0.7], b: [cx + dx + 0.02, cy + dy, pz + pr * 0.7 + 0.07], rA: 0.02, rB: 0.013, sides: 6, mat: 'PrevStem' });
  }
  prev.box({ center: [cx + 0.28, cy + 0.1, 0.36], size: [0.3, 0.34, 0.03], mat: 'PrevCrateDark', roll: 0.25 });
}

// A little signpost at the left edge.
{
  prev.box({ center: [-1.62, 0.86, 0.48], size: [0.09, 0.09, 0.96], mat: 'PrevFenceWoodDark' });
  prev.box({ center: [-1.62, 0.82, 0.84], size: [0.62, 0.06, 0.26], mat: 'PrevFencePale', yaw: 0.12 });
  prev.ico({ center: [-1.62, 0.83, 0.86], radius: 0.06, scale: [1, 0.4, 1], mat: 'PrevPetalCoral', subdiv: 0 });
}

prev.build('HmCharacterPreviewDressing');

// ------------------------------------------------------------ shoot clips -----
colorManagement({ viewTransform: 'Standard', look: 'None', exposure: 0 });

// Optional camera override for taller recuts (for example Alderwick's 1.52-1.62 m
// characters). The HM pack passes nothing, so its hero framing is unchanged.
const HERO_VIEW = params.heroView
  ? { location: params.heroView.location ?? [1.18, -3.3, 1.38], target: params.heroView.target ?? [0, 0, 0.72], lens: params.heroView.lens ?? 55 }
  : { location: [1.18, -3.3, 1.38], target: [0, 0, 0.72], lens: 55 };
const CLIP_VIEW = { location: [1.38, -3.35, 1.55], target: [0, 0, 0.86], lens: 50 };

async function shoot(file, clip, seconds, width, height, view, samples) {
  const action = bpy.data.actions.get(clip);
  if (!action) throw new Error(`imported GLB has no action named ${clip}`);
  if (animation) animation.action = action;
  const [start, end] = action.frame_range;
  const frame = Math.max(Math.round(start), Math.min(Math.round(end), Math.round(start + seconds * FPS)));
  bpy.context.scene.frame_set(frame);
  renderSettings({ width, height, samples });
  const shot = await ba.render.frame({ path: `${PREV}/${file}`, view, attach: 'none' });
  return {
    file: `previews/${file}`,
    clip,
    seconds,
    frame,
    frameRange: [Number(start), Number(end)],
    width: shot.width,
    height: shot.height,
    engine: shot.engine,
    samples: shot.samples,
    device: shot.device,
    stats: shot.stats,
    warnings: shot.warnings,
  };
}

const renders = [];
renders.push(await shoot(HERO_FILE, 'Idle', 0.42, 1024, 768, HERO_VIEW, 48));
if (WITH_CLIPS) {
  renders.push(await shoot(`${CHAR}-walk.png`, 'Walk', 0.0, 512, 512, CLIP_VIEW, 40));
  renders.push(await shoot(`${CHAR}-run.png`, 'Run', 0.0, 512, 512, CLIP_VIEW, 40));
  renders.push(await shoot(`${CHAR}-jump.png`, 'Jump', 0.23, 512, 512, CLIP_VIEW, 40));
  renders.push(await shoot(`${CHAR}-use.png`, 'Use', 0.27, 512, 512, CLIP_VIEW, 40));
}

return {
  character: CHAR,
  glb: GLB,
  fps: FPS,
  imported: String(imported),
  armature: { object: armature.name, boneCount: bones.length, bones },
  mesh: { object: body.name, materials: materialNames },
  actions,
  actionRanges,
  clips: Object.fromEntries(clipNames.map((name) => [name, { duration: clipDurations[name], frames: actionRanges[name] ?? null }])),
  render: renders[0],
  renders,
};
