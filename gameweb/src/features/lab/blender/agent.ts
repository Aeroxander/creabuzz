/**
 * The small conventions that turn any OpenAI-compatible chat model into a
 * Blender agent: it writes a fenced Python block, we run it, and it reads the
 * result on the next round. No provider-specific tool-calling is required.
 */

import type { LlmMessage } from "./llm";

export const MAX_AGENT_STEPS = 6;
export const MAX_AGENT_SCRIPT_CHARS = 24_000;
export const MAX_AGENT_OUTPUT_CHARS = 5_000;

export const EXAMPLE_PROMPTS = [
  "A weathered timber lantern post with a warm glass head",
  "A small round stone well with a wooden roof and rope bucket",
  "A cosy market stall with striped awning and crates of turnips",
] as const;

export interface MessageSegment {
  type: "text" | "code";
  text: string;
  language: string;
}

export interface BlenderObjectSummary {
  name: string;
  kind: string;
}

export interface BlenderFeedback {
  step: number;
  ok: boolean;
  stdout: string;
  error?: string;
  objects: BlenderObjectSummary[];
  glbBytes?: number;
  blendBytes?: number;
  previewBytes?: number;
  previewError?: string;
  durationMs?: number;
}

function truncate(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const head = Math.floor(limit * 0.62);
  const tail = limit - head;
  return `${text.slice(0, head)}\n… [${text.length - limit} characters omitted] …\n${text.slice(-tail)}`;
}

/**
 * Split an assistant reply into prose and fenced code. An unclosed fence is
 * still returned as code: the model can fix the resulting error next round.
 */
export function splitAssistantMessage(content: string): MessageSegment[] {
  const normalized = content.replace(/\r\n?/g, "\n");
  const segments: MessageSegment[] = [];
  const textLines: string[] = [];
  const codeLines: string[] = [];
  let inCode = false;
  let language = "";

  const flushText = () => {
    const text = textLines.join("\n").trim();
    if (text) segments.push({ type: "text", text, language: "" });
    textLines.length = 0;
  };
  const flushCode = () => {
    const text = codeLines.join("\n").trim();
    if (text) segments.push({ type: "code", text, language });
    codeLines.length = 0;
  };

  for (const line of normalized.split("\n")) {
    const trimmed = line.trimStart();
    if (trimmed.startsWith("```")) {
      if (inCode) {
        flushCode();
        inCode = false;
        language = "";
      } else {
        flushText();
        inCode = true;
        language = (trimmed.slice(3).trim().split(/\s+/)[0] ?? "").toLowerCase();
      }
      continue;
    }
    if (inCode) codeLines.push(line);
    else textLines.push(line);
  }
  if (inCode) flushCode();
  else flushText();
  return segments;
}

function isPythonLanguage(language: string): boolean {
  return (
    language === "" ||
    language === "py" ||
    language === "py3" ||
    language.startsWith("python")
  );
}

/**
 * Return the code the model wants to run this round, or null when it is done.
 * Python fences and unlabelled fences are run; JSON, bash and other fences are
 * left for the human to read. A bare Python script is accepted as a fallback.
 */
export function extractBlenderCode(content: string): string | null {
  const segments = splitAssistantMessage(content);
  const code = segments
    .filter((segment) => segment.type === "code" && isPythonLanguage(segment.language))
    .map((segment) => segment.text);
  if (code.length > 0) return code.join("\n\n");

  if (!content.includes("```")) {
    const trimmed = content.trim();
    if (
      /^(?:import|from)\s+(?:bpy|bmesh|mathutils)\b/m.test(trimmed) &&
      /(?:bpy\.|bmesh\.)/.test(trimmed)
    ) {
      return trimmed;
    }
  }
  return null;
}

/** The result the model reads after Blender has run one of its scripts. */
export function formatBlenderFeedback(feedback: BlenderFeedback): string {
  const lines: string[] = [];
  lines.push(`Blender run ${feedback.step}: ${feedback.ok ? "success" : "failed"}.`);
  if (feedback.durationMs !== undefined) {
    lines.push(`Time: ${(feedback.durationMs / 1000).toFixed(1)} s.`);
  }

  const meshes = feedback.objects.filter((object) => object.kind === "mesh");
  const others = feedback.objects.length - meshes.length;
  if (feedback.objects.length === 0) {
    lines.push("Scene objects: none.");
  } else {
    const names = meshes
      .slice(0, 24)
      .map((object) => object.name)
      .join(", ");
    const more = meshes.length > 24 ? `, … +${meshes.length - 24} more meshes` : "";
    lines.push(
      `Scene objects: ${meshes.length} mesh${meshes.length === 1 ? "" : "es"}${names ? ` (${names}${more})` : ""}${others > 0 ? `, ${others} other` : ""}.`,
    );
  }

  if (feedback.ok) {
    const files: string[] = [];
    if (feedback.glbBytes !== undefined) files.push(`GLB ${feedback.glbBytes} bytes`);
    if (feedback.blendBytes !== undefined) files.push(`.blend ${feedback.blendBytes} bytes`);
    if (feedback.previewBytes !== undefined) files.push(`preview JPEG ${feedback.previewBytes} bytes`);
    if (files.length > 0) lines.push(`Artifacts: ${files.join(", ")}.`);
    if (feedback.previewError) {
      lines.push(`Preview note: the preview render failed, but the model export succeeded (${truncate(feedback.previewError, 600)}).`);
    }
  }

  const stdout = feedback.stdout.trim();
  if (stdout) lines.push(`Printed output:\n${truncate(stdout, MAX_AGENT_OUTPUT_CHARS)}`);
  const error = feedback.error?.trim();
  if (error) lines.push(`Error / traceback:\n${truncate(error, 6_000)}`);

  if (feedback.ok) {
    lines.push("The preview and downloads shown to the user now reflect this scene.");
  } else {
    lines.push("The scene may be partially changed. Fix the error in your next code step before continuing.");
  }
  return lines.join("\n");
}

/**
 * The Blender agent's brief. It is provider-agnostic: every provider gets the
 * same instructions and the same "act with a fenced Python block" protocol.
 */
export function buildAgentSystemPrompt(): string {
  return `You are Forge, an expert Blender 5.3 technical artist. You create original, game-ready 3D assets by writing Blender Python (bpy) that runs in the user's browser.

HOW YOU WORK
- Act by replying with exactly one fenced python code block. The browser runs it in a live, persistent, headless Blender session.
- You will then receive the script's output and a summary of the scene. If it failed, fix the error in your next python block and continue.
- When the asset or the requested change is ready, reply with a short summary and NO code block. Never claim a change that your code did not make.
- The user may ask for changes to the current asset. Keep the rest of the scene intact unless they ask for something new.
- If they ask for a new, separate asset, remove the previous asset objects first so the result contains only the new asset.

THE SCENE AND THE LAB
- The scene starts empty. Do not add a camera, light, backdrop or floor: the lab adds its own temporary camera and lights for the preview, then removes them.
- Do not call export, render, save, open, quit, or change files. The lab automatically exports a GLB, saves a .blend and renders a JPEG preview after each successful python block.
- Build in metres, Blender Z-up. Centre the asset at the origin in X/Y and rest its base on Z=0. Keep the overall size sensible (usually 0.2–4 m).
- Aim for a stylised, low-poly game asset with a clear silhouette and deliberate detail. Unless asked otherwise, stay under about 20,000 triangles. For a character, a simple unrigged model is fine; say so if the user asks for a rig or a complex animation.
- Use Principled BSDF materials (mat.use_nodes = True; edit the "Principled BSDF" node) with tasteful base colours, roughness, metallic and optional emission. No external textures, image downloads, network, pip or extra add-ons. Procedural node textures and vertex colours are fine.
- Make original art only: no logos, brands or copyrighted characters.
- Blender 5.3 is available. The python block is executed with bpy, math, Vector, Euler and Matrix already imported. bmesh, numpy and mathutils are available.
- Python variables do not carry over between steps; everything in the Blender scene does. Re-fetch objects and materials from bpy.data and bpy.context at the start of every step.
- Operators use context: after adding a primitive, the new object is bpy.context.active_object; select objects before operators that need a selection. Prefer bmesh/data APIs or modifiers for clean geometry. Shade smooth with mesh.polygons or the shade_smooth operator when appropriate.
- Keep each python step coherent and reasonably short. Print a few useful checks (object names, vertex counts) when it helps you verify the result. The printed output is read back to you; do not print large dumps.
- If a step errors, read the traceback and repair the code. Do not repeat the same failing step.

RESPONSE STYLE
- Be concise and warm. Before the code block, say in one short sentence what you are about to do (or after a fix, what changed).
- Put the complete runnable code for this step in one \`\`\`python block. No placeholders or pseudo-code.
- When finished, answer in plain prose with no code block.`;
}

/** Keep only the newest turns when a session gets long, without cutting a user/assistant pair. */
export function trimConversation(history: LlmMessage[], keep = 24): LlmMessage[] {
  if (history.length <= keep) return history;
  let start = history.length - keep;
  const first = history[start];
  if (first?.role === "assistant") start += 1;
  return history.slice(start);
}
