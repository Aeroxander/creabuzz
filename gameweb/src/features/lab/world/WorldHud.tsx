import type { ReactNode } from "react";
import { Users } from "lucide-react";
import { CHIP_HUD_CLASS } from "./styles";

interface HudSlots {
  profileChip: ReactNode;
  topBarButtons: ReactNode;
  envChips: ReactNode;
  hasStatusToast: boolean;
  toasts: ReactNode;
  inWorld: boolean;
  quests: ReactNode;
  nearby: ReactNode;
  pocket: ReactNode;
  hint: ReactNode;
  action: ReactNode;
  chat: ReactNode;
  welcome: ReactNode;
}

/** Wide desktop HUD tree: corner panels, centered action card and docked chat. */
export function DesktopHud({
  profileChip,
  topBarButtons,
  envChips,
  hasStatusToast,
  toasts,
  inWorld,
  quests,
  nearby,
  pocket,
  hint,
  action,
  chat,
  welcome,
}: HudSlots) {
  return (
    <div className="pointer-events-none fixed inset-0 z-20" data-testid="world-lab-hud-desktop">
      <header className="absolute inset-x-0 top-0 z-30 flex items-start justify-between gap-3 p-4">
        <div className="pointer-events-none min-w-0">{profileChip}</div>
        <div className="pointer-events-none flex shrink-0 items-center gap-1.5">{topBarButtons}</div>
      </header>
      <div className="pointer-events-none absolute inset-x-0 top-[4.5rem] z-20 flex flex-wrap items-center justify-center gap-1.5 px-4">
        {envChips}
      </div>
      {hasStatusToast ? (
        <div className="pointer-events-none absolute top-[9.25rem] left-1/2 z-40 flex w-[min(32rem,calc(100vw-2rem))] -translate-x-1/2 flex-col gap-2">
          {toasts}
        </div>
      ) : null}
      {inWorld ? (
        <>
          <div className="pointer-events-none absolute top-[9.25rem] bottom-[19rem] left-4 z-20 w-64 overflow-y-auto">
            {quests}
          </div>
          <div className="pointer-events-none absolute top-[9.25rem] right-4 bottom-[20rem] z-20 w-80 overflow-y-auto">
            {nearby}
          </div>
          <div className="pointer-events-none absolute bottom-4 left-4 z-20 w-72">{pocket}</div>
          <div className="pointer-events-none absolute bottom-4 left-1/2 z-20 flex w-[21rem] -translate-x-1/2 flex-col gap-2">
            {hint}
            {action}
          </div>
          <div className="pointer-events-none absolute right-4 bottom-4 z-30 w-80">{chat}</div>
        </>
      ) : (
        <div className="absolute inset-0 flex items-center justify-center p-4">
          <div className="pointer-events-auto w-full max-w-md">{welcome}</div>
        </div>
      )}
    </div>
  );
}

/** Compact mobile HUD tree: stacked header, collapsible nearby/quests and bottom cards. */
export function MobileHud({
  profileChip,
  topBarButtons,
  envChips,
  hasStatusToast,
  toasts,
  inWorld,
  quests,
  nearby,
  pocket,
  hint,
  action,
  welcome,
  playersCount,
  npcsCount,
  nearbyOpen,
  onToggleNearby,
  touchControls,
}: HudSlots & {
  playersCount: number;
  npcsCount: number;
  nearbyOpen: boolean;
  onToggleNearby: () => void;
  touchControls: boolean;
}) {
  return (
    <div className="pointer-events-none fixed inset-0 z-20 flex flex-col gap-2 p-3" data-testid="world-lab-hud-mobile">
      <header className="flex flex-col gap-2">
        <div className="flex items-start justify-between gap-2">
          <div className="pointer-events-none min-w-0">{profileChip}</div>
          <div className="pointer-events-none flex shrink-0 items-center gap-1">{topBarButtons}</div>
        </div>
        <div className="pointer-events-none flex flex-wrap items-center gap-1.5">{envChips}</div>
        {inWorld ? (
          <div className="pointer-events-none flex flex-wrap items-center gap-2">
            <button
              aria-expanded={nearbyOpen}
              className={CHIP_HUD_CLASS}
              data-testid="world-lab-nearby-toggle"
              onClick={onToggleNearby}
              type="button"
            >
              <Users aria-hidden="true" size={16} />
              Nearby
              <span className="font-mono text-2xs text-muted">
                {playersCount} · {npcsCount}
              </span>
            </button>
          </div>
        ) : null}
      </header>
      {hasStatusToast ? <div className="pointer-events-none flex flex-col gap-2">{toasts}</div> : null}
      {!inWorld ? (
        <div className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto py-2">
          <div className="pointer-events-auto w-full max-w-md">{welcome}</div>
        </div>
      ) : (
        <>
          <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto">
            {nearbyOpen ? (
              <div className="pointer-events-auto max-h-[45dvh] overflow-y-auto">{nearby}</div>
            ) : null}
            {quests ? <div className="pointer-events-auto">{quests}</div> : null}
          </div>
          <div
            className={`pointer-events-none mt-auto flex min-h-0 flex-col gap-2 overflow-y-auto overscroll-contain ${
              touchControls ? "mb-44" : "mb-1"
            }`}
          >
            {hint}
            {action ? (
              <div className="pointer-events-auto max-h-[40dvh] shrink-0 overflow-y-auto">{action}</div>
            ) : null}
            <div className="pointer-events-auto shrink-0">{pocket}</div>
          </div>
        </>
      )}
    </div>
  );
}
