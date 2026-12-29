import { useEffect, useRef } from "react";
import type { EnvironmentView } from "./types";
import { type AtmosphereScene, clampFinite } from "./atmosphere-palette";
import { PaintedAtmosphere } from "./painted-atmosphere";
import { RainField } from "./rain-field";

interface AtmosphereOverlayProps {
  environment: EnvironmentView | null;
  /** Low-power tier (mobile/narrow or opt-in): fewer particles, lower backing resolution, capped paint rate. */
  lowPower?: boolean;
}

/**
 * The storybook atmosphere painted over the 3D world.
 *
 * Layers, back to front:
 *  1. a gentle warm edge scrim (keeps HUD chips legible without blackening the scene),
 *  2. the host-clock darkness tint (`world-lab-daylight`, unchanged),
 *  3. hand-painted clouds / sun glow / light shafts / pollen / fireflies / meadow fronds (canvas),
 *  4. the custom painted rain (canvas) while the host reports rain,
 *  5. a warm vignette and our own paper-grain tile for a printed-storybook finish.
 *
 * The host's weather and time-of-day state is only read here; it is never changed. All layers are
 * pointer-events-none and aria-hidden, so gameplay, HUD interaction and screen readers are untouched.
 */
export function AtmosphereOverlay({ environment, lowPower = false }: AtmosphereOverlayProps) {
  const paintedCanvas = useRef<HTMLCanvasElement | null>(null);
  const rainCanvas = useRef<HTMLCanvasElement | null>(null);
  const paintedRef = useRef<PaintedAtmosphere | null>(null);
  const rainRef = useRef<RainField | null>(null);

  const phase = environment?.timeOfDay.phase ?? "day";
  const darkness = environment?.timeOfDay.darkness ?? 0;
  const hour = environment?.timeOfDay.hour ?? 12;
  const weatherId = environment?.weather?.id ?? null;
  const raining = weatherId === "rain";

  const sceneRef = useRef<AtmosphereScene>({ phase, darkness, hour, weatherId, lowPower });
  sceneRef.current = { phase, darkness, hour, weatherId, lowPower };

  // One controller per canvas, alive for the component's lifetime.
  useEffect(() => {
    const canvas = paintedCanvas.current;
    if (!canvas) return;
    const controller = new PaintedAtmosphere(canvas, sceneRef.current);
    paintedRef.current = controller;
    controller.start();
    return () => {
      controller.dispose();
      paintedRef.current = null;
    };
  }, []);

  useEffect(() => {
    paintedRef.current?.setScene({ phase, darkness, hour, weatherId, lowPower });
  }, [phase, darkness, hour, weatherId, lowPower]);

  // The rain canvas only exists while it rains; rebuild its field when the weather flips.
  useEffect(() => {
    if (!raining) return;
    const canvas = rainCanvas.current;
    if (!canvas) return;
    const controller = new RainField(canvas, sceneRef.current);
    rainRef.current = controller;
    controller.start();
    return () => {
      controller.dispose();
      rainRef.current = null;
    };
  }, [raining]);

  useEffect(() => {
    rainRef.current?.setScene({ phase, darkness, hour, weatherId, lowPower });
  }, [raining, phase, darkness, hour, weatherId, lowPower]);

  const nightness = clampFinite(darkness / 0.45, 0, 1, 0);
  // Day edge sits at 0.28 (up from the trial's 0.2) so the brighter storybook
  // sky does not wash out the top bar; night keeps its original ~0.3 weight.
  const edge = 0.28 + nightness * 0.02;
  // The engine's clear-noon scene is very luminous (the painted matte adds to
  // it rather than exposing down), so a light warm wash during daytime keeps
  // the meadow, buildings and parchment HUD from clipping into one cream
  // field. Rainy days get a slightly lighter wash so they stay visibly dimmer
  // and cooler than clear days; dawn, dusk and night are left untouched.
  const dayWash = phase === "day" ? (raining ? 0.055 : 0.07) : 0;
  const scrim = `linear-gradient(180deg, rgba(28, 22, 16, ${edge}) 0%, rgba(28, 22, 16, 0.03) 15%, rgba(28, 22, 16, 0) 58%, rgba(24, 18, 12, ${edge + 0.08}) 100%)`;
  const vignette = `radial-gradient(ellipse 118% 96% at 50% 44%, rgba(38, 26, 16, 0) 50%, rgba(38, 26, 16, ${0.13 + 0.07 * nightness}) 82%, rgba(26, 17, 10, ${0.32 + 0.12 * nightness}) 100%)`;

  return (
    <>
      <div aria-hidden="true" className="pointer-events-none fixed inset-0" style={{ background: scrim }} />
      {environment ? (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0"
          data-testid="world-lab-daylight"
          style={{ backgroundColor: `rgba(8, 12, 38, ${environment.timeOfDay.darkness})` }}
        />
      ) : null}
      {environment && dayWash > 0 ? (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0"
          style={{ backgroundColor: `rgba(44, 32, 22, ${dayWash})` }}
        />
      ) : null}
      {nightness > 0.02 ? (
        // Moonlit wash: a gentle screen-blend blue lift so the host-darkened night stays readable
        // and painterly instead of crushing to near-black. Invisible in full daylight.
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0"
          style={{
            background: `linear-gradient(180deg, rgba(140, 166, 230, ${0.16 * nightness}) 0%, rgba(116, 140, 206, ${0.09 * nightness}) 48%, rgba(88, 108, 168, ${0.035 * nightness}) 100%)`,
            mixBlendMode: "screen",
          }}
        />
      ) : null}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 overflow-hidden"
        data-testid="world-lab-painted-atmosphere"
      >
        <canvas ref={paintedCanvas} className="absolute inset-0 h-full w-full" />
      </div>
      {raining ? (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 overflow-hidden"
          data-testid="world-lab-rain"
        >
          <canvas ref={rainCanvas} className="absolute inset-0 h-full w-full" />
        </div>
      ) : null}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0" style={{ background: vignette }} />
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0"
        style={{
          backgroundImage: "url(/world-assets/atmosphere/paper-grain.png)",
          backgroundRepeat: "repeat",
          backgroundSize: "320px 320px",
          mixBlendMode: "overlay",
          opacity: 0.58 - nightness * 0.12,
        }}
      />
    </>
  );
}
