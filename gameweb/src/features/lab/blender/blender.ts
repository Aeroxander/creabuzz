/**
 * The in-browser Blender worker and the two Python jobs around it:
 *
 *  - runBlenderScript puts the model's Python in a marker-delimited stdout
 *    wrapper, so startup noise and exporter logs never reach the agent;
 *  - exportScene lets Blender's glTF exporter write the GLB, saves the .blend
 *    and renders a small Cycles JPEG preview (the packaged runtime's PNG
 *    writer is broken by an OpenImageIO text-chunk bug, so the preview is JPEG).
 *
 * Everything runs in the tab. Nothing here talks to a Creaton server.
 */

import type { BrowserBlenderSession, BootProgress } from "@knervous/blender-web/browser";
import type { BlenderJob } from "@knervous/blender-web";
import { MAX_AGENT_SCRIPT_CHARS, type BlenderObjectSummary } from "./agent";

export const BLENDER_RUNTIME_URL = "/blender-runtime/";
export const BLENDER_VERSION_LABEL = "Blender 5.3.0 Alpha";

export class BlenderRuntimeMissingError extends Error {
  constructor() {
    super(
      "The Blender runtime is not installed. Run `bun run blender:runtime` in gameweb and reload this page.",
    );
    this.name = "BlenderRuntimeMissingError";
  }
}

export class BlenderWorkerError extends Error {
  constructor(message = "Blender stopped unexpectedly. Restart the lab to start a fresh session.") {
    super(message);
    this.name = "BlenderWorkerError";
  }
}

export interface BlenderBootProgress {
  phase: BootProgress["phase"];
  fraction: number;
  detail: string;
}

export interface BlenderScriptResult {
  ok: boolean;
  stdout: string;
  error?: string;
  objects: BlenderObjectSummary[];
  durationMs: number;
}

export interface BlenderArtifacts {
  glb: Uint8Array;
  blend: Uint8Array;
  preview?: Uint8Array;
  previewError?: string;
}

type BlenderResponse = Awaited<ReturnType<BrowserBlenderSession["request"]>>;

const BASE_JOB: BlenderJob = {
  commands: [],
  known: {},
  handlers: {},
  reportGeometry: false,
};

const STDOUT_MARKER = "<<<FORGE_STDOUT>>>";
const ERROR_MARKER = "<<<FORGE_ERROR>>>";
const END_MARKER = "<<<FORGE_END>>>";

function parseReport(files: Record<string, Uint8Array>): Record<string, unknown> | null {
  const raw = files["/out/report.json"];
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(raw));
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function reportError(report: Record<string, unknown> | null): string | null {
  return report && typeof report.error === "string" ? report.error : null;
}

function readObjects(report: Record<string, unknown> | null): BlenderObjectSummary[] {
  const entities = report?.entities;
  if (!entities || typeof entities !== "object") return [];
  const list = Array.isArray(entities) ? entities : Object.values(entities);
  const objects: BlenderObjectSummary[] = [];
  for (const entry of list) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    if (typeof record.name !== "string") continue;
    objects.push({ name: record.name, kind: typeof record.kind === "string" ? record.kind : "other" });
  }
  return objects;
}

function decode(bytes: Uint8Array | undefined): string {
  return bytes ? new TextDecoder().decode(bytes) : "";
}

function readMarkedOutput(output: string, fallbackError: string | null): { stdout: string; error: string | null } {
  const start = output.lastIndexOf(STDOUT_MARKER);
  const end = output.lastIndexOf(END_MARKER);
  if (start === -1 || end < start) {
    return { stdout: output.trim(), error: fallbackError };
  }
  const body = output.slice(start + STDOUT_MARKER.length, end);
  const errorAt = body.lastIndexOf(ERROR_MARKER);
  if (errorAt === -1) {
    return { stdout: body.trim(), error: fallbackError };
  }
  return {
    stdout: body.slice(0, errorAt).trim(),
    error: body.slice(errorAt + ERROR_MARKER.length).trim() || fallbackError || "Blender reported an error.",
  };
}

function agentScript(code: string): string {
  return `import bpy, math, io, sys, traceback
from mathutils import Vector, Euler, Matrix
_forge_code = ${JSON.stringify(code)}
_forge_buf = io.StringIO()
_forge_old_stdout = sys.stdout
sys.stdout = _forge_buf
_forge_error = None
try:
    exec(compile(_forge_code, "<agent>", "exec"), {"__name__": "__main__", "bpy": bpy, "math": math, "Vector": Vector, "Euler": Euler, "Matrix": Matrix})
except BaseException:
    _forge_error = traceback.format_exc()
finally:
    sys.stdout = _forge_old_stdout
print("${STDOUT_MARKER}")
print(_forge_buf.getvalue())
if _forge_error:
    print("${ERROR_MARKER}")
    print(_forge_error)
print("${END_MARKER}")
`;
}

/**
 * The export/preview job is deliberately separate from the agent's code so
 * the model cannot forget to export, overwrite our preview rig, or return a
 * scene without a usable artifact.
 */
const EXPORT_SCRIPT = `import bpy, math, traceback
from mathutils import Vector

def forge_meshes():
    scene = bpy.context.scene
    for obj in list(scene.objects):
        if obj.type in {"CURVE", "FONT", "SURFACE", "META"} and not obj.hide_render:
            bpy.ops.object.select_all(action="DESELECT")
            obj.select_set(True)
            bpy.context.view_layer.objects.active = obj
            try:
                bpy.ops.object.convert(target="MESH")
            except Exception:
                pass
    return [obj for obj in scene.objects if obj.type == "MESH" and not obj.hide_render]

meshes = forge_meshes()
if not meshes:
    raise RuntimeError("The scene has no visible mesh objects to export.")

bpy.ops.object.select_all(action="DESELECT")
for obj in meshes:
    obj.select_set(True)
bpy.context.view_layer.objects.active = meshes[0]
bpy.ops.export_scene.gltf(filepath="/out/model.glb", export_format="GLB", use_selection=True)
bpy.ops.wm.save_as_mainfile(filepath="/out/model.blend", check_existing=False, copy=True)

scene = bpy.context.scene
old_camera = scene.camera
old_world = scene.world
camera = None
lights = []
preview_world = None
try:
    corners = []
    for obj in meshes:
        for corner in obj.bound_box:
            corners.append(obj.matrix_world @ Vector(corner))
    lo = Vector((min(c.x for c in corners), min(c.y for c in corners), min(c.z for c in corners)))
    hi = Vector((max(c.x for c in corners), max(c.y for c in corners), max(c.z for c in corners)))
    center = (lo + hi) / 2
    radius = max((hi - lo).length / 2, 0.15)

    cam_data = bpy.data.cameras.new("ForgePreviewCamera")
    camera = bpy.data.objects.new("ForgePreviewCamera", cam_data)
    scene.collection.objects.link(camera)
    cam_data.lens = 50
    direction = Vector((1.0, -1.5, 0.85)).normalized()
    cam_data.clip_end = max(radius * 30, 100)
    camera.location = center + direction * (radius / math.tan(cam_data.angle / 2) * 1.12)
    camera.rotation_euler = (center - camera.location).to_track_quat("-Z", "Y").to_euler()
    scene.camera = camera

    for name, offset, energy, size in [
        ("Key", Vector((1.8, -2.0, 2.4)), 430, 2.2),
        ("Fill", Vector((-2.2, -1.0, 1.0)), 140, 2.6),
        ("Rim", Vector((0.4, 2.4, 1.9)), 260, 2.2),
    ]:
        data = bpy.data.lights.new("ForgePreview" + name, type="AREA")
        data.energy = energy * max(radius, 0.3) ** 1.4
        data.shape = "DISK"
        data.size = size * max(radius, 0.3) * 2
        light = bpy.data.objects.new("ForgePreview" + name, data)
        scene.collection.objects.link(light)
        light.location = center + offset * max(radius, 0.3)
        light.rotation_euler = (center - light.location).to_track_quat("-Z", "Y").to_euler()
        lights.append(light)

    preview_world = bpy.data.worlds.new("ForgePreviewWorld")
    preview_world.use_nodes = True
    background = preview_world.node_tree.nodes.get("Background")
    if background:
        background.inputs[0].default_value = (0.055, 0.075, 0.07, 1.0)
        background.inputs[1].default_value = 0.55
    scene.world = preview_world

    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 12
    scene.cycles.use_denoising = False
    scene.render.resolution_x = 512
    scene.render.resolution_y = 512
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "JPEG"
    scene.render.image_settings.color_mode = "RGB"
    scene.render.image_settings.quality = 88
    scene.render.film_transparent = False
    scene.render.filepath = "/out/preview.jpg"
    bpy.ops.render.render(write_still=True)
    print("FORGE_PREVIEW_READY")
except BaseException:
    message = traceback.format_exc()
    with open("/out/preview-error.txt", "w") as handle:
        handle.write(message)
    print("FORGE_PREVIEW_FAILED")
    print(message)
finally:
    scene.camera = old_camera
    scene.world = old_world
    for obj in ([camera] if camera else []) + lights:
        bpy.data.objects.remove(obj, do_unlink=True)
    if preview_world:
        bpy.data.worlds.remove(preview_world)
`;

/** Boot the persistent worker, verify its runtime is installed, and start empty. */
export async function createBlenderWorker(
  onProgress: (progress: BlenderBootProgress) => void,
): Promise<BrowserBlenderSession> {
  const browser = await import("@knervous/blender-web/browser");
  let manifest: unknown = null;
  try {
    manifest = await browser.runtimeInstalled(BLENDER_RUNTIME_URL);
  } catch {
    manifest = null;
  }
  if (!manifest) throw new BlenderRuntimeMissingError();
  const session = browser.createBlenderSession({
    runtimeUrl: BLENDER_RUNTIME_URL,
    threads: true,
    onProgress: ({ phase, fraction, detail }) => onProgress({ phase, fraction, detail }),
  });
  await session.boot();
  try {
    await resetBlender(session);
  } catch (error) {
    session.close();
    throw error;
  }
  return session;
}

/** Clear the Blender scene and start at an empty factory file. */
export async function resetBlender(session: BrowserBlenderSession): Promise<void> {
  let result: BlenderResponse;
  try {
    result = await session.request({
      job: { ...BASE_JOB },
      files: {},
      load: { kind: "empty" },
    });
  } catch (error) {
    throw new BlenderWorkerError(error instanceof Error ? error.message : undefined);
  }
  const error = reportError(parseReport(result.files));
  if (error) throw new Error(`Blender could not reset the scene: ${error}`);
}

/** Run one agent-authored Python step and return its clean stdout/error. */
export async function runBlenderScript(
  session: BrowserBlenderSession,
  code: string,
): Promise<BlenderScriptResult> {
  if (code.length > MAX_AGENT_SCRIPT_CHARS) {
    return {
      ok: false,
      stdout: "",
      error: `That step is ${code.length.toLocaleString()} characters; keep each Python step under ${MAX_AGENT_SCRIPT_CHARS.toLocaleString()} characters.`,
      objects: [],
      durationMs: 0,
    };
  }
  const started = performance.now();
  let result: BlenderResponse;
  try {
    result = await session.request({
      job: { ...BASE_JOB, script: agentScript(code) },
      files: {},
    });
  } catch (error) {
    throw new BlenderWorkerError(error instanceof Error ? error.message : undefined);
  }
  const report = parseReport(result.files);
  const fallbackError = reportError(report);
  const { stdout, error } = readMarkedOutput(result.output, fallbackError);
  return {
    ok: !error,
    stdout,
    error: error ?? undefined,
    objects: readObjects(report),
    durationMs: Math.round(performance.now() - started),
  };
}

/** Export the current scene to GLB + .blend and render a small JPEG preview. */
export async function exportScene(session: BrowserBlenderSession): Promise<BlenderArtifacts> {
  let result: BlenderResponse;
  try {
    result = await session.request({
      job: { ...BASE_JOB, script: EXPORT_SCRIPT },
      files: {},
    });
  } catch (error) {
    throw new BlenderWorkerError(error instanceof Error ? error.message : undefined);
  }
  const report = parseReport(result.files);
  const error = reportError(report);
  const glb = result.files["/out/model.glb"];
  const blend = result.files["/out/model.blend"];
  if (error || !glb || !blend) {
    throw new Error(error ?? "Blender did not return a GLB and .blend for this scene.");
  }
  return {
    glb,
    blend,
    preview: result.files["/out/preview.jpg"],
    previewError: decode(result.files["/out/preview-error.txt"]).trim() || undefined,
  };
}
