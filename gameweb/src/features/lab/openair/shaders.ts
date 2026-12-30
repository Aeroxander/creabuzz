import { GPU, Scene } from "one/game";

/**
 * Painterly-cel light response for the open-air study.
 *
 * The direct sun is banded into two soft steps (a cool shadow floor plus a
 * warm lit step) while the engine keeps ambient, environment and shadow-map
 * work. Dividing by PI follows the reference diffuse-light response in the
 * One Game rendering guide, so a custom material stays in the same brightness
 * range as the textured PBR assets beside it.
 */
export const toonLight = GPU.fn([Scene.LightInput], GPU.vec3f)`
  (input: LightInput) -> vec3f {
    let nDotL = max(dot(input.normal, input.direction), 0.0);
    let direct = nDotL * input.shadow;
    let lower = smoothstep(0.08, 0.34, direct);
    let upper = smoothstep(0.46, 0.78, direct);
    let band = lower * 0.55 + upper * 0.45;
    return input.albedo * input.color * (0.2 + 0.8 * band) / 3.14159265;
  }
`.$uses({ LightInput: Scene.LightInput });

/**
 * Wind for the tall-grass meshes. Blades bend more the higher they are and
 * two slow waves cross the hill, so the field never moves as one rigid sheet.
 * `input.world` already includes the terrain position.
 */
export const grassWind = GPU.fn([Scene.VertexInput], Scene.VertexOutput)`
  (input: VertexInput) -> VertexOutput {
    let height = clamp(input.local.y * 0.9, 0.0, 1.0);
    let phase = input.world.x * 0.34 + input.world.z * 0.27;
    let gust = sin(input.time * 1.25 + phase) + 0.55 * sin(input.time * 2.2 + phase * 1.6 + 1.2);
    let bend = gust * 0.2 * height;
    return VertexOutput(input.world + vec3f(bend, 0.0, bend * 0.38), input.normal, input.custom);
  }
`.$uses({ VertexInput: Scene.VertexInput, VertexOutput: Scene.VertexOutput });
