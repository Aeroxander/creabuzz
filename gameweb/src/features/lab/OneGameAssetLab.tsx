import { Link } from "one";
import { Scene, World } from "one/game";
import { useEffect, useState } from "react";

/**
 * One Game asset spike lab. It loads the Baku-generated GLBs from the world-assets spike manifest into a real
 * one/game World, and shows the Baku preview renders beside them. This is a pipeline test, not farm game content.
 */

const SPIKE_ROOT = "/world-assets/spike";

interface SpikeAsset {
  id: string;
  file: string;
  category: string;
  intendedUse?: string;
  stage?: number;
  stageLabel?: string;
  triangles?: number;
  bytes?: number;
  notes?: string;
}

interface SpikePreview {
  file: string;
  assetId?: string;
  title?: string;
}

interface SpikeManifest {
  spike: { title: string; summary: string };
  assets: SpikeAsset[];
  previews?: SpikePreview[];
  contactSheet?: { file?: string };
  totals?: { triangles?: number; glbBytes?: number; glbFiles?: number; vertices?: number; previews?: number };
}

const SCENE_ASSETS = ["tree", "cafe-set", "crop-turnip-stage-1", "crop-turnip-stage-2", "crop-turnip-stage-3", "crop-turnip-stage-4", "crop-turnip-stage-5"];

function assetPlacement(id: string): { position: [number, number, number]; scale: number } {
  if (id === "tree") return { position: [-6.5, 0, -2.2], scale: 1 };
  if (id === "cafe-set") return { position: [5.2, 0, -2.8], scale: 1 };
  const match = /^crop-turnip-stage-(\d)$/.exec(id);
  if (match) {
    const stage = Number(match[1]);
    return { position: [-3.2 + (stage - 1) * 1.6, 0, 6.2], scale: 2.6 };
  }
  return { position: [0, 0, 0], scale: 1 };
}

export function OneGameAssetLab() {
  const [manifest, setManifest] = useState<SpikeManifest | null>(null);
  const [manifestError, setManifestError] = useState<string | null>(null);
  const [status, setStatus] = useState("Loading asset manifest…");
  const [viewError, setViewError] = useState<string | null>(null);
  const [loadedIds, setLoadedIds] = useState<string[]>([]);
  const [assetErrors, setAssetErrors] = useState<string[]>([]);

  const [{ world, camera }] = useState(() => {
    const world = World.create();
    world.use(Scene.defaults());
    const camera = world.spawn(
      Scene.Transform(Scene.lookAt([0.5, 7.5, 17], [0, 2.3, 0])),
      Scene.PerspectiveCamera({ fov: 0.8 }),
    );
    world.use(Scene.orbitControls(camera, { target: [0, 2.3, 0] }));
    world.spawn(
      Scene.Transform({ rotation: Scene.aim([-0.6, -1, 0.4]) }),
      Scene.DirectionalLight({ illuminance: 70_000 }),
    );
    world.spawn(Scene.Volume(), Scene.Sky(), Scene.Ambient(), Scene.Tonemap());
    const ground = Scene.mesh(Scene.geometry.box({ size: [40, 0.3, 40] }));
    world.spawn(
      Scene.Transform({ position: [0, -0.15, 0] }),
      Scene.Model({ mesh: ground, material: Scene.standard, color: Scene.color("#33452f") }),
    );
    // A warm path strip under the crop row so the true-scale stages read clearly against the grass.
    const path = Scene.mesh(Scene.geometry.box({ size: [10, 0.06, 1.3] }));
    world.spawn(
      Scene.Transform({ position: [0, 0.03, 6.2] }),
      Scene.Model({ mesh: path, material: Scene.standard, color: Scene.color("#8b6c47") }),
    );
    return { world, camera };
  });

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch(`${SPIKE_ROOT}/manifest.json`, { cache: "no-store" });
        if (!response.ok) throw new Error(`manifest answered HTTP ${response.status}`);
        const loaded = (await response.json()) as SpikeManifest;
        if (cancelled) return;
        setManifest(loaded);
        setStatus(`Loading ${SCENE_ASSETS.length} GLB models into One Game…`);

        const errors: string[] = [];
        const loadedNow: string[] = [];
        await Promise.all(
          SCENE_ASSETS.map(async (id) => {
            const asset = loaded.assets.find((candidate) => candidate.id === id);
            if (!asset) {
              errors.push(`${id}: missing from manifest`);
              return;
            }
            try {
              const glbResponse = await fetch(`${SPIKE_ROOT}/${asset.file}`);
              if (!glbResponse.ok) throw new Error(`HTTP ${glbResponse.status}`);
              const parts = Scene.glb(await glbResponse.arrayBuffer());
              if (parts.length === 0) throw new Error("no drawable parts");
              const placement = assetPlacement(id);
              for (const part of parts) {
                const position = part.position ?? ([0, 0, 0] as const);
                const scale = part.scale ?? ([1, 1, 1] as const);
                world.spawn(
                  Scene.Transform({
                    position: [
                      position[0] * placement.scale + placement.position[0],
                      position[1] * placement.scale + placement.position[1],
                      position[2] * placement.scale + placement.position[2],
                    ],
                    rotation: part.rotation,
                    scale: [scale[0] * placement.scale, scale[1] * placement.scale, scale[2] * placement.scale],
                  }),
                  Scene.Model({ mesh: part.mesh, material: part.material, color: part.color }),
                );
              }
              loadedNow.push(id);
            } catch (error) {
              errors.push(`${id}: ${error instanceof Error ? error.message : "load failed"}`);
            }
          }),
        );
        if (cancelled) return;
        setLoadedIds(loadedNow.sort());
        setAssetErrors(errors);
        setStatus(errors.length === 0 ? `Loaded ${loadedNow.length}/${SCENE_ASSETS.length} GLB models into One Game` : `Loaded ${loadedNow.length}/${SCENE_ASSETS.length}; ${errors.length} failed`);
      } catch (error) {
        if (cancelled) return;
        setManifestError(error instanceof Error ? error.message : "Could not load the spike manifest.");
        setStatus("Asset manifest unavailable");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [world]);

  return (
    <main className="relative min-h-dvh overflow-x-hidden bg-night" data-testid="one-game-asset-lab">
      <Scene.View
        cameras={camera}
        onError={(error) => setViewError(error.message)}
        quality={Scene.quality.medium}
        style={{ position: "fixed", inset: 0 }}
        world={world}
      />
      <div className="pointer-events-none fixed inset-0 bg-gradient-to-b from-black/70 via-transparent to-black/80" />
      <div className="relative z-10 mx-auto flex min-h-dvh max-w-4xl flex-col gap-3 p-4 pb-24">
        <div className="flex items-center justify-between gap-2">
          <Link className="btn btn-ghost btn-sm text-ink" href="/lab/world">
            ← World lab
          </Link>
          <span className="rounded-full bg-white/10 px-3 py-1 text-2xs font-semibold tracking-wide text-mint-ink uppercase">
            one/game × baku assets
          </span>
        </div>

        <section className="glass rounded-2xl p-4">
          <h1 className="headline text-3xl">3D asset pipeline spike</h1>
          <p className="mt-1 text-sm text-muted">
            {manifest?.spike.summary ??
              "A Baku-generated low-poly tree, five turnip growth stages and a café set, loaded into a live One Game world."}
          </p>
          <p className="mt-2 font-mono text-xs text-mint-ink" data-testid="asset-lab-status">
            {status}
          </p>
          {manifestError ? <p className="mt-1 text-xs text-danger">{manifestError}</p> : null}
          {viewError ? (
            <p className="mt-1 text-xs text-warn" data-testid="asset-lab-view-error">
              WebGPU could not start: {viewError}. The preview renders and manifest below still work.
            </p>
          ) : null}
          {assetErrors.length > 0 ? (
            <ul className="mt-1 text-xs text-warn">
              {assetErrors.map((error) => (
                <li key={error}>{error}</li>
              ))}
            </ul>
          ) : null}
          <p className="mt-2 text-2xs text-muted">
            Scene placement: tree at left, café at right, turnip stages 1–5 in the foreground scaled 2.6× for visibility.
            These scene GLBs are true-scale and static; the skinned, five-clip farmer avatar is loaded by the gameplay lab
            at <Link href="/lab/play">/lab/play</Link>. No LODs yet.
          </p>
        </section>

        {manifest ? (
          <section className="glass rounded-2xl p-4" data-testid="asset-lab-assets">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-xs font-semibold tracking-wide text-muted uppercase">Loaded models</h2>
              <span className="font-mono text-2xs text-muted">
                {manifest.totals?.glbFiles ?? manifest.assets.length} GLBs · {manifest.totals?.triangles ?? "?"} tris ·{" "}
                {manifest.totals?.glbBytes ? `${Math.round(manifest.totals.glbBytes / 1024)} KiB` : "?"}
              </span>
            </div>
            <ul className="mt-2 grid gap-1 text-xs sm:grid-cols-2">
              {SCENE_ASSETS.map((id) => {
                const asset = manifest.assets.find((candidate) => candidate.id === id);
                const loaded = loadedIds.includes(id);
                return (
                  <li className="flex items-center justify-between gap-2" data-testid={`asset-lab-model-${id}`} key={id}>
                    <span className="truncate">
                      <span className={loaded ? "text-mint-ink" : "text-muted"}>{loaded ? "● " : "○ "}</span>
                      {asset?.id ?? id}
                      {asset?.stageLabel ? ` · ${asset.stageLabel}` : ""}
                    </span>
                    <span className="font-mono text-muted">{asset?.triangles ? `${asset.triangles} tris` : ""}</span>
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}

        {manifest?.previews?.length ? (
          <section className="glass rounded-2xl p-4" data-testid="asset-lab-previews">
            <h2 className="text-xs font-semibold tracking-wide text-muted uppercase">Baku preview renders</h2>
            <p className="mt-1 text-xs text-muted">
              Rendered by Baku/EEVEE from the same generator scripts. The live One Game scene above is the runtime check;
              these images are the art-direction check.
            </p>
            {manifest.contactSheet?.file ? (
              <img
                alt="Baku contact sheet of tree, turnip growth stages and café set"
                className="mt-3 w-full rounded-xl border border-white/10"
                data-testid="asset-lab-contact-sheet"
                src={`${SPIKE_ROOT}/${manifest.contactSheet.file}`}
              />
            ) : null}
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {manifest.previews
                .filter((preview) => preview.file !== manifest.contactSheet?.file)
                .map((preview) => (
                  <figure key={preview.file}>
                    <img
                      alt={preview.title ?? preview.file}
                      className="w-full rounded-lg border border-white/10"
                      data-testid={`asset-lab-preview-${preview.assetId ?? preview.file}`}
                      loading="lazy"
                      src={`${SPIKE_ROOT}/${preview.file}`}
                    />
                    <figcaption className="mt-1 text-2xs text-muted">{preview.title ?? preview.file}</figcaption>
                  </figure>
                ))}
            </div>
          </section>
        ) : null}

        <section className="glass rounded-2xl p-4 text-xs text-muted">
          <p>
            This spike is deliberately separate from the farm game: it proves the pipeline{" "}
            <span className="font-mono text-ink">agent → Baku/Psychoscript → GLB → One Game</span>. Authored asset packs
            (Quaternius, KayKit) can be converted through the same Baku step later; this run used only original
            procedural geometry so the pipeline is reproducible without a download account.
          </p>
          <p className="mt-2">
            Reproduce with <span className="font-mono text-ink">bash scripts/world-assets/spike/run.sh</span>. See{" "}
            <span className="font-mono text-ink">scripts/world-assets/spike/README.md</span>.
          </p>
        </section>
      </div>
    </main>
  );
}
