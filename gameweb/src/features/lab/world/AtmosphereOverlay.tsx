import type { EnvironmentView } from "./types";

/** Scrim over the 3D scene plus host-clock darkness and rain weather effects. */
export function AtmosphereOverlay({ environment }: { environment: EnvironmentView | null }) {
  return (
    <>
      <div className="pointer-events-none fixed inset-0 bg-gradient-to-b from-black/70 via-transparent to-black/70" />
      {environment ? (
        <>
          <div
            aria-hidden="true"
            className="pointer-events-none fixed inset-0"
            data-testid="world-lab-daylight"
            style={{ backgroundColor: `rgba(8, 12, 38, ${environment.timeOfDay.darkness})` }}
          />
          {environment.weather?.id === "rain" ? (
            <>
              <div aria-hidden="true" className="creaton-rain pointer-events-none fixed inset-0" data-testid="world-lab-rain" />
              <style>{`@keyframes creaton-rain-fall { from { background-position: 0 0, 0 0; } to { background-position: 44px 132px, -67px 190px; } } .creaton-rain { background-image: repeating-linear-gradient(105deg, transparent 0 18px, rgba(188, 214, 255, 0.32) 18px 19px), repeating-linear-gradient(100deg, transparent 0 29px, rgba(188, 214, 255, 0.18) 29px 30px); background-size: 44px 132px, 67px 190px; animation: creaton-rain-fall 0.75s linear infinite; }`}</style>
            </>
          ) : null}
        </>
      ) : null}
    </>
  );
}
