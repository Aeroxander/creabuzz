// Preview-only stage helpers for the HM nature pack (Baku / Psychoscript).
// These are used only by preview.js to light and dress the preview renders;
// nothing here touches the GLBs. Adapted from the World Assets spike stage
// helpers (scripts/world-assets/spike/lib/stage.js) for this pack's palette.

import bpy from 'bpy';

const D = bpy.data;
const C = bpy.context;

// Local sRGB -> linear helper. Kept here (not imported from gltf.mjs) because
// gltf.mjs imports Node builtins, which the Baku script VM does not provide.
function hexToLinear(hex) {
  const h = String(hex).replace('#', '');
  const out = [];
  for (let i = 0; i < 3; i++) {
    const c = parseInt(h.slice(i * 2, i * 2 + 2), 16) / 255;
    out.push(c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  }
  return out;
}

// A matte Principled material for preview-only props (never exported).
export function previewMaterial(name, hex, opts = {}) {
  let mat = D.materials.get(name);
  if (mat) return mat;
  mat = D.materials.new(name);
  mat.use_nodes = true;
  const nt = mat.node_tree;
  const bsdf = nt.nodes.get('Principled BSDF');
  if (!bsdf) throw new Error('Principled BSDF node missing on ' + name);
  bsdf.inputs.get('Base Color').default_value = [...hexToLinear(hex), 1];
  bsdf.inputs.get('Roughness').default_value = opts.roughness === undefined ? 0.9 : opts.roughness;
  bsdf.inputs.get('Metallic').default_value = opts.metallic === undefined ? 0 : opts.metallic;
  const spec = bsdf.inputs.get('Specular IOR Level');
  if (spec) spec.default_value = opts.specular === undefined ? 0.25 : opts.specular;
  mat.use_backface_culling = false;
  mat.diffuse_color = [...hexToLinear(hex), 1];
  return mat;
}

// Remove preview-scene objects from a scratch session (preview.js is meant
// for a fresh `ba session.reset`; this only cleans up our own session).
export function clearPreviewScene() {
  for (const ob of Array.from(D.objects)) {
    D.objects.remove(ob, { do_unlink: true });
  }
  for (const me of Array.from(D.meshes)) {
    if (me.users === 0) D.meshes.remove(me);
  }
  for (const mat of Array.from(D.materials)) {
    if (mat.users === 0) D.materials.remove(mat);
  }
  for (const light of Array.from(D.lights)) {
    if (light.users === 0) D.lights.remove(light);
  }
}

// Warm horizon fading into a soft zenith blue; the gradient sits around the
// horizon (world "Generated" Z) as in the spike stage.
export function sky({ horizon = '#F8EACD', zenith = '#9FC6E4', strength = 0.95, name = 'Prev_Sky' } = {}) {
  let world = D.worlds.get(name);
  if (!world) {
    world = D.worlds.new(name);
    world.use_nodes = true;
  }
  const nt = world.node_tree;
  for (const n of Array.from(nt.nodes)) {
    if (n.bl_idname !== 'ShaderNodeBackground' && n.bl_idname !== 'ShaderNodeOutputWorld') nt.nodes.remove(n);
  }
  const bg = nt.nodes.get('Background');
  const out = nt.nodes.get('World Output');
  for (const link of Array.from(nt.links)) {
    if (link.to_node === bg || link.from_node === bg) nt.links.remove(link);
  }
  const tc = nt.nodes.new('ShaderNodeTexCoord');
  const sep = nt.nodes.new('ShaderNodeSeparateXYZ');
  const ramp = nt.nodes.new('ShaderNodeValToRGB');
  nt.links.new(tc.outputs.get('Generated'), sep.inputs.get('Vector'));
  nt.links.new(sep.outputs.get('Z'), ramp.inputs.get('Fac'));
  const stops = ramp.color_ramp.elements;
  stops[0].position = 0.0;
  stops[0].color = [...hexToLinear(horizon), 1];
  stops[1].position = 0.24;
  stops[1].color = [...hexToLinear(zenith), 1];
  nt.links.new(ramp.outputs.get('Color'), bg.inputs.get('Color'));
  bg.inputs.get('Strength').default_value = strength;
  nt.links.new(bg.outputs.get('Background'), out.inputs.get('Surface'));
  C.scene.world = world;
  return world;
}

// One warm key sun; pass shadow=false for a cooler secondary fill sun.
export function sun({
  energy = 3.0,
  hex = '#FFF1DA',
  rotation = [0.88, 0, -0.62],
  angle = 0.14,
  shadow = true,
  name = 'Prev_Sun',
}) {
  const light = D.lights.new(name, 'SUN');
  light.energy = energy;
  const c = hexToLinear(hex);
  light.color = [c[0], c[1], c[2]];
  light.angle = angle;
  light.use_shadow = shadow;
  const ob = D.objects.new(name, light);
  ob.rotation_euler = rotation;
  C.scene.collection.objects.link(ob);
  return ob;
}

// Large matte ground slab whose top surface sits at z.
export function ground({ hex = '#86A656', size = 100, z = 0, roughness = 0.97, name = 'Prev_Ground' }) {
  const mat = previewMaterial(name + '_Mat', hex, { roughness });
  const s = size / 2;
  const me = D.meshes.new(name);
  me.from_pydata(
    [[-s, -s, z], [s, -s, z], [s, s, z], [-s, s, z]],
    [],
    [[0, 1, 2, 3]],
  );
  me.update();
  me.materials.append(mat);
  const ob = D.objects.new(name, me);
  C.scene.collection.objects.link(ob);
  return ob;
}

export function colorManagement({ viewTransform = 'Standard', look = 'None', exposure = 0 } = {}) {
  const vs = C.scene.view_settings;
  vs.view_transform = viewTransform;
  try {
    vs.look = look;
  } catch (e) {
    // Unknown look identifier for this build: keep the default look.
  }
  vs.exposure = exposure;
  return { view_transform: vs.view_transform, look: vs.look, exposure: vs.exposure };
}

export function renderSettings({ width = 1280, height = 800, samples = 48 } = {}) {
  const r = C.scene.render;
  r.engine = 'BLENDER_EEVEE';
  r.resolution_x = width;
  r.resolution_y = height;
  r.resolution_percentage = 100;
  r.image_settings.file_format = 'PNG';
  r.image_settings.color_mode = 'RGB';
  r.image_settings.color_depth = '8';
  r.film_transparent = false;
  C.scene.eevee.taa_render_samples = samples;
  return { engine: r.engine, width, height, samples };
}
