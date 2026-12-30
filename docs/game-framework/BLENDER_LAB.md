# Blender Lab — in-browser Blender for an AI agent

**Status:** runnable lab (2026-12-30) · route `/lab/blender` · headless Blender WASM + BYOK model connection

`/lab/blender` is a small in-browser asset studio. A user describes a prop, character or scene; an
OpenAI-compatible chat model writes Blender Python; real Blender 5.3 runs that Python in a WebAssembly
worker in the tab; and the result is a preview, a `.glb` and a `.blend`. There is no Creaton server in the
generation loop and no API key on a Creaton server.

It is not a replacement for the farm/world client, and it is not wired to the host, saves, inventory,
the asset pipeline or `/lab/world`. It is the first working slice of the request: *let a user bring an LLM
and have an agent build Blender assets in the browser*.

![Blender Lab with a generated lantern preview](images/blender/blender-lab-desktop.png)

## What works

- **Headless Blender 5.3 in the browser.** [`@knervous/blender-web`](https://www.npmjs.com/package/@knervous/blender-web/v/0.0.5)
  runs a persistent Blender in a Web Worker with CPython 3.13, numpy, bpy, glTF import/export and CPU Cycles.
  It is the browser/headless part of the contributor build in
  [HeyPuter/blender-wasm PR #6](https://github.com/HeyPuter/blender-wasm/pull/6). The lab starts it with an
  empty scene, keeps the scene between steps, and closes it on unmount.
- **Agent loop, provider-agnostic.** The model is asked for one fenced `python` block per turn. The lab
  runs it, captures only the script's own stdout/errors (with a marker wrapper), then sends the agent the
  object summary, artifact sizes and any traceback. A reply with no Python block ends the turn. This works
  with any chat model that can follow instructions; it does not require provider-specific tool calling.
- **Automatic artifacts.** After a successful Python step, a second Blender job exports the visible meshes
  to `model.glb`, saves `model.blend`, and renders a 512×512 Cycles preview. JPEG is used because the
  packaged runtime's PNG writer hits an OpenImageIO text-chunk bug (`libpng error: tEXt: invalid keyword`).
  Curves and text objects are converted to meshes before export. Preview cameras and lights are temporary
  and never saved into the `.blend`.
- **Recovery and stopping.** A deliberate failing step in the browser E2E was fed back as a traceback and the
  agent corrected it in the next step. The agent is capped at six steps; the model call at 180 s and each
  Blender operation at 150 s; Stop aborts the current run. The lab can start a new asset with an empty scene.
  (Stop ends a model call immediately; if Blender is mid-step, that step is allowed to return and its result
  is discarded, because a running Wasm step cannot be interrupted cleanly without losing the session.)
- **Model connection.** The user pastes an OpenAI-compatible URL, model name and optional API key. A base URL
  is completed with `/v1/chat/completions` (or `/chat/completions` after a non-root path); a full
  `/chat/completions` URL is used as-is. Keys are remembered in this browser's `localStorage` only when
  "Remember the key" is on; they are sent only to the entered endpoint. "Forget stored details" clears them.
- **Surface.** Desktop and mobile two-pane studio: preview and downloads on the left/top, agent
  conversation and composer on the right/bottom. The global app tab bar is hidden, as on `/lab/world`.
  The lab is independent of Creaton accounts, hosts and the relay.

![The model connection sheet](images/blender/blender-lab-model-sheet.png)

![The generated lantern preview](images/blender/blender-lab-lantern-preview.jpg)

![Blender Lab on a phone viewport](images/blender/blender-lab-mobile.png)

The last two images are from the automated stub-model browser test below; the Python that built the
lantern was scripted for the test, not produced by a live LLM. The shot-memory and local test cannot
establish how good a particular real model's art direction will be.

## Run it

```sh
cd gameweb
bun install
bun run blender:runtime   # copies 66 MB of runtime from the npm package into gameweb/blender-runtime
one dev                   # or: one build && one serve --port 3100
# open http://localhost:3100/lab/blender
```

`blender-runtime/` is generated and gitignored. The lab's runtime check tells the user to run
`bun run blender:runtime` when the folder is missing. The install command must be run on any fresh
checkout/deployment; it copies the upstream `LICENSE`, `THIRD-PARTY-LICENSES.md` and build provenance as
well as the binaries.

### Why runtime files go through an API route

One's static public-file serving does not add isolation headers. Under COOP/COEP, Chromium refuses the
Blender worker script (`ERR_BLOCKED_BY_RESPONSE`) unless the worker response carries both a cross-origin
embedder policy and `Cross-Origin-Resource-Policy` (verified with a minimal probe: CORP alone was not
enough; COEP + CORP was).

The runtime therefore lives outside `public/` and is served by
[the runtime API route](<../../gameweb/routes/blender-runtime/[...path]+api.ts>), which sets:

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: credentialless
Cross-Origin-Resource-Policy: same-origin
```

The route is GET/HEAD-only, rejects `..`/separators/NUL in path segments, and stays inside the runtime
directory. The page route gets COOP/COEP from the existing app middleware. **A deployment needs this API
route (or equivalent gateway/CDN headers for `/blender-runtime/*`); a static-only export will not run
the worker.** `BLENDER_RUNTIME_DIR` can point the route at an alternate runtime folder.

## Model connection and privacy

- The browser calls the entered URL directly. Prompt text, Blender output and the API key go to that
  provider; they are not sent to a Creaton server by this lab.
- The key is in `localStorage` (key `creaton.lab.blender.llm.v1`) when remembered. Any script on this
  origin and anyone using this browser profile can read it; use a scoped key. "Remember" can be turned
  off, in which case the key lives only in the tab's memory.
- The provider must allow browser/CORS requests and an OpenAI-compatible `chat/completions` response. Use
  https for non-local endpoints.
- **A Creaton-provided model is not wired yet.** The relay already has a metered, NIP-98-authenticated
  `/llm/chat/completions` gateway (`crates/buzz-relay/src/api/llm_gateway.rs`) that is a natural home for
  a "Creaton model" option once the provider, budget and signed-in-member path are chosen. This lab is
  deliberately BYOK-first.
- Blender Python generated by the model runs in the browser WASM worker, not on our servers. It has
  Blender's in-memory filesystem and no host filesystem access. The lab bounds steps and wall time, but
  model-authored code can still consume the tab's CPU/memory; this is not a security-reviewed sandbox.

## Verification

`gameweb` pure tests (8 new, total **169/169** in this checkout including the separate Alderwick town-foundation tests) cover URL completion, settings persistence
with/without a remembered key, the agent's fenced-code extraction and prose splitting, feedback formatting,
the key boundary in the request body, provider error wording and conversation trimming:

```sh
cd gameweb
one check
one test
node scripts/test-unit.mjs
one build
```

The Chromium browser E2E used a local OpenAI-compatible stub with CORS:

1. Load `/lab/blender`; confirmed `crossOriginIsolated === true`, no app tab bar, and the model sheet opened.
2. Enter the stub URL/model/test key, save; the endpoint preview completed to
   `http://127.0.0.1:4320/v1/chat/completions`.
3. Send a prompt with Enter. Stub call 1 wrote Python that raised a deliberate error; the UI showed the
   error step. The stub saw the traceback in `Blender run 1: failed` and returned a corrected script.
4. The corrected script built a lantern (4 meshes, 3 materials). Blender exported an **8,808-byte GLB**
   (valid `glTF` header) and a **92,325-byte `.blend`** (zstd-compressed) and rendered a **512×512 JPEG
   preview** (12,634 bytes). The agent received `Blender run 2: success` and returned its final prose.
5. Confirmed one error step, one success step, a visible preview, both downloads, 44 px controls, no
   horizontal overflow at 1440×900 or 390×844, and no lab console/page errors (only the pre-existing
   `favicon.ico` / `creaton.io/info` noise). A reload kept the saved model/key and did not reopen the sheet.
6. The stub received the `Authorization: Bearer <test key>` on all three calls; the key did not appear in
   any request URL/body to the app origin.

Measured locally (Apple GPU Chromium build, Node 24/Bun 1.3.14): the worker booted in **≈4.1–4.5 s** from a
local server after its ~34 MB transfer; the second step, including export + Cycles preview, took **≈1.3 s**.
These are convenience measurements, not a benchmark of other machines or real model latency.

## What this is not

- **No full Blender UI in this lab.** The upstream project ships a full WebGPU Blender interface, but it is
  not wired into `/lab/blender`, which is headless-first. The npm headless package also exposes `/ui`
  helpers if we later want a split-view editor; that is optional, not part of this slice.
- **No real LLM was available for this verification.** The browser test uses a deterministic
  OpenAI-compatible stub. Whether a chosen model writes good Blender Python, obeys the art brief and
  recovers from errors is model-dependent and wants a human prompt session.
- **No asset publishing.** Artifacts are downloadable GLB/`.blend` files; they do not enter the game asset
  catalogue, a creator's library or the host. There is no asset library, undo across turns beyond the
  scene itself, rig/animation-oriented UI, texture bake manager or multi-user session.
- **Not a Baku port.** Baku remains the native, build-time asset foundry for the existing packs. This lab
  proves the browser/agent half; it does not replace the Baku pipeline.
- **Young tooling risk.** `@knervous/blender-web` is 0.0.5 from an open contributor PR, not yet
  merged upstream. Pin the version, keep the runtime notices, and expect API churn.

## Licensing

[`@knervous/blender-web`](https://www.npmjs.com/package/@knervous/blender-web/v/0.0.5) is
**GPL-3.0-or-later**; its runtime bundles Blender 5.3 and the dependencies listed in its
`THIRD-PARTY-LICENSES.md` (CPython/PSF, NumPy/BSD, oneTBB/Apache-2.0, OpenImageIO/Apache-2.0, etc.). The lab
links to the source from its footer and serves the upstream `LICENSE` and third-party notices at
`/blender-runtime/LICENSE` and `/blender-runtime/THIRD-PARTY-LICENSES.md`.

This is fine for a lab/prototype, but **shipping a GPL-3.0-or-later Blender runtime as part of the web app
is a licensing decision, not just an engineering one**: distribution can trigger GPL source and notice
obligations for the combined work. Get that reviewed before this becomes a production feature. The
MIT-licensed Rust/WebAssembly projects Sculta and Jolteon, and other permissively licensed engines, do not
carry that same constraint; that is the tradeoff for using real Blender.

## Next decisions

1. **Model supply.** Keep BYOK, or offer a Creaton model through the existing relay LLM gateway / a chosen
   provider. This determines auth, budget, abuse controls and whether prompts leave the browser.
2. **Where assets land.** Wire generated GLBs into a per-user asset library and then the asset/identity
   seam, with provenance, validation and moderation. Downloads are the demonstrable end of this slice.
3. **UI.** Keep headless-only, add the upstream `/ui` swap for a real Blender editor, or expose a
   constrained component palette for non-technical creators. Do not combine this with the cozy-game
   opening or Windworn Vale art direction; those are separate product threads.
