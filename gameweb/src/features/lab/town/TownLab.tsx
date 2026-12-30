import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "one";
import { Scene } from "one/game";
import { ArrowLeft, House, LoaderCircle, Sparkles, UserPlus, Users } from "lucide-react";
import {
  TOWN,
  TOWN_ROLES,
  onlineResidents,
  townResidentsWithRole,
  type TownRoleId,
} from "./town-data";
import {
  ResidentAvatar,
  RoleGlyph,
  TOWN_SERIF,
  TownMark,
} from "./town-chrome";
import { TownArrival, TownPanel, type TownPanelId } from "./TownPanels";
import {
  TOWN_FOV,
  TOWN_ORBIT,
  TOWN_ORBIT_LIMITS,
  TOWN_TARGET,
  buildTownWorld,
  loadTownScene,
  townCameraEye,
  updateTownCamera,
  type TownOrbit,
  type TownSceneCounts,
  type TownWorld,
} from "./town-scene";

/**
 * Alderwick — Chunk 1 of the social-town direction: a visual and interface
 * foundation for a resident-owned, multiplayer town.
 *
 * The scene and the invitation/role/town surfaces are real; the town data,
 * other residents and invite code are illustrative. There is no host, town
 * protocol, settlement or persistence here yet. The UI is deliberately small:
 * a town plate, your role, who is here, and one dock of social surfaces.
 */

type Stage = "arrival" | "town";

const EMPTY_COUNTS: TownSceneCounts = {
  buildings: 0,
  props: 0,
  characters: 0,
  trees: 0,
  flowers: 0,
  grass: 0,
};

const DOCK_BUTTON =
  "flex h-11 items-center gap-1.5 rounded-full px-3 text-[11px] font-medium text-[#314233] transition-colors hover:bg-[#eee2cc] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#243a2d] sm:px-3.5";

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

async function writeClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the selection-based copy path.
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

export function TownLab() {
  const [base] = useState<TownWorld>(() => buildTownWorld());
  const [stage, setStage] = useState<Stage>("arrival");
  const [panel, setPanel] = useState<TownPanelId | null>(null);
  const [activeRole, setActiveRole] = useState<TownRoleId>("farmer");
  const [copied, setCopied] = useState(false);
  const [viewReady, setViewReady] = useState(false);
  const [assetsReady, setAssetsReady] = useState(false);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [counts, setCounts] = useState<TownSceneCounts>(EMPTY_COUNTS);
  const [engineError, setEngineError] = useState<string | null>(null);

  const orbitRef = useRef<TownOrbit>({ ...TOWN_ORBIT });
  const dragRef = useRef<{ id: number; x: number; y: number; moved: number } | null>(null);
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const perfRef = useRef({ fps: 0, frameMs: 0, draws: 0, instances: 0, lastTimestamp: 0 });
  const copyTimerRef = useRef<number | null>(null);

  const ready = viewReady && assetsReady && engineError === null;
  const residents = useMemo(() => townResidentsWithRole(activeRole), [activeRole]);
  const online = onlineResidents(residents);
  const onlineOthers = online.filter((resident) => !resident.isYou);
  const roleInfo = TOWN_ROLES[activeRole];

  useEffect(() => {
    const previous = document.title;
    document.title = "Alderwick · Creaton";
    return () => {
      document.title = previous;
    };
  }, []);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const result = await loadTownScene(base);
        if (cancelled) return;
        setCounts(result.counts);
        setWarnings(result.warnings);
      } catch (cause) {
        if (!cancelled) {
          setWarnings([cause instanceof Error ? cause.message : "The town scene could not be assembled."]);
        }
      } finally {
        if (!cancelled) setAssetsReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [base]);

  useEffect(() => {
    updateTownCamera(base, orbitRef.current);
    const surface = surfaceRef.current;
    if (!surface) return;

    const onPointerDown = (event: PointerEvent) => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      event.preventDefault();
      dragRef.current = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: 0 };
      try {
        surface.setPointerCapture(event.pointerId);
      } catch {
        // Pointer capture is a convenience; window listeners still receive the drag.
      }
    };
    const onPointerMove = (event: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || drag.id !== event.pointerId) return;
      const dx = event.clientX - drag.x;
      const dy = event.clientY - drag.y;
      drag.x = event.clientX;
      drag.y = event.clientY;
      drag.moved += Math.abs(dx) + Math.abs(dy);
      if (drag.moved < 1) return;
      const orbit = orbitRef.current;
      orbit.yaw = clamp(orbit.yaw - dx * 0.0036, TOWN_ORBIT_LIMITS.minYaw, TOWN_ORBIT_LIMITS.maxYaw);
      orbit.pitch = clamp(
        orbit.pitch + dy * 0.0024,
        TOWN_ORBIT_LIMITS.minPitch,
        TOWN_ORBIT_LIMITS.maxPitch,
      );
      updateTownCamera(base, orbit);
    };
    const onPointerUp = (event: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || drag.id !== event.pointerId) return;
      dragRef.current = null;
      try {
        surface.releasePointerCapture(event.pointerId);
      } catch {
        // Already released.
      }
    };
    const onPointerCancel = () => {
      dragRef.current = null;
    };
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const orbit = orbitRef.current;
      orbit.radius = clamp(
        orbit.radius + event.deltaY * 0.011,
        TOWN_ORBIT_LIMITS.minRadius,
        TOWN_ORBIT_LIMITS.maxRadius,
      );
      updateTownCamera(base, orbit);
    };

    surface.addEventListener("pointerdown", onPointerDown);
    surface.addEventListener("pointermove", onPointerMove);
    surface.addEventListener("pointerup", onPointerUp);
    surface.addEventListener("pointercancel", onPointerCancel);
    surface.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      surface.removeEventListener("pointerdown", onPointerDown);
      surface.removeEventListener("pointermove", onPointerMove);
      surface.removeEventListener("pointerup", onPointerUp);
      surface.removeEventListener("pointercancel", onPointerCancel);
      surface.removeEventListener("wheel", onWheel);
    };
  }, [base]);

  useEffect(() => {
    const host = window as unknown as {
      __townLab?: { snapshot: () => Record<string, unknown> };
    };
    host.__townLab = {
      snapshot: () => ({
        ready,
        viewReady,
        assetsReady,
        stage,
        panel,
        activeRole,
        counts: { ...counts },
        warnings: [...warnings],
        engineError,
        orbit: { ...orbitRef.current },
        camera: { target: [...TOWN_TARGET], fov: TOWN_FOV, eye: townCameraEye(orbitRef.current) },
        perf: { ...perfRef.current },
      }),
    };
    return () => {
      if (host.__townLab) delete host.__townLab;
    };
  }, [ready, viewReady, assetsReady, stage, panel, activeRole, counts, warnings, engineError]);

  const closePanel = useCallback(() => setPanel(null), []);
  const openPanel = useCallback((next: TownPanelId) => {
    setCopied(false);
    setPanel(next);
  }, []);
  const selectRole = useCallback((roleId: TownRoleId) => setActiveRole(roleId), []);

  const becomeResident = useCallback(() => {
    setStage("town");
    setPanel("roles");
  }, []);
  const lookAround = useCallback(() => {
    setStage("town");
    setPanel(null);
  }, []);

  const copyInvite = useCallback(() => {
    void (async () => {
      const ok = await writeClipboard(TOWN.inviteCode);
      if (!ok) return;
      setCopied(true);
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 1_800);
    })();
  }, []);

  return (
    <main
      className="relative h-dvh overflow-hidden bg-[#0b120e] font-sans text-[#f3eee0]"
      data-testid="town-lab"
    >
      <Scene.View
        cameras={base.camera}
        onError={(error) => setEngineError(error.message)}
        onFrame={(stats) => {
          const perf = perfRef.current;
          perf.draws = stats.draws;
          perf.instances = stats.instances;
          perf.frameMs = stats.interval;
          if (perf.lastTimestamp > 0 && stats.timestamp > perf.lastTimestamp) {
            const instant = 1000 / (stats.timestamp - perf.lastTimestamp);
            perf.fps = perf.fps === 0 ? instant : perf.fps * 0.9 + instant * 0.1;
          }
          perf.lastTimestamp = stats.timestamp;
        }}
        onReady={() => setViewReady(true)}
        quality={Scene.quality.medium}
        style={{ position: "fixed", inset: 0, zIndex: 0 }}
        world={base.world}
      />

      <div
        aria-hidden="true"
        className="fixed inset-0 z-10 cursor-grab touch-none active:cursor-grabbing"
        data-testid="town-look-surface"
        ref={surfaceRef}
      />

      {!ready && !engineError ? (
        <div
          className="fixed inset-0 z-40 flex flex-col items-center justify-center bg-[#0b120e] px-6 text-center"
          data-testid="town-loading"
          role="status"
        >
          <TownMark className="h-12 w-12" />
          <p className="mt-4 text-[10px] font-medium tracking-[0.32em] text-[#e7c989]/70 uppercase">
            Alderwick
          </p>
          <p
            className="mt-2 text-[32px] leading-tight text-[#fff7e6]"
            style={{ fontFamily: TOWN_SERIF }}
          >
            Gathering the town…
          </p>
          <LoaderCircle aria-hidden="true" className="mt-5 animate-spin text-[#e7c989]/70" size={18} />
        </div>
      ) : null}

      {engineError ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0b120e]/95 p-6">
          <div className="max-w-md text-center">
            <TownMark className="mx-auto h-10 w-10 opacity-80" />
            <p className="mt-4 text-[10px] font-medium tracking-[0.28em] text-[#e7c989]/70 uppercase">
              Alderwick could not open
            </p>
            <p
              className="mt-2 text-2xl leading-tight text-[#fff7e6]"
              data-testid="town-engine-error"
              role="alert"
              style={{ fontFamily: TOWN_SERIF }}
            >
              The scene needs a WebGPU-capable browser.
            </p>
            <p className="mt-2 text-sm leading-6 text-white/55">{engineError}</p>
            <button
              className="mt-5 h-11 rounded-full border border-white/15 px-5 text-sm text-white/75 transition-colors hover:bg-white/5 hover:text-white"
              onClick={() => window.location.reload()}
              type="button"
            >
              Reload
            </button>
          </div>
        </div>
      ) : null}

      {ready && stage === "arrival" ? (
        <TownArrival onBecomeResident={becomeResident} onLookAround={lookAround} />
      ) : null}

      {stage === "town" && ready ? (
        <div className="pointer-events-none fixed inset-0 z-20 select-none" data-testid="town-hud">
          <div className="absolute inset-x-0 top-0 h-44 bg-gradient-to-b from-black/45 to-transparent" />
          <div className="absolute inset-x-0 bottom-0 h-56 bg-gradient-to-t from-black/55 via-black/20 to-transparent" />

          <div className="absolute top-4 left-4 flex flex-col items-start gap-2 sm:top-6 sm:left-7">
            <div className="flex items-center gap-2.5">
              <Link
                aria-label="Back to Creaton"
                className="pointer-events-auto flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/10 bg-[#101b14]/70 text-white/70 backdrop-blur-md transition-colors hover:bg-[#18261d] hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#e7c989]"
                data-testid="town-back"
                href="/"
              >
                <ArrowLeft aria-hidden="true" size={17} />
              </Link>
              <div className="flex items-center gap-2.5 rounded-[20px] border border-white/10 bg-[#101b14]/70 px-3 py-2 backdrop-blur-md">
                <TownMark className="h-8 w-8 shrink-0" />
                <div>
                  <p
                    className="text-[22px] leading-none text-[#fff8e7]"
                    style={{ fontFamily: TOWN_SERIF }}
                  >
                    {TOWN.name}
                  </p>
                  <p className="mt-1 hidden text-[9px] font-medium tracking-[0.16em] text-white/55 uppercase sm:block">
                    {residents.length} residents · {TOWN.openPlots} plots open
                  </p>
                </div>
              </div>
            </div>
            <button
              aria-label={`Your role: ${roleInfo.name}. Change role`}
              className="pointer-events-auto ml-[52px] flex h-11 items-center gap-2 rounded-full border border-[#fff8ec]/75 bg-[#f7eedc] py-1 pr-3.5 pl-1.5 text-[11px] font-medium text-[#243128] shadow-[0_10px_30px_rgba(0,0,0,0.25)] transition-[background-color,transform] hover:bg-[#fff9ee] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#e7c989]"
              data-testid="town-role-chip"
              onClick={() => openPanel("roles")}
              type="button"
            >
              <span
                className="flex h-8 w-8 items-center justify-center rounded-full"
                style={{ backgroundColor: roleInfo.accent, color: "#fbf3e3" }}
              >
                <RoleGlyph roleId={activeRole} size={16} />
              </span>
              <span>Rowan</span>
              <span aria-hidden="true" className="text-[#9b937f]">
                ·
              </span>
              <span>{roleInfo.name}</span>
            </button>
          </div>

          <div className="absolute top-4 right-4 sm:top-6 sm:right-7">
            <button
              aria-label={`See who is here (${online.length} online)`}
              className="pointer-events-auto flex h-11 items-center gap-2 rounded-full border border-white/10 bg-[#101b14]/70 px-2.5 text-[11px] text-[#fff8e7]/85 backdrop-blur-md transition-colors hover:bg-[#18261d] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#e7c989]"
              data-testid="town-people-hud"
              onClick={() => openPanel("people")}
              type="button"
            >
              <span className="flex -space-x-2">
                {onlineOthers.slice(0, 3).map((resident) => (
                  <ResidentAvatar
                    className="ring-2 ring-[#101b14]"
                    key={resident.id}
                    resident={resident}
                    size={28}
                  />
                ))}
              </span>
              <span className="hidden sm:inline">{online.length} here</span>
            </button>
          </div>

          <nav
            aria-label="Town actions"
            className="pointer-events-auto absolute bottom-4 left-1/2 flex -translate-x-1/2 items-center gap-0.5 rounded-full border border-[#fff8ec]/60 bg-[#f7eedc]/95 p-1 shadow-[0_16px_45px_rgba(0,0,0,0.32)] backdrop-blur-sm sm:bottom-6"
          >
            <button
              className={DOCK_BUTTON}
              data-testid="town-open-town"
              onClick={() => openPanel("town")}
              type="button"
            >
              <House aria-hidden="true" size={15} />
              Town
            </button>
            <button
              className={DOCK_BUTTON}
              data-testid="town-open-people"
              onClick={() => openPanel("people")}
              type="button"
            >
              <Users aria-hidden="true" size={15} />
              People
            </button>
            <button
              className={DOCK_BUTTON}
              data-testid="town-open-roles"
              onClick={() => openPanel("roles")}
              type="button"
            >
              <Sparkles aria-hidden="true" size={15} />
              Roles
            </button>
            <button
              className="flex h-11 items-center gap-1.5 rounded-full bg-[#243a2d] px-3 text-[11px] font-medium text-[#fbf3e3] transition-colors hover:bg-[#30493a] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#243a2d] sm:px-3.5"
              data-testid="town-open-invite"
              onClick={() => openPanel("invite")}
              type="button"
            >
              <UserPlus aria-hidden="true" size={15} />
              Invite
            </button>
          </nav>

          {warnings.length > 0 ? (
            <p
              className="pointer-events-none absolute bottom-20 left-4 rounded-full border border-[#e4bd7c]/20 bg-[#17130d]/85 px-3 py-1.5 text-[10px] text-[#f1d49e] sm:bottom-24 sm:left-7"
              data-testid="town-warning"
              role="status"
            >
              Some town models did not load.
            </p>
          ) : null}
        </div>
      ) : null}

      {panel ? (
        <TownPanel
          activeRole={activeRole}
          copied={copied}
          onClose={closePanel}
          onCopyInvite={copyInvite}
          onOpenPanel={openPanel}
          onSelectRole={selectRole}
          panel={panel}
          residents={residents}
        />
      ) : null}
    </main>
  );
}
