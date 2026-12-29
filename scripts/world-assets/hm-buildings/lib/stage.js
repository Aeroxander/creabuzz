// Preview-stage helpers: sky, sun, ground, colour management, render size.
// Adapted copy of scripts/world-assets/spike/lib/stage.js for the HM buildings
// pack. Everything built with these helpers is preview-only set dressing; the
// asset scripts export an explicit object list, so none of it reaches a GLB.
import bpy from 'bpy';
import { MeshBuilder, hexToLinear, material } from './geo.js';

const D = bpy.data;
const C = bpy.context;

// World sky: warm horizon fading into a soft zenith blue. Built from the
// world "Generated" direction so the horizon sits at z = 0.
export function sky({ horizon = '#F7E8CE', zenith = '#98B9DB', strength = 0.92, name = 'Prev_Sky' } = {}) {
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
  // Low camera angles see only the first ~10 degrees above the horizon, so
  // the warm-to-blue transition lives in the bottom slice of the sky dome.
  stops[0].position = 0.0;
  stops[0].color = hexToLinear(horizon);
  stops[1].position = 0.24;
  stops[1].color = hexToLinear(zenith);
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

// Large matte ground slab; its top surface sits at z.
export function ground({ hex = '#8C9A60', size = 140, z = 0, roughness = 0.95, name = 'Prev_Ground' }) {
  const matName = name + '_Mat';
  material(matName, hex, { roughness });
  const b = new MeshBuilder();
  b.box({ center: [0, 0, z - 0.5], size: [size, size, 1.0], mat: matName });
  return b.build(name);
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

export function renderSettings({ width = 1024, height = 768, samples = 32 } = {}) {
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
